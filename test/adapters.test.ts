import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import type { ProviderId } from '../src/contract.ts';
import { redact } from '../src/connections/redact.ts';
import { parseSelection } from '../src/connections/selection.ts';
import type { StageOptions, ToolAdapter } from '../src/connections/tools/adapter.ts';
import { claude } from '../src/connections/tools/claude.ts';
import { codex } from '../src/connections/tools/codex.ts';
import { opencode } from '../src/connections/tools/opencode.ts';
import { pi } from '../src/connections/tools/pi.ts';
import { put, tempDir } from './helpers.ts';

const tools = [claude, codex, opencode, pi];
const lines = (...events: object[]) => events.map((e) => JSON.stringify(e)).join('\n') + '\n';

describe('which selections are valid', () => {
  // The table of the spec, by hand.
  const table: Record<string, { own: boolean; key: string[]; needsModel: boolean }> = {
    claude: { own: true, key: [], needsModel: false }, codex: { own: true, key: ['openai'], needsModel: false },
    opencode: { own: false, key: ['anthropic', 'openai', 'openrouter'], needsModel: true }, pi: { own: false, key: ['anthropic', 'openai', 'openrouter'], needsModel: true },
  };
  const valid = (value: unknown) => typeof parseSelection(value) !== 'string';
  test('every tool with every sign-in, provider and model', () => {
    for (const tool of ['demo', 'claude', 'codex', 'opencode', 'pi']) for (const auth of ['none', 'own', 'key']) for (const provider of [null, 'anthropic', 'openai', 'openrouter']) for (const model of [null, 'a/b']) {
      const row = table[tool];
      if (!row && model !== null) continue; // the spec does not say what a model for the demo means
      const want = !row ? auth === 'none' && provider === null : auth === 'own' ? row.own && provider === null : auth === 'key' && row.key.includes(provider!) && (model !== null || !row.needsModel);
      const value = { tool, auth, provider, model };
      assert.equal(valid(value), want, JSON.stringify(value));
      if (want) assert.deepEqual(parseSelection(value), value);
    }
  });
  test('model text', () => {
    const own = (model: unknown) => ({ tool: 'claude', auth: 'own', provider: null, model });
    for (const model of ['opus', 'a', 'openai/gpt-5.1:free', 'x@1', 'a_b#c', 'a'.repeat(200)]) assert.ok(valid(own(model)), model);
    for (const model of ['', '-x', '--model', 'a b', 'a\n', 'a;b', '$(x)', 'é', 'a'.repeat(201), 1, {}, ['a'], undefined]) assert.ok(!valid(own(model)), JSON.stringify(model));
  });
  test('anything else', () => {
    const good = { tool: 'claude', auth: 'own', provider: null, model: null };
    for (const bad of [null, undefined, 'claude', 1, [], [good], {}, { ...good, extra: 1 }, { tool: 'claude', auth: 'own', provider: null }, { ...good, tool: 'gpt' }, { ...good, tool: 'toString' }, { ...good, tool: '__proto__' }, { ...good, tool: ['claude'] }, { ...good, auth: 'OWN' }, { ...good, auth: null }, { ...good, provider: '' }, { ...good, provider: undefined }, { tool: 'pi', auth: 'key', provider: 'google', model: 'x' }]) assert.ok(!valid(bad), JSON.stringify(bad));
  });
});

test('redact', () => {
  const key = 'sk-"q\\uo.te$&-12345';
  const inJson = JSON.stringify({ text: `x ${key} y` });
  for (const text of [key, `a${key}b${key}`, inJson]) {
    const got = redact(text, key);
    assert.ok(got.includes('[key removed]'));
    assert.ok(!got.includes('12345'), got);
  }
  assert.equal((JSON.parse(redact(inJson, key)) as { text: string }).text, 'x [key removed] y');
  assert.equal(redact('nothing here', key), 'nothing here');
  assert.equal(redact('abc', null), 'abc');
});

