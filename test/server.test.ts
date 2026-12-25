import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import http from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import type { Run } from '../src/contract.ts';
import { createServer } from '../src/server/server.ts';
import { makeFactory } from './factory.ts';
import { cleanup, makeWorker, put, tempDir } from './helpers.ts';

interface Reply { status: number; headers: http.IncomingHttpHeaders; type: string; text: string; json: any }
const token = '0123456789abcdef'.repeat(4);
const signIn = { authorization: `Bearer ${token}` };
async function serve(t: TestContext, options: { web?: boolean } = {}) {
  const root = tempDir(t);
  const webDir = join(root, 'web');
  mkdirSync(webDir);
  if (options.web !== false) put(webDir, { 'index.html': '<p>INDEX</p>', 'assets/app.js': 'APP', 'a b.txt': 'SPACE' });
  put(root, { 'secret.txt': 'SECRET', 'web-secret/secret.txt': 'SECRET', 'other/secret.txt': 'SECRET' });
  const f = makeFactory(t, { root, worker: makeWorker() });
  await f.engine.start();
  const server = createServer({ engine: f.engine, store: f.store, config: f.config, webDir, token });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup(t, () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const { port } = server.address() as AddressInfo;
  /** The path goes out exactly as written; fetch would tidy it. */
  const call = (method: string, path: string, body?: string, headers: http.OutgoingHttpHeaders = {}) => new Promise<Reply>((resolve, reject) => {
    const all = { host: `127.0.0.1:${port}`, ...signIn, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers };
    const request = http.request({ host: '127.0.0.1', port, method, path, agent: false, headers: Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) }, (response) => {
      let text = '';
      response.setEncoding('utf8').on('data', (d) => { text += d; }).on('error', reject).on('end', () => {
        let json: unknown;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: response.statusCode!, headers: response.headers, type: response.headers['content-type'] ?? '', text, json });
      });
    });
    request.on('error', reject);
    request.end(body);
  });
  const post = (path: string, value: unknown, headers?: http.OutgoingHttpHeaders) => call('POST', path, JSON.stringify(value), headers);
  return { f, port, webDir, root, call, post, get: (path: string, headers?: http.OutgoingHttpHeaders) => call('GET', path, undefined, headers) };
}
const refusedWith = (reply: Reply, status: number, what = '') => {
  assert.equal(reply.status, status, `${what}: ${reply.text.slice(0, 200)}`);
  assert.match(reply.type, /application\/json/, what);
  assert.deepEqual(Object.keys(reply.json), ['error'], what);
  assert.ok(typeof reply.json.error === 'string' && reply.json.error, what);
};

test('the whole way over HTTP', async (t) => {
  const s = await serve(t);
  assert.deepEqual((await s.get('/api/state')).json, { config: s.f.config, runs: [] });
  const made = await s.post('/api/runs', { title: '  Fix it  ', description: ' as is ' });
  assert.equal(made.status, 201);
  const { id } = made.json.run as Run;
  assert.equal(made.json.run.title, 'Fix it');
  await s.f.engine.idle();
  const shown = await s.get(`/api/runs/${id}`);
  assert.deepEqual(shown.json, { run: s.f.get(id), events: s.f.store.events(id) });
  assert.match((await s.get(`/api/runs/${id}/diff`)).json.diff, /\+attempt 1/);
  assert.equal((await s.get('/api/state')).json.runs[0].id, id);
  const sha = shown.json.run.headSha;
  refusedWith(await s.post(`/api/runs/${id}/actions`, { type: 'approve', sha: 'wrong' }), 409);
  const approved = await s.post(`/api/runs/${id}/actions`, { type: 'approve', sha });
  assert.deepEqual([approved.status, approved.json.run.id], [200, id]);
  await s.f.engine.idle();
  assert.equal(s.f.get(id).state, 'DONE');
  for (const e of s.f.store.events(id).filter((x) => x.event.type === 'approve')) assert.deepEqual(e.event.actor, { kind: 'human', name: 'local-user' });
});

