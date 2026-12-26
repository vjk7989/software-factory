// A stand-in for the service. FACTORY_CONFIG holds {"mode": ...}.
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';

const { mode } = JSON.parse(readFileSync(process.env.FACTORY_CONFIG!, 'utf8'));
const data = process.env.FACTORY_DATA!;
const token = 'ab12'.repeat(16);
writeFileSync(join(data, 'pid'), String(process.pid));
writeFileSync(join(data, 'env.json'), JSON.stringify(process.env));

const run = {
  id: 'r1', title: 'T', description: 'D', state: 'AWAITING_APPROVAL', attempt: 1, triesUsed: 1,
  baseSha: 'a', branch: 'b', worktreePath: '/w', headSha: 'h', checkedSha: 'h', reviewedSha: 'h',
  approvedSha: null, feedback: null, reason: null, createdAt: 'now', updatedAt: 'now', extra: 1,
};
const actor = { kind: 'system', name: 'engine' };
const stored = (seq: number, event: object, to = 'BUILDING') =>
  ({ seq, runId: 'r1', at: 'now', event, accepted: true, refusal: null, from: 'QUEUED', to, extra: true });

const server = http.createServer((req, res) => {
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.headers.authorization !== `Bearer ${token}` || mode === '401') return send(401, { error: 'Not signed in' });
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const path = `${req.method} ${req.url}`;
    if (path === 'GET /api/state') {
      return send(200, {
        config: { repoPath: '/r', baseBranch: 'main', checks: [{ name: 'Tests', command: ['node'] }], protectedPaths: [], maxAttempts: 3, maxActiveRuns: 2, stageTimeoutMs: 1000, extra: 1 },
        runs: [run, { ...run, id: 'r2', state: 'SOMETHING_NEW' }],
      });
    }
    if (path === 'GET /api/runs/r1') {
      return send(200, { run, events: [
        stored(1, { type: 'start', actor, baseSha: 'a', branch: 'b', worktreePath: '/w' }),
        stored(2, { type: 'from_the_future', actor, anything: [1] }, 'ALSO_NEW'),
        stored(3, { type: 'review_done', actor, attempt: 1, sha: 'h', review: { summary: 's', findings: [{ severity: 'blocking', file: null, message: 'm' }] }, use: { tool: 'newtool', version: null, billing: 'plan', provider: null, model: null, usage: { inputTokens: 1, outputTokens: 2, cachedInputTokens: 0, costUsd: null } } }),
      ] });
    }
    // Larger than one socket buffer.
    if (path === 'GET /api/runs/r1/diff') return send(200, { diff: 'é\n'.repeat(500_000) });
    if (path === 'POST /api/runs') {
      if (req.headers['content-type'] !== 'application/json') return send(415, { error: 'type' });
      return send(201, { run: { ...run, ...JSON.parse(body), state: 'QUEUED' } });
    }
    if (path === 'POST /api/runs/r1/actions') {
      const action = JSON.parse(body);
      if (action.type === 'approve' && action.sha === 'h') return send(200, { run: { ...run, state: 'PUBLISHING' } });
      if (action.type === 'retry' && Object.keys(action).length === 1) return send(409, { error: `not now ${token}` });
      return send(400, { error: 'bad action' });
    }
    if (path === 'GET /api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': connected\n\n');
      res.write('data: {"runId":"r1"}\n\ndata: {"connections":true}\n\nevent: new\ndata: nonsense\n\n');
      setTimeout(() => res.end('data: {"runId":"r2"}\n\n'), 100);
      return;
    }
    if (path === 'GET /api/runs/die') {
      process.stderr.write(`boom ${token}\n`, () => process.exit(3));
      return;
    }
    // Never answered.
    if (path === 'GET /api/runs/slow') return;
    // Answered in part only.
    if (path === 'GET /api/runs/stalls') return void res.writeHead(200).write('{"run":');
    const tool = { id: 'codex', name: 'Codex', path: null, version: null, signIn: 'out', billing: 'unknown', detail: 'd',
      install: { package: 'p', version: '1', folder: '/f', running: true, error: null }, providers: ['openai', 'new'] };
    const connections = (selected: unknown) => ({
      tools: [tool, { ...tool, id: 'demo', signIn: 'not-needed', install: null }, { ...tool, id: 'claude', signIn: 'unsupported' }],
      providers: [{ id: 'openai', name: 'OpenAI', hasKey: false }], selected,
    });
    if (path === 'GET /api/connections') return send(200, connections(null));
    if (req.method === 'POST' && req.url!.startsWith('/api/connections/')) {
      const sent = JSON.parse(body);
      const what = req.url!.slice('/api/connections/'.length);
      if (what === 'select') {
        if (Object.keys(sent).sort().join() !== 'auth,model,provider,tool') return send(400, { error: 'four fields' });
        return sent.tool === 'pi' ? send(400, { error: 'needs a model' }) : send(200, connections(sent));
      }
      // Quotes the key back, which the client must not repeat.
      if (what === 'keys') return sent.key === 'sk-good' ? send(200, connections(null)) : send(400, { error: `bad key ${sent.key}` });
      if (what === 'keys/delete' && sent.provider === 'openai') return send(200, connections(null));
      if (what === 'install') return sent.tool === 'codex' ? send(202, connections(null)) : send(409, { error: 'already installed' });
      if (what === 'sign-in' && sent.tool === 'claude') return send(202, connections(null));
    }
    send(404, { error: 'Unknown run' });
  });
});

// Far more than a pipe holds: the client has to keep draining both.
// Node writes to pipes in the background, so wait for it before going on.
const noise = (then: () => void) => {
  for (let i = 0; i < 3000; i++) process.stderr.write(`line ${i} ${'x'.repeat(100)}\n`);
  process.stderr.write('end of noise\n', then);
};

if (mode === 'silent') {
  console.error('still thinking');
  setInterval(() => {}, 1000);
} else if (mode === 'wrong') {
  console.log(`hello ${token}`);
  setInterval(() => {}, 1000);
} else if (mode === 'quit') {
  console.error('factory: bad config');
  process.exit(1);
} else {
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number };
    noise(() => {
      console.log(JSON.stringify({ factory: 1, url: `http://127.0.0.1:${port}`, token }));
      process.stdout.write('more output\n'.repeat(50_000));
    });
  });
  if (mode === 'stubborn') setInterval(() => {}, 1000);
  else process.stdin.on('close', () => process.exit(0)).resume();
}
