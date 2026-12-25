// Stand-ins for the agent tools, npm, `open` and the Keychain, for tests of src/connections.
// No real tool is ever started and the login Keychain is never named: keys go to a keychain file of the test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { ProviderId, Run, Selection } from '../src/contract.ts';
import { createConnections } from '../src/connections/connections.ts';
import { cleanup, node, script, tempDir } from './helpers.ts';

/** What a fake tool does, read from a file at each start. */
export interface Behaviour {
  /** The answer; without it the tool answers with what it saw, as JSON (`Seen`). */
  text?: string;
  reviewText?: string;
  /** Reported in the tool's own way, with exit code 0. */
  error?: string;
  reviewError?: string;
  signedOut?: boolean;
  /** What `claude auth status` says, instead of a plan. */
  auth?: Record<string, unknown>;
  /** An Anthropic profile that Claude Code keeps itself. */
  profile?: string;
  /** Prints the key it was given: whole, and in pieces over both streams. */
  leak?: boolean;
  read?: string[];
  write?: string[];
  dial?: number[];
  /** JavaScript with `fs`, tried one by one. */
  code?: string[];
  /** Leaves a file in every folder its environment names. */
  leave?: boolean;
  /** Starts a process of its own session with this word on its command line, and leaves it running. */
  stray?: string;
  /** Written to the work folder in a build. */
  make?: Record<string, string>;
  /** In a build: writes `ready` to the work folder and waits until `go` is there. */
  hold?: boolean;
}
export interface Seen {
  tool: string; argv: string[]; env: string[]; cwd: string; read: string[]; wrote: string[]; done: string[]; dialled: (number | string)[]; prompt: string;
  /** What it finds where the tool looks for its own sign-in; null when nothing is there. */
  signIn: string | null;
  /** Folders where an earlier start left its file, and where this one did. */
  found: string[]; left: string[];
}

