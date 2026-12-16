import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { parse } from 'yaml';

const script = resolve('tooling/check-release-ref.sh');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const readWorkflow = (name) => parse(readFileSync(`.github/workflows/${name}`, 'utf8'));

// Git run from a hook inherits GIT_DIR and friends, which would point these
// throwaway repositories at the real one.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

/**
 * An origin with v0.1.0 on main, v0.1.1 on release/0.1, main moved on to
 * v0.2.0, and tags nobody should build from. Returns a clone of it.
 */
function cloneWithReleaseBranch() {
  const origin = mkdtempSync(join(tmpdir(), 'release-origin-'));
  const git = (...args) => execFileSync('git', args, { cwd: origin, env, stdio: 'pipe' });
  const commit = (message) => git('commit', '--quiet', '--allow-empty', '-m', message);
  git('init', '--quiet', '--initial-branch=main');
  commit('feat: first');
  git('tag', 'v0.1.0');
  git('checkout', '--quiet', '-b', 'release/0.1');
  commit('fix: on the release branch');
  git('tag', 'v0.1.1');
  git('tag', 'v0.3.0');
  git('checkout', '--quiet', '-b', 'topic');
  commit('fix: nobody reviewed this');
  git('tag', 'v0.1.2');
  git('checkout', '--quiet', 'main');
  commit('feat: second');
  git('tag', 'v0.2.0');

  const clone = mkdtempSync(join(tmpdir(), 'release-clone-'));
  execFileSync('git', ['clone', '--quiet', origin, clone], { env, stdio: 'pipe' });
  return { clone, origin, git };
}

function check(cwd, tag) {
  const result = spawnSync(script, [tag], { cwd, env, encoding: 'utf8' });
  return { status: result.status, output: result.stdout + result.stderr };
}

test('a release tag on main or on its own release branch is accepted', () => {
  const { clone } = cloneWithReleaseBranch();
  for (const [tag, branch] of [
    ['v0.1.0', 'main'],
    ['v0.2.0', 'main'],
    ['v0.1.1', 'release/0.1'],
  ]) {
    const { status, output } = check(clone, tag);
    assert.equal(status, 0, output);
    assert.equal(output.trim(), `${tag} is on ${branch}`);
  }
});

test('a release tag on any other branch is rejected', () => {
  const { clone, git } = cloneWithReleaseBranch();
  // v0.1.2 is on a topic branch, v0.3.0 on the release branch of another
  // line, v0.9.0 does not exist.
  for (const tag of ['v0.1.2', 'v0.3.0', 'v0.9.0']) {
    const { status, output } = check(clone, tag);
    assert.equal(status, 1, `${tag}: ${output}`);
    assert.match(output, /is neither on main nor on release\//);
  }
  for (const tag of ['v0.1', 'v0.1.1-demo', '../main']) {
    const { status, output } = check(clone, tag);
    assert.equal(status, 1, `${tag}: ${output}`);
    assert.match(output, /is not a release tag/);
  }
  // The clone still remembers the branch; origin no longer has it.
  git('branch', '--quiet', '-D', 'release/0.1');
  assert.equal(check(clone, 'v0.1.1').status, 1);
});

test('release branches get the same rules as main', () => {
  const main = readJson('.github/rulesets/main.json');
  const release = readJson('.github/rulesets/release.json');
  assert.equal(release.enforcement, 'active');
  assert.deepEqual(release.conditions.ref_name, { include: ['refs/heads/release/*'], exclude: [] });
  // A branch cut from a tag has no run of its own checks yet, so creating it
  // is the one thing the checks do not block.
  const checks = release.rules.find((rule) => rule.type === 'required_status_checks');
  assert.equal(checks.parameters.do_not_enforce_on_create, true);
  delete checks.parameters.do_not_enforce_on_create;
  assert.deepEqual(release.rules, main.rules);
  assert.ok(readWorkflow('ci.yml').on.push.branches.includes('release/*'));
});

test('only an administrator can create a release branch', () => {
  // The checks do not run on a creation, so whoever creates the branch decides
  // what its first commit is, and the release build trusts the branch.
  const { enforcement, conditions, rules, bypass_actors } = readJson(
    '.github/rulesets/release-creation.json',
  );
  assert.equal(enforcement, 'active');
  assert.deepEqual(conditions.ref_name, { include: ['refs/heads/release/*'], exclude: [] });
  assert.deepEqual(rules, [{ type: 'creation' }]);
  // 5 is the repository admin role.
  assert.deepEqual(bypass_actors, [
    { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' },
  ]);
  // A bypass covers every rule of its ruleset, so the others carry none.
  for (const file of ['main.json', 'release.json']) {
    assert.equal(readJson(`.github/rulesets/${file}`).bypass_actors, undefined);
  }
});

test('a release branch only bumps the patch version', () => {
  const main = readJson('release-please-config.json');
  const { versioning, ...shared } = readJson('release-please-config.release-branch.json');
  assert.equal(versioning, 'always-bump-patch');
  // The rest is one configuration in two files: release-please has no way to
  // extend another one.
  assert.deepEqual(shared, main);

  const workflow = readWorkflow('release-please.yml');
  assert.deepEqual(workflow.on.push.branches, ['main', 'release/*']);
  const step = workflow.jobs['release-please'].steps.find((entry) => entry.id === 'release');
  assert.equal(step.with['target-branch'], '${{ github.ref_name }}');
  assert.equal(
    step.with['config-file'],
    "${{ github.ref_name == 'main' && 'release-please-config.json' || 'release-please-config.release-branch.json' }}",
  );
});