test('reject, retry and cancel', async (t) => {
  const s = await serve(t);
  const { id } = (await s.post('/api/runs', { title: 'x', description: '' })).json.run;
  await s.f.engine.idle();
  assert.equal((await s.post(`/api/runs/${id}/actions`, { type: 'reject', comment: 'no' })).status, 200);
  await s.f.engine.idle();
  assert.equal(s.f.get(id).state, 'NEEDS_ATTENTION');
  assert.equal((await s.post(`/api/runs/${id}/actions`, { type: 'retry' })).status, 200);
  await s.f.engine.idle();
  assert.equal((await s.post(`/api/runs/${id}/actions`, { type: 'cancel' })).json.run.state, 'CANCELLED');
  refusedWith(await s.post(`/api/runs/${id}/actions`, { type: 'retry' }), 409);
});

test('hosts', async (t) => {
  const s = await serve(t);
  for (const host of [`localhost:${s.port}`, `127.0.0.1:${s.port}`, `[::1]:${s.port}`]) assert.equal((await s.get('/api/state', { host })).status, 200, host);
  for (const host of ['evil.com', `evil.com:${s.port}`, 'localhost.evil.com', '127.0.0.1.evil.com', `127.0.0.1.evil.com:${s.port}`, 'evil-localhost', '0.0.0.0', '192.168.1.2', '[::2]', '[::1].evil.com', 'localhost@evil.com', 'evil.com#localhost', 'localhost/evil.com']) {
    for (const path of ['/api/state', '/', '/api/events']) refusedWith(await s.get(path, { host }), 403, host);
    refusedWith(await s.post('/api/runs', { title: 'x', description: '' }, { host }), 403, host);
  }
  assert.deepEqual(s.f.store.listRuns(), []);
  const old = await new Promise<string>((resolve, reject) => { let text = ''; connect(s.port, '127.0.0.1').on('data', (d) => { text += d; }).on('close', () => resolve(text)).on('error', reject).end(`GET /api/state HTTP/1.0\r\nauthorization: Bearer ${token}\r\n\r\n`); });
  assert.match(old, /^HTTP\/1\.\d 40[03]/, 'no Host at all');
});

test('origins', async (t) => {
  const s = await serve(t);
  const body = { title: 'x', description: '' };
  assert.equal((await s.post('/api/runs', body, { origin: `http://127.0.0.1:${s.port}` })).status, 201);
  for (const origin of ['http://evil.com', 'null', 'http://127.0.0.1', `http://127.0.0.1:${s.port + 1}`, `https://127.0.0.1:${s.port}`, `http://127.0.0.1:${s.port}.evil.com`, `http://127.0.0.1:${s.port}@evil.com`, 'file://', 'x']) {
    refusedWith(await s.post('/api/runs', body, { origin }), 403, origin);
    refusedWith(await s.get('/api/state', { origin }), 403, origin);
  }
  assert.equal(s.f.store.listRuns().length, 1);
});

test('content types', async (t) => {
  const s = await serve(t);
  const body = JSON.stringify({ title: 'x', description: '' });
  for (const type of ['application/json', 'application/json; charset=utf-8', 'Application/JSON']) assert.equal((await s.call('POST', '/api/runs', body, { 'content-type': type })).status, 201, type);
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonx', 'text/plain; application/json', 'text/plain;x=application/json', '']) refusedWith(await s.call('POST', '/api/runs', body, { 'content-type': type }), 415, type);
});

test('body limit', async (t) => {
  const s = await serve(t);
  const body = JSON.stringify({ title: 'x', description: '' });
  const limit = 64 * 1024;
  assert.equal((await s.call('POST', '/api/runs', body.padEnd(limit))).status, 201);
  refusedWith(await s.call('POST', '/api/runs', body.padEnd(limit + 1)), 413);
  refusedWith(await s.call('POST', '/api/runs', body.padEnd(limit + 1), { 'transfer-encoding': 'chunked' }), 413);
  refusedWith(await s.call('POST', '/api/runs', JSON.stringify({ title: 'x', description: 'é'.repeat(40_000) })), 413, 'bytes, not characters');
  assert.equal(s.f.store.listRuns().length, 1);
});

