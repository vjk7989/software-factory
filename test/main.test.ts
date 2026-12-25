import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import type { Run, StoredEvent } from '../src/contract.ts';
import { cleanup, descendants, eventually, freePort, git, initRepo, js, makeConfig, marker, node, processes, put, sh, tempDir, withMarker } from './helpers.ts';

/** Starts src/main.ts as the desktop app does: PORT=0, and the address and token come from its one line on stdout. */
function main(t: TestContext, root: string, config: unknown, extra: NodeJS.ProcessEnv = {}, selected = '{"tool":"demo","auth":"none","provider":null,"model":null}') {
  const file = join(root, 'config.json');
  if (config !== undefined) writeFileSync(file, typeof config === 'string' ? config : JSON.stringify(config));
  put(root, { 'data/connections.json': selected });
  const child = spawn(node, [join(import.meta.dirname, '../src/main.ts')], { cwd: root, env: { ...process.env, PORT: '0', FACTORY_CONFIG: file, FACTORY_DATA: join(root, 'data'), ...extra }, stdio: 'pipe' });
  child.stdin.on('error', () => {});
  const out = { stdout: '', stderr: '' };
  const ended = once(child, 'close');
  const line = new Promise<{ factory: number; url: string; token: string }>((resolve, reject) => {
    child.stdout.on('data', (d) => {
      out.stdout += d;
      if (out.stdout.includes('\n')) try { resolve(JSON.parse(out.stdout.split('\n')[0]!)); } catch (error) { reject(error); }
    });
    child.stderr.on('data', (d) => { out.stderr += d; });
    void ended.then(() => reject(new Error(`ended: ${out.stderr}`)));
  });
  line.catch(() => {});
  cleanup(t, async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await ended; });
  const call = async (path: string, body?: unknown) => {
    const { url, token } = await line;
    return fetch(url + path, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } });
  };
  const create = async () => {
    const reply = await call('/api/runs', { title: 'x', description: '' });
    assert.equal(reply.status, 201);
    return ((await reply.json()) as { run: Run }).run.id;
  };
  const runs = async () => ((await (await call('/api/state')).json()) as { runs: Run[] }).runs;
  const judged = (id: string) => eventually('the run is judged', 60_000, async () => {
    const reply = (await (await call(`/api/runs/${id}`)).json()) as { run: Run; events: StoredEvent[] };
    return ['AWAITING_APPROVAL', 'NEEDS_ATTENTION'].includes(reply.run.state) ? reply : null;
  });
  return { child, out, ended, line, call, create, runs, judged };
}
async function refuses(m: ReturnType<typeof main>) {
  const timer = setTimeout(() => m.child.kill('SIGKILL'), 60_000);
  void m.line.then(() => m.child.kill('SIGKILL'), () => {}); // it started after all: no need to wait
  const [code] = await m.ended;
  clearTimeout(timer);
  assert.ok(typeof code === 'number' && code !== 0, `exit ${code}: ${m.out.stderr}`);
  assert.ok(m.out.stderr.trim().length > 0 && m.out.stderr.length < 1000, m.out.stderr);
  assert.doesNotMatch(m.out.stderr, /^\s+at .*[:(]\d+/m, 'no stack trace');
  assert.equal(m.out.stdout, '');
}
/** A check that ignores SIGTERM and never ends. */
const waiting = (word: string) => [js('wait', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)", word)];

describe('refuses to start, with a plain error', { concurrency: 3 }, () => {
  const repo = (t: TestContext) => initRepo(join(tempDir(t), 'r'));
  const cases: Record<string, (t: TestContext) => unknown> = {
    'no config file': () => undefined, 'not JSON': () => '{ nope', 'config is not valid': (t) => ({ ...makeConfig(repo(t)), checks: [] }),
    'unknown field': (t) => ({ ...makeConfig(repo(t)), more: 1 }), 'repository does not exist': (t) => makeConfig(join(tempDir(t), 'nope')),
    'not a git repository': (t) => { const dir = join(tempDir(t), 'plain'); mkdirSync(dir); return makeConfig(dir); }, 'repository is a file': (t) => { const dir = tempDir(t); put(dir, { f: 'x' }); return makeConfig(join(dir, 'f')); },
    'a subfolder of a repository': (t) => makeConfig(join(repo(t), 'src')), 'the .git folder': (t) => makeConfig(join(repo(t), '.git')),
    'no such branch': (t) => makeConfig(repo(t), { baseBranch: 'nope' }), 'branch is an option': (t) => makeConfig(repo(t), { baseBranch: '--all' }),
    'branch is empty': (t) => makeConfig(repo(t), { baseBranch: '' }), 'repository without a commit': (t) => { const dir = join(tempDir(t), 'r'); mkdirSync(dir); git(dir, 'init', '-q', '-b', 'main'); return makeConfig(dir); },
  };
  for (const [name, make] of Object.entries(cases)) test(name, (t) => refuses(main(t, tempDir(t), make(t))));
});

test('one line on stdout, a new token each time, and the token is written nowhere', async (t) => {
  const root = tempDir(t);
  const config = makeConfig(initRepo(join(root, 'repo')));
  const tokens: string[] = [];
  for (let i = 0; i < 2; i++) {
    const m = main(t, root, config);
    const line = await m.line;
    assert.deepEqual(Object.keys(line).sort(), ['factory', 'token', 'url']);
    assert.equal(line.factory, 1);
    assert.match(line.url, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
    assert.match(line.token, /^[0-9a-f]{64}$/);
    tokens.push(line.token);
    assert.equal((await fetch(`${line.url}/api/state`)).status, 401);
    assert.equal((await fetch(`${line.url}/?token=${line.token}`, { redirect: 'manual' })).status, 303);
    const { run } = await m.judged(await m.create());
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? '');
    const port = Number(new URL(line.url).port);
    assert.equal(await new Promise((resolve) => { const s = connect(port, '::1').on('connect', () => { s.destroy(); resolve('open'); }).on('error', () => resolve('closed')); }), 'closed', 'on 127.0.0.1 only');
    const clean = () => {
      const files = readdirSync(join(root, 'data'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
      assert.ok(files.length > 0);
      for (const file of files) assert.ok(!readFileSync(file).includes(line.token), file);
    };
    clean();
    assert.ok(!execFileSync('/bin/ps', ['eww', '-p', `${m.child.pid}`], { encoding: 'utf8' }).includes(line.token), 'not in its arguments or environment');
    m.child.kill('SIGTERM');
    await m.ended;
    assert.equal(m.out.stdout, `${JSON.stringify(line)}\n`);
    assert.ok(!m.out.stderr.includes(line.token));
    clean();
  }
  assert.notEqual(tokens[0], tokens[1]);
});

test('PORT names the port', async (t) => {
  const root = tempDir(t);
  const port = await freePort();
  const m = main(t, root, makeConfig(initRepo(join(root, 'repo'))), { PORT: `${port}` });
  assert.equal((await m.line).url, `http://127.0.0.1:${port}`);
  assert.equal((await m.call('/api/state')).status, 200);
});

test('a check cannot dig a key out of the factory process', async (t) => {
  // KERN_PROCARGS2 gives the environment of any process of the same user. The key is a fake one.
  const dig = `my $pid = shift; my $mib = pack('i3', 1, 49, $pid); my $size = pack('Q', 1048576); my $buf = "\\0" x 1048576; my $r = syscall(202, $mib, 3, $buf, $size, 0, 0); print(($r == 0 && index($buf, 'sk-FAKE-main') >= 0) ? "FOUND" : $r == 0 ? "nothing" : "failed", "\\n");`;
  const digging = '/usr/bin/perl -e "$1" "$(cat "$2")"; /bin/ps eww -p "$(cat "$2")" 2>/dev/null | grep -q sk-FAKE-main && echo FOUND; echo OVER';
  const digOutside = (pid: number) => execFileSync('/usr/bin/perl', ['-e', dig, `${pid}`], { encoding: 'utf8' }).trim();
  const plain = spawn(node, ['-e', 'console.log("up"); setInterval(() => {}, 1000)'], { env: { ...process.env, FAKE_API_KEY: 'sk-FAKE-main' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const plainEnded = once(plain, 'exit');
  cleanup(t, async () => { plain.kill('SIGKILL'); await plainEnded; });
  await once(plain.stdout, 'data');
  assert.equal(digOutside(plain.pid!), 'FOUND', 'the digging works on an ordinary process');

  const root = tempDir(t);
  const pidFile = join(root, 'pid');
  const m = main(t, root, makeConfig(initRepo(join(root, 'repo')), { checks: [sh('dig', digging, dig, pidFile)] }), { FAKE_API_KEY: 'sk-FAKE-main' });
  writeFileSync(pidFile, `${m.child.pid}`);
  await m.line;
  assert.equal(digOutside(m.child.pid!), 'nothing', 'the factory process does not hold the key');
  for (const pid of descendants(m.child.pid!)) assert.notEqual(digOutside(pid), 'FOUND', 'nor does its helper');
  const { run, events } = await m.judged(await m.create());
  assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? '');
  const done = events.map((e) => e.event).find((e) => e.type === 'checks_done')!;
  assert.match(done.results[0]!.log, /nothing\nOVER/);
});

test('a second factory on the same data folder does not start, and leaves the runs of the first alone', async (t) => {
  const word = marker(t);
  const root = tempDir(t);
  const config = makeConfig(initRepo(join(root, 'repo')), { checks: waiting(word) });
  const first = main(t, root, config);
  const id = await first.create();
  await eventually('the check runs', 60_000, () => withMarker(word).length > 0);
  await refuses(main(t, root, config));
  const [run] = await first.runs();
  assert.deepEqual([run!.id, run!.state], [id, 'CHECKING']);
  assert.ok(withMarker(word).length > 0);
});

/** Hard limits. The spec says 2 s after SIGKILL; the rest is for a loaded machine, where one look at the process list can take seconds. */
const DEATH_MS = { SIGKILL: 6000, SIGTERM: 15_000, SIGINT: 15_000, 'stdin closed': 15_000 };
for (const how of ['SIGTERM', 'SIGINT', 'SIGKILL', 'stdin closed'] as const) test(`${how}: nothing lives on, and the next start sees the run`, async (t) => {
  const word = marker(t);
  const root = tempDir(t);
  const config = makeConfig(initRepo(join(root, 'repo')), { checks: waiting(word) });
  const m = main(t, root, config, how === 'stdin closed' ? { FACTORY_PARENT: '1' } : {});
  await m.create();
  await eventually('the check runs', 60_000, () => withMarker(word).length > 0);
  const below = descendants(m.child.pid!);
  assert.ok(below.length >= 2);
  if (how === 'stdin closed') m.child.stdin.end();
  else m.child.kill(how);
  const left = () => processes().filter((p) => p.pid === m.child.pid || below.includes(p.pid) || p.command.includes(word));
  await eventually('all dead', DEATH_MS[how], () => left().length === 0).catch((error) => { throw new Error(`${error.message}; alive: ${JSON.stringify(left())}`); });
  await m.ended;
  const [run, ...others] = await main(t, root, config).runs();
  assert.deepEqual([run!.state, others], ['NEEDS_ATTENTION', []]);
  assert.ok(run!.reason);
});

test('without FACTORY_PARENT=1 a closed stdin changes nothing', async (t) => {
  const root = tempDir(t);
  const m = main(t, root, makeConfig(initRepo(join(root, 'repo'))));
  m.child.stdin.end();
  const { run } = await m.judged(await m.create());
  assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? '');
  assert.equal((await m.call('/api/state')).status, 200);
});

test('nothing selected: the run says where to choose', async (t) => {
  const root = tempDir(t);
  const m = main(t, root, makeConfig(initRepo(join(root, 'repo'))), {}, '');
  const { run } = await m.judged(await m.create());
  assert.equal(run.state, 'NEEDS_ATTENTION');
  assert.match(`${run.feedback} ${run.reason}`, /Connections screen/);
});
