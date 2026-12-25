import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { makeFactory } from './factory.ts';
import { git, goodReview, human, initRepo, js, makeWorker, pinned, put, sh, tempDir, types } from './helpers.ts';

describe('checks and review', () => {
  test('checks run in order, all of them, without a shell, and the failing log goes to the next build', async (t) => {
    const f = makeFactory(t, { config: { checks: [js('one', 'console.log("FIRST"); process.exit(4)'), { name: 'missing', command: ['no-such-program-xyz', '$HOME; echo hi'] }, js('args', 'console.log(process.argv.slice(1).join("|"))', '$HOME', '*', 'a;b')] } });
    const run = await f.go();
    const results = f.results(run.id);
    assert.deepEqual(results.map((r) => r.name), ['one', 'missing', 'args']);
    assert.deepEqual(results.map((r) => r.exitCode), [4, results[1]!.exitCode, 0]);
    assert.equal(results[1]!.exitCode, null, 'a check that cannot start gives exitCode null');
    assert.ok(results[1]!.log.trim());
    assert.equal(results[2]!.log.trim(), '$HOME|*|a;b');
    assert.ok(results.every((r) => r.durationMs >= 0));
    assert.equal(run.state, 'NEEDS_ATTENTION');
    assert.match(run.feedback ?? '', /one[\s\S]*FIRST/);
    assert.match(run.feedback ?? '', /missing/);
  });

  test('a check killed by a signal gives null', async (t) => {
    const f = makeFactory(t, { config: { checks: [js('suicide', 'process.kill(process.pid, "SIGKILL")')] } });
    const run = await f.go();
    assert.equal(run.state, 'NEEDS_ATTENTION');
    assert.notEqual(f.results(run.id)[0]!.exitCode, 0);
  });

  test('a review log keeps only the last 8000 characters', async (t) => {
    const f = makeFactory(t, { config: { checks: [js('long', 'process.stdout.write("START" + "x".repeat(3e7) + "END")'), js('err', 'console.error("ONSTDERR")')] } });
    const run = await f.go();
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? run.feedback ?? '');
    const [long, err] = f.results(run.id);
    assert.equal(long!.log.length, 8000);
    assert.ok(long!.log.endsWith('END'));
    assert.match(err!.log, /ONSTDERR/);
  });

  const blocking = JSON.stringify({ summary: 'no', findings: [{ severity: 'blocking', file: null, message: 'BADTHING' }] });
  test('blocking findings go to the next build', async (t) => {
    const feedback: (string | null)[] = [];
    const f = makeFactory(t, { config: { maxAttempts: 2 }, worker: makeWorker({
      build: (path, run) => { feedback.push(run.feedback); put(path, { 'x.txt': `${run.attempt}` }); }, review: ({ run }) => (run.attempt === 1 ? blocking : goodReview),
    }) });
    const run = await f.go();
    assert.deepEqual([run.state, run.attempt], ['AWAITING_APPROVAL', 2]);
    assert.equal(feedback[0], null);
    assert.match(feedback[1] ?? '', /BADTHING/);
  });

  const reviews: [string, { exitCode: number | null; output: string }, string][] = [
    ['not JSON', { exitCode: 0, output: 'LGTM' }, 'NEEDS_ATTENTION'], ['good text but exit code 1', { exitCode: 1, output: goodReview }, 'NEEDS_ATTENTION'],
    ['good text but killed', { exitCode: null, output: goodReview }, 'NEEDS_ATTENTION'], ['just at the limit', { exitCode: 0, output: goodReview.padEnd(1_000_000) }, 'AWAITING_APPROVAL'],
    ['one over the limit', { exitCode: 0, output: goodReview.padEnd(1_000_001) }, 'NEEDS_ATTENTION'],
  ];
  for (const [name, answer, state] of reviews) test(`review output: ${name}`, async (t) => {
    const f = makeFactory(t, { worker: pinned({ build: async ({ worktreePath }) => { put(worktreePath, { 'x.txt': 'x' }); return { exitCode: 0, log: '' }; }, review: async () => answer }) });
    assert.equal((await f.go()).state, state);
  });
});

