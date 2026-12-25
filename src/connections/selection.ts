import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProviderId, Selection, ToolId } from '../contract.ts';

const PROVIDERS: Record<ToolId, readonly ProviderId[]> = {
  demo: [],
  claude: [],
  codex: ['openai'],
  opencode: ['anthropic', 'openai', 'openrouter'],
  pi: ['anthropic', 'openai', 'openrouter'],
};
const MODEL = /^(?!-)[A-Za-z0-9._:/@#-]{1,200}$/;

/** The selection, or a sentence saying what is wrong with it. */
export function parseSelection(value: unknown): Selection | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'a selection must be an object';
  if (Object.keys(value).sort().join() !== 'auth,model,provider,tool') {
    return 'a selection has exactly the fields tool, auth, provider and model';
  }
  const { tool, auth, provider, model } = value as Record<string, unknown>;
  if (typeof tool !== 'string' || !Object.hasOwn(PROVIDERS, tool)) return 'unknown tool';
  const id = tool as ToolId;
  if (id === 'demo') {
    if (auth !== 'none' || provider !== null || model !== null) return 'demo takes no sign-in, provider or model';
  } else if (auth === 'own') {
    if (id === 'opencode' || id === 'pi') return `${id} has no sign-in of its own here; use an API key`;
    if (provider !== null) return 'no provider goes with the tool\'s own sign-in';
  } else if (auth === 'key') {
    if (!PROVIDERS[id].includes(provider as ProviderId)) return `${id} cannot use a key from that provider`;
    if (model === null && (id === 'opencode' || id === 'pi')) return `${id} with a key needs a model`;
  } else {
    return 'unknown sign-in kind';
  }
  if (model !== null && (typeof model !== 'string' || !MODEL.test(model))) return 'not a valid model name';
  return { tool: id, auth, provider, model } as Selection;
}

const file = (dataDir: string) => join(dataDir, 'connections.json');

/** Null when nothing is selected, or what the file holds is not valid. */
export function readSelection(dataDir: string): Selection | null {
  try {
    const parsed = parseSelection(JSON.parse(readFileSync(file(dataDir), 'utf8')));
    return typeof parsed === 'string' ? null : parsed;
  } catch {
    return null;
  }
}

export function writeSelection(dataDir: string, selection: Selection): void {
  const temporary = `${file(dataDir)}.tmp`;
  writeFileSync(temporary, JSON.stringify(selection));
  renameSync(temporary, file(dataDir));
}
