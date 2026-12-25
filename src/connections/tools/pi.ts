import { KEY_VARIABLES, jsonLines, number, object, qualified, string } from './adapter.ts';
import type { Json, ToolAdapter } from './adapter.ts';

export const pi: ToolAdapter = {
  id: 'pi',
  name: 'Pi',
  program: 'pi',
  providers: ['anthropic', 'openai', 'openrouter'],
  install: { package: '@earendil-works/pi-coding-agent', version: '1.10.0', bin: 'node_modules/.bin/pi' },
  // Its sign-in file can hold commands that Pi runs later: an agent that may write it could get out.
  signInArgs: null,
  status: null,
  note: 'Pi runs here with an API key only: an agent that could write its sign-in file could get out of the sandbox.',
  runsCommands: false,
  wrap: true,
  loopback: false,

  prepare({ mode, model, provider, key, stateDir, program }) {
    const env: Record<string, string> = { PI_CODING_AGENT_DIR: stateDir };
    if (key !== null && provider !== null) env[KEY_VARIABLES[provider]] = key;
    return {
      command: [
        program,
        '-p',
        '--mode', 'json',
        '--no-session',
        '--no-extensions',
        '--no-skills',
        '--no-prompt-templates',
        // AGENTS.md and CLAUDE.md, which the builder can write.
        ...(mode === 'review' ? ['--no-context-files'] : []),
        '--no-themes',
        '--no-mcp',
        '--no-approve',
        '--offline',
        '--tools', mode === 'build' ? 'read,edit,write,grep,find,ls' : 'read,grep,find,ls',
        ...(model ? ['--model', qualified(provider, model)] : []),
      ],
      env,
      files: {},
      signInFiles: [],
    };
  },

  // Pi can exit with 0 after a provider error, so the errors are read from the events.
  read(output) {
    let text = '';
    let error: string | null = null;
    let model: string | null = null;
    const total = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: null as number | null };
    let messages = 0;
    for (const event of jsonLines(output)) {
      if (event.type === 'auto_retry_end' && event.success === false) {
        error = string(event.finalError) || 'pi gave up after retrying';
      }
      const message = object(event.message);
      if (event.type !== 'message_end' || message.role !== 'assistant') continue;
      messages += 1;
      const content = Array.isArray(message.content) ? message.content.map(object) : [];
      text = content.filter((c: Json) => c.type === 'text').map((c) => string(c.text)).join('');
      model = string(message.model) || model;
      const failed = message.stopReason === 'error' || message.stopReason === 'aborted';
      error = failed
        ? string(message.errorMessage) || 'pi: the provider request failed'
        : message.stopReason === 'length' ? 'the reply was cut off by the length limit' : null;
      const usage = object(message.usage);
      const cached = number(usage.cacheRead);
      total.inputTokens += number(usage.input) + cached + number(usage.cacheWrite);
      total.cachedInputTokens += cached;
      total.outputTokens += number(usage.output);
      const cost = object(usage.cost).total;
      if (typeof cost === 'number') total.costUsd = (total.costUsd ?? 0) + cost;
    }
    if (!messages) error ??= 'pi gave no result';
    return { text, error, usage: messages ? total : null, model };
  },
};
