import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { CheckResult, Run, RunEvent, RunState } from '../src/contract.ts';
import { transition } from '../src/core/machine.ts';
import { deepFreeze, human, makeConfig, system } from './helpers.ts';

const NOW = '2026-02-02T00:00:00.000Z';
const config = deepFreeze(makeConfig('/repo', {
  checks: [{ name: 'lint', command: ['lint'] }, { name: 'unit', command: ['unit'] }], protectedPaths: ['locked'], maxAttempts: 3,
}));
const STATES: RunState[] = ['QUEUED', 'BUILDING', 'CHECKING', 'REVIEWING', 'AWAITING_APPROVAL', 'PUBLISHING', 'DONE', 'NEEDS_ATTENTION', 'CANCELLED'];

function runIn(state: RunState, changes: Partial<Run> = {}): Run {
  const base: Run = {
    id: 'r1', title: 't', description: 'd', state, attempt: 5, triesUsed: 2, baseSha: 'base', branch: 'factory/r1', worktreePath: '/w/r1',
    headSha: 'head', checkedSha: null, reviewedSha: null, approvedSha: null, feedback: 'old feedback', reason: null,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  if (state === 'QUEUED') Object.assign(base, { attempt: 0, triesUsed: 0, baseSha: null, branch: null, worktreePath: null, headSha: null, feedback: null });
  if (['REVIEWING', 'AWAITING_APPROVAL', 'PUBLISHING', 'DONE'].includes(state)) base.checkedSha = 'head';
  if (['AWAITING_APPROVAL', 'PUBLISHING', 'DONE'].includes(state)) base.reviewedSha = 'head';
  if (['PUBLISHING', 'DONE'].includes(state)) base.approvedSha = 'head';
  if (state === 'NEEDS_ATTENTION') base.reason = 'it broke';
  return deepFreeze({ ...base, ...changes });
}
const result = (name: string, exitCode: number | null = 0, log = `${name} log`): CheckResult => ({ name, exitCode, durationMs: 1, log });
const good = {
  start: { type: 'start', actor: system, baseSha: 'newbase', branch: 'factory/new', worktreePath: '/w/new' },
  worker_exit: { type: 'worker_exit', actor: system, attempt: 5, exitCode: 0, headSha: 'newhead', changedFiles: ['a.ts'], log: 'worker log', use: null },
  checks_done: { type: 'checks_done', actor: system, attempt: 5, sha: 'head', results: [result('lint'), result('unit')] },
  review_done: { type: 'review_done', actor: system, attempt: 5, sha: 'head', review: { summary: 's', findings: [] }, use: null },
  approve: { type: 'approve', actor: human, sha: 'head' },
  reject: { type: 'reject', actor: human, comment: 'do better' },
  published: { type: 'published', actor: system, sha: 'head', ref: 'refs/heads/factory/r1' },
  failed: { type: 'failed', actor: system, attempt: 5, reason: 'crashed' },
  retry: { type: 'retry', actor: human },
  cancel: { type: 'cancel', actor: human },
} satisfies { [T in RunEvent['type']]: Extract<RunEvent, { type: T }> };
type Type = keyof typeof good;
const TYPES = Object.keys(good) as Type[];

function apply(run: Run, event: RunEvent, conf = config): Run {
  const outcome = transition(run, deepFreeze(event), conf, NOW);
  assert.ok(outcome.ok, outcome.ok ? '' : `refused: ${outcome.reason}`);
  assert.equal(outcome.run.updatedAt, NOW);
  return outcome.run;
}
function refused(run: Run, event: RunEvent, conf = config): void {
  const before = structuredClone(run);
  const outcome = transition(run, deepFreeze(event), conf, NOW);
  assert.equal(outcome.ok, false, `accepted ${event.type} in ${run.state}`);
  assert.ok(!outcome.ok && typeof outcome.reason === 'string' && outcome.reason.trim().length > 0 && outcome.reason.length < 500);
  assert.equal('run' in outcome, false);
  assert.deepEqual(run, before);
}
/** The whole new run is compared, so a field changed without need is caught too. */
function gives(run: Run, event: RunEvent, changes: Partial<Run>, conf = config): void {
  assert.deepEqual(apply(run, event, conf), { ...run, updatedAt: NOW, ...changes });
}
const cleared = { checkedSha: null, reviewedSha: null, approvedSha: null };
const rebuilt = { state: 'BUILDING', attempt: 6, triesUsed: 3, reason: null, ...cleared } as const;
function rebuilds(run: Run, event: RunEvent, feedback: RegExp[], changes: Partial<Run> = {}): void {
  const next = apply(run, event);
  for (const text of feedback) assert.match(next.feedback ?? '', text);
  assert.deepEqual(next, { ...run, updatedAt: NOW, ...rebuilt, ...changes, feedback: next.feedback });
}
function needsAttention(run: Run, event: RunEvent, changes: Partial<Run> = {}): Run {
  const next = apply(run, event);
  assert.equal(next.state, 'NEEDS_ATTENTION');
  assert.ok(next.reason?.trim());
  assert.deepEqual(next, { ...run, updatedAt: NOW, state: 'NEEDS_ATTENTION', reason: next.reason, ...changes });
  return next;
}

// The table, written out by hand: every pair not named here must be refused.
const table: Record<RunState, Partial<Record<Type, RunState>>> = {
  QUEUED: { start: 'BUILDING', cancel: 'CANCELLED' },
  BUILDING: { worker_exit: 'CHECKING', failed: 'NEEDS_ATTENTION', cancel: 'CANCELLED' },
  CHECKING: { checks_done: 'REVIEWING', failed: 'NEEDS_ATTENTION', cancel: 'CANCELLED' },
  REVIEWING: { review_done: 'AWAITING_APPROVAL', failed: 'NEEDS_ATTENTION', cancel: 'CANCELLED' },
  AWAITING_APPROVAL: { approve: 'PUBLISHING', reject: 'BUILDING', cancel: 'CANCELLED' },
  PUBLISHING: { published: 'DONE', failed: 'NEEDS_ATTENTION', cancel: 'CANCELLED' },
  DONE: {},
  NEEDS_ATTENTION: { retry: 'QUEUED', cancel: 'CANCELLED' },
  CANCELLED: {},
};
describe('every state with every event type', () => {
  for (const state of STATES) for (const type of TYPES) {
    const to = table[state][type];
    test(`${state} + ${type} -> ${to ?? 'refused'}`, () => {
      const run = runIn(state);
      if (!to) {
        refused(run, { ...good[type], ...('attempt' in good[type] ? { attempt: run.attempt } : {}) } as RunEvent);
        // Not even with every sha of the run set and equal.
        refused(runIn(state, { attempt: 5, headSha: 'head', checkedSha: 'head', reviewedSha: 'head', approvedSha: 'head' }), good[type]);
      } else assert.equal(apply(run, good[type]).state, to);
    });
  }
});

describe('QUEUED', () => {
  test('start sets the worktree and counts the attempt', () => {
    gives(runIn('QUEUED'), good.start, { state: 'BUILDING', attempt: 1, triesUsed: 1, baseSha: 'newbase', branch: 'factory/new', worktreePath: '/w/new' });
  });
  test('start after a retry keeps base, branch, worktree, head and feedback, and clears the evidence', () => {
    const run = runIn('QUEUED', { attempt: 4, triesUsed: 0, baseSha: 'base', branch: 'factory/r1', worktreePath: '/w/r1', headSha: 'head', checkedSha: 'x', reviewedSha: 'y', approvedSha: 'z', feedback: 'fix it' });
    gives(run, good.start, { state: 'BUILDING', attempt: 5, triesUsed: 1, ...cleared });
  });
});

describe('BUILDING', () => {
  const run = runIn('BUILDING', { headSha: 'older' });
  test('a good build goes to CHECKING', () => gives(run, good.worker_exit, { state: 'CHECKING', headSha: 'newhead', feedback: null }));
  test('a bad exit code is sent back, with the code or log in the feedback', () => rebuilds(run, { ...good.worker_exit, exitCode: 7 }, [/7|worker log/], { headSha: 'newhead' }));
  test('a killed worker is sent back', () => rebuilds(run, { ...good.worker_exit, exitCode: null }, [/\S/], { headSha: 'newhead' }));
  test('no head keeps the old one', () => rebuilds(run, { ...good.worker_exit, headSha: null }, [/\S/]));
  test('no changed file is sent back', () => rebuilds(run, { ...good.worker_exit, changedFiles: [] }, [/chang/i], { headSha: 'newhead' }));
  test('a rebuild must bring a new commit', () => {
    rebuilds(run, { ...good.worker_exit, headSha: 'older' }, [/\S/]);
    // Without feedback it is not a rebuild, for example after a time limit.
    gives(runIn('BUILDING', { headSha: 'older', feedback: null }), { ...good.worker_exit, headSha: 'older' }, { state: 'CHECKING' });
  });
  test('a protected file is sent back and named, however it is spelled', () => {
    rebuilds(run, { ...good.worker_exit, changedFiles: ['a.ts', 'locked/x.ts'] }, [/locked/], { headSha: 'newhead' });
    rebuilds(run, { ...good.worker_exit, changedFiles: ['LOCKED/x.ts'] }, [/locked/i], { headSha: 'newhead' });
  });
  test('a file that only starts like a protected one is fine', () => assert.equal(apply(run, { ...good.worker_exit, changedFiles: ['locked.ts', 'x/locked'] }).state, 'CHECKING'));
});

describe('CHECKING', () => {
  const run = runIn('CHECKING', { feedback: null });
  const done = (results: CheckResult[], sha = 'head'): RunEvent => ({ ...good.checks_done, results, sha });
  test('all pass', () => gives(run, good.checks_done, { state: 'REVIEWING', checkedSha: 'head' }));
  test('failing checks are sent back with their names and logs, and not those of passing ones', () => {
    rebuilds(run, done([result('lint', 0, 'QUIET'), result('unit', 1, 'BOOM')]), [/unit/, /BOOM/, /^(?![\s\S]*QUIET)/]);
    rebuilds(run, done([result('lint', 2, 'ONE'), result('unit', 1, 'TWO')]), [/lint/, /ONE/, /unit/, /TWO/]);
  });
  test('exit code null or negative is a failure', () => {
    rebuilds(run, done([result('lint', null), result('unit')]), [/lint/]);
    rebuilds(run, done([result('lint', -1), result('unit')]), [/lint/]);
  });
  test('another sha needs attention, passing or failing', () => {
    needsAttention(run, done([result('lint'), result('unit')], 'other'));
    needsAttention(run, done([result('lint', 1), result('unit')], 'other'));
  });
  for (const [what, results] of Object.entries({
    none: [], 'one missing': [result('lint')], 'one extra': [result('lint'), result('unit'), result('more')], 'other order': [result('unit'), result('lint')],
    'other name': [result('lint'), result('Unit')], 'one twice': [result('lint'), result('lint')], 'missing and failing': [result('unit', 1)],
  })) test(`results that do not match the config need attention: ${what}`, () => { needsAttention(run, done(results)); });
});

describe('REVIEWING', () => {
  const run = runIn('REVIEWING', { feedback: null });
  const finding = (severity: 'blocking' | 'advice', message: string) => ({ severity, file: 'a.ts', message });
  test('no findings, or only advice, waits for approval', () => {
    gives(run, good.review_done, { state: 'AWAITING_APPROVAL', reviewedSha: 'head' });
    gives(run, { ...good.review_done, review: { summary: '', findings: [finding('advice', 'x')] } }, { state: 'AWAITING_APPROVAL', reviewedSha: 'head' });
  });
  test('blocking findings are sent back, without the advice', () => rebuilds(run, {
    ...good.review_done, review: { summary: '', findings: [finding('advice', 'MINOR'), finding('blocking', 'BAD1'), finding('blocking', 'BAD2')] },
  }, [/BAD1/, /BAD2/, /^(?![\s\S]*MINOR)/]));
  test('no valid review, or another sha, needs attention', () => {
    needsAttention(run, { ...good.review_done, review: null });
    needsAttention(run, { ...good.review_done, sha: 'other' });
    needsAttention(run, { ...good.review_done, sha: 'other', review: { summary: '', findings: [finding('blocking', 'x')] } });
  });
});

describe('AWAITING_APPROVAL', () => {
  const run = runIn('AWAITING_APPROVAL');
  test('approve', () => gives(run, good.approve, { state: 'PUBLISHING', approvedSha: 'head' }));
  test('approve needs all four to be the same', () => {
    refused(run, { ...good.approve, sha: 'other' });
    refused(run, { ...good.approve, sha: '' });
    refused(run, { ...good.approve, sha: 'hea' });
    for (const field of ['headSha', 'checkedSha', 'reviewedSha'] as const) for (const value of ['other', null]) refused(runIn('AWAITING_APPROVAL', { [field]: value }), good.approve);
  });
  test('reject needs a comment', () => {
    rebuilds(run, good.reject, [/^do better$/]);
    for (const comment of ['', ' ', '\n\t ', '\u00a0']) refused(run, { ...good.reject, comment });
  });
});

describe('PUBLISHING', () => {
  test('published', () => gives(runIn('PUBLISHING'), good.published, { state: 'DONE' }));
  test('another sha is refused', () => {
    refused(runIn('PUBLISHING'), { ...good.published, sha: 'other' });
  });
});

describe('failed, retry, cancel', () => {
  for (const state of ['BUILDING', 'CHECKING', 'REVIEWING', 'PUBLISHING'] as const) {
    test(`failed in ${state}`, () => gives(runIn(state), good.failed, { state: 'NEEDS_ATTENTION', reason: 'crashed' }));
  }
  test('retry publishes again only what was approved', () => {
    gives(runIn('NEEDS_ATTENTION', { approvedSha: 'head' }), good.retry, { state: 'PUBLISHING', reason: null });
    for (const changes of [{ approvedSha: 'other' }, { approvedSha: null }, { approvedSha: null, headSha: null }]) {
      gives(runIn('NEEDS_ATTENTION', changes), good.retry, { state: 'QUEUED', triesUsed: 0, reason: null });
    }
  });
  for (const state of STATES.filter((s) => s !== 'DONE' && s !== 'CANCELLED')) test(`cancel in ${state} keeps the record`, () => gives(runIn(state), good.cancel, { state: 'CANCELLED', reason: null }));
});

describe('attempts', () => {
  const back: [RunState, RunEvent][] = [
    ['BUILDING', { ...good.worker_exit, exitCode: 1, headSha: null }], ['CHECKING', { ...good.checks_done, results: [result('lint', 1), result('unit')] }],
    ['REVIEWING', { ...good.review_done, review: { summary: '', findings: [{ severity: 'blocking', file: null, message: 'BAD' }] } }], ['AWAITING_APPROVAL', good.reject],
  ];
  for (const [state, event] of back) {
    test(`${state}: the last try is used, one more is not`, () => {
      assert.equal(apply(runIn(state, { triesUsed: 2 }), event).state, 'BUILDING');
      assert.equal(apply(runIn(state, { triesUsed: 2 }), event).triesUsed, 3);
      for (const triesUsed of [3, 4]) {
        const next = apply(runIn(state, { triesUsed }), event);
        assert.equal(next.state, 'NEEDS_ATTENTION');
        assert.deepEqual([next.attempt, next.triesUsed], [5, triesUsed]);
        assert.match(next.reason ?? '', /3|limit/i);
        assert.ok(next.feedback && next.feedback !== 'old feedback');
      }
      const one = { ...config, maxAttempts: 1 };
      assert.equal(apply(runIn(state, { triesUsed: 1 }), event, one).state, 'NEEDS_ATTENTION');
    });
  }
  test('a stage result of another attempt is refused', () => {
    for (const [state, type] of [['BUILDING', 'worker_exit'], ['CHECKING', 'checks_done'], ['REVIEWING', 'review_done'], ['BUILDING', 'failed'], ['CHECKING', 'failed'], ['REVIEWING', 'failed'], ['PUBLISHING', 'failed']] as const) {
      for (const attempt of [4, 6, 0, Number.NaN]) refused(runIn(state), { ...good[type], attempt });
    }
  });
});

test('a system actor cannot do what a human must', () => {
  for (const [state, type] of [['AWAITING_APPROVAL', 'approve'], ['AWAITING_APPROVAL', 'reject'], ['NEEDS_ATTENTION', 'retry'], ...STATES.map((s) => [s, 'cancel'] as const)] as const) {
    for (const actor of [system, { kind: 'system' as const, name: 'human' }]) refused(runIn(state), { ...good[type], actor });
  }
  refused(runIn('NEEDS_ATTENTION', { approvedSha: 'head' }), { ...good.retry, actor: system });
});

test('the new run is not the old object, and repeated calls give the same', () => {
  const run = runIn('BUILDING');
  const a = transition(run, good.worker_exit, config, NOW);
  assert.ok(a.ok && a.run !== run);
  assert.deepEqual(a, transition(run, good.worker_exit, config, NOW));
});

test('20000 random events never break what the table promises', () => {
  let seed = 12345;
  const pick = <T>(list: readonly T[]): T => list[Math.floor((((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0) >>> 0) / 2 ** 32) * list.length)]!;
  let run = runIn('QUEUED');
  const seen = new Set<RunState>();
  for (let i = 0; i < 20_000; i++) {
    if (run.state === 'DONE' || run.state === 'CANCELLED') run = runIn('QUEUED');
    const type = pick([...TYPES.filter((x) => x !== 'cancel'), ...(i % 40 === 0 ? ['cancel' as const] : [])]);
    const sha = pick([run.headSha ?? 'none', run.headSha ?? 'none', 'other']);
    const event = { ...good[type], ...('attempt' in good[type] ? { attempt: pick([run.attempt, run.attempt, run.attempt - 1]) } : {}) } as RunEvent;
    if ('sha' in event) event.sha = sha;
    if (event.type === 'worker_exit') Object.assign(event, { headSha: pick([`h${i}`, `h${i}`, null]), exitCode: pick([0, 0, 1]) });
    if (event.type === 'checks_done') event.results = [result('lint', pick([0, 0, 0, 1])), result('unit')];
    if ('actor' in event) event.actor = pick([event.actor, event.actor, system]);
    const before = structuredClone(run);
    const outcome = transition(run, event, config, NOW);
    assert.deepEqual(run, before);
    if (!outcome.ok) continue;
    const next = outcome.run;
    seen.add(next.state);
    assert.ok(next.triesUsed <= config.maxAttempts && next.attempt >= run.attempt && next.attempt - run.attempt === (next.state === 'BUILDING' ? 1 : 0));
    if (next.state === 'PUBLISHING' || next.state === 'DONE') assert.ok(next.headSha && next.headSha === next.checkedSha && next.headSha === next.reviewedSha && next.headSha === next.approvedSha, JSON.stringify(next));
    assert.equal(next.reason !== null, next.state === 'NEEDS_ATTENTION');
    run = next;
  }
  assert.equal(seen.size, 9);
});
