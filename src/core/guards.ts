import { isAbsolute } from 'node:path';
import type { FactoryConfig, Finding, Review } from '../contract.ts';

// Lower then upper, so that letters with several lower-case forms (ς and σ, ſ and s) compare equal.
const fold = (path: string) => path.normalize('NFC').toLowerCase().toUpperCase().normalize('NFC');
const withoutSlash = (path: string) => path.replace(/\/$/, '');

export function touchedProtected(changedFiles: string[], protectedPaths: string[]): string[] {
  const entries = protectedPaths.map((p) => fold(withoutSlash(p)));
  return changedFiles.filter((file) => {
    const f = fold(file);
    // The last case: a file or link put where a protected path's parent folder belongs.
    return entries.some((p) => f === p || f.startsWith(`${p}/`) || p.startsWith(`${f}/`));
  });
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const hasKeys = (v: unknown, keys: string[]): v is Record<string, unknown> =>
  isObject(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));

const isFinding = (f: unknown): f is Finding =>
  hasKeys(f, ['severity', 'file', 'message']) &&
  (f.severity === 'blocking' || f.severity === 'advice') &&
  (f.file === null || typeof f.file === 'string') &&
  typeof f.message === 'string';

export function parseReview(output: string): Review | null {
  const text = output.trim();
  const body = /^```json[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(text)?.[1] ?? text;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  if (!hasKeys(value, ['summary', 'findings'])) return null;
  const { summary, findings } = value;
  if (typeof summary !== 'string' || !Array.isArray(findings) || !findings.every(isFinding)) return null;
  return { summary, findings };
}

const CONFIG_KEYS = [
  'repoPath', 'baseBranch', 'checks', 'protectedPaths',
  'maxAttempts', 'maxActiveRuns', 'stageTimeoutMs', 'worker',
];

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isCount = (v: unknown, min: number): boolean => Number.isInteger(v) && (v as number) >= min;

export function parseConfig(value: unknown): { ok: true; config: FactoryConfig } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!isObject(value)) return fail('config must be an object');
  const unknown = Object.keys(value).find((k) => !CONFIG_KEYS.includes(k));
  if (unknown !== undefined) return fail(`unknown key: ${unknown}`);
  const missing = CONFIG_KEYS.find((k) => !Object.hasOwn(value, k));
  if (missing !== undefined) return fail(`missing key: ${missing}`);

  const { repoPath, baseBranch, checks, protectedPaths, maxAttempts, maxActiveRuns, stageTimeoutMs, worker } = value;
  if (!isText(repoPath) || !isAbsolute(repoPath)) return fail('repoPath must be an absolute path');
  if (!isText(baseBranch)) return fail('baseBranch must be a non-empty string');
  if (!Array.isArray(checks) || checks.length === 0) return fail('checks must have at least one check');
  const names = new Set<string>();
  for (const check of checks) {
    if (!hasKeys(check, ['name', 'command'])) return fail('each check needs exactly name and command');
    const { name, command } = check;
    if (!isText(name)) return fail('check name must be a non-empty string');
    if (names.has(name)) return fail(`duplicate check name: ${name}`);
    names.add(name);
    if (!Array.isArray(command) || command.length === 0 || !command.every(isText)) {
      return fail(`check ${name}: command must be non-empty strings`);
    }
  }
  if (!Array.isArray(protectedPaths) || !protectedPaths.every(isText)) {
    return fail('protectedPaths must be a list of non-empty strings');
  }
  // A leading "/" or "./" shows up as an empty or "." part too.
  const unmatchable = protectedPaths.find((p) =>
    withoutSlash(p).split('/').some((part) => part === '' || part === '.' || part === '..'),
  );
  if (unmatchable !== undefined) return fail(`protected path can never match: ${unmatchable}`);
  if (!isCount(maxAttempts, 1)) return fail('maxAttempts must be an integer >= 1');
  if (!isCount(maxActiveRuns, 1)) return fail('maxActiveRuns must be an integer >= 1');
  // A timer set longer than about 24 days fires at once; a day is plenty.
  if (!isCount(stageTimeoutMs, 1000) || (stageTimeoutMs as number) > 86_400_000) {
    return fail('stageTimeoutMs must be an integer from 1000 to 86400000');
  }
  if (worker !== 'demo' && worker !== 'claude') return fail('worker must be "demo" or "claude"');
  return { ok: true, config: value as unknown as FactoryConfig };
}
