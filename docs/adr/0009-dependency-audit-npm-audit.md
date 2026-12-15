# 0009: npm audit blocks high and critical vulnerabilities

- Status: Accepted
- Date: 2026-12-15

## Context

CI has to fail when a dependency has a known vulnerability of high or
critical severity. Some advisories have no fix the project can install, so
the check also needs an exception that names the advisory, says why, and
stops working on a date.

|                        | npm audit                                                       | OSV-Scanner 2.7.1                                                             |
| ---------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Installation           | Ships with npm, which CI already has                            | A separate binary to pin, verify and update                                   |
| Data                   | The advisory endpoint of the configured npm registry            | The OSV database, which covers several ecosystems                             |
| Severity threshold     | `--audit-level` sets it, and the JSON report carries a severity | The usage, output and GitHub Action pages document none                       |
| Exception per advisory | The documentation lists no option for it                        | `[[IgnoredVulns]]` with `id`, and an optional `effectiveUntil` and `reason`   |
| Lockfiles here         | `package-lock.json`                                             | `package-lock.json`, and others such as `Gemfile.lock` for the Fastlane tools |

Each tool lacks one of the two things needed, so either one needs a script
around it.

## Decision

Use **npm audit**, read through `tooling/dependency-audit.mjs`, in a required
CI job named `dependency-audit`.

- The job fails on any advisory of high or critical severity that no
  exception covers. Development dependencies count: they run in CI and on
  contributors' machines.
- The job reads the lockfile and installs nothing, so no dependency script
  runs in it.
- **Exceptions live in `tooling/dependency-audit-exceptions.json`**, one
  entry per GitHub advisory identifier (`GHSA-...`), with a `reason` and an
  `expires` date. All three are mandatory.
- `expires` is the last day, in UTC, the exception holds. After it the job
  fails even if the advisory is no longer reported.
- The check fails closed: an unreachable registry, an unreadable report or a
  malformed exception fails the job.

**When no fix can be installed:** first look for a version of the direct
dependency that drops or updates the vulnerable package, then for an entry in
`overrides`. Add an exception only when both fail, and write in `reason` what
was tried and what will remove it. Renewing an exception is a pull request
that changes its date and says what changed since.

**Discarded: OSV-Scanner.** Its exceptions with an expiry date are built in,
and its documentation shows no way to fail at a severity threshold. The
script would then have to compute severities from the report, and CI would
carry one more binary.

## Consequences

- A new advisory can turn CI red on a pull request that changes no
  dependency. That is the purpose of the check. The fix goes in a pull
  request of its own.
- An exception that expires, like a new advisory, is noticed on the next CI
  run. Nothing runs on a schedule.
- **Ruby gems are not covered.** `apps/reference/Gemfile.lock` pins Fastlane
  and its dependencies, and npm audit does not read it. Queried against the
  OSV API on 2026-12-15, it had no high or critical advisory. Covering it
  takes a second tool, and is a decision of its own.
- The factory's `await_ci` node sends every CI failure back to `implement`,
  and the files that fix this one are protected paths. A new advisory during
  a feature run therefore uses up the run's attempts before a person is
  asked. Sending this failure straight to `escalate` would be a change to the
  graph.
- `tooling/` is a protected path, so the factory's agent cannot add an
  exception (spec 0001).

## Sources, read on 2026-12-15

- https://docs.npmjs.com/cli/v11/commands/npm-audit
- https://google.github.io/osv-scanner/configuration/
- https://google.github.io/osv-scanner/usage/
- https://google.github.io/osv-scanner/output/
- https://google.github.io/osv-scanner/github-action/
- https://google.github.io/osv-scanner/installation/
- https://github.com/google/osv-scanner/releases
