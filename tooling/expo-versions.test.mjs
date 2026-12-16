import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const app = readJson('apps/reference/package.json');
const { packages: locked } = readJson('package-lock.json');

/** Every place the lockfile installs the package, with its version. */
function copiesOf(name) {
  return Object.entries(locked)
    .filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`))
    .map(([path, { version }]) => ({ path, version }));
}

test('the app uses the package versions its Expo SDK expects', () => {
  // The table `npx expo install` reads when it is offline.
  const expected = createRequire(import.meta.url)('expo/bundledNativeModules.json');
  const declared = { ...app.dependencies, ...app.devDependencies };
  const checked = Object.keys(declared).filter((name) => name in expected);
  assert.ok(checked.includes('expo-router') && checked.includes('react-native'), checked.join());
  for (const name of checked) assert.equal(declared[name], expected[name], name);
});

test('the lockfile installs one copy of react and react native', () => {
  // A second copy breaks hooks at run time and duplicates native modules.
  // `overrides` alone does not stop npm from adding one for a peer.
  const [react, ...otherReacts] = copiesOf('react');
  assert.deepEqual(otherReacts, []);
  assert.equal(react.version, app.dependencies.react);
  assert.deepEqual(
    copiesOf('react-native').map(({ version }) => version),
    [app.dependencies['react-native']],
  );
  // react-dom refuses to run beside any other version of react.
  for (const { path, version } of copiesOf('react-dom')) {
    assert.equal(version, react.version, path);
  }
});

test('a run that finds no app test fails', () => {
  // The preset of jest-expo 58 makes Jest exit with 0 when it finds none.
  const run = spawnSync('npx', ['jest', 'no-test-file-has-this-name'], {
    cwd: 'apps/reference',
    encoding: 'utf8',
  });
  assert.match(run.stdout + run.stderr, /No tests found/);
  assert.equal(run.status, 1);
});
