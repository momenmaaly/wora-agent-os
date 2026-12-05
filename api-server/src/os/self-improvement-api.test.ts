import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-self-improvement-api-'));
const SECRET = '0123456789abcdef0123456789abcdef';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
process.env['AUTH_SECRET'] = SECRET;
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createOsRouter } = await import('./router.js');
const { issueSessionToken } = await import('../lib/session.js');
const { setWorkspaceRole } = await import('./roles.js');
const express = (await import('express')).default;

const ALICE = issueSessionToken('alice', SECRET, 30);
const VIEWER = issueSessionToken('viewer', SECRET, 30);
let server: Server;
let baseUrl = '';

before(async () => {
  setWorkspaceRole('wora-alice', 'alice', 'owner', 'test');
  setWorkspaceRole('wora-viewer', 'viewer', 'viewer', 'test');
  const app = express();
  app.use(express.json());
  app.use('/api/os', createOsRouter({ production: false }));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}/api/os`;
});

after(() => {
  server?.close();
  rmSync(TMP, { recursive: true, force: true });
});

async function api(pathname: string, token = ALICE, init: RequestInit = {}): Promise<Response> {
  return fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}

test('self-improvement read is available, while registration requires owner or admin', async () => {
  const empty = await api('/self-improvement');
  assert.equal(empty.status, 200);
  const body = await empty.json() as { candidates: unknown[]; pending: number };
  assert.deepEqual(body.candidates, []);
  assert.equal(body.pending, 0);

  const input = {
    key: 'fetch-cache.v1', question: 'Does a TTL cache reduce repeated fetch latency?',
    hypothesis: 'The second fetch is faster and returns identical content.', evaluator: 'fetch-cache',
    sources: [{ title: 'RFC 9111', url: 'https://www.rfc-editor.org/rfc/rfc9111.html', claim: 'Caches may reuse stored responses.' }],
  };
  const denied = await api('/self-improvement/candidates', VIEWER, { method: 'POST', body: JSON.stringify(input) });
  assert.equal(denied.status, 403);

  const created = await api('/self-improvement/candidates', ALICE, { method: 'POST', body: JSON.stringify(input) });
  assert.equal(created.status, 201);
  const candidate = await created.json() as { key: string; status: string };
  assert.equal(candidate.key, 'fetch-cache.v1');
  assert.equal(candidate.status, 'pending');

  const listed = await api('/self-improvement');
  const afterBody = await listed.json() as { candidates: Array<{ key: string }>; pending: number };
  assert.equal(afterBody.pending, 1);
  assert.equal(afterBody.candidates[0]?.key, 'fetch-cache.v1');
});

test('self-improvement registration rejects insecure or malformed candidates', async () => {
  const insecure = await api('/self-improvement/candidates', ALICE, {
    method: 'POST', body: JSON.stringify({
      key: 'bad-source', question: 'Is an insecure URL rejected?', hypothesis: 'HTTP must not be accepted.',
      evaluator: 'fetch-cache', sources: [{ title: 'bad', url: 'http://example.com', claim: 'bad' }],
    }),
  });
  assert.equal(insecure.status, 400);
  const unsupported = await api('/self-improvement/candidates', ALICE, {
    method: 'POST', body: JSON.stringify({
      key: 'bad-evaluator', question: 'Is an unknown evaluator rejected?', hypothesis: 'Unknown evaluators must fail closed.',
      evaluator: 'run-anything', sources: [{ title: 'RFC 9111', url: 'https://www.rfc-editor.org/rfc/rfc9111.html', claim: 'ok' }],
    }),
  });
  assert.equal(unsupported.status, 400);
});

test('the native architecture lab is readable and owner-runnable', async () => {
  const before = await api('/architecture-lab');
  assert.equal(before.status, 200);
  const beforeBody = await before.json() as { native: boolean; externalModelRequired: boolean };
  assert.equal(beforeBody.native, true);
  assert.equal(beforeBody.externalModelRequired, false);

  const denied = await api('/architecture-lab/run', VIEWER, { method: 'POST', body: '{}' });
  assert.equal(denied.status, 403);

  const run = await api('/architecture-lab/run', ALICE, { method: 'POST', body: '{}' });
  assert.equal(run.status, 201);
  const evaluation = await run.json() as { native: boolean; externalModelRequired: boolean; summary: { bestArchitecture: string; holdoutTasks: number; bestHoldoutSolved: number }; verification: { status: string } };
  assert.equal(evaluation.native, true);
  assert.equal(evaluation.externalModelRequired, false);
  assert.equal(evaluation.summary.bestArchitecture, 'native-program-synthesis-v1');
  assert.equal(evaluation.summary.holdoutTasks, 5);
  assert.ok(evaluation.summary.bestHoldoutSolved >= 4);
  assert.equal(evaluation.verification.status, 'passed');
});
