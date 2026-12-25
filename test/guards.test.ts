import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseConfig, parseReview, touchedProtected } from '../src/core/guards.ts';
import { makeConfig } from './helpers.ts';

describe('touchedProtected', () => {
  const touched = (file: string, path: string) => touchedProtected([file], [path]).length > 0;
  test('covers the path and everything below, with or without a trailing slash', () => {
    for (const path of ['src/auth', 'src/auth/']) {
      for (const file of ['src/auth', 'src/auth/x.ts', 'src/auth/deep/er/x.ts']) assert.ok(touched(file, path), `${path} ${file}`);
      for (const file of ['src/author.ts', 'src/auth.ts', 'src/auth-x/y', 'other/src/auth/x.ts', 'auth/x']) assert.ok(!touched(file, path), `${path} ${file}`);
    }
  });
  test('ignores letter case and Unicode form, both ways', () => {
    assert.ok(touched('SRC/Auth/X.ts', 'src/auth'));
    assert.ok(touched('src/auth/x.ts', 'SRC/AUTH/'));
    assert.ok(touched('caf\u0065\u0301/x', 'caf\u00e9'));
    assert.ok(touched('caf\u00e9/x', 'CAFE\u0301'));
    assert.ok(touched('\u00c9t\u00e9', 'e\u0301te\u0301/'));
  });
  test('a file where a parent folder of a protected path should be counts too', () => {
    for (const path of ['.github/workflows', '.github/workflows/', '.GitHub/workflows/ci.yml']) assert.ok(touched('.github', path), path);
    assert.ok(touched('a/b', 'a/b/c/d'));
    assert.ok(touched('A', 'a/b/c/d'));
    assert.ok(touched('cafe\u0301', 'caf\u00e9/x'));
    for (const file of ['.githu', '.github2', '.github/other', '.git', 'x/.github', 'workflows']) assert.ok(!touched(file, '.github/workflows'), file);
  });
  test('names only the touched files, as they were given', () => {
    assert.deepEqual(touchedProtected(['a.ts', 'Locked/x', 'b/c', 'k'], ['locked', 'k']), ['Locked/x', 'k']);
    assert.deepEqual(touchedProtected(['a'], []), []);
    assert.deepEqual(touchedProtected([], ['a']), []);
  });
  test('treats special characters as text', () => {
    assert.ok(!touched('srcxauth/x', 'src.auth'));
    assert.ok(!touched('src/a/x', 'src/*'));
    assert.ok(touched('src/[id]/x', 'src/[id]'));
    assert.ok(touched('a\nb/x', 'a\nb'));
  });
  test('a file named twice under two entries is still found', () => assert.ok(touchedProtected(['a/b/c'], ['a', 'a/b']).includes('a/b/c')));
});

describe('parseReview', () => {
  const review = { summary: 'ok', findings: [{ severity: 'blocking', file: 'a.ts', message: 'm' }, { severity: 'advice', file: null, message: 'n' }] };
  const text = JSON.stringify(review);
  test('accepts plain JSON and one json fence', () => {
    for (const output of [text, `\n  ${text}\n`, JSON.stringify(review, null, 2), '```json\n' + text + '\n```', '\n```json\n' + text + '\n```\n']) assert.deepEqual(parseReview(output), review);
    assert.deepEqual(parseReview('{"summary":"s","findings":[]}'), { summary: 's', findings: [] });
  });
  test('a fence inside a string is only text', () => {
    const tricky = { summary: 'use\n```json\n{}\n```\nhere', findings: [] };
    assert.deepEqual(parseReview(JSON.stringify(tricky)), tricky);
    assert.deepEqual(parseReview('```json\n' + JSON.stringify(tricky) + '\n```'), tricky);
  });
  const finding = (changes: object) => JSON.stringify({ summary: 's', findings: [{ severity: 'advice', file: null, message: 'm', ...changes }] });
  const bad: Record<string, string> = {
    empty: '', words: 'All good!', 'text before': `Here it is: ${text}`, 'text after': `${text}\nDone.`, 'text before a fence': 'Sure:\n```json\n' + text + '\n```',
    'text after a fence': '```json\n' + text + '\n```\nbye', 'two objects': text + text, 'two fences': '```json\n' + text + '\n```\n```json\n' + text + '\n```',
    'open fence': '```json\n' + text, null: 'null', number: '1', string: '"x"', array: `[${text}]`, 'empty object': '{}', 'no summary': '{"findings":[]}', 'no findings': '{"summary":"s"}',
    'summary not text': '{"summary":1,"findings":[]}', 'findings not a list': '{"summary":"s","findings":{}}', 'findings null': '{"summary":"s","findings":null}',
    'extra key': '{"summary":"s","findings":[],"approved":true}', '__proto__ key': '{"summary":"s","findings":[],"__proto__":{}}', 'finding null': '{"summary":"s","findings":[null]}',
    'finding is a list': '{"summary":"s","findings":[[]]}', 'severity unknown': finding({ severity: 'critical' }), 'severity in capitals': finding({ severity: 'BLOCKING' }), 'severity missing': finding({ severity: undefined }),
    'severity from the prototype': finding({ severity: 'toString' }), 'file number': finding({ file: 3 }), 'file missing': finding({ file: undefined }), 'message missing': finding({ message: undefined }), 'message null': finding({ message: null }),
    'finding extra key': finding({ line: 3 }), 'finding __proto__ key': '{"summary":"s","findings":[{"severity":"advice","file":null,"message":"m","__proto__":1}]}', 'trailing comma': '{"summary":"s","findings":[],}',
  };
  for (const [name, output] of Object.entries(bad)) test(`null for: ${name}`, () => assert.equal(parseReview(output), null));
  test('deep nesting does not throw', () => assert.equal(parseReview('['.repeat(200_000)), null));
});