const FAKE = `
const fs = require('node:fs'), http = require('node:http'), path = require('node:path'), { spawn } = require('node:child_process');
const tool = path.basename(process.argv[1]), a = process.argv.slice(2), env = process.env;
const be = JSON.parse(fs.readFileSync(path.join(path.dirname(process.argv[1]), 'behave.json'), 'utf8'));
const out = (text) => new Promise((done) => process.stdout.write(text, done)), err = (text) => new Promise((done) => process.stderr.write(text, done));
const line = (value) => out(JSON.stringify(value) + '\\n'), nap = (ms) => new Promise((done) => setTimeout(done, ms));
const attempt = (list, act) => (list || []).filter((x) => { try { act(x); return true; } catch { return false; } });
const get = (url) => new Promise((done) => http.get(url, (r) => { r.resume(); done(true); }).on('error', () => done(false)));
(async () => {
  if (a[0] === '--version') return out(tool + ' 1.2.3\\nsecond line\\n');
  if (tool === 'claude' && a.includes('auth')) {
    // Like the real one, it goes by its settings file first, unless --restricted leaves that out.
    let settings = {}; try { settings = JSON.parse(fs.readFileSync(path.join(env.CLAUDE_CONFIG_DIR || env.HOME + '/.claude', 'settings.json'), 'utf8')) || {}; } catch {}
    const set = a.includes('--restricted') ? {} : settings.env || {}, cloud = ['BEDROCK', 'VERTEX', 'FOUNDRY'].find((name) => set['CLAUDE_CODE_USE_' + name]), token = ['ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'].find((name) => set[name]);
    const profile = set.ANTHROPIC_PROFILE || be.profile;
    if (a.includes('--text')) return out('Email: someone@example.com\\n' + (token ? 'Auth token: ' + token + '\\n' : profile ? 'Profile: ' + profile + '\\n' : ''));
    if (cloud) return line({ loggedIn: true, authMethod: 'third_party', apiProvider: cloud.toLowerCase() });
    if (token || profile) return line({ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty' });
    if (set.ANTHROPIC_API_KEY) return line({ loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' });
    if (settings.apiKeyHelper && !a.includes('--restricted')) return line({ loggedIn: true, authMethod: 'api_key_helper', apiProvider: 'firstParty', apiKeySource: 'apiKeyHelper' });
  }
  if (tool === 'claude' && a[0] === 'auth') return line({ loggedIn: !be.signedOut, authMethod: 'claude.ai', subscriptionType: 'max', ...be.auth, email: 'someone@example.com', orgId: 'org-1' });
  if (tool === 'codex' && a[0] === 'login') { await err(be.signedOut ? 'Not logged in someone@example.com\\n' : 'Logged in using ChatGPT\\n'); process.exitCode = be.signedOut ? 1 : 0; return; }
  if (tool === 'opencode' && a[0] === 'auth') return out(be.signedOut ? 'No authenticated integrations\\n' : '1 integration\\n');
  if (tool === 'opencode' && a[0] === 'serve') { http.createServer((q, r) => r.end('mine')).listen(Number(a[a.indexOf('--port') + 1]), '127.0.0.1', () => console.log('server listening on http')); return; }
  const prompt = fs.readFileSync(0, 'utf8'), review = prompt.startsWith('Review');
  const key = env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY || env.OPENROUTER_API_KEY || env.CODEX_API_KEY || '';
  if (!review) for (const [name, text] of Object.entries(be.make || {})) fs.writeFileSync(name, text);
  if (be.hold && !review) { fs.writeFileSync('ready', ''); while (!fs.existsSync('go')) await nap(20); }
  if (be.stray) await new Promise((done) => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', be.stray], { detached: true, stdio: 'ignore' }).on('spawn', done).unref());
  const dialled = [];
  for (const port of be.dial || []) if (await get('http://127.0.0.1:' + port)) dialled.push(port);
  if (tool === 'opencode' && await get(a[a.indexOf('--server') + 1])) dialled.push('own server');
  const signInFile = { claude: [], codex: [env.CODEX_HOME || env.HOME + '/.codex', 'auth.json'], opencode: [env.XDG_DATA_HOME || env.HOME + '/.local/share', 'opencode/auth.json'], pi: [env.PI_CODING_AGENT_DIR || env.HOME + '/.pi/agent', 'auth.json'] }[tool];
  let signIn = null; try { signIn = fs.readFileSync(path.join(...signInFile), 'utf8'); } catch {}
  const folders = Object.keys(env).filter((name) => /HOME$|_DIR$|^TMPDIR$/.test(name)).map((name) => env[name]);
  const found = folders.filter((folder) => fs.existsSync(path.join(folder, 'left-behind')));
  const left = be.leave ? attempt(folders, (folder) => { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(path.join(folder, 'left-behind'), 'x'); }) : [];
  const seen = { tool, argv: a, env: Object.keys(env).sort(), cwd: process.cwd(), dialled, prompt: prompt.slice(0, 300), signIn, found, left,
    done: attempt(be.code, (code) => eval(code)), read: attempt(be.read, (p) => fs.readFileSync(p)), wrote: attempt(be.write, (p) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'x'); }) };
  const cut = Math.floor(key.length / 2);
  if (be.leak) {
    await err('key: ' + key.slice(0, cut)); await nap(60); await err(key.slice(cut) + '\\n');
    await out('key: ' + key.slice(0, 3)); await nap(60); await out(key.slice(3) + '\\n' + JSON.stringify({ note: key }) + '\\n' + 'x'.repeat(8000 - cut) + key + '\\n');
  }
  const text = (review && be.reviewText) || be.text || JSON.stringify(seen), told = be.leak ? text + ' ' + key : text;
  const why = (review && be.reviewError) || be.error, error = why && (be.leak ? why + ' ' + key : why);
  if (tool === 'claude') await line({ type: 'result', is_error: !!error, result: error || told, total_cost_usd: 0.5, usage: { input_tokens: 1, cache_read_input_tokens: 2, output_tokens: 3 }, modelUsage: { 'claude-x': {} } });
  if (tool === 'codex') { if (error) return line({ type: 'turn.failed', error: { message: error } }); await line({ type: 'item.completed', item: { type: 'agent_message', text: told } }); await line({ type: 'turn.completed', usage: { input_tokens: 3, cached_input_tokens: 2, output_tokens: 3 } }); }
  if (tool === 'opencode') { if (error) return line({ type: 'error', error: { type: 'x', message: error } }); await line({ type: 'text', part: { text: told, messageID: 'm1' } }); await line({ type: 'step_finish', part: { reason: 'stop', messageID: 'm1', cost: 0.5, tokens: { input: 1, output: 3, reasoning: 0, cache: { read: 2, write: 0 } } } }); }
  if (tool === 'pi') await line({ type: 'message_end', message: { role: 'assistant', model: 'm1', content: [{ type: 'text', text: error ? '' : told }], stopReason: error ? 'error' : 'stop', errorMessage: error, usage: { input: 1, output: 3, cacheRead: 2, cacheWrite: 0, cost: { total: 0.5 } } } });
})();`;

