// Nothing of one stage is there for the next: no file in the tool's home, no process.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { eventually, marker, withMarker } from './helpers.ts';
import { ready, seenIn, wrapped } from './tools.ts';

for (const [tool, auth] of wrapped) test(`${tool}, ${auth}: what it leaves in its home and temporary folder is gone at the next stage`, async (t) => {
  const w = await ready(t, tool, auth);
  w.behave({ leave: true });
  const first = seenIn((await w.build()).log);
  assert.ok(first.left.length >= 2, `it can write to folders of its own: ${first.left}`);
  for (const folder of first.left) assert.ok(!existsSync(join(folder, 'left-behind')), folder);
  for (const next of [seenIn((await w.review()).output), seenIn((await w.build()).log)]) {
    assert.deepEqual(next.found, []);
    for (const folder of next.left) assert.ok(!first.left.includes(folder), `${folder} is used again`);
  }
});

for (const [tool, auth] of [['codex', 'own'], ['pi', 'key']] as const) test(`${tool}: a process it started in a session of its own is stopped after the stage`, async (t) => {
  const w = await ready(t, tool, auth);
  const word = marker(t);
  w.behave({ stray: word });
  for (const stage of [w.build, w.review]) {
    assert.equal((await stage()).exitCode, 0);
    await eventually('it is stopped', 6000, () => withMarker(word).length === 0);
  }
});

test('that search stops nothing else', async (t) => {
  const w = await ready(t, 'codex', 'own');
  const word = marker(t);
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', word], { env: { HOME: w.home, CODEX_HOME: join(w.home, '.codex') }, detached: true, stdio: 'ignore' });
  await eventually('it runs', 10_000, () => withMarker(word).length > 0);
  await w.build();
  assert.deepEqual([other.exitCode, other.signalCode, withMarker(word).length], [null, null, 1]);
});