describe('command lines', () => {
  const options = (changes: Partial<StageOptions> = {}): StageOptions => ({ mode: 'build', model: null, provider: null, key: null, stateDir: '/state/s1', home: '/home/me', worktree: '/work', marker: 'MARK', program: '/bin/tool', port: 4711, ...changes });
  const after = (command: string[], flag: string) => command[command.indexOf(flag) + 1];
  test('a key is never an argument or a file; it is one variable', () => {
    const cases: [ToolAdapter, ProviderId][] = [[codex, 'openai'], ...[opencode, pi].flatMap((tool) => (['anthropic', 'openai', 'openrouter'] as const).map((p): [ToolAdapter, ProviderId] => [tool, p]))];
    for (const [tool, provider] of cases) for (const mode of ['build', 'review'] as const) {
      const call = tool.prepare(options({ mode, provider, key: 'KEYKEYKEY', model: 'm' }));
      assert.ok(!JSON.stringify([call.command, call.files, call.signInFiles]).includes('KEYKEYKEY'), tool.id);
      assert.equal(Object.values(call.env).filter((value) => value.includes('KEYKEYKEY')).length, 1, tool.id);
      assert.deepEqual(call.signInFiles, [], `${tool.id}: no own sign-in beside a key`);
      assert.ok(Object.values(call.env).some((value) => value.startsWith('/state/s1')), `${tool.id}: its own state folder`);
    }
  });
  test('with its own sign-in no key variable is set, and only sign-in files are opened', () => {
    const own = { claude: /^$/, codex: /^\/home\/me\/\.codex\/auth\.(json|lock)$/, opencode: /^$/, pi: /^$/ };
    for (const tool of tools) {
      const call = tool.prepare(options());
      assert.deepEqual(Object.keys(call.env).filter((name) => /KEY|TOKEN/.test(name)), [], tool.id);
      for (const { file } of call.signInFiles) assert.match(file, own[tool.id]);
    }
    assert.deepEqual(tools.map((tool) => tool.signInArgs), [['auth', 'login'], ['login'], null, null]);
  });
  test('the model is passed on, for a key with its provider', () => {
    assert.equal(after(claude.prepare(options({ model: 'opus' })).command, '--model'), 'opus');
    assert.equal(after(codex.prepare(options({ model: 'gpt-x' })).command, '-m'), 'gpt-x');
    for (const tool of [opencode, pi]) {
      assert.equal(after(tool.prepare(options({ model: 'm', provider: 'openrouter', key: 'k' })).command, '--model'), 'openrouter/m', tool.id);
      assert.equal(after(tool.prepare(options({ model: 'openai/m' })).command, '--model'), 'openai/m', tool.id);
    }
    for (const tool of tools) assert.ok(!tool.prepare(options()).command.some((x) => x === '--model' || x === '-m'), tool.id);
  });
  test('claude: file tools only, no rule skipped, and a reviewer that takes nothing from the project', () => {
    const build = claude.prepare(options()).command, review = claude.prepare(options({ mode: 'review' })).command;
    for (const flag of ['--tools', '--allowedTools']) assert.deepEqual([after(build, flag), after(review, flag)], ['Read,Edit,Write,Glob,Grep', 'Read,Glob,Grep']);
    assert.doesNotMatch([...build, ...review].join(' '), /skip-permissions|bypassPermissions/);
    assert.ok(review.includes('--safe-mode') && !build.includes('--safe-mode'));
    assert.equal(claude.wrap, false);
  });
  test('codex: its own sandbox is off only because ours is always on; a reviewer gets no project instructions', () => {
    const build = codex.prepare(options()).command, review = codex.prepare(options({ mode: 'review' })).command;
    assert.equal(codex.wrap, true);
    assert.ok(build.includes('--ignore-user-config') && build.includes('--ephemeral'));
    assert.ok(review.includes('project_doc_max_bytes=0') && review.includes('skills.include_instructions=false'));
    assert.ok(!build.includes('project_doc_max_bytes=0'));
  });
  test('pi: file tools only, no extensions or MCP servers, and a reviewer without context files', () => {
    const build = pi.prepare(options()).command, review = pi.prepare(options({ mode: 'review' })).command;
    assert.deepEqual([after(build, '--tools'), after(review, '--tools')], ['read,edit,write,grep,find,ls', 'read,grep,find,ls']);
    for (const flag of ['--no-extensions', '--no-skills', '--no-mcp', '--no-approve']) assert.ok(build.includes(flag) && review.includes(flag), flag);
    assert.ok(review.includes('--no-context-files') && !build.includes('--no-context-files'));
    assert.equal(pi.wrap, true);
  });
  test('opencode: no shell or web, project settings off, no free model; instruction files by name for the builder only', (t) => {
    const worktree = tempDir(t);
    put(worktree, { 'AGENTS.md': 'x' });
    const rules = (mode: 'build' | 'review') => {
      const call = opencode.prepare(options({ mode, worktree }));
      assert.equal(call.env['OPENCODE_CONFIG_PROJECT_DISABLE'], '1');
      assert.equal(call.env['OPENCODE_DISABLE_FREE_MODELS'], '1');
      const config = JSON.parse(Object.values(call.files)[0]!) as { instructions: string[]; permissions: { action: string; effect: string }[] };
      const allowed = (action: string) => config.permissions.findLast((p) => p.action === action || p.action === '*')!.effect === 'allow';
      return { instructions: config.instructions, allowed: ['read', 'edit', 'glob', 'grep', 'shell', 'webfetch', 'websearch', 'external_directory', 'task', 'anything'].filter(allowed) };
    };
    assert.deepEqual(rules('build'), { instructions: [join(worktree, 'AGENTS.md')], allowed: ['read', 'edit', 'glob', 'grep'] });
    assert.deepEqual(rules('review'), { instructions: [], allowed: ['read', 'glob', 'grep'] });
    assert.equal(opencode.wrap, true);
  });
  test('what we install is one exact version, and never claude', () => {
    assert.equal(claude.install, null);
    for (const tool of [codex, opencode, pi]) assert.match(tool.install!.version, /^\d+\.\d+\.\d+$/, tool.id);
  });
});