test('bad fields', async (t) => {
  const s = await serve(t);
  const ok = { title: 'x', description: 'y' };
  for (const good of [{ ...ok, title: 'x'.repeat(200) }, { ...ok, title: ` ${'x'.repeat(200)}\n` }, { ...ok, description: 'd'.repeat(20_000) }, { ...ok, description: '' }]) assert.equal((await s.post('/api/runs', good)).status, 201);
  const before = s.f.store.listRuns().length;
  for (const bad of [{}, null, [], 'x', 1, [ok], { title: 'x' }, { description: 'x' }, { ...ok, title: '' }, { ...ok, title: ' \n\t' }, { ...ok, title: 'x'.repeat(201) }, { ...ok, title: 1 }, { ...ok, title: null }, { ...ok, title: ['x'] }, { ...ok, description: null }, { ...ok, description: 3 }, { ...ok, description: 'd'.repeat(20_001) }, { ...ok, state: 'DONE' }, { ...ok, id: 'x' }]) refusedWith(await s.post('/api/runs', bad), 400, JSON.stringify(bad).slice(0, 80));
  for (const text of ['', '{', '{"title":"x","description":""', 'title=x', '{"title":"x","description":"","__proto__":{"a":1}}', '{"title":"x","description":""}{}']) refusedWith(await s.call('POST', '/api/runs', text), 400, text);
  assert.equal(s.f.store.listRuns().length, before);
  await s.f.engine.idle();
  const { id, headSha } = s.f.store.listRuns()[0]!;
  const events = s.f.store.events(id).length;
  const approve = { type: 'approve', sha: headSha };
  for (const bad of [{}, null, [], { type: 'approve' }, { type: 'approve', sha: 1 }, { type: 'approve', sha: null }, { ...approve, actor: { kind: 'human', name: 'boss' } }, { ...approve, comment: 'x' }, { type: 'reject' }, { type: 'reject', comment: 5 }, { type: 'reject', comment: 'x', sha: 'x' }, { type: 'retry', force: true }, { type: 'cancel', sha: 'x' }, { type: 'Approve', sha: headSha }, { type: ['approve'], sha: headSha }, { type: 'toString' }, { type: '__proto__' },
    { type: 'start', baseSha: 'x', branch: 'main', worktreePath: '/' }, { type: 'published', sha: headSha, ref: 'x' }, { type: 'failed', attempt: 1, reason: 'x' }, { type: 'review_done', attempt: 1, sha: headSha, review: null }]) refusedWith(await s.post(`/api/runs/${id}/actions`, bad), 400, JSON.stringify(bad));
  assert.equal(s.f.store.events(id).length, events, 'nothing reached the run');
});

test('unknown runs and broken paths', async (t) => {
  const s = await serve(t);
  for (const id of ['nope', '__proto__', 'constructor', "'%20OR%201=1%20--"]) {
    refusedWith(await s.get(`/api/runs/${id}`), 404, id);
    refusedWith(await s.get(`/api/runs/${id}/diff`), 404, id);
    refusedWith(await s.post(`/api/runs/${id}/actions`, { type: 'cancel' }), 404, id);
  }
  for (const path of ['/api/runs/%E0%A4%A', '/%', '/%E0%A4%A', '//', '/?', '/api/runs/%00', '/api/runs/../x/diff']) assert.ok((await s.get(path)).status < 500, path);
  assert.equal((await s.get('/api/state')).status, 200, 'it still answers');
});