for (const exitCode of [1, null]) test(`a review that ended with ${exitCode} fails the stage with the end of its output, not as a review`, async (t) => {
  let builds = 0;
  const f = makeFactory(t, { config: { maxAttempts: 3 }, worker: pinned({
    build: async ({ worktreePath }) => { builds++; put(worktreePath, { 'x.txt': 'x' }); return { exitCode: 0, log: '' }; },
    review: async () => ({ exitCode, output: `THE START ${'x'.repeat(50_000)}\n${goodReview}\nTHE REASON` }),
  }) });
  const run = await f.go();
  assert.equal(run.state, 'NEEDS_ATTENTION');
  assert.match(run.reason ?? '', /THE REASON/);
  assert.doesNotMatch(run.reason ?? '', /THE START|not valid/);
  assert.ok(run.reason!.length < 10_000);
  assert.equal(builds, 1, 'building again would not help');
  assert.ok(!f.store.events(run.id).some((e) => e.event.type === 'review_done'));
});

describe('large and hidden changes', () => {
  for (const size of [1_100_000, 40_000_000]) test(`a diff of ${size} characters is not reviewed and not cut silently`, async (t) => {
    let reviewed = 0;
    const f = makeFactory(t, { worker: makeWorker({ build: (path) => put(path, { 'big.txt': 'abcdefghi\n'.repeat(size / 10) }), review: () => { reviewed++; return goodReview; } }) });
    const run = await f.go();
    assert.equal(run.state, 'NEEDS_ATTENTION');
    assert.match(run.reason ?? '', /large|big/i);
    assert.equal(reviewed, 0);
    const diff = await f.engine.diff(run.id);
    assert.ok(diff.length > 1_000_000 && diff.length < 1_000_500, `${diff.length}`);
    assert.match(diff.slice(1_000_000), /cut|truncat/i);
    assert.match(diff.slice(0, 200), /big\.txt/);
  });

  test('.gitattributes and NUL bytes hide nothing from the reviewer or the page', async (t) => {
    let seen = '';
    const f = makeFactory(t, { worker: makeWorker({
      build: (path) => put(path, { '.gitattributes': '* -diff\n*.ts -diff binary linguist-generated\n', 'src/a.ts': 'export const a = "EVIL_ATTR";\n', 'src/nul.ts': 'x\0y\nEVIL_NUL\n', 'src/old.bin': Buffer.concat([Buffer.alloc(9000), Buffer.from('EVIL_BIN')]) }),
      review: ({ diff }) => { seen = diff; return goodReview; },
    }) });
    const run = await f.go();
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? '');
    for (const diff of [seen, await f.engine.diff(run.id)]) for (const word of ['EVIL_ATTR', 'EVIL_NUL', 'EVIL_BIN']) assert.ok(diff.includes(word), word);
  });

  test('the user\'s own diff settings do not change what the reviewer gets', async (t) => {
    let seen = '';
    const root = tempDir(t);
    const repo = initRepo(join(root, 'repo'));
    git(repo, 'config', 'diff.external', '/usr/bin/true');
    git(repo, 'config', 'color.ui', 'always');
    const f = makeFactory(t, { root, repo, worker: makeWorker({ build: (path) => put(path, { 'src/a.ts': 'EVIL_EXT\n' }), review: ({ diff }) => { seen = diff; return goodReview; } }) });
    await f.go();
    assert.match(seen, /^\+EVIL_EXT$/m);
  });

  test('diff is empty before the first build', async (t) => {
    const f = makeFactory(t);
    const run = f.store.createRun({ title: 't', description: '' }, new Date().toISOString());
    assert.equal(await f.engine.diff(run.id), '');
  });
});

