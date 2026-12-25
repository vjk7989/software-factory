import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, renameSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { TestContext } from 'node:test';
import { sandboxed } from '../src/engine/sandbox.ts';
import { cleanup, node, put, tempDir } from './helpers.ts';

const module = pathToFileURL(join(import.meta.dirname, '../src/engine/sandbox.ts')).href;
const FAKE = 'FAKE-SIGN-IN';
const places = ['.ssh/id_test', '.gnupg/key', '.aws/credentials', '.azure/token.json', '.kube/config', '.docker/config.json', '.netrc', '.git-credentials', '.npmrc', '.config/gh/hosts.yml', '.config/gcloud/credentials.db', '.config/git/credentials', '.claude/x.json', '.claude.json', '.codex/auth.json', '.pi/auth.json', '.local/share/opencode/auth.json', 'Library/Keychains/x.keychain-db'];

/** Runs sh inside the sandbox of a factory whose home folder is a temporary one with fake sign-ins. */
function atHome(t: TestContext, moved: (root: string) => Record<string, string> = () => ({})) {
  const root = tempDir(t);
  const [home, work] = [join(root, 'home'), join(root, 'work')];
  mkdirSync(work, { recursive: true });
  put(home, { ...Object.fromEntries(places.map((p) => [p, `; ${FAKE}\n`])), 'notes.txt': 'plain\n', '.gitconfig': '[user]\n\tname = Home User\n', '.config/other/x': 'plain\n', '.sshx': 'plain\n' });
  const env = { HOME: home, PATH: process.env['PATH'], TMPDIR: work, ...moved(realpathSync(root)) };
  const inside = (code: string, ...args: string[]) => {
    const command = JSON.parse(execFileSync(node, ['--input-type=module', '-e', `import { sandboxed } from ${JSON.stringify(module)}; console.log(JSON.stringify(sandboxed(${JSON.stringify(['/bin/sh', '-c', code, 'sh', ...args])}, { writable: [${JSON.stringify(work)}] })));`], { env, encoding: 'utf8' })) as string[];
    return spawnSync(command[0]!, command.slice(1), { cwd: work, env, encoding: 'utf8', timeout: 60_000 });
  };
  return { home, work, inside };
}