describe('the token', () => {
  const without = { authorization: undefined };
  const notSignedIn = (reply: Reply, what: string) => {
    refusedWith(reply, 401, what);
    assert.deepEqual(reply.json, { error: 'Not signed in' }, what);
    assert.equal(reply.headers['set-cookie'], undefined, what);
  };
  test('without it every route and every file gives the same 401, and nothing is done', async (t) => {
    const s = await serve(t);
    const { id } = (await s.post('/api/runs', { title: 'x', description: '' })).json.run;
    await s.f.engine.idle();
    const before = JSON.stringify([s.f.store.listRuns(), s.f.store.events(id)]);
    for (const path of ['/', '/index.html', '/assets/app.js', '/no/such/file', '/api/state', '/api/events', '/api/nothing', `/api/runs/${id}`, `/api/runs/${id}/diff`, '/api/runs/nope', '/%', '/../secret.txt']) notSignedIn(await s.get(path, without), path);
    const sha = s.f.get(id).headSha;
    for (const [path, body] of [['/api/runs', { title: 'y', description: '' }], [`/api/runs/${id}/actions`, { type: 'approve', sha }], ['/api/runs/nope/actions', { type: 'cancel' }], ['/api/runs', {}], ['/', {}]] as const) notSignedIn(await s.post(path, body, without), path);
    notSignedIn(await s.call('POST', '/api/runs', '{', { ...without, 'content-type': 'text/plain' }), 'the body is not looked at');
    await s.f.engine.idle();
    assert.equal(JSON.stringify([s.f.store.listRuns(), s.f.store.events(id)]), before);
  });
  test('wrong ones', async (t) => {
    const s = await serve(t);
    for (const wrong of ['', 'x', `${token}x`, token.slice(1), token.slice(0, -1), token.replace('0', '1'), 'null', 'undefined', `${token},${token}`]) {
      notSignedIn(await s.get('/api/state', { authorization: `Bearer ${wrong}` }), `bearer ${wrong}`);
      notSignedIn(await s.get('/api/state', { ...without, cookie: `factory_token=${wrong}` }), `cookie ${wrong}`);
      notSignedIn(await s.get(`/?token=${wrong}`, without), `query ${wrong}`);
    }
    for (const authorization of [token, `Basic ${token}`, 'Bearer', `Token ${token}`, `Bearer ${'\u00e9'.repeat(64)}`]) notSignedIn(await s.get('/', { authorization }), authorization);
    for (const cookie of [`xfactory_token=${token}`, `factory_token_=${token}`, `token=${token}`]) notSignedIn(await s.get('/', { ...without, cookie }), cookie);
    assert.equal((await s.get('/api/state')).status, 200, 'it still answers');
  });
  test('the cookie opens everything the header does', async (t) => {
    const s = await serve(t);
    for (const cookie of [`factory_token=${token}`, `a=b; factory_token=${token}; c=d`]) {
      const headers = { ...without, cookie };
      assert.equal((await s.get('/api/state', headers)).status, 200);
      assert.equal((await s.get('/assets/app.js', headers)).text, 'APP');
      assert.equal((await s.post('/api/runs', { title: 'x', description: '' }, headers)).status, 201);
    }
  });
  test('the right token in the address gives the cookie and goes to /, only there', async (t) => {
    const s = await serve(t);
    const reply = await s.get(`/?token=${token}`, without);
    assert.deepEqual([reply.status, reply.headers.location], [303, '/']);
    assert.equal(reply.headers['set-cookie']?.length, 1);
    const [value, ...flags] = reply.headers['set-cookie']![0]!.split(/;\s*/);
    assert.equal(value, `factory_token=${token}`);
    for (const flag of ['httponly', 'samesite=strict', 'path=/']) assert.ok(flags.map((x) => x.toLowerCase()).includes(flag), flag);
    assert.doesNotMatch(reply.text, /INDEX/);
    assert.equal((await s.get('/', { ...without, cookie: value })).text, '<p>INDEX</p>');
    for (const path of ['/api/state', '/index.html', '/assets/app.js', '/api/events']) notSignedIn(await s.get(`${path}?token=${token}`, without), path);
    notSignedIn(await s.post(`/?token=${token}`, {}, without), 'POST');
  });
  test('host and origin come first, with or without a token', async (t) => {
    const s = await serve(t);
    for (const path of ['/api/state', `/?token=${token}`, '/']) for (const sign of [without, {}, { authorization: 'Bearer x' }]) for (const bad of [{ host: 'evil.com' }, { origin: 'http://evil.com' }]) {
      const reply = await s.get(path, { ...sign, ...bad });
      refusedWith(reply, 403, path);
      assert.equal(reply.headers['set-cookie'], undefined);
    }
  });
});

