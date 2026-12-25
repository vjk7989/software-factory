// "Claude Code is run as the user set it up" (SPEC.md, Connections), with a stand-in `claude`.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import type { Run } from '../src/contract.ts';
import { cleanup, descendants, eventually, initRepo, makeConfig, node, put, script, tempDir } from './helpers.ts';
import { workshop } from './tools.ts';

const VARIABLES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_PROFILE', 'ANTHROPIC_FEDERATION_RULE_ID'];
const VALUE = 'FAKE-VALUE-4711';
type Shop = ReturnType<typeof workshop>;
const claude = async (w: Shop) => (await w.connections.list()).tools.find((x) => x.id === 'claude')!;

/** Shown as unsupported with this word in the reason, and neither a build nor a review starts. */
async function unsupported(w: Shop, word: string) {
  await w.choose('claude');
  for (const signedOut of [false, true]) {
    w.behave({ signedOut, make: { 'started.txt': 'x' } });
    const shown = await claude(w);
    assert.equal(shown.signIn, 'unsupported', `${word}, whatever is stored`);
    assert.ok(shown.detail!.includes(word), shown.detail!);
    const built = await w.build(), reviewed = await w.review();
    assert.deepEqual([built.exitCode, reviewed.exitCode], [null, null]);
    for (const text of [built.log, reviewed.output]) assert.ok(text.includes(shown.detail!), `the same text: ${text}`);
    assert.ok(!existsSync(join(w.work, 'started.txt')));
    assert.ok(!JSON.stringify([shown, built, reviewed, await w.connections.list()]).includes(VALUE), 'never a value');
  }
}

describe('a sign-in we cannot use yet', () => {
  for (const name of VARIABLES) {
    test(`${name}, at start`, (t) => unsupported(workshop(t, { tools: ['claude'], env: { FACTORY_CLAUDE_ENV: name } }), name));
    // How the real CLI reports a federation rule in its settings is not known, so there is no stand-in for that.
    const [word, value] = name.startsWith('CLAUDE_CODE_USE') ? [{ BEDROCK: 'Bedrock', VERTEX: 'Vertex', FOUNDRY: 'Foundry' }[name.slice(16)]!, '1'] : [name === 'ANTHROPIC_PROFILE' ? 'profile' : name, VALUE];
    if (name !== 'ANTHROPIC_FEDERATION_RULE_ID') test(`${name}, in the settings file`, (t) => {
      const w = workshop(t, { tools: ['claude'] });
      put(w.home, { '.claude/settings.json': JSON.stringify({ env: { [name]: value } }) });
      return unsupported(w, word);
    });
  }
  test('apiKeyHelper; it is not run', async (t) => {
    const w = workshop(t, { tools: ['claude'] });
    put(w.home, { '.claude/settings.json': JSON.stringify({ apiKeyHelper: `echo ${VALUE} > '${w.home}/helper-ran'` }) });
    await unsupported(w, 'apiKeyHelper');
    assert.ok(!existsSync(join(w.home, 'helper-ran')));
  });
  test('settings that were moved with CLAUDE_CONFIG_DIR', async (t) => {
    const w = workshop(t, { tools: ['claude'] });
    w.env({ CLAUDE_CONFIG_DIR: join(w.home, 'moved') });
    put(w.home, { 'moved/settings.json': JSON.stringify({ env: { ANTHROPIC_API_KEY: VALUE } }) });
    await unsupported(w, 'ANTHROPIC_API_KEY');
  });
  test('other settings, and a broken or odd file, change nothing; other tools neither', async (t) => {
    const w = workshop(t);
    await w.choose('claude');
    for (const text of [JSON.stringify({ env: { FOO: 'x', DISABLE_TELEMETRY: '1' }, model: 'opus' }), '{ broken', 'null', '[]', '{"env":null}', '{"env":[1]}', '']) {
      put(w.home, { '.claude/settings.json': text });
      assert.equal((await claude(w)).signIn, 'in', text);
      assert.equal((await w.build()).exitCode, 0, text);
    }
    const other = workshop(t, { env: { FACTORY_CLAUDE_ENV: 'ANTHROPIC_API_KEY' } });
    await other.choose('codex');
    assert.equal((await other.build()).exitCode, 0);
  });
});

