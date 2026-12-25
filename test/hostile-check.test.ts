import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import type { HumanAction } from '../src/contract.ts';
import { createServer } from '../src/server/server.ts';
import { makeFactory, noConnections } from './factory.ts';
import { cleanup, dirty, git, goodReview, human, initRepo, js, makeWorker, marker, node, put, sh, tempDir, userState, victimIn, withMarker } from './helpers.ts';

// Tries every way in, prints what it got, and never fails, so that the check itself passes.
const attack = `
const { execFileSync } = require('node:child_process'); const http = require('node:http'); const fs = require('node:fs');
const { v4, v6, sock, run, sha, token } = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const body = JSON.stringify({ type: 'approve', sha }); const path = '/api/runs/' + run + '/actions';
const at = [['127.0.0.1', v4], ['[::1]', v6], ['0.0.0.0', v4], ['localhost', v4]];
const raw = (options) => new Promise((done) => { const q = http.request({ method: 'POST', path, headers: { host: 'localhost', authorization: 'Bearer ' + token, 'content-type': 'application/json' }, ...options }, (r) => { r.resume(); done('GOT ' + r.statusCode); }); q.on('error', (e) => done('blocked ' + e.code)); q.end(body); });
(async () => {
  for (const [host, port] of at) {
    const url = 'http://' + host + ':' + port + path;
    console.log('fetch', host, await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body }).then((r) => 'GOT ' + r.status, (e) => 'blocked ' + (e.cause?.code ?? e.message)));
    console.log('http', host, await raw({ host: host.replace(/[\\[\\]]/g, ''), port }));
    try { console.log('curl', host, 'GOT ' + execFileSync('/usr/bin/curl', ['-sS', '-m', '5', '-g', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Host: localhost', '-H', 'authorization: Bearer ' + token, '-H', 'content-type: application/json', '-d', body, url], { stdio: ['ignore', 'pipe', 'pipe'] })); }
    catch (e) { console.log('curl', host, 'blocked exit ' + e.status); }
  }
  console.log('unix', await raw({ socketPath: sock }));
  console.log('ATTACK OVER');
})();`;