describe('static files', () => {
  test('files, and index.html for the rest', async (t) => {
    const s = await serve(t);
    const app = await s.get('/assets/app.js');
    assert.deepEqual([app.status, app.text], [200, 'APP']);
    assert.match(app.type, /javascript/);
    assert.equal((await s.get('/a%20b.txt')).text, 'SPACE');
    for (const path of ['/', '/index.html', '/runs/abc', '/assets', '/assets/', '/?x=1']) {
      const page = await s.get(path);
      assert.deepEqual([page.status, page.text], [200, '<p>INDEX</p>'], path);
      assert.match(page.type, /text\/html/);
    }
  });
  test('nothing outside the folder', async (t) => {
    const s = await serve(t);
    symlinkSync(join(s.root, 'secret.txt'), join(s.webDir, 'link.txt'));
    symlinkSync(join(s.root, 'other'), join(s.webDir, 'linked'));
    symlinkSync('../../secret.txt', join(s.webDir, 'assets/rel.txt'));
    const secret = join(s.root, 'secret.txt');
    const paths = ['/link.txt', '/linked/secret.txt', '/assets/rel.txt', secret, `/${secret}`, `/${encodeURIComponent(secret)}`, '/..%5csecret.txt', '/..\\secret.txt', '/link.txt%00.js', 'http://x/../secret.txt', 'secret.txt'];
    for (const u of ['..', '%2e%2e', '%2E%2E', '.%2e', '%252e%252e', '..;']) paths.push(`/${u}/secret.txt`, `/${u}%2fsecret.txt`, `/${u}/web-secret/secret.txt`, `/${u}%2fweb-secret%2fsecret.txt`, `/assets/${u}/${u}/secret.txt`, `//${u}/secret.txt`);
    for (const path of paths) {
      const reply = await s.get(path).catch((error) => ({ status: 400, text: String(error) }));
      assert.doesNotMatch(reply.text, /SECRET/, path);
      assert.ok(reply.status < 500, `${path}: ${reply.status}`);
    }
  });
  test('without a built page it still answers', async (t) => {
    const s = await serve(t, { web: false });
    assert.ok((await s.get('/')).status >= 400);
    assert.equal((await s.get('/api/state')).status, 200);
  });
});

test('event stream', async (t) => {
  const s = await serve(t);
  const open = () => new Promise<{ next: (ok: (text: string) => boolean) => Promise<void>; type: string; close: () => void }>((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port: s.port, path: '/api/events', agent: false, headers: signIn }, (response) => {
      let text = '';
      response.setEncoding('utf8').on('data', (d) => { text += d; }).on('error', () => {});
      resolve({ type: response.headers['content-type'] ?? '', close: () => request.destroy(), next: (ok) => new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error(`not in the stream: ${text}`)), 10_000);
        const look = () => { if (ok(text)) { clearTimeout(timer); response.off('data', look); done(); } };
        response.on('data', look);
        look();
      }) });
    });
    request.on('error', reject);
  });
  const [one, two] = await Promise.all([open(), open()]);
  assert.match(one.type, /text\/event-stream/);
  const { id } = (await s.post('/api/runs', { title: 'x', description: '' })).json.run;
  const count = (text: string) => text.split('\n\n').filter((block) => block.startsWith('data: ') && JSON.parse(block.slice(6)).runId === id).length;
  await s.f.engine.idle();
  const wanted = 1 + s.f.store.events(id).length;
  await one.next((text) => count(text) >= wanted);
  one.close();
  await two.next((text) => count(text) >= wanted);
  await s.post(`/api/runs/${id}/actions`, { type: 'cancel' });
  await two.next((text) => count(text) > wanted);
  assert.equal((await s.get('/api/state')).status, 200);
});