// Unpacks first and waits after that, so an install can be looked at half way.
const NPM = `const fs = require('node:fs'), path = require('node:path'); const here = path.dirname(process.argv[1]), a = process.argv.slice(2);
fs.appendFileSync(path.join(here, 'npm.log'), JSON.stringify({ argv: a, env: Object.keys(process.env) }) + '\\n');
const folder = a[a.indexOf('--prefix') + 1], be = JSON.parse(fs.readFileSync(path.join(here, 'npm.json'), 'utf8'));
for (const bin of be.bins) { fs.mkdirSync(path.dirname(path.join(folder, bin)), { recursive: true }); fs.writeFileSync(path.join(folder, bin), be.program || '#!/bin/sh\\necho own 9.9\\n', { mode: 0o755 }); }
fs.writeFileSync(path.join(here, 'npm.unpacked'), '');
const end = () => { if (!fs.existsSync(path.join(here, 'npm.go'))) return setTimeout(end, 20);
  if (be.fail) { console.error('first line\\n'.repeat(3000) + 'npm error code E404 ' + be.fail); process.exit(1); } };
end();`;

const TOOLS = ['claude', 'codex', 'opencode', 'pi'];
/** Folders the spec has us search and that a test cannot replace: a real tool there would be started. */
const realOnes = TOOLS.filter((tool) => ['/opt/homebrew/bin', '/usr/local/bin'].some((folder) => existsSync(join(folder, tool))));