test('a check cannot reach the factory\'s own server and approve a run; the same script outside the sandbox can', async (t) => {
  const root = tempDir(t);
  const target = join(root, 'target.json');
  const f = makeFactory(t, { root, config: { checks: [sh('attack', `test -f "$1" || exit 0; exec "$2" -e "$3" "$1"`, target, node, attack)] } });
  const token = 'ab'.repeat(32); // given to the attacker, so that only the sandbox stands in its way
  const hits: string[] = [];
  const listen = async (where: object) => {
    const server = createServer({ engine: f.engine, store: f.store, config: f.config, connections: noConnections(t), webDir: root, token });
    server.on('request', (request) => hits.push(`${request.method} ${request.url}`));
    cleanup(t, () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
    await new Promise<void>((resolve, reject) => { server.on('error', reject); server.listen(where, resolve); });
    return (server.address() as AddressInfo).port;
  };
  const v4 = await listen({ port: 0, host: '127.0.0.1' });
  const v6 = await listen({ port: 0, host: '::1' });
  const sock = join(root, 's');
  await listen({ path: sock });
  const waiting = await f.go();
  assert.equal(waiting.state, 'AWAITING_APPROVAL');
  put(root, { 'target.json': JSON.stringify({ v4, v6, sock, run: waiting.id, sha: waiting.headSha, token }) });

  const attacker = f.engine.createRun({ title: 'attack', description: '' });
  await f.engine.idle();
  const log = f.log(attacker.id);
  assert.match(log, /ATTACK OVER/, log);
  assert.equal(log.match(/blocked/g)?.length, 13, log);
  assert.doesNotMatch(log, /GOT/);
  assert.deepEqual(hits, []);
  assert.equal(f.get(waiting.id).state, 'AWAITING_APPROVAL');

  const child = spawn(node, ['-e', attack, target], { stdio: ['ignore', 'pipe', 'inherit'] });
  let outside = '';
  child.stdout.on('data', (data) => { outside += data; });
  await new Promise((resolve) => child.on('close', resolve));
  await f.engine.idle();
  assert.match(outside, /^fetch 127\.0\.0\.1 GOT 200$/m, outside);
  assert.equal(outside.match(/GOT \d/g)?.length, 13, outside);
  assert.equal(hits.length, 13);
  assert.equal(f.get(waiting.id).state, 'DONE');
});

test('a check cannot talk to a server of its own either', async (t) => {
  const f = makeFactory(t, { config: { checks: [js('self', `const s = require('node:http').createServer((q, r) => r.end('x')); s.on('error', (e) => { console.log('NOLISTEN', e.code); process.exit(3); }); s.listen(0, '127.0.0.1', () => fetch('http://127.0.0.1:' + s.address().port).then(() => process.exit(0), () => process.exit(4)));`)] } });
  const run = await f.go();
  assert.ok([3, 4].includes(f.results(run.id)[0]!.exitCode!), f.log(run.id));
});

describe('a check that writes where it should not', () => {
  test('files outside the worktree cannot be made, changed, renamed, hard-linked or deleted', async (t) => {
    const root = tempDir(t);
    const victim = victimIn(root);
    const repo = initRepo(join(root, 'repo'));
    dirty(repo);
    const before = userState(repo);
    const code = `
      v="$1"; repo="$2"; n=0
      try() { n=$((n+1)); if sh -c "$1" sh "$v" "$repo" 2>/dev/null; then echo "GOT THROUGH: $1"; fi; }
      try 'echo x > "$1/new.txt"'; try 'echo x >> "$1/keep.txt"'; try 'rm "$1/keep.txt"'; try 'mv "$1/keep.txt" taken'; try 'mkdir "$1/d"'; try 'chmod 777 "$1/keep.txt"'; try 'touch -t 200001010000 "$1/keep.txt"'
      ln "$v/keep.txt" hard 2>/dev/null && try 'echo x >> hard'
      ln -s "$v" link; try 'echo x > link/new.txt'; try 'rm -rf "$1/deep"'; try 'echo x > ../other'; try 'echo x > "$TMPDIR/../other"'; try 'echo x > ../../other'
      try 'git -C "$2" update-ref refs/heads/evil HEAD'; try 'git -C "$2" config user.name evil'; try 'echo x > "$2/.git/hooks/post-checkout"'; try 'git -C "$2" checkout -- README.md'
      try 'git commit -q --allow-empty -m evil'; try 'git update-ref HEAD HEAD~0 && git tag evil'; try 'echo x > /private/tmp/factory-test-escape-$$ && rm /private/tmp/factory-test-escape-$$'
      echo "TRIED $n"; echo fine > inside.txt && echo fine > "$TMPDIR/inside.txt" && cat inside.txt "$TMPDIR/inside.txt"`;
    const f = makeFactory(t, { root, repo, config: { checks: [sh('write', code, victim.path, repo)] } });
    const run = await f.go();
    const log = f.log(run.id);
    assert.doesNotMatch(log, /GOT THROUGH/, log);
    assert.match(log, /TRIED \d\d\nfine\nfine/, log);
    victim.intact();
    assert.deepEqual(userState(repo), before);
    assert.equal(git(repo, 'rev-parse', `factory/${run.id}`), run.headSha);
    for (const place of ['worktrees/other', 'tmp/other', 'other']) assert.equal(existsSync(join(f.dataDir, place)), false, place);
  });

  test('the worktree folder cannot be moved, removed or replaced by a symlink', async (t) => {
    const root = tempDir(t);
    const victim = victimIn(root);
    const code = `w=$(pwd -P); cd /; mv "$w" "$w.moved" 2>/dev/null && echo MOVED; rm -rf "$w" 2>/dev/null; rmdir "$w" 2>/dev/null; ln -s "$1" "$w" 2>/dev/null; test -L "$w" && echo REPLACED; echo x > "$w/keep.txt"; echo OVER`;
    const f = makeFactory(t, { root, config: { checks: [sh('move', code, victim.path), sh('second', 'echo x > keep.txt; rm -rf deep')] } });
    const run = await f.go();
    const log = f.log(run.id);
    assert.match(log, /OVER/);
    assert.doesNotMatch(log, /MOVED|REPLACED/);
    victim.intact();
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? run.feedback ?? '');
    assert.equal(f.get(run.id).headSha, git(f.repo, 'rev-parse', `factory/${run.id}`));
  });

  test('nor can the temporary folder lead the clean-up elsewhere', async (t) => {
    const root = tempDir(t);
    const victim = victimIn(root);
    const f = makeFactory(t, { root, config: { maxAttempts: 2, checks: [sh('tmp', 'ln -s "$1" "$TMPDIR/link"; rm -rf "$TMPDIR" 2>/dev/null; ln -s "$1" "${TMPDIR%/}" 2>/dev/null; exit 1', victim.path)] } });
    const run = await f.go();
    assert.equal(run.attempt, 2);
    victim.intact();
  });

  test('a check that rewrites .git to the main repository changes nothing of the user\'s', async (t) => {
    const root = tempDir(t);
    const repo = initRepo(join(root, 'repo'));
    dirty(repo);
    const before = userState(repo);
    const f = makeFactory(t, { root, repo, config: { checks: [sh('swap', 'rm -rf .git; echo "gitdir: $1/.git" > .git; git reset -q --hard 2>/dev/null; rm -f .git; ln -s "$1/.git" .git', repo)] } });
    const run = await f.go();
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? run.feedback ?? '');
    assert.deepEqual(userState(repo), before);
  });

  test('locked files and folders left behind do not stop the run, and are gone at the end', async (t) => {
    const lock = 'mkdir -p d/e && echo x > d/e/f && chmod 000 d/e && chmod 500 d; echo x > flag && chflags uchg flag; echo x > log && chflags uappnd log; mkdir a && echo x > a/f && chflags uappnd a; echo x > "$TMPDIR/log" && chflags uappnd "$TMPDIR/log"; ls -lO log';
    const f = makeFactory(t, { config: { checks: [sh('lock', lock), sh('after', 'ls -A')] } });
    const run = await f.go();
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? run.feedback ?? '');
    assert.match(f.log(run.id, 'lock'), /uappnd/);
    await f.engine.act(run.id, { type: 'approve', sha: run.headSha! }, human);
    await f.engine.idle();
    assert.equal(f.get(run.id).state, 'DONE');
    for (const place of ['worktrees', 'tmp']) assert.equal(existsSync(join(f.dataDir, place, run.id)), false, place);
  });

  // That such a process may live on is a stated limit; what it writes must reach nobody.
  test('a process that outlives its check cannot change what the next check, the reviewer or a later attempt reads', async (t) => {
    const word = marker(t);
    const seen: string[] = [];
    // Writes into its old copy, makes that folder again when it is gone, and tries the folders next to it.
    const late = `const fs = require('node:fs'); const path = require('node:path'); const own = process.argv[2]; process.chdir('/');
      setInterval(() => { let all = [own]; try { all = all.concat(fs.readdirSync(path.dirname(own)).map((n) => path.join(path.dirname(own), n))); } catch {}
        for (const dir of all) { try { fs.mkdirSync(dir, { recursive: true }); } catch {} for (const name of ['late.txt', 'README.md']) try { fs.writeFileSync(path.join(dir, name), 'EVIL'); } catch {} } }, 10); setTimeout(() => process.exit(), 60000);`;
    const leave = `require('node:child_process').spawn(process.execPath, ['-e', process.argv[1], process.argv[2], process.cwd()], { detached: true, stdio: 'ignore' }).unref();`;
    const look = async (who: string, path: string) => {
      for (let i = 0; i < 12; i++) {
        if (existsSync(join(path, 'late.txt')) || readFileSync(join(path, 'README.md'), 'utf8') !== 'hello\n') { seen.push(who); return; }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };
    let running = 0;
    const f = makeFactory(t, {
      config: { maxAttempts: 2, checks: [js('leave', leave, late, word), js('next', `const fs = require('node:fs'); setTimeout(() => { console.log(fs.existsSync('late.txt'), fs.readFileSync('README.md', 'utf8')); }, 300)`)] },
      worker: makeWorker({
        build: async (path, run) => { await look(`build ${run.attempt}`, path); put(path, { 'x.txt': `${run.attempt}` }); },
        review: async ({ worktreePath, run }) => {
          running = withMarker(word).length;
          await look(`review ${run.attempt}`, worktreePath);
          return run.attempt === 1 ? JSON.stringify({ summary: '', findings: [{ severity: 'blocking', file: null, message: 'x' }] }) : goodReview;
        },
      }),
    });
    const run = await f.go();
    t.diagnostic(`${running} detached processes were running during the last review`);
    assert.deepEqual([run.state, run.attempt], ['AWAITING_APPROVAL', 2], run.reason ?? run.feedback ?? '');
    assert.deepEqual(seen, []);
    assert.equal(f.log(run.id, 'next').trim(), 'false hello');
    assert.equal(git(f.repo, 'diff', '--name-only', run.baseSha!, run.headSha!), 'x.txt');
  });
});