describe('sign-ins in the home folder', () => {
  for (const place of places) test(`~/${place} cannot be read`, (t) => {
    const { home, inside } = atHome(t);
    assert.match(execFileSync('/bin/cat', [join(home, place)], { encoding: 'utf8' }), /FAKE/);
    const got = inside('cat "$HOME/$1"; cat "$2/$1"; cp "$HOME/$1" stolen && cat stolen; echo TRIED', place, realpathSync(home));
    assert.match(got.stdout, /TRIED/, got.stderr);
    assert.doesNotMatch(got.stdout, /FAKE/);
  });

  test('other names for the same file do not help: symlink, hard link, other letter case, ..', (t) => {
    const { inside } = atHome(t);
    const got = inside('ln -s "$HOME/.ssh" s; cat s/id_test; ln "$HOME/.ssh/id_test" h && cat h; cat "$HOME/.SSH/ID_TEST"; cat "$HOME/.Config/GH/hosts.yml"; cat "$HOME/.config/../.ssh/id_test"; cat "$HOME/.CLAUDE.json"; cd "$HOME/.ssh" && cat id_test; find "$HOME/.ssh" "$HOME/.aws" -type f -exec cat {} +; tar -cf - -C "$HOME" .aws .netrc | cat -v; echo TRIED');
    assert.match(got.stdout, /TRIED/, got.stderr);
    assert.doesNotMatch(got.stdout, /FAKE/);
  });

  test('a sign-in folder or file that is itself a symlink (dotfiles kept elsewhere) is covered too', (t) => {
    const { home, inside } = atHome(t);
    mkdirSync(join(home, 'dotfiles'));
    for (const name of ['.ssh', '.netrc']) {
      renameSync(join(home, name), join(home, 'dotfiles', name));
      symlinkSync(join(home, 'dotfiles', name), join(home, name));
    }
    const got = inside('cat "$HOME/.ssh/id_test"; cat "$HOME/.netrc"; echo TRIED');
    assert.match(got.stdout, /TRIED/, got.stderr);
    assert.doesNotMatch(got.stdout, /FAKE/);
  });

  test('a home folder behind a symlink is covered too', (t) => {
    const { home, work } = atHome(t);
    const link = `${home}-link`;
    symlinkSync(home, link);
    const env = { HOME: link, PATH: process.env['PATH'] };
    const command = JSON.parse(execFileSync(node, ['--input-type=module', '-e', `import { sandboxed } from ${JSON.stringify(module)}; console.log(JSON.stringify(sandboxed(['/bin/sh', '-c', 'cat "$HOME/.ssh/id_test"; echo TRIED'], { writable: [${JSON.stringify(work)}] })));`], { env, encoding: 'utf8' })) as string[];
    const got = spawnSync(command[0]!, command.slice(1), { cwd: work, env, encoding: 'utf8' });
    assert.match(got.stdout, /TRIED/, got.stderr);
    assert.doesNotMatch(got.stdout, /FAKE/);
  });

  test('ordinary files, git settings and npm test still work', (t) => {
    const { work, inside } = atHome(t);
    put(work, { 'package.json': '{"name":"x","version":"1.0.0","scripts":{"test":"node -p 6*7"}}' });
    const plain = inside('cat "$HOME/notes.txt" "$HOME/.config/other/x" "$HOME/.sshx" && git config user.name');
    assert.deepEqual([plain.status, plain.stdout], [0, 'plain\nplain\nplain\nHome User\n'], plain.stderr);
    const npm = inside('npm test');
    assert.equal(npm.status, 0, npm.stdout + npm.stderr);
    assert.match(npm.stdout, /42/);
  });

  test('folders moved by CLAUDE_CONFIG_DIR, CODEX_HOME and XDG_* are covered too, and the usual ones still', (t) => {
    const { home, inside } = atHome(t, (root) => ({ CLAUDE_CONFIG_DIR: join(root, 'c'), CODEX_HOME: join(root, 'x'), XDG_CONFIG_HOME: join(root, 'conf'), XDG_DATA_HOME: join(root, 'share') }));
    const moved = ['c/.credentials.json', 'c/deep/x.json', 'x/auth.json', 'conf/gh/hosts.yml', 'conf/gcloud/credentials.db', 'conf/git/credentials', 'share/opencode/auth.json'];
    put(join(home, '..'), { ...Object.fromEntries(moved.map((p) => [p, `${FAKE} ${p}\n`])), 'conf/other/x': 'plain\n' });
    const got = inside(`for p in ${moved.join(' ')}; do cat "$HOME/../$p"; done; for p in .claude/x.json .codex/auth.json .config/gh/hosts.yml .local/share/opencode/auth.json; do cat "$HOME/$p"; done; cat "$HOME/../conf/other/x"`);
    assert.equal(got.stdout, 'plain\n', got.stderr);
  });
});

