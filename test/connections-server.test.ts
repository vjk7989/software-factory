import assert from 'node:assert/strict';
import http from 'node:http';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import type { Connections } from '../src/contract.ts';
import { cleanup, put } from './helpers.ts';
import { refusedWith, serve, signIn } from './serve.ts';
import { workshop } from './tools.ts';

const KEY = 'sk-"q\\uo\'te$&-0123456789abcdef';
const posts = ['select', 'keys', 'keys/delete', 'install', 'sign-in'].map((name) => `/api/connections/${name}`);
const demo = { tool: 'demo', auth: 'none', provider: null, model: null };
async function screen(t: TestContext, options: Parameters<typeof workshop>[1] = {}) {
  const w = workshop(t, options);
  return { w, s: await serve(t, { connections: w.connections }) };
}
const isConnections = (json: Connections) => { assert.deepEqual(Object.keys(json).sort(), ['providers', 'selected', 'tools']); assert.equal(json.tools.length, 5); };

test('list, select, keys and delete', async (t) => {
  const { s } = await screen(t, { keychain: true });
  const first = await s.get('/api/connections');
  assert.equal(first.status, 200);
  isConnections(first.json);
  assert.equal(first.json.selected, null);
  const chosen = await s.post('/api/connections/select', demo);
  assert.equal(chosen.status, 200);
  assert.deepEqual(chosen.json.selected, demo);
  for (const bad of [{}, { ...demo, extra: 1 }, { ...demo, tool: 'x' }, { tool: 'pi', auth: 'own', provider: null, model: null }, null, []]) refusedWith(await s.post('/api/connections/select', bad), 400, JSON.stringify(bad));
  assert.deepEqual((await s.get('/api/connections')).json.selected, demo);
  const hasKey = (json: Connections) => json.providers.filter((p) => p.hasKey).map((p) => p.id);
  const saved = await s.post('/api/connections/keys', { provider: 'openai', key: KEY });
  assert.equal(saved.status, 200);
  isConnections(saved.json);
  assert.deepEqual(hasKey(saved.json), ['openai']);
  const bad = [await s.post('/api/connections/keys', { provider: 'openai', key: `${KEY} x` }), await s.post('/api/connections/keys', { provider: 'x', key: KEY }), await s.post('/api/connections/keys', { provider: 'openai', key: [KEY] }), await s.call('POST', '/api/connections/keys', `{"provider":"openai","key":"0123456789abcdef`)];
  for (const reply of bad) refusedWith(reply, 400);
  for (const reply of [saved, ...bad, await s.get('/api/connections')]) assert.ok(!reply.text.includes('0123456789abcdef'));
  refusedWith(await s.post('/api/connections/keys/delete', { provider: 'x' }), 400);
  const gone = await s.post('/api/connections/keys/delete', { provider: 'openai' });
  assert.deepEqual([gone.status, hasKey(gone.json)], [200, []]);
});

test('sign-in: 202, and 409 when the tool is not there', async (t) => {
  const { w, s } = await screen(t, { tools: ['claude'] });
  const reply = await s.post('/api/connections/sign-in', { tool: 'claude' });
  assert.equal(reply.status, 202);
  isConnections(reply.json);
  refusedWith(await s.post('/api/connections/sign-in', { tool: 'codex' }), 409);
  for (const tool of ['x', 'demo', null]) refusedWith(await s.post('/api/connections/sign-in', { tool }), 400);
  assert.equal(w.log('open.log').trim().split('\n').length, 1);
});

test('install: 202, 409 while it runs and once it is there; the page is told at the end, and of a selection', async (t) => {
  const { w, s } = await screen(t, { tools: ['claude', 'opencode', 'pi'] });
  put(w.side, { 'npm.json': JSON.stringify({ bins: ['node_modules/.bin/codex'] }) });
  const messages: string[] = [];
  let heard = () => {};
  const stream = http.get({ host: '127.0.0.1', port: s.port, path: '/api/events', headers: signIn, agent: false });
  cleanup(t, () => stream.destroy());
  await new Promise<void>((resolve, reject) => stream.on('error', reject).on('response', (r) => { r.setEncoding('utf8').on('error', () => {}).on('data', (d: string) => { messages.push(d); heard(); }); resolve(); }));
  const next = () => new Promise<void>((resolve, reject) => {
    const count = () => messages.join('').split('data: {"connections":true}').length + messages.join('').split('data: {"connections": true}').length - 2;
    const before = count(), timer = setTimeout(() => reject(new Error(`no message: ${messages.join('')}`)), 30_000);
    heard = () => { if (count() > before) { clearTimeout(timer); resolve(); } };
  });
  let told = next();
  await s.post('/api/connections/select', demo);
  await told;
  told = next();
  const started = await s.post('/api/connections/install', { tool: 'codex' });
  assert.equal(started.status, 202);
  assert.equal((started.json as Connections).tools.find((x) => x.id === 'codex')!.install!.running, true);
  refusedWith(await s.post('/api/connections/install', { tool: 'codex' }), 409, 'running');
  refusedWith(await s.post('/api/connections/install', { tool: 'pi' }), 409, 'found');
  for (const tool of ['claude', 'x', null]) assert.ok((await s.post('/api/connections/install', { tool })).status >= 400);
  put(w.side, { 'npm.go': '' });
  await told;
  assert.equal(((await s.get('/api/connections')).json as Connections).tools.find((x) => x.id === 'codex')!.path, join(w.dataDir, 'tools/codex/node_modules/.bin/codex'));
  refusedWith(await s.post('/api/connections/install', { tool: 'codex' }), 409, 'found');
});

describe('every route is closed like the others', () => {
  test('token, host, origin, body type, size, shape and method; and nothing happens', async (t) => {
    const { w, s } = await screen(t);
    for (const headers of [{ authorization: undefined }, { authorization: 'Bearer x' }]) {
      const got = await s.get('/api/connections', headers);
      refusedWith(got, 401);
      assert.equal(got.json.error, 'Not signed in');
      for (const path of posts) refusedWith(await s.post(path, demo, headers), 401, path);
    }
    for (const headers of [{ host: 'evil.example' }, { origin: 'https://evil.example' }]) {
      refusedWith(await s.get('/api/connections', headers), 403);
      for (const path of posts) refusedWith(await s.post(path, demo, { ...headers, authorization: undefined }), 403, path);
    }
    for (const path of posts) {
      refusedWith(await s.post(path, demo, { 'content-type': 'text/plain' }), 415, path);
      refusedWith(await s.call('POST', path, `{"tool":"${'x'.repeat(100_000)}"}`), 413, path);
      for (const body of ['', '{', 'null', '[]', '"x"', '{}']) refusedWith(await s.call('POST', path, body), 400, `${path} ${body}`);
    }
    // A field that does not belong there; every other one is right.
    const right: Record<string, object> = { select: demo, keys: { provider: 'openai', key: KEY }, 'keys/delete': { provider: 'openai' }, install: { tool: 'pi' }, 'sign-in': { tool: 'claude' } };
    for (const [name, body] of Object.entries(right)) refusedWith(await s.post(`/api/connections/${name}`, { ...body, extra: 1 }), 400, name);
    assert.equal((await w.connections.list()).selected, null);
    assert.equal(w.log('open.log') + w.log('npm.log'), '');
  });
});
