import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { KEY_VARIABLES, jsonLines, number, object, qualified, string } from './adapter.ts';
import type { ToolAdapter } from './adapter.ts';

// The package's own launcher is a placeholder until its postinstall script copies the native program over
// it. We run the platform package's program directly, so no install script has to run. On Intel the
// baseline build is the one every processor can run.
const PLATFORM_PACKAGE = process.arch === 'arm64' ? 'cli-darwin-arm64' : 'cli-darwin-x64-baseline';

// `run --standalone` always takes a random port and puts its server in a process group of its own, which
// our group kill would miss. So the server is started here, on the one port the sandbox opens, and `run`
// is attached to it. $1 program, $2 port, $3 the server's output; the rest is the command.
const SERVE_AND_RUN = `program=$1; port=$2; log=$3; shift 3
"$program" serve --hostname 127.0.0.1 --port "$port" >"$log" 2>&1 &
server=$!
until /usr/bin/grep -q 'server listening on' "$log"; do
  if ! kill -0 "$server" 2>/dev/null; then /bin/cat "$log"; echo 'the OpenCode server did not start'; exit 1; fi
  /bin/sleep 0.2
done
"$program" "$@" --server "http://127.0.0.1:$port"
status=$?
kill -9 "$server"
exit $status`;

// Project config is off, and with it the project's instruction files. The builder gets them back by name;
// a reviewer must not take instructions from files the builder can write.
function instructionFiles(worktree: string): string[] {
  return ['AGENTS.md', 'CLAUDE.md']
    .map((name) => join(worktree, name))
    .filter((file) => lstatSync(file, { throwIfNoEntry: false })?.isFile()); // not a link out of the worktree
}

function config(mode: 'build' | 'review', worktree: string): string {
  const rule = (action: string, effect: 'allow' | 'deny') => ({ action, resource: '*', effect });
  return JSON.stringify({
    update: 'disable',
    instructions: mode === 'build' ? instructionFiles(worktree) : [],
    // The last matching rule wins. `edit` covers writing.
    permissions: [
      rule('*', 'deny'),
      rule('read', 'allow'),
      rule('edit', mode === 'build' ? 'allow' : 'deny'),
      rule('glob', 'allow'),
      rule('grep', 'allow'),
      rule('shell', 'deny'),
      rule('webfetch', 'deny'),
      rule('external_directory', 'deny'),
    ],
  });
}

export const opencode: ToolAdapter = {
  id: 'opencode',
  name: 'OpenCode',
  program: 'opencode',
  providers: ['anthropic', 'openai', 'openrouter'],
  install: { package: '@opencode/cli', version: '2.6.4', bin: `node_modules/@opencode/${PLATFORM_PACKAGE}/bin/opencode` },
  // It keeps its sign-in in one database with its settings and saved permissions, which an agent that
  // may write it could change for the user's own OpenCode.
  signInArgs: null,
  status: null,
  note: 'OpenCode runs here with an API key only: its sign-in is kept with its settings, which an agent must not change.',
  runsCommands: false,
  wrap: true,
  loopback: true,

  prepare({ mode, model, provider, key, stateDir, worktree, program, port }) {
    const env: Record<string, string> = {
      OPENCODE_CONFIG_DIR: join(stateDir, 'config'),
      // The repository must not override our permissions, add plugins or MCP servers.
      OPENCODE_CONFIG_PROJECT_DISABLE: '1',
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
      // Signed out, it would otherwise hand the code to a free hosted model.
      OPENCODE_DISABLE_FREE_MODELS: '1',
      OPENCODE_PASSWORD: randomUUID(),
    };
    if (key !== null && provider !== null) env[KEY_VARIABLES[provider]] = key;
    env.OPENCODE_DB = join(stateDir, 'opencode.db');
    for (const name of ['CONFIG', 'DATA', 'STATE', 'CACHE']) env[`XDG_${name}_HOME`] = join(stateDir, name.toLowerCase());
    return {
      command: [
        '/bin/sh', '-c', SERVE_AND_RUN, 'sh', program, String(port), join(stateDir, 'server.log'),
        'run', '--format', 'json', ...(model ? ['--model', qualified(provider, model)] : []),
      ],
      env,
      files: { 'config/opencode.json': config(mode, worktree) },
      signInFiles: [],
    };
  },

  read(output) {
    let text = '';
    let error: string | null = null;
    const total = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: null as number | null };
    let steps = 0;
    let message = '';
    let stopped = '';
    for (const event of jsonLines(output)) {
      const part = object(event.part);
      // Only the last message counts: earlier ones are the agent talking on its way.
      if (event.type === 'step_start') [text, message] = ['', ''];
      if (event.type === 'text') {
        if (string(part.messageID) !== message) [text, message] = ['', string(part.messageID)];
        text += string(part.text);
      }
      if (event.type === 'error') {
        const reported = object(event.error);
        error = string(reported.message) || string(reported.type) || 'opencode reported an error';
      }
      if (event.type === 'step_finish') {
        stopped = string(part.reason);
        const tokens = object(part.tokens);
        const cache = object(tokens.cache);
        steps += 1;
        total.inputTokens += number(tokens.input) + number(cache.read) + number(cache.write);
        total.cachedInputTokens += number(cache.read);
        total.outputTokens += number(tokens.output) + number(tokens.reasoning);
        if (typeof part.cost === 'number') total.costUsd = (total.costUsd ?? 0) + part.cost;
      }
    }
    if (!steps && !text) error ??= 'opencode gave no result';
    if (stopped === 'length') error ??= 'the reply was cut off by the length limit';
    return { text, error, usage: steps ? total : null, model: null };
  },
};
