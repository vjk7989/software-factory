import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, renameSync, symlinkSync } from 'node:fs';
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