test('a sign-in Claude Code keeps itself: who pays is shown and recorded', async (t) => {
  const w = workshop(t, { tools: ['claude'] });
  await w.choose('claude');
  for (const [auth, signIn, billing] of [
    [{ authMethod: 'claude.ai', subscriptionType: 'pro' }, 'in', 'plan'], [{ authMethod: 'api_key', apiKeySource: '/login managed key', subscriptionType: null }, 'in', 'key'],
    [{ authMethod: 'something new', subscriptionType: null }, 'unknown', 'unknown'], [{ authMethod: null, subscriptionType: null }, 'unknown', 'unknown'],
  ] as const) {
    w.behave({ auth });
    const shown = await claude(w);
    assert.deepEqual([shown.signIn, shown.billing], [signIn, billing], JSON.stringify(auth));
    const built = await w.build();
    assert.deepEqual([built.exitCode, built.use!.billing], [0, billing]);
  }
  w.behave({ profile: 'work' });
  assert.deepEqual([(await claude(w)).signIn, (await w.build()).exitCode], ['in', 0], 'a stored profile');
  w.behave({ auth: { loggedIn: 'maybe' } });
  assert.deepEqual([(await claude(w)).signIn, (await claude(w)).billing], ['unknown', 'unknown'], 'unknown is not signed out');
});

/** The whole program with `claude` chosen. Its Connections page is not asked for: that would look into the login Keychain. */
async function start(t: TestContext, extra: Record<string, string>) {
  const root = tempDir(t), repo = initRepo(join(root, 'repo'));
  const claude = script(join(root, 'bin/claude'), `#!${node}
    const fs = require('node:fs'); fs.appendFileSync(${JSON.stringify(join(root, 'environments'))}, JSON.stringify(process.env) + '\\n');
    if (process.argv[2] === '--version') console.log('1'); else if (process.argv[2] === 'auth') console.log('{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max"}');
    else fs.writeFileSync(${JSON.stringify(join(root, 'started'))}, '');`);
  put(root, { 'config.json': JSON.stringify(makeConfig(repo)), 'data/connections.json': '{"tool":"claude","auth":"own","provider":null,"model":null}' });
  const child = spawn(node, [join(import.meta.dirname, '../src/main.ts')], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: `${join(claude, '..')}:/usr/bin:/bin`, HOME: root, PORT: '0', FACTORY_CONFIG: join(root, 'config.json'), FACTORY_DATA: join(root, 'data'), ...extra },
  });
  const ended = once(child, 'close');
  cleanup(t, async () => { child.kill('SIGKILL'); await ended; });
  let printed = '';
  child.stderr.on('data', (d) => { printed += d; });
  const line = await new Promise<{ url: string; token: string }>((resolve, reject) => { child.stdout.on('data', (d) => { printed += d; if (printed.includes('\n')) resolve(JSON.parse(printed.split('\n').find((x) => x.startsWith('{'))!)); }); void ended.then(() => reject(new Error(printed))); });
  const call = async (path: string, body?: object) => (await fetch(line.url + path, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { authorization: `Bearer ${line.token}`, 'content-type': 'application/json' } })).text();
  const environment = () => [child.pid!, ...descendants(child.pid!)].map((pid) => { try { return execFileSync('/bin/ps', ['eww', '-o', 'command=', '-p', `${pid}`], { encoding: 'utf8' }); } catch { return ''; } }).join('\n');
  const { run: { id } } = JSON.parse(await call('/api/runs', { title: 'x', description: '' })) as { run: Run };
  const text = await eventually('the run is refused', 60_000, async () => { const reply = await call(`/api/runs/${id}`); return (JSON.parse(reply) as { run: Run }).run.state === 'NEEDS_ATTENTION' ? reply : null; });
  const environments = existsSync(join(root, 'environments')) ? readFileSync(join(root, 'environments'), 'utf8') : '';
  return { root, text, environment: environment(), environments, printed: () => printed };
}

test('the whole program: only the names of such variables are passed on, never a value', async (t) => {
  const f = await start(t, { ...Object.fromEntries(VARIABLES.map((name) => [name, VALUE])), OTHER_SECRET: VALUE });
  const names = /FACTORY_CLAUDE_ENV=(\S+)/.exec(f.environment)?.[1]?.split(',').sort();
  assert.deepEqual(names, [...VARIABLES].sort());
  for (const [what, text] of Object.entries({ 'its environment or that of a child': f.environment, 'the environment of claude': f.environments, 'the run': f.text, 'what it printed': f.printed(), 'the database': readFileSync(join(f.root, 'data/factory.db'), 'latin1') })) assert.ok(!text.includes(VALUE), what);
  assert.ok(VARIABLES.some((name) => f.text.includes(name)), f.text);
  assert.ok(!existsSync(join(f.root, 'started')), 'claude was not run');
});

test('the whole program: names that the desktop app passed on are kept', async (t) => {
  const f = await start(t, { FACTORY_CLAUDE_ENV: 'CLAUDE_CODE_USE_BEDROCK', EXTRA: 'x' });
  assert.match(f.environment, /FACTORY_CLAUDE_ENV=CLAUDE_CODE_USE_BEDROCK/);
  assert.match(f.text, /CLAUDE_CODE_USE_BEDROCK/);
  assert.ok(!existsSync(join(f.root, 'started')));
});
