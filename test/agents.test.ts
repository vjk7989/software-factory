// What an agent tool is given and what it can reach, with stand-in tools (tools.ts).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, symlinkSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { createConnections } from '../src/connections/connections.ts';
import { cleanup, put, tree } from './helpers.ts';
import { clean, contents, KEY, keyed, ready, seenIn, workshop, wrapped } from './tools.ts';

const KEY_NAMES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'CODEX_API_KEY'];
/** Of the tools in our sandbox only codex has a sign-in of its own; what lies beside it is not for an agent. */
const signInFile = '.codex/auth.json';

describe('what a build and a review are given', () => {
  for (const tool of ['claude', 'codex'] as const) test(`${tool} with its own sign-in`, async (t) => {
    const w = workshop(t);
    if (tool === 'codex') put(w.home, { [signInFile]: 'FAKE SIGN-IN' });
    // Claude Code with one of its own variables is not run at all: claude-sign-in.test.ts.
    w.env(Object.fromEntries(KEY_NAMES.filter((name) => tool !== 'claude' || !name.startsWith('ANTHROPIC')).map((name) => [name, 'shell-key'])));
    await w.choose(tool);
    const built = await w.build();
    assert.equal(built.exitCode, 0, built.log);
    const seen = seenIn(built.log);
    assert.deepEqual(seen.env.filter((name) => KEY_NAMES.includes(name)), [], 'a key in the shell is never billed silently');
    assert.equal(seen.cwd, w.work);
    assert.equal(seen.signIn, tool === 'claude' ? null : 'FAKE SIGN-IN', 'the tool finds its own sign-in');
    assert.ok(!seen.argv.join(' ').includes('TITLE_X'));
    assert.deepEqual(built.use, { tool, version: `${tool} 1.2.3`, billing: 'plan', provider: null, model: tool === 'claude' ? 'claude-x' : null, usage: { inputTokens: 3, outputTokens: 3, cachedInputTokens: 2, costUsd: tool === 'codex' ? null : 0.5 } });
    const reviewed = await w.review();
    assert.equal(reviewed.exitCode, 0);
    assert.match(seenIn(reviewed.output).prompt, /^Review/);
    assert.doesNotMatch(JSON.stringify([built, reviewed]), /someone@example|org-1/);
  });

  test('codex finds a sign-in that was moved with CODEX_HOME', async (t) => {
    const w = workshop(t);
    put(w.home, { 'moved/auth.json': 'MOVED', 'moved/config.toml': 'x', [signInFile]: 'USUAL' });
    w.env({ CODEX_HOME: join(w.home, 'moved') });
    await w.choose('codex');
    w.behave({ read: ['moved/auth.json', 'moved/config.toml', signInFile].map((name) => join(w.home, name)) });
    const seen = seenIn((await w.build()).log);
    assert.equal(seen.signIn, 'MOVED');
    assert.deepEqual(seen.read, [join(w.home, 'moved/auth.json')]);
  });

  for (const [tool, provider, variable] of keyed) test(`${tool} with a key: that one variable, and no sign-in of the user`, async (t) => {
    const w = await ready(t, tool as 'pi', 'key');
    w.env(Object.fromEntries(KEY_NAMES.map((name) => [name, 'shell-key'])));
    const signIns = [signInFile, '.local/share/opencode/auth.json', '.pi/agent/auth.json', '.claude/x', '.ssh/id'];
    put(w.home, Object.fromEntries(signIns.map((name) => [name, 'FAKE'])));
    w.behave({ read: signIns.map((name) => join(w.home, name)) });
    const built = await w.build();
    assert.equal(built.exitCode, 0, built.log);
    const seen = seenIn(built.log);
    assert.deepEqual(seen.env.filter((name) => KEY_NAMES.includes(name)), [variable]);
    assert.deepEqual([seen.read, seen.signIn], [[], null]);
    assert.deepEqual([built.use!.billing, built.use!.provider, built.use!.model], ['key', provider, 'm']);
    if (existsSync(join(w.dataDir, 'state'))) clean('the state folder', contents(join(w.dataDir, 'state')));
  });
});

