/**
 * The variables that choose how Claude Code signs in (SPEC.md, "Claude Code is run as the user set it up").
 * Their values never reach the agent, so only the names are passed on, to say that they are set.
 */
const NAMES = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_PROFILE', 'ANTHROPIC_FEDERATION_RULE_ID',
];

/** The listed names that are set in `env`, or were named to us by whoever started us. */
export function claudeEnvNames(env: NodeJS.ProcessEnv): string[] {
  const named = (env.FACTORY_CLAUDE_ENV ?? '').split(',').map((name) => name.trim());
  return NAMES.filter((name) => named.includes(name) || !['', '0', 'false'].includes(env[name] ?? ''));
}