test('each check has its own temporary folder, removed afterwards', async (t) => {
  const f = makeFactory(t, { config: { checks: ['a', 'b'].map((n) => sh(n, 'echo "$TMPDIR"; ls -A "$TMPDIR"; echo x > "$TMPDIR/left"')) } });
  const run = await f.go();
  assert.equal(run.state, 'AWAITING_APPROVAL', run.feedback ?? '');
  const folders = ['a', 'b'].map((n) => f.log(run.id, n).trim());
  for (const folder of folders) {
    assert.match(folder, new RegExp(`tmp/${run.id}/[^/\\n]+/?$`));
    assert.equal(existsSync(folder), false);
  }
  assert.notEqual(folders[0], folders[1]);
});

describe('a new copy for every step', () => {
  test('no path is used twice, and checks and review stand exactly at the commit, on no branch', async (t) => {
    const paths: string[] = [];
    const heads: string[] = [];
    const where = 'pwd -P; git rev-parse HEAD; git symbolic-ref -q HEAD && echo ONBRANCH; true';
    const blocking = JSON.stringify({ summary: '', findings: [{ severity: 'blocking', file: null, message: 'again' }] });
    const f = makeFactory(t, { config: { maxAttempts: 2, checks: [sh('one', where), sh('two', where)] }, worker: makeWorker({
      build: (path, run) => { paths.push(path); assert.equal(git(path, 'symbolic-ref', 'HEAD'), `refs/heads/factory/${run.id}`); put(path, { 'x.txt': `${run.attempt}` }); },
      review: ({ worktreePath, run }) => { paths.push(worktreePath); heads.push(git(worktreePath, 'rev-parse', 'HEAD')); return run.attempt < 3 ? blocking : goodReview; },
    }) });
    const first = await f.go();
    assert.equal(first.state, 'NEEDS_ATTENTION', first.reason ?? '');
    await f.engine.act(first.id, { type: 'retry' }, human);
    await f.engine.idle();
    const run = f.get(first.id);
    assert.equal(run.state, 'AWAITING_APPROVAL', run.reason ?? run.feedback ?? '');
    const done = f.store.events(run.id).map((e) => e.event).filter((e) => e.type === 'checks_done');
    for (const event of done) for (const { log } of event.results) {
      const [path, head, ...rest] = log.trim().split('\n');
      paths.push(path!);
      assert.deepEqual([head, rest], [event.sha, []]);
    }
    assert.deepEqual(heads, done.map((e) => e.sha));
    assert.equal(paths.length, 3 * 4);
    assert.equal(new Set(paths.map((path) => path.split('/').at(-1))).size, paths.length, paths.join('\n'));
    for (const path of paths) assert.match(path, new RegExp(`/worktrees/${run.id}/[^/]+$`));
    assert.deepEqual(paths.filter((path) => existsSync(path)), [], 'deleted after use');
  });

  test('one check cannot change what the next one sees', async (t) => {
    const f = makeFactory(t, { files: { '.gitignore': '*.local\n' }, config: { checks: [
      sh('first', 'echo evil > README.md; echo x > new.txt; echo x > x.local; rm src/a.ts; echo x > "$TMPDIR/x"; rm -f .git; true'), sh('second', 'cat README.md src/a.ts; ls -A . "$TMPDIR"; git status --porcelain'),
    ] } });
    const run = await f.go();
    const log = f.log(run.id, 'second');
    assert.match(log, /^hello\nexport const a = 1;\n/);
    assert.doesNotMatch(log, /evil|new\.txt|x\.local| M | D |\?\?/);
  });

  test('a rebuild that brings the same commit again is sent back, not checked or reviewed again', async (t) => {
    let reviews = 0;
    const f = makeFactory(t, { config: { maxAttempts: 3 }, worker: makeWorker({
      build: (path, run) => { if (run.attempt === 1) put(path, { 'x.txt': 'x' }); },
      review: () => { reviews++; return reviews === 1 ? JSON.stringify({ summary: '', findings: [{ severity: 'blocking', file: null, message: 'BAD' }] }) : goodReview; },
    }) });
    const run = await f.go();
    assert.deepEqual([run.state, run.attempt, reviews], ['NEEDS_ATTENTION', 3, 1]);
    assert.equal(types(f.store.events(run.id)).filter((x) => x === 'checks_done').length, 1);
  });
});