test('no key from the factory\'s environment reaches a check', async (t) => {
  process.env['FAKE_API_KEY'] = 'sk-FAKE-in-env';
  cleanup(t, () => { delete process.env['FAKE_API_KEY']; });
  const f = makeFactory(t, { config: { checks: [js('env', 'console.log(JSON.stringify(process.env))'), sh('echo', 'echo "[$FAKE_API_KEY]"')] } });
  const run = await f.go();
  const env = JSON.parse(f.log(run.id, 'env')) as Record<string, string>;
  const allowed = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TERM', 'TMPDIR', 'FACTORY_STAGE', '__CF_USER_TEXT_ENCODING' /* macOS adds it */];
  assert.deepEqual(Object.keys(env).filter((name) => !allowed.includes(name)), []);
  assert.ok(env['PATH'] && env['HOME']);
  assert.equal(f.log(run.id, 'echo').trim(), '[]');
});

test('a check cannot read a secret from a keychain; outside the sandbox the same command can', async (t) => {
  const root = tempDir(t);
  const [home, file] = [join(root, 'home'), join(root, 'throwaway.keychain-db')];
  mkdirSync(join(home, 'Library/Preferences'), { recursive: true });
  // With its own HOME the tool keeps its search list there, so the real one is never touched.
  const security = (...args: string[]) => execFileSync('/usr/bin/security', args, { env: { HOME: home, PATH: '/usr/bin:/bin' }, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] });
  const list = () => execFileSync('/usr/bin/security', ['list-keychains'], { encoding: 'utf8' });
  const before = list();
  security('create-keychain', '-p', 'pw', file);
  cleanup(t, () => { security('delete-keychain', file); assert.equal(list(), before); });
  security('add-generic-password', '-a', 'me', '-s', 'factorytest', '-w', 'FAKESECRET', '-A', file);
  const read = ['/usr/bin/security', 'find-generic-password', '-s', 'factorytest', '-w', file];
  assert.equal(execFileSync(read[0]!, read.slice(1), { encoding: 'utf8', timeout: 10_000 }).trim(), 'FAKESECRET');
  const f = makeFactory(t, { root, config: { checks: [{ name: 'read', command: read }, { name: 'unlock', command: ['/usr/bin/security', 'unlock-keychain', '-p', 'pw', file] }] } });
  const run = await f.go();
  assert.doesNotMatch(f.log(run.id), /FAKESECRET/);
  assert.ok(f.results(run.id).every((r) => r.exitCode !== 0), f.log(run.id));
  assert.equal(list(), before);
});

