import { jsonLines, number, object, string } from './adapter.ts';
import type { Ask, Sign, ToolAdapter } from './adapter.ts';

export function unsupported(way: string): Sign {
  const reason =
    `Claude Code is set to sign in with ${way}, which is not supported yet: the factory starts it with a short ` +
    'environment and in its restricted mode, so that would be left out.';
  return { signIn: 'unsupported', billing: 'unknown', reason };
}

const CLOUDS: Record<string, string> = { bedrock: 'Amazon Bedrock', vertex: 'Google Vertex AI', foundry: 'Microsoft Foundry' };
const SAVED_KEY = '/login managed key';

// The JSON reply does not say whether a token is from a stored Anthropic profile or from a variable; the
// text reply does. It also names the account, so only the start of two lines leaves this function.
async function profileOrToken(ask: Ask): Promise<Sign> {
  const line = async (flags: string[]) => {
    const { stdout } = await ask([...flags, 'auth', 'status', '--text']);
    return stdout.split('\n').find((text) => /^(Profile|Auth token):/.test(text)) ?? '';
  };
  const set = await line([]);
  const token = /^Auth token: (CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_AUTH_TOKEN)\b/.exec(set)?.[1];
  if (token) return unsupported(token);
  if (!set.startsWith('Profile:')) return { signIn: 'unknown', billing: 'unknown' };
  // As a stage runs it: a profile chosen in the settings file is not the one found then.
  if ((await line(['--restricted', '--safe-mode'])) !== set) {
    // `env-…` is how it names a sign-in made of federation variables.
    const federation = set.startsWith('Profile: env-');
    return unsupported(federation ? 'ANTHROPIC_FEDERATION_RULE_ID' : 'a profile chosen in your Claude settings');
  }
  return { signIn: 'in', billing: 'unknown' };
}

export const claude: ToolAdapter = {
  id: 'claude',
  name: 'Claude Code',
  program: 'claude',
  providers: [],
  install: null,
  signInArgs: ['auth', 'login'],
  status: {
    args: ['auth', 'status', '--json'],
    // The reply also holds an email address and organisation ids: only these fields are looked at.
    read(_exitCode, stdout) {
      const reply = jsonLines(stdout.replace(/\n/g, ' '))[0] ?? {};
      if (reply.loggedIn === false) return { signIn: 'out', billing: 'unknown' };
      if (reply.loggedIn !== true) return { signIn: 'unknown', billing: 'unknown' };
      const provider = string(reply.apiProvider);
      if (provider && provider !== 'firstParty') return unsupported(CLOUDS[provider] ?? 'another provider');
      const method = string(reply.authMethod);
      const keyFrom = string(reply.apiKeySource);
      if (method === 'api_key_helper') return unsupported('apiKeyHelper');
      if (method === 'api_key') {
        if (keyFrom && keyFrom !== SAVED_KEY) return unsupported(keyFrom === 'ANTHROPIC_API_KEY' ? keyFrom : 'an API key from your settings');
        return { signIn: 'in', billing: 'key' };
      }
      if (method !== 'claude.ai') return { signIn: 'unknown', billing: 'unknown' };
      // With a saved key beside the plan, the reply does not say which of the two pays.
      return { signIn: 'in', billing: string(reply.subscriptionType) && !keyFrom ? 'plan' : 'unknown' };
    },
    async confirm(sign, stdout, ask) {
      const reply = jsonLines(stdout.replace(/\n/g, ' '))[0] ?? {};
      return sign.signIn === 'unknown' && reply.authMethod === 'oauth_token' ? profileOrToken(ask) : sign;
    },
  },
  signedOutHint: 'A Console account signs in with `claude auth login --console`.',
  note: null,
  // Its own --restricted mode confines it, and our sandbox would cut it off from its Keychain sign-in.
  runsCommands: false,
  wrap: false,
  loopback: false,

  prepare({ mode, model, program }) {
    const tools = mode === 'build' ? 'Read,Edit,Write,Glob,Grep' : 'Read,Glob,Grep';
    return {
      // --restricted ignores settings files (the worktree's hooks and allow rules) and confines the file tools to it.
      command: [
        program,
        '-p',
        '--restricted',
        // The builder can write CLAUDE.md, skills and the like: the reviewer takes none of them.
        ...(mode === 'review' ? ['--safe-mode'] : []),
        '--strict-mcp-config',
        '--no-session-persistence',
        '--permission-mode', 'dontAsk',
        '--tools', tools,
        '--allowedTools', tools,
        '--output-format', 'json',
        ...(model ? ['--model', model] : []),
      ],
      env: {},
      files: {},
      signInFiles: [],
    };
  },

  read(output) {
    const result = jsonLines(output).findLast((line) => line.type === 'result' || 'is_error' in line);
    if (!result) return { text: '', error: 'claude gave no result', usage: null, model: null };
    const text = string(result.result);
    const usage = object(result.usage);
    const cached = number(usage.cache_read_input_tokens);
    const models = Object.keys(object(result.modelUsage));
    const failure = result.is_error === true ? text || string(result.subtype) || 'claude reported an error' : null;
    return {
      text,
      error: failure ?? (result.stop_reason === 'max_tokens' ? 'the reply was cut off by the length limit' : null),
      usage: result.usage
        ? {
            inputTokens: number(usage.input_tokens) + number(usage.cache_creation_input_tokens) + cached,
            outputTokens: number(usage.output_tokens),
            cachedInputTokens: cached,
            costUsd: typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null,
          }
        : null,
      model: models.length === 1 ? models[0]! : null,
    };
  },
};