describe('reading what a tool printed', () => {
  test('claude', () => {
    const result = { type: 'result', subtype: 'success', is_error: false, result: 'done', total_cost_usd: 0.25, usage: { input_tokens: 1, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 7 }, modelUsage: { 'claude-x': {} } };
    assert.deepEqual(claude.read(`warning: something\n${lines(result)}`), { text: 'done', error: null, usage: { inputTokens: 111, outputTokens: 7, cachedInputTokens: 100, costUsd: 0.25 }, model: 'claude-x' });
    assert.match(claude.read(lines({ ...result, is_error: true, result: 'Credit balance is too low' })).error!, /Credit balance/);
    assert.ok(claude.read(lines({ type: 'result', subtype: 'error_max_turns', is_error: true })).error);
  });
  test('codex', () => {
    const start = [{ type: 'thread.started', thread_id: 'x' }, { type: 'turn.started' }, { type: 'item.completed', item: { type: 'reasoning', text: 'hm' } }, { type: 'item.completed', item: { type: 'agent_message', text: 'first' } }, { type: 'item.completed', item: { type: 'agent_message', text: 'last' } }];
    const done = { type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 40, output_tokens: 5 } };
    assert.deepEqual(codex.read(lines(...start, done)), { text: 'last', error: null, usage: { inputTokens: 50, outputTokens: 5, cachedInputTokens: 40, costUsd: null }, model: null });
    assert.equal(codex.read(lines({ type: 'error', message: 'Reconnecting... 1/5' }, ...start, done)).error, null, 'a retry that worked');
    assert.match(codex.read(lines(...start, { type: 'turn.failed', error: { message: 'usage limit' } })).error!, /usage limit/);
    assert.match(codex.read(lines({ type: 'error', message: 'no network' })).error!, /no network/);
    assert.ok(codex.read(lines(...start)).error, 'ended in the middle of a turn');
  });
  test('opencode', () => {
    const step = (input: number, cost: number) => ({ type: 'step_finish', part: { reason: 'stop', messageID: 'm1', cost, tokens: { input, output: 2, reasoning: 1, cache: { read: 10, write: 5 } } } });
    assert.deepEqual(opencode.read(lines({ type: 'step_start', part: {} }, { type: 'text', part: { text: 'I will read it first.', messageID: 'm1' } }, step(1, 0.5), { type: 'text', part: { text: 'a', messageID: 'm2' } }, { type: 'text', part: { text: 'b', messageID: 'm2' } }, step(2, 0.25))), { text: 'ab', error: null, usage: { inputTokens: 33, outputTokens: 6, cachedInputTokens: 20, costUsd: 0.75 }, model: null });
    assert.match(opencode.read(lines({ type: 'text', part: { text: 'a' } }, { type: 'error', error: { type: 'auth', message: 'bad key' } })).error!, /bad key/);
  });
  test('pi', () => {
    const message = (changes: object) => ({ type: 'message_end', message: { role: 'assistant', model: 'm1', content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'he' }, { type: 'text', text: 'llo' }], usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cost: { total: 0.5 } }, stopReason: 'stop', ...changes } });
    const user = { type: 'message_end', message: { role: 'user', content: [{ type: 'text', text: 'the prompt' }] } };
    assert.deepEqual(pi.read(lines(user, message({ stopReason: 'toolUse' }), message({}))), { text: 'hello', error: null, usage: { inputTokens: 16, outputTokens: 4, cachedInputTokens: 6, costUsd: 1 }, model: 'm1' });
    assert.match(pi.read(lines(user, message({ stopReason: 'error', errorMessage: '401 bad key' }))).error!, /401 bad key/);
    assert.equal(pi.read(lines(message({ stopReason: 'error', errorMessage: 'busy' }), message({}))).error, null, 'a retry that worked');
  });
  test('cut off by the length limit is a failure, however good the text looks', () => {
    const good = '{"summary":"ok","findings":[]}';
    const cut: [ToolAdapter, string][] = [
      [claude, lines({ type: 'result', is_error: false, stop_reason: 'max_tokens', result: good, usage: {} })],
      [opencode, lines({ type: 'text', part: { text: good, messageID: 'm1' } }, { type: 'step_finish', part: { reason: 'length', messageID: 'm1', tokens: {} } })],
      [pi, lines({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: good }], usage: {}, stopReason: 'length' } })],
    ];
    for (const [tool, output] of cut) assert.ok(tool.read(output).error, tool.id);
  });
  test('no output, garbage and odd types are an error, never an exception and never a result', () => {
    for (const tool of tools) for (const output of ['', 'Segmentation fault\n', '{"type":', 'null\n[]\n1\n"x"\n', lines({}), lines({ type: 'message_end', message: null }), lines({ type: 'item.completed', item: 5 }), lines({ type: 'text', part: [] })]) {
      const got = tool.read(output);
      assert.ok(got.error, `${tool.id}: ${output}`);
      assert.equal(got.text, '');
    }
  });
  test('sign-in status: only two words, whatever else the tool says', () => {
    const say = (changes: object) => JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max', email: 'someone@example.com', orgId: 'org-1', orgName: 'Someone', ...changes }, null, 2);
    const ask = (changes: object) => claude.status!.read(0, say(changes), say(changes));
    assert.deepEqual(ask({}), { signIn: 'in', billing: 'plan' });
    assert.deepEqual(ask({ authMethod: 'api_key', subscriptionType: null }), { signIn: 'in', billing: 'key' });
    assert.equal(ask({ loggedIn: false }).signIn, 'out');
    assert.deepEqual(claude.status!.read(1, 'unknown command', 'unknown command'), { signIn: 'unknown', billing: 'unknown' });
    assert.deepEqual(codex.status!.read(0, '', 'Logged in using ChatGPT'), { signIn: 'in', billing: 'plan' });
    assert.deepEqual(codex.status!.read(0, '', 'Logged in using an API key - sk-***'), { signIn: 'in', billing: 'key' });
    assert.equal(codex.status!.read(1, '', 'Not logged in').signIn, 'out');
    assert.equal(codex.status!.read(null, '', '').signIn, 'unknown');
    for (const tool of [opencode, pi]) assert.ok(tool.note);
  });
});