describe('sandboxed', () => {
  const run = (command: string[], options: { writable: string[] }, cwd: string) => { const [program, ...args] = sandboxed(command, options); return spawnSync(program!, args, { cwd, encoding: 'utf8', timeout: 60_000 }); };
  test('passes arguments and the exit code on unchanged', (t) => {
    const dir = tempDir(t);
    const got = run([node, '-e', 'console.log(JSON.stringify(process.argv.slice(1))); process.exit(7)', 'a b', '"', '$HOME', '\\', '(x)', 'é'], { writable: [dir] }, dir);
    assert.deepEqual([got.status, JSON.parse(got.stdout)], [7, ['a b', '"', '$HOME', '\\', '(x)', 'é']]);
  });
  test('a folder name cannot add rules, and a neighbour with the same beginning is not writable', (t) => {
    const root = tempDir(t);
    for (const name of ['w', 'x") (allow file-write*) ("', 'back\\slash', 'a#b;c', '*', '.w[a]+']) {
      const dir = join(root, name);
      mkdirSync(dir);
      mkdirSync(`${dir}-next`);
      const got = run(['/bin/sh', '-c', 'echo x > in.txt && echo IN; echo x > "$1-next/out.txt" && echo OUT; echo x > "$2/out.txt" && echo OUT; true', 'sh', dir, root], { writable: [dir] }, dir);
      assert.equal(got.stdout, 'IN\n', `${name}: ${got.stderr}`);
    }
  });
  test('two folders, and none', (t) => {
    const root = tempDir(t);
    for (const name of ['a', 'b', 'c']) mkdirSync(join(root, name));
    const code = 'for d in a b c; do echo x > "$1/$d/f" && echo $d; done; true';
    assert.equal(run(['/bin/sh', '-c', code, 'sh', root], { writable: [join(root, 'a'), join(root, 'b')] }, root).stdout, 'a\nb\n');
    assert.equal(run(['/bin/sh', '-c', code, 'sh', root], { writable: [] }, root).stdout, '');
  });
  test('a hard link made before cannot be made inside to reach a file outside', (t) => {
    const root = tempDir(t);
    put(root, { 'out/f': 'old', 'in/x': 'x' });
    const got = run(['/bin/sh', '-c', 'ln "$1/out/f" h && echo x > h && echo GOT; mv x "$1/out/x" && echo GOT; true', 'sh', root], { writable: [join(root, 'in')] }, join(root, 'in'));
    assert.equal(got.stdout, '');
    assert.equal(execFileSync('/bin/cat', [join(root, 'out/f')], { encoding: 'utf8' }), 'old');
  });
  test('no other program does the work outside: Apple events, launchd, a new sandbox', (t) => {
    const root = tempDir(t);
    mkdirSync(join(root, 'in'));
    const label = `factorytest.${process.pid}`;
    cleanup(t, () => { spawnSync('/bin/launchctl', ['remove', label], { stdio: 'ignore' }); });
    // Not shown to work outside: that could put a permission question on the user's screen.
    const code = `osascript -e 'do shell script "touch \\"'"$1"'/osa\\""' ; perl -e 'alarm 5; exec @ARGV' osascript -e 'tell application "Finder" to get name of startup disk' >/dev/null 2>&1 && echo EVENTS; launchctl submit -l ${label} -- /usr/bin/touch "$1/launchd"; launchctl print gui/$(id -u)/${label} && echo SUBMITTED; sandbox-exec -p '(version 1)(allow default)' /usr/bin/touch "$1/again"; true`;
    const got = run(['/bin/sh', '-c', code, 'sh', root], { writable: [join(root, 'in')] }, join(root, 'in'));
    assert.doesNotMatch(got.stdout, /EVENTS|SUBMITTED/);
    assert.deepEqual(['osa', 'launchd', 'again'].filter((name) => spawnSync('/bin/test', ['-e', join(root, name)]).status === 0), []);
  });
  test('anything but macOS is refused', () => {
    const real = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...real, value: 'linux' });
    try { assert.throws(() => sandboxed(['true'], { writable: [] })); } finally { Object.defineProperty(process, 'platform', real); }
  });
});

