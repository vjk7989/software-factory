// node --test scripts/ci/affected.test.ts
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { affected, everything, MAC_ONLY, nothing, scan, type Graph } from './affected.ts';

const graph: Graph = {
  'test/guards.test.ts': ['test/guards.test.ts', 'src/core/guards.ts', 'test/helpers.ts'],
  'test/store.test.ts': ['test/store.test.ts', 'src/store/store.ts', 'test/helpers.ts'],
};
const jobs = (...files: string[]) => affected(files, graph);
const all = everything(graph);

test('documentation builds nothing', () => {
  assert.ok(nothing(jobs('SPEC.md', 'THIRD_PARTY.md', 'licenses/x.txt', 'desktop/NOTES.md')));
  assert.ok(nothing(jobs()));
});
test('a source file runs the tests that reach it', () => {
  assert.deepEqual(jobs('src/store/store.ts'), { core: true, tests: ['test/store.test.ts'], rust: false, deps: false });
  assert.deepEqual(jobs('test/helpers.ts').tests, Object.keys(graph));
});
test('a source file no test reaches, or one that was deleted, runs every test', () => {
  assert.deepEqual(jobs('src/new.ts').tests, Object.keys(graph));
  assert.deepEqual(jobs('test/gone.test.ts').tests, Object.keys(graph));
});
test('the web app is type checked and built, without tests', () => {
  assert.deepEqual(jobs('web/src/style.css'), { core: true, tests: [], rust: false, deps: false });
});
test('rust and lockfiles', () => {
  assert.deepEqual(jobs('desktop/src/main.rs'), { core: false, tests: [], rust: true, deps: false });
  assert.deepEqual(jobs('desktop/vendor/gpui-kit/README.md').rust, true);
  assert.deepEqual(jobs('desktop/Cargo.lock'), { core: false, tests: [], rust: true, deps: true });
  assert.deepEqual(jobs('package-lock.json'), { core: true, tests: Object.keys(graph), rust: false, deps: true });
  assert.deepEqual(jobs('deps-allow.json'), { core: false, tests: [], rust: false, deps: true });
});
test('an unknown file means everything, also beside known ones', () => {
  for (const file of ['new.toml', '.github/workflows/ci.yml', 'scripts/ci/local.sh']) assert.deepEqual(jobs('SPEC.md', file), all, file);
});
test('the real tree: imports and spawned files are followed, and the Mac-only list is current', () => {
  const real = scan(join(import.meta.dirname, '../..'));
  assert.ok(real['test/main.test.ts']!.includes('src/main.ts'), 'spawned by path');
  assert.ok(real['test/process.test.ts']!.includes('test/fixtures/factory.ts'), 'spawned by path');
  assert.ok(real['test/guards.test.ts']!.includes('src/core/guards.ts'));
  for (const file of MAC_ONLY) assert.ok(file in real, `${file} is listed but gone`);
});