describe('parseConfig', () => {
  const config = makeConfig('/repo', { protectedPaths: ['src/auth', 'locked/', '.github', 'a b/ü'] });
  const accepts = (value: unknown) => { const got = parseConfig(value); assert.ok(got.ok, got.ok ? '' : got.error); return got.config; };
  const refuses = (value: unknown) => { const got = parseConfig(value); assert.ok(!got.ok, `accepted ${JSON.stringify(value)}`); assert.ok(got.error.trim()); };
  test('a good one comes back as it was', () => {
    assert.deepEqual(accepts(JSON.parse(JSON.stringify(config))), config);
    accepts({ ...config, stageTimeoutMs: 1000, maxAttempts: 1, maxActiveRuns: 1, worker: 'claude', protectedPaths: [] });
  });
  test('not an object', () => { for (const value of [null, undefined, 1, 'x', [], [config], true]) refuses(value); });
  test('every field is required and none may be added', () => {
    for (const key of Object.keys(config)) refuses(Object.fromEntries(Object.entries(config).filter(([k]) => k !== key)));
    refuses({ ...config, extra: 1 });
    refuses(JSON.parse(JSON.stringify(config).replace('{', '{"__proto__":{},')));
  });
  test('wrong values', () => {
    for (const repoPath of ['repo', './repo', '../x', '', '~/x', 3, null]) refuses({ ...config, repoPath });
    for (const baseBranch of [1, null, ['main']]) refuses({ ...config, baseBranch });
    for (const worker of ['gpt', '', null, 'Demo']) refuses({ ...config, worker });
    for (const key of ['maxAttempts', 'maxActiveRuns', 'stageTimeoutMs']) for (const value of [0, -1, 1.5, 1000.5, '3', '2000', null, Number.NaN, Infinity, true]) refuses({ ...config, [key]: value });
    refuses({ ...config, stageTimeoutMs: 999 });
    accepts({ ...config, stageTimeoutMs: 86_400_000 });
    for (const value of [86_400_001, 2 ** 31, Number.MAX_SAFE_INTEGER, 1e300]) refuses({ ...config, stageTimeoutMs: value });
  });
  test('checks', () => {
    const ok = { name: 'a', command: ['x'] };
    accepts({ ...config, checks: [ok, { name: 'b', command: ['x', '-y'] }] });
    for (const checks of [[], null, {}, 'npm test', [ok, ok], [{ name: 'a' }], [{ command: ['x'] }], [{ ...ok, command: [] }], [{ ...ok, command: 'npm test' }], [{ ...ok, command: [''] }], [{ ...ok, command: ['x', ''] }], [{ ...ok, command: ['x', 1] }], [{ ...ok, name: 1 }], [{ ...ok, shell: true }], [null], [ok, null]]) refuses({ ...config, checks });
  });
  test('protected paths that could never match', () => {
    for (const path of ['/src', '/', './src', './', '.', '..', '', '../x', 'a/../b', 'a/./b', 'a//b', 'a//', 'a/..', 'a/.', '//', 'a/../']) refuses({ ...config, protectedPaths: ['ok', path] });
    for (const protectedPaths of [null, 'src', [1], [null], {}]) refuses({ ...config, protectedPaths });
    accepts({ ...config, protectedPaths: ['...', '..a', '.env', 'a/.b/', 'a/b..c'] });
  });
});
