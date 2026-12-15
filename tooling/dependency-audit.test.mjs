import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { test } from 'node:test';

const script = resolve('tooling/dependency-audit.mjs');
const HIGH = 'GHSA-qr28-fpjm-wq7f';

// Cut from what `npm audit --json` printed for this repository on 2026-12-15:
// one advisory, and the packages that inherit it by name.
const highReport = {
  auditReportVersion: 2,
  vulnerabilities: {
    'decode-uri-component': {
      name: 'decode-uri-component',
      severity: 'high',
      via: [
        {
          name: 'decode-uri-component',
          title:
            'decode-uri-component vulnerable to denial of service via quadratic replacement of percent-encoded runs',
          url: `https://github.com/advisories/${HIGH}`,
          severity: 'high',
          range: '<=0.5.0',
        },
      ],
    },
    'query-string': {
      name: 'query-string',
      severity: 'high',
      via: ['decode-uri-component'],
    },
  },
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 2, critical: 0, total: 2 } },
};

const cleanReport = {
  auditReportVersion: 2,
  vulnerabilities: {},
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } },
};

function withSeverity(severity) {
  const report = structuredClone(highReport);
  for (const entry of Object.values(report.vulnerabilities)) {
    entry.severity = severity;
    for (const via of entry.via) if (typeof via === 'object') via.severity = severity;
  }
  report.metadata.vulnerabilities = { ...cleanReport.metadata.vulnerabilities, [severity]: 2 };
  return report;
}

/** A UTC date, as many days from today as asked. */
function day(offset) {
  return new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function exception(fields = {}) {
  return { id: HIGH, reason: 'no installable fix', expires: day(30), ...fields };
}

// Stands in for npm: records how it was called and prints the report. npm
// exits 1 whenever it reports a vulnerability or fails.
const NPM = `#!/bin/sh
echo "$@" > call.txt
env | grep -i '^npm_config_workspace' >> call.txt
cat report.txt
exit 1
`;

/** Run the real script in a folder of its own, with an npm that prints `output`. */
function runAudit(output, exceptions = [], settings = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dependency-audit-'));
  mkdirSync(join(dir, 'tooling'));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(
    join(dir, 'tooling', 'dependency-audit-exceptions.json'),
    JSON.stringify(exceptions),
  );
  writeFileSync(
    join(dir, 'report.txt'),
    typeof output === 'string' ? output : JSON.stringify(output),
  );
  writeFileSync(join(dir, 'bin', 'npm'), NPM);
  chmodSync(join(dir, 'bin', 'npm'), 0o755);
  const result = spawnSync(process.execPath, [script], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      ...settings,
      PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}`,
    },
  });
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    npmCall: existsSync(join(dir, 'call.txt')) ? readFileSync(join(dir, 'call.txt'), 'utf8') : '',
  };
}

test('dependency audit fails on a high severity vulnerability', () => {
  for (const severity of ['high', 'critical']) {
    const { status, output } = runAudit(withSeverity(severity));
    assert.equal(status, 1, output);
    assert.match(output, new RegExp(`${severity}: decode-uri-component .*${HIGH}`));
  }
});

test('dependency audit passes a vulnerability with a valid exception', () => {
  // The expiry date is the last day the exception holds.
  for (const expires of [day(0), day(30)]) {
    const { status, output } = runAudit(highReport, [exception({ expires })]);
    assert.equal(status, 0, output);
    assert.match(output, new RegExp(`excepted until ${expires}: ${HIGH}`));
  }
});

test('dependency audit fails when an exception has expired', () => {
  const expires = day(-1);
  // Also when the advisory is gone: the entry has to be removed.
  for (const report of [highReport, cleanReport]) {
    const { status, output } = runAudit(report, [exception({ expires })]);
    assert.equal(status, 1, output);
    assert.match(output, new RegExp(`exception ${HIGH} expired on ${expires}`));
  }
});

test('dependency audit passes below high severity', () => {
  for (const report of [cleanReport, withSeverity('moderate')]) {
    const { status, output } = runAudit(report);
    assert.equal(status, 0, output);
  }
});

test('an exception covers its own advisory only', () => {
  const { status, output } = runAudit(highReport, [exception({ id: 'GHSA-2222-2222-2222' })]);
  assert.equal(status, 1, output);
  assert.match(output, /exception GHSA-2222-2222-2222 matches nothing any more/);
});

test('dependency audit fails on a malformed exception', () => {
  const malformed = [
    [exception({ id: 'decode-uri-component' })],
    [exception({ reason: ' ' })],
    [exception({ reason: undefined })],
    [exception({ expires: undefined })],
    [exception({ expires: 'never' })],
    [exception({ expires: '2999-02-30' })],
    [exception(), exception()],
    [null],
    {},
  ];
  for (const exceptions of malformed) {
    const { status, output } = runAudit(cleanReport, exceptions);
    assert.equal(status, 1, `${JSON.stringify(exceptions)}: ${output}`);
  }
});

test('npm settings cannot narrow the dependency audit', () => {
  const { npmCall } = runAudit(cleanReport, [], {
    npm_config_workspace: 'factory',
    NPM_CONFIG_WORKSPACES: 'false',
  });
  for (const flag of ['offline=false', 'include=dev', 'include=optional', 'include=peer']) {
    assert.ok(npmCall.includes(`--${flag}`), `--${flag} is missing from: ${npmCall}`);
  }
  assert.doesNotMatch(npmCall, /npm_config_workspace/i);
});

test('dependency audit fails when npm gives no answer', () => {
  const registryError = { message: 'request failed', error: { code: 'ENOTFOUND' } };
  const unexplained = structuredClone(highReport);
  delete unexplained.vulnerabilities['decode-uri-component'];
  for (const output of ['', 'not json', registryError, unexplained]) {
    const result = runAudit(output);
    assert.equal(result.status, 1, `${JSON.stringify(output)}: ${result.output}`);
  }
});