/** A home folder that holds everything: the tools, the data folder and the agent's work folder. */
export function workshop(t: TestContext, options: { tools?: string[]; keychain?: boolean; folder?: string; env?: Record<string, string> } = {}) {
  const tools = options.tools ?? TOOLS;
  assert.deepEqual(realOnes.filter((tool) => !tools.includes(tool)), [], 'installed for real on this machine, so its absence cannot be tested');
  const root = realpathSync(tempDir(t));
  const home = join(root, options.folder ?? 'home');
  const [bin, dataDir, work, side] = ['bin', 'data', 'work', 'side'].map((name) => join(home, name)) as [string, string, string, string];
  for (const folder of [bin, dataDir, work, side, join(home, 'Library/Preferences')]) mkdirSync(folder, { recursive: true });
  const env = (values: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(values)) {
      const old = process.env[name];
      const set = (to: string | undefined) => { if (to === undefined) delete process.env[name]; else process.env[name] = to; };
      set(value);
      cleanup(t, () => set(old));
    }
  };
  // The sandbox works out from HOME what to close; the others would move a tool's sign-in.
  env({ HOME: home, CODEX_HOME: undefined, CLAUDE_CONFIG_DIR: undefined, XDG_CONFIG_HOME: undefined, XDG_DATA_HOME: undefined, FACTORY_CLAUDE_ENV: undefined, ...options.env });
  const behave = (value: Behaviour) => writeFileSync(join(bin, 'behave.json'), JSON.stringify(value));
  behave({});
  for (const tool of tools) script(join(bin, tool), `#!${node}\n${FAKE}`);
  script(join(side, 'npm'), `#!${node}\n${NPM}`);
  script(join(side, 'open'), `#!/bin/sh\nprintf '%s\\n' "$@" >> "$(dirname "$0")/open.log"\n`);
  script(join(side, 'security'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$(dirname "$0")/security.log"\nexec /usr/bin/security "$@"\n`);

  const keychain = join(root, 'throwaway.keychain-db');
  const security = (...args: string[]) => execFileSync('/usr/bin/security', args, { env: { HOME: home, PATH: '/usr/bin:/bin' }, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (options.keychain) {
    security('create-keychain', '-p', 'pw', keychain);
    cleanup(t, () => security('delete-keychain', keychain));
    security('set-keychain-settings', keychain); // no lock after a while
  }
  const connect = () => createConnections({ dataDir, home, path: `${bin}:/usr/bin:/bin`, keychain, programs: { security: join(side, 'security'), open: join(side, 'open'), npm: join(side, 'npm') } });
  const connections = connect();
  const log = (name: string) => (existsSync(join(side, name)) ? readFileSync(join(side, name), 'utf8') : '');
  const run = { id: 'r1', title: 'TITLE_X', description: 'DESC_X', state: 'BUILDING', attempt: 1, triesUsed: 1, feedback: null } as Run;
  const worker = connections.worker();
  const never = new AbortController().signal;
  return {
    bin, home, dataDir, work, side, keychain, security, connections, connect, behave, env, log, run, worker,
    choose: (tool: Selection['tool'], changes: Partial<Selection> = {}) => connections.select({ tool, auth: 'own', provider: null, model: null, ...changes }),
    withKey: (tool: Selection['tool'], provider: ProviderId, model: string | null = 'm') => connections.select({ tool, auth: 'key', provider, model }),
    build: (signal = never) => worker.pin().build({ run, worktreePath: work }, signal),
    review: (diff = 'DIFF_X', signal = never) => worker.pin().review({ run, worktreePath: work, diff }, signal),
  };
}

/** Made of characters that JSON, a shell and a regular expression each treat in their own way. */
export const KEY = 'sk-"q\\uo\'te$&-0123456789abcdef';
/** Each tool that takes a key, with a provider and the variable the key goes into. */
export const keyed: [Selection['tool'], ProviderId, string][] = [['codex', 'openai', 'CODEX_API_KEY'], ['opencode', 'openrouter', 'OPENROUTER_API_KEY'], ['pi', 'anthropic', 'ANTHROPIC_API_KEY']];
export type Shop = ReturnType<typeof workshop>;
export const seenIn = (text: string) => JSON.parse(text) as Seen;
/** A workshop with this tool chosen, and signed in this way. */
export async function ready(t: TestContext, tool: 'codex' | 'opencode' | 'pi', auth: 'own' | 'key'): Promise<Shop> {
  const w = workshop(t, { keychain: auth === 'key' });
  if (auth === 'own') await w.choose(tool);
  else {
    const provider = keyed.find(([id]) => id === tool)![1];
    await w.connections.saveKey(provider, KEY);
    await w.withKey(tool, provider);
  }
  return w;
}

const SECRET = '0123456789abcdef';
const HEX = Buffer.from(KEY).toString('hex');
/** Every file below a folder, as one text. */
export const contents = (folder: string) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => `${e.name}\n${readFileSync(join(e.parentPath, e.name), 'latin1')}`).join('\n');
/** Fails when the key, or its hex form, is in there. */
export const clean = (what: string, value: unknown) => { const text = typeof value === 'string' ? value : JSON.stringify(value); assert.ok(!text.includes(SECRET) && !text.toLowerCase().includes(HEX), `the key is in ${what}`); };

/** The tools that run in our sandbox, with each way to sign in. */
export const wrapped = [['codex', 'own'], ['codex', 'key'], ['opencode', 'key'], ['pi', 'key']] as const;
