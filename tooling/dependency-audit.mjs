/**
 * Fail when a dependency in package-lock.json has a known vulnerability of
 * high or critical severity. docs/adr/0009 explains the choice of npm audit.
 *
 * An advisory with no fix the project can install is listed in
 * tooling/dependency-audit-exceptions.json:
 *
 *   [{ "id": "GHSA-...", "reason": "why it cannot be fixed yet", "expires": "YYYY-MM-DD" }]
 *
 * `expires` is the last day, in UTC, the exception holds. After it the audit
 * fails, whether or not the advisory is still reported, so an entry is
 * renewed or removed and never forgotten.
 *
 * Anything that stops the audit from giving an answer fails it too: an
 * unreachable registry, an unreadable report, a malformed exception.
 *
 * Usage: node tooling/dependency-audit.mjs   (from the repository root)
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const EXCEPTIONS_FILE = 'tooling/dependency-audit-exceptions.json';
const FAILING = new Set(['high', 'critical']);
// Settings in the environment or an .npmrc would make npm report less and
// still look clean: offline prints an empty report, omit drops a dependency
// type. A flag overrides them. A workspace filter has no flag that clears it,
// so it is taken out of the environment.
const AUDIT_ARGS = [
  'audit',
  '--json',
  '--package-lock-only',
  '--offline=false',
  '--include=dev',
  '--include=optional',
  '--include=peer',
];
const WORKSPACE_SETTING = /^npm_config_workspaces?$/i;
const ADVISORY_ID = /^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/;

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  // Date rolls 2027-02-30 over to March, so compare with what was written.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function readExceptions() {
  const entries = JSON.parse(readFileSync(EXCEPTIONS_FILE, 'utf8'));
  if (!Array.isArray(entries)) throw new Error(`${EXCEPTIONS_FILE} must hold a list`);
  const byId = new Map();
  for (const entry of entries) {
    const { id, reason, expires } = entry ?? {};
    if (typeof id !== 'string' || !ADVISORY_ID.test(id)) {
      throw new Error(`exception ${JSON.stringify(id)}: id must be a GHSA identifier`);
    }
    if (typeof reason !== 'string' || reason.trim() === '') {
      throw new Error(`exception ${id}: reason is missing`);
    }
    if (!isCalendarDate(expires)) {
      throw new Error(`exception ${id}: expires must be a date, YYYY-MM-DD`);
    }
    if (byId.has(id)) throw new Error(`exception ${id} is listed twice`);
    byId.set(id, { id, reason, expires });
  }
  return byId;
}

function runNpmAudit() {
  // Reads the lockfile alone, so the job installs nothing and runs no
  // dependency script. Every dependency type counts: the build and test tools
  // run in CI and on the machines of the people who work here.
  const { stdout, stderr, error } = spawnSync('npm', AUDIT_ARGS, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !WORKSPACE_SETTING.test(key)),
    ),
  });
  if (error) throw error;
  // The exit status is 1 for a vulnerability and for a failure alike. Only
  // the report tells them apart.
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error(`npm audit printed no report: ${stderr.trim()}`);
  }
  if (!report?.vulnerabilities || !report.metadata?.vulnerabilities) {
    throw new Error(`npm audit gave no result: ${JSON.stringify(report?.error ?? report)}`);
  }
  return report;
}

/** The high and critical advisories of a report, one entry per identifier. */
function failingAdvisories(report) {
  const byId = new Map();
  for (const vulnerability of Object.values(report.vulnerabilities)) {
    // `via` holds an advisory, or the name of the dependency that brings one.
    for (const advisory of vulnerability.via) {
      if (typeof advisory === 'string' || !FAILING.has(advisory.severity)) continue;
      const id = advisory.url.split('/').pop();
      byId.set(id, { ...advisory, id });
    }
  }
  const { high, critical } = report.metadata.vulnerabilities;
  if (byId.size === 0 && high + critical > 0) {
    throw new Error('npm audit counts high vulnerabilities and names no advisory for them');
  }
  return [...byId.values()];
}

function audit() {
  const today = new Date().toISOString().slice(0, 10);
  const exceptions = readExceptions();
  const advisories = failingAdvisories(runNpmAudit());
  const problems = [];

  for (const { id, expires } of exceptions.values()) {
    if (expires < today) problems.push(`exception ${id} expired on ${expires}`);
  }
  for (const { id, severity, name, range, title, url } of advisories) {
    const exception = exceptions.get(id);
    if (exception) {
      console.log(`excepted until ${exception.expires}: ${id} ${name}: ${exception.reason}`);
    } else {
      problems.push(`${severity}: ${name} ${range}: ${title} (${url})`);
    }
  }
  const reported = new Set(advisories.map(({ id }) => id));
  for (const id of exceptions.keys()) {
    if (!reported.has(id)) console.log(`exception ${id} matches nothing any more: remove it`);
  }
  return problems;
}

let problems;
try {
  problems = audit();
} catch (error) {
  problems = [error.message];
}
for (const problem of problems) console.error(problem);
if (problems.length === 0) console.log('no high or critical vulnerability without an exception');
process.exitCode = problems.length === 0 ? 0 : 1;
