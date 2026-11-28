import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-research-http-'));
const SECRET = '0123456789abcdef0123456789abcdef';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
process.env['AUTH_SECRET'] = SECRET;
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createOsRouter } = await import('./router.js');
const { issueSessionToken } = await import('../lib/session.js');
const express = (await import('express')).default;

const ALICE = issueSessionToken('alice', SECRET, 30);
const BOB = issueSessionToken('bob', SECRET, 30);
let server: Server;
let baseUrl = '';

before(async () => {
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

const json = async <T>(response: Response): Promise<T> => await response.json() as T;

test('research program HTTP lifecycle enforces authorization, evidence and completion', async () => {
  const createdResponse = await api('/research-programs', ALICE, {
    method: 'POST', body: JSON.stringify({ title: 'HTTP program', objective: 'Prove the HTTP lifecycle', successCriteria: ['Evidence exists'] }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await json<{ id: string; workspaceId: string; version: number; status: string }>(createdResponse);
  assert.equal(created.workspaceId, 'wora-alice');
  assert.equal(created.status, 'draft');

  const activatedResponse = await api(`/research-programs/${created.id}`, ALICE, {
    method: 'PATCH', body: JSON.stringify({ expectedVersion: created.version, status: 'active' }),
  });
  assert.equal(activatedResponse.status, 200);
  const activated = await json<{ version: number }>(activatedResponse);

  const streamResponse = await api(`/research-programs/${created.id}/workstreams`, ALICE, {
    method: 'POST', body: JSON.stringify({ expectedVersion: activated.version, workstream: { title: 'Evidence', objective: 'Produce verifiable evidence', specialization: 'research' } }),
  });
  assert.equal(streamResponse.status, 201);
  const withStream = await json<{ version: number; workstreams: Array<{ id: string }> }>(streamResponse);
  const streamId = withStream.workstreams[0]!.id;

  const missionResponse = await api('/missions', ALICE, {
    method: 'POST', body: JSON.stringify({ objective: 'Analyze the objective and extract requirements', track: 'research', plannerMode: 'deterministic', execute: false }),
  });
  assert.equal(missionResponse.status, 202);
  const mission = await json<{ id: string; plannerTrace: { source: string } }>(missionResponse);
  assert.equal(mission.plannerTrace.source, 'deterministic');

  const linkedResponse = await api(`/research-programs/${created.id}/workstreams/${streamId}/missions`, ALICE, {
    method: 'POST', body: JSON.stringify({ expectedVersion: withStream.version, missionId: mission.id }),
  });
  assert.equal(linkedResponse.status, 200);
  const linked = await json<{ version: number }>(linkedResponse);

  const prematureProgram = await api(`/research-programs/${created.id}`, ALICE, {
    method: 'PATCH', body: JSON.stringify({ expectedVersion: linked.version, status: 'completed' }),
  });
  assert.equal(prematureProgram.status, 400);

  const prematureStream = await api(`/research-programs/${created.id}/workstreams/${streamId}`, ALICE, {
    method: 'PATCH', body: JSON.stringify({ expectedVersion: linked.version, status: 'completed' }),
  });
  assert.equal(prematureStream.status, 400);
  assert.match((await json<{ error: string }>(prematureStream)).error, /must complete first/);

  const executed = await api(`/missions/${mission.id}/execute`, ALICE, { method: 'POST' });
  assert.equal(executed.status, 200);
  const detail = await json<{ status: string; planVersions: Array<{ planner: { source: string } | null }> }>(executed);
  assert.equal(detail.status, 'completed');
  assert.equal(detail.planVersions[0]!.planner!.source, 'deterministic');

  const streamDone = await api(`/research-programs/${created.id}/workstreams/${streamId}`, ALICE, {
    method: 'PATCH', body: JSON.stringify({ expectedVersion: linked.version, status: 'completed' }),
  });
  assert.equal(streamDone.status, 200);
  const streamDoneBody = await json<{ version: number }>(streamDone);

  const programDone = await api(`/research-programs/${created.id}`, ALICE, {
    method: 'PATCH', body: JSON.stringify({ expectedVersion: streamDoneBody.version, status: 'completed' }),
  });
  assert.equal(programDone.status, 200);

  const newStream = await api(`/research-programs/${created.id}/workstreams`, ALICE, {
    method: 'POST', body: JSON.stringify({ expectedVersion: (await json<{ version: number }>(programDone)).version, workstream: { title: 'Late', objective: 'Rejected', specialization: 'research' } }),
  });
  assert.equal(newStream.status, 400);
});

test('research programs are isolated between authenticated workspaces', async () => {
  const createdResponse = await api('/research-programs', ALICE, {
    method: 'POST', body: JSON.stringify({ title: 'Alice only', objective: 'Keep this private' }),
  });
  assert.equal(createdResponse.status, 201);
  const created = await json<{ id: string }>(createdResponse);

  const bobRead = await api(`/research-programs/${created.id}`, BOB);
  assert.equal(bobRead.status, 404);
  const bobList = await json<{ programs: unknown[] }>(await api('/research-programs', BOB));
  assert.equal(bobList.programs.length, 0);
  const aliceList = await json<{ programs: unknown[] }>(await api('/research-programs', ALICE));
  assert.ok(aliceList.programs.length >= 1);
});

test('planner status is visible without exposing keys', async () => {
  const response = await api('/planner');
  assert.equal(response.status, 200);
  const status = await json<{ configured: boolean; reason: string | null }>(response);
  assert.equal(typeof status.configured, 'boolean');
  assert.equal(JSON.stringify(status).includes(SECRET), false);
});
