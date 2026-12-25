// A factory with its HTTP server, for tests that talk to it.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { ConnectionsService } from '../src/connections/connections.ts';
import { createServer } from '../src/server/server.ts';
import { makeFactory, noConnections } from './factory.ts';
import { cleanup, makeWorker, put, tempDir } from './helpers.ts';

export interface Reply { status: number; headers: http.IncomingHttpHeaders; type: string; text: string; json: any }
export const token = '0123456789abcdef'.repeat(4);
export const signIn = { authorization: `Bearer ${token}` };
export async function serve(t: TestContext, options: { web?: boolean; connections?: ConnectionsService } = {}) {
  const root = tempDir(t);
  const webDir = join(root, 'web');
  mkdirSync(webDir);
  if (options.web !== false) put(webDir, { 'index.html': '<p>INDEX</p>', 'assets/app.js': 'APP', 'a b.txt': 'SPACE' });
  put(root, { 'secret.txt': 'SECRET', 'web-secret/secret.txt': 'SECRET', 'other/secret.txt': 'SECRET' });
  const f = makeFactory(t, { root, worker: makeWorker() });
  await f.engine.start();
  const server = createServer({ engine: f.engine, store: f.store, config: f.config, connections: options.connections ?? noConnections(t), webDir, token });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup(t, () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const { port } = server.address() as AddressInfo;
  /** The path goes out exactly as written; fetch would tidy it. */
  const call = (method: string, path: string, body?: string, headers: http.OutgoingHttpHeaders = {}) => new Promise<Reply>((resolve, reject) => {
    const all = { host: `127.0.0.1:${port}`, ...signIn, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers };
    const request = http.request({ host: '127.0.0.1', port, method, path, agent: false, headers: Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) }, (response) => {
      let text = '';
      response.setEncoding('utf8').on('data', (d) => { text += d; }).on('error', reject).on('end', () => {
        let json: unknown;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: response.statusCode!, headers: response.headers, type: response.headers['content-type'] ?? '', text, json });
      });
    });
    request.on('error', reject);
    request.end(body);
  });
  const post = (path: string, value: unknown, headers?: http.OutgoingHttpHeaders) => call('POST', path, JSON.stringify(value), headers);
  return { f, port, webDir, root, call, post, get: (path: string, headers?: http.OutgoingHttpHeaders) => call('GET', path, undefined, headers) };
}
export const refusedWith = (reply: Reply, status: number, what = '') => {
  assert.equal(reply.status, status, `${what}: ${reply.text.slice(0, 200)}`);
  assert.match(reply.type, /application\/json/, what);
  assert.deepEqual(Object.keys(reply.json), ['error'], what);
  assert.ok(typeof reply.json.error === 'string' && reply.json.error, what);
};