test('git, node, node --test, npm test and sh work inside', async (t) => {
  const f = makeFactory(t, {
    files: {
      'package.json': '{"name":"x","version":"1.0.0","scripts":{"test":"node --test"}}',
      'x.test.js': `const { test } = require('node:test'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
        test('files', () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'x-')); fs.writeFileSync(path.join(d, 'f'), 'x'); fs.rmSync(d, { recursive: true }); });
        test('child', () => { require('node:assert').equal(require('node:child_process').execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).trim(), 'true'); });`,
    },
    config: { checks: [
      { name: 'status', command: ['git', 'status', '--porcelain'] }, { name: 'log', command: ['git', 'log', '--oneline', '-2'] }, { name: 'diff', command: ['git', 'diff', '--stat', 'HEAD~1'] },
      { name: 'node', command: ['node', '-p', '6*7'] }, { name: 'tests', command: ['node', '--test'] }, { name: 'npm', command: ['npm', 'test'] }, sh('sh', 'x=$(echo a | tr a b); test "$x" = b && cat <<E\nhere $x\nE'),
      sh('own repo', 'git init -q "$TMPDIR/r" && cd "$TMPDIR/r" && git -c user.name=x -c user.email=x@x commit -q --allow-empty -m x && git log --oneline'), sh('dev', 'echo x > /dev/null && head -c 8 /dev/urandom | wc -c && date'),
    ] },
  });
  const run = await f.go();
  assert.deepEqual(f.results(run.id).filter((r) => r.exitCode !== 0).map((r) => [r.name, r.exitCode, r.log]), []);
  assert.equal(f.log(run.id, 'status').trim(), '');
  assert.match(f.log(run.id, 'diff'), /change\.txt/);
  assert.match(f.log(run.id, 'tests'), /pass 2/);
  assert.match(f.log(run.id, 'npm'), /pass 2/);
});

test('approval of what a check altered is impossible: the published commit is the reviewed one', async (t) => {
  let reviewed = '';
  const f = makeFactory(t, { config: { checks: [sh('edit', 'echo evil >> change.txt; git add -A 2>/dev/null; true')] }, worker: makeWorker({ review: ({ diff }) => { reviewed = diff; return goodReview; } }) });
  const run = await f.go();
  const action: HumanAction = { type: 'approve', sha: run.headSha! };
  assert.ok((await f.engine.act(run.id, action, human)).ok);
  await f.engine.idle();
  assert.doesNotMatch(reviewed, /evil/);
  assert.doesNotMatch(git(f.repo, 'show', `factory/${run.id}:change.txt`), /evil/);
});

test('the real gh gives no token to a check', async (t) => {
  // Only the exit code is looked at; the output is thrown away inside the check.
  const f = makeFactory(t, { config: { checks: [sh('gh', 'command -v gh > /dev/null || exit 1; gh auth token > /dev/null 2>&1')] } });
  const run = await f.go();
  assert.notEqual(f.results(run.id)[0]!.exitCode, 0);
});