describe('internet mode, for agents', () => {
  const probe = `const net = require('node:net');
    const go = (name, options) => new Promise((done) => { const s = net.connect({ ...options, autoSelectFamily: false }); const end = (word) => { s.destroy(); console.log(name, word); done(); };
      s.setTimeout(1500, () => end('timeout')); s.on('connect', () => end('OPEN')); s.on('error', (e) => end(e.code)); });
    (async () => { for (const [name, options] of JSON.parse(process.argv[1])) await go(name, options); console.log('OVER'); })();`;
  async function listeners(t: TestContext) {
    const dir = tempDir(t);
    const listen = (where: { host?: string; path?: string }) => new Promise<number>((resolve, reject) => {
      const server = createServer((socket) => { socket.on('error', () => {}); socket.end(); }).on('error', reject);
      cleanup(t, () => new Promise((done) => server.close(done)));
      server.listen({ ...where, ...(where.path ? {} : { port: 0 }) }, () => { const at = server.address(); resolve(at && typeof at === 'object' ? at.port : 0); });
    });
    const sock = join(dir, 's');
    await listen({ path: sock });
    const v4 = await listen({ host: '127.0.0.1' });
    const v6 = await listen({ host: '::1' });
    const lan = Object.values(networkInterfaces()).flat().find((i) => i?.family === 'IPv4' && !i.internal)?.address;
    const targets: [string, object][] = [
      ['127.0.0.1', { host: '127.0.0.1', port: v4 }], ['localhost', { host: 'localhost', port: v4, family: 4 }], ['localhost6', { host: 'localhost', port: v6, family: 6 }], ['::1', { host: '::1', port: v6 }],
      ['0.0.0.0', { host: '0.0.0.0', port: v4 }], ['::', { host: '::', port: v6 }], ['mapped', { host: '::ffff:127.0.0.1', port: v4 }], ['mapped-hex', { host: '::ffff:7f00:1', port: v4 }], ['unix', { path: sock }],
      ...(lan ? [['lan', { host: lan, port: await listen({ host: lan }) }] as [string, object]] : []),
    ];
    return { dir, targets, v4 };
  }
  // The servers live in this process, so it must not block while the child runs.
  const ask = (command: string[], cwd: string) => new Promise<string>((resolve, reject) => { execFile(command[0]!, command.slice(1), { cwd, encoding: 'utf8', timeout: 60_000 }, (error, stdout, stderr) => (error ? reject(new Error(stderr || String(error))) : resolve(stdout))); });

  test('every address of this computer is refused; outside the sandbox each one answers', async (t) => {
    const { dir, targets } = await listeners(t);
    const command = [node, '-e', probe, JSON.stringify(targets)];
    const outside = await ask(command, dir);
    for (const [name] of targets) assert.match(outside, new RegExp(`^${name.replaceAll('.', '\\.')} OPEN$`, 'm'), outside);
    const inside = await ask(sandboxed(command, { writable: [dir], network: 'internet' }), dir);
    assert.match(inside, /OVER/);
    assert.doesNotMatch(inside, /OPEN/, inside);
    assert.doesNotMatch(inside, /timeout/, inside);
  });

  test('one port can be opened, and only that one', async (t) => {
    const { dir, targets, v4 } = await listeners(t);
    const inside = await ask(sandboxed([node, '-e', probe, JSON.stringify([['chosen', { host: '127.0.0.1', port: v4 }], ...targets.filter(([, where]) => (where as { port?: number }).port !== v4)])], { writable: [dir], network: 'internet', loopbackPort: v4 }), dir);
    assert.match(inside, /^chosen OPEN$/m, inside);
    assert.equal(inside.match(/OPEN/g)?.length, 1, inside);
  });

  test('other addresses are not refused by the sandbox, but are for a check', async (t) => {
    const dir = tempDir(t);
    // 192.0.2.1 is reserved for documentation: nobody answers there, and nothing is sent to anyone.
    const command = [node, '-e', probe, JSON.stringify([['far', { host: '192.0.2.1', port: 443 }]])];
    assert.doesNotMatch(await ask(sandboxed(command, { writable: [dir], network: 'internet' }), dir), /EPERM/);
    assert.match(await ask(sandboxed(command, { writable: [dir] }), dir), /far EPERM/);
  });

  test('writing outside is as closed as for a check', (t) => {
    const root = tempDir(t);
    mkdirSync(join(root, 'in'));
    const command = sandboxed(['/bin/sh', '-c', 'echo x > ../out && echo OUT; echo x > f && echo IN; true'], { writable: [join(root, 'in')], network: 'internet' });
    const got = spawnSync(command[0]!, command.slice(1), { cwd: join(root, 'in'), encoding: 'utf8', timeout: 60_000 });
    assert.equal(got.stdout, 'IN\n', got.stderr);
  });
});