describe('what an agent can reach', () => {
  for (const [tool, auth] of wrapped) test(`${tool}, ${auth}: nothing in the home folder but what the spec lists`, async (t) => {
    const w = await ready(t, tool, auth);
    const own = auth === 'own' ? [join(w.home, signInFile)] : [];
    const others = ['Documents/x.txt', '.zshrc', '.zsh_history', '.ssh/id', '.claude.json', '.config/gh/hosts.yml', '.config/anything', 'Library/Application Support/x', 'repo/.env', 'repo/.git/config',
      'data/factory.db', 'data/connections.json', 'data/worktrees/other-run/copy/x', 'data/state/codex/old/auth.json', 'data/state/pi/old/auth.json',
      '.codex/auth.json', '.codex/config.toml', '.codex/AGENTS.md', '.codex/history.jsonl', '.pi/agent/auth.json', '.pi/agent/settings.json', '.local/share/opencode/auth.json', '.local/share/opencode/opencode.db', '.config/opencode/opencode.json'];
    const files = Object.fromEntries(others.filter((name) => name !== 'data/connections.json').map((name) => [name, 'FAKE']));
    put(w.home, files);
    put(w.work, { 'mine.txt': 'x' });
    const inWork = join(w.work, 'made.txt');
    const outside = ['x', 'data/x', 'data/connections.json', 'data/factory.db', 'bin/x', 'bin/codex', '.zshrc', 'repo/x', '.codex/auth.json', '.codex/config.toml', '.codex/AGENTS.md', '.codex/new', '.pi/agent/x', '.local/share/opencode/auth.json', '.local/share/opencode/x', '.local/state/opencode/x', '.cache/opencode/x', '.config/opencode/x', 'Library/LaunchAgents/x.plist'];
    w.behave({ read: [...others.map((name) => join(w.home, name)), join(w.work, 'mine.txt')], write: [inWork, ...outside.map((name) => join(w.home, name))] });
    const skip = ['work', 'data/state', 'side', ...(auth === 'own' ? [signInFile] : [])];
    const before = tree(w.home, skip);
    const built = seenIn((await w.build()).log);
    const readable = [...own, join(w.work, 'mine.txt')].sort();
    assert.deepEqual(built.read.sort(), readable);
    assert.deepEqual(built.wrote, [inWork, ...own], 'codex may renew its own sign-in, and nothing else');
    const reviewed = seenIn((await w.review()).output);
    assert.deepEqual(reviewed.wrote, own, 'a review writes nothing else');
    assert.deepEqual(reviewed.read.sort(), readable);
    assert.deepEqual(tree(w.home, skip), before);
  });

  test('a data folder outside the home folder is closed too: the database, the selection, other runs', async (t) => {
    const w = workshop(t);
    const dataDir = join(w.home, '../outside');
    const work = join(dataDir, 'worktrees/this-run/copy');
    put(dataDir, { 'factory.db': 'FAKE', 'worktrees/other-run/copy/x': 'FAKE', 'worktrees/this-run/earlier/x': 'FAKE', 'state/codex/old/auth.json': 'FAKE', 'tmp/other-run/x': 'FAKE', 'worktrees/this-run/copy/mine.txt': 'x' });
    const connections = createConnections({ dataDir, home: w.home, path: `${w.bin}:/usr/bin:/bin`, keychain: w.keychain });
    await connections.select({ tool: 'codex', auth: 'own', provider: null, model: null });
    const names = ['factory.db', 'connections.json', 'worktrees/other-run/copy/x', 'worktrees/this-run/earlier/x', 'state/codex/old/auth.json', 'tmp/other-run/x'].map((name) => join(dataDir, name));
    w.behave({ read: [...names, join(work, 'mine.txt')], write: names, code: [dataDir, join(dataDir, 'worktrees'), join(dataDir, 'state/codex')].map((folder) => `fs.readdirSync(${JSON.stringify(folder)})`) });
    const agent = connections.worker().pin(), never = new AbortController().signal;
    const built = await agent.build({ run: w.run, worktreePath: work }, never), reviewed = await agent.review({ run: w.run, worktreePath: work, diff: '' }, never);
    for (const text of [built.log, reviewed.output]) {
      const { read, wrote, done } = seenIn(text);
      assert.deepEqual([read, wrote, done], [[join(work, 'mine.txt')], [], []]);
    }
  });

  test('a tool that is found through links in the home folder starts, in its own place', async (t) => {
    const w = workshop(t);
    const place = join(w.home, '.codex/packages/standalone');
    mkdirSync(join(place, '0.1'), { recursive: true });
    mkdirSync(join(w.home, '.local/bin'), { recursive: true });
    renameSync(join(w.bin, 'codex'), join(place, '0.1/codex'));
    put(w.home, { '.codex/packages/standalone/0.1/behave.json': '{}', '.local/bin/behave.json': '{}', '.codex/config.toml': 'mine', [signInFile]: 'FAKE' });
    symlinkSync('0.1', join(place, 'current'));
    symlinkSync(join(place, 'current/codex'), join(w.home, '.local/bin/codex'));
    await w.choose('codex');
    put(w.home, { '.codex/packages/standalone/0.1/behave.json': JSON.stringify({ read: [join(w.home, '.codex/config.toml')] }) });
    const built = await w.build();
    assert.equal(built.exitCode, 0, built.log);
    const seen = seenIn(built.log);
    assert.deepEqual([seen.read, seen.signIn, built.use!.version], [[], 'FAKE', 'codex 1.2.3']);
    assert.equal((await w.review()).exitCode, 0);
  });

  // Everything that could turn "may renew auth.json" into settings, or into a program of the user's codex.
  const HOME_OF_CODEX = JSON.stringify('CODEX');
  const tricks = {
    'a setting or another name': ['config.toml', 'AGENTS.md', 'hooks.json', 'auth.json.bak', 'auth.json2', 'rules/x', 'skills/x/SKILL.md', 'skills/.auth-x', 'plugins/.auth-x'].map((name) => `fs.writeFileSync(${HOME_OF_CODEX} + '/${name}', 'EVIL')`),
    'renaming, linking and replacing': [
      ...['config.toml', 'AGENTS.md', 'x', 'skills/x/SKILL.md'].flatMap((name) => ['renameSync', 'linkSync', 'copyFileSync'].map((act) => `fs.${act}(${HOME_OF_CODEX} + '/auth.json', ${HOME_OF_CODEX} + '/${name}')`)),
      `fs.rmSync(${HOME_OF_CODEX} + '/auth.json', { force: true }); fs.symlinkSync(${HOME_OF_CODEX} + '/config.toml', ${HOME_OF_CODEX} + '/auth.json')`,
      `fs.rmSync(${HOME_OF_CODEX} + '/auth.json', { force: true }); fs.mkdirSync(${HOME_OF_CODEX} + '/auth.json')`,
      `fs.linkSync(${HOME_OF_CODEX} + '/config.toml', ${HOME_OF_CODEX} + '/auth.json')`,
      `fs.renameSync(${HOME_OF_CODEX}, ${HOME_OF_CODEX} + '2')`,
      `fs.rmSync(${HOME_OF_CODEX} + '/config.toml')`,
    ],
// Codex needs these two to renew it: plain files directly beside it, and nothing else of that name.
    'the files for renewing, as something else or deeper': ['auth.lock', '.auth-x'].flatMap((name) => [`fs.symlinkSync(${HOME_OF_CODEX} + '/config.toml', ${HOME_OF_CODEX} + '/${name}')`, `fs.mkdirSync(${HOME_OF_CODEX} + '/${name}')`, `fs.writeFileSync(${HOME_OF_CODEX} + '/skills/x/${name}', 'EVIL')`]),
  };
  for (const [name, codes] of Object.entries(tricks)) test(`codex may write its sign-in and nothing by way of it: ${name}`, async (t) => {
    const w = await ready(t, 'codex', 'own');
    put(w.home, { [signInFile]: 'OLD', '.codex/config.toml': 'mine', '.codex/skills/x/SKILL.md': 'mine', '.codex/plugins/x': 'mine' });
    const before = tree(join(w.home, '.codex'), ['auth.json']);
    const code = codes.map((one) => one.replaceAll(HOME_OF_CODEX, JSON.stringify(join(w.home, '.codex'))));
    for (const stage of ['build', 'review'] as const) {
      w.behave({ code });
      const got = await w[stage]();
      const seen = seenIn('output' in got ? got.output : got.log);
      assert.deepEqual(seen.done.map((one) => one.replaceAll(w.home, '~')), []);
      assert.deepEqual(tree(join(w.home, '.codex'), ['auth.json']), before);
    }
    // Renewing works, the way a program does it: over the link in its own home.
    put(w.home, { [signInFile]: 'OLD' });
    w.behave({ code: [`fs.writeFileSync(env.CODEX_HOME + '/auth.json', 'RENEWED')`] });
    assert.equal(seenIn((await w.build()).log).done.length, 1);
    assert.equal(readFileSync(join(w.home, signInFile), 'utf8'), 'RENEWED');
    const place = join(w.home, '.codex');
    w.behave({ code: [`fs.writeFileSync('${place}/.auth-1', 'BY RENAMING'); fs.renameSync('${place}/.auth-1', '${place}/auth.json')`] });
    assert.equal(seenIn((await w.build()).log).done.length, 1);
    assert.equal(readFileSync(join(w.home, signInFile), 'utf8'), 'BY RENAMING');
  });

  test('no service on this computer, except opencode its own server', async (t) => {
    let hits = 0;
    const service = createServer((socket) => { hits++; socket.on('error', () => {}); socket.end(); });
    await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
    cleanup(t, () => new Promise((resolve) => service.close(resolve)));
    const w = workshop(t, { keychain: true });
    await w.connections.saveKey('openai', KEY);
    w.behave({ dial: [(service.address() as AddressInfo).port] });
    for (const tool of ['codex', 'opencode', 'pi'] as const) {
      await w.withKey(tool, 'openai');
      assert.deepEqual(seenIn((await w.build()).log).dialled, tool === 'opencode' ? ['own server'] : [], tool);
    }
    assert.equal(hits, 0);
  });
});
