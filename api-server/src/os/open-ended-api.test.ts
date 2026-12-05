import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-open-ended-api-'));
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

const OWNER = issueSessionToken('owner', SECRET, 30);
const VIEWER = issueSessionToken('viewer', SECRET, 30);
let server: Server;
let baseUrl = '';

before(async () => {
  setWorkspaceRole('wora-owner', 'owner', 'owner', 'test');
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

async function api(pathname: string, token = OWNER, init: RequestInit = {}): Promise<Response> {
  return fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
}

test('open-ended evaluation is readable, owner-runnable and native', async () => {
  const empty = await api('/open-ended-lab');
  assert.equal(empty.status, 200);
  const emptyBody = await empty.json() as { native: boolean; externalModelRequired: boolean; latest: unknown };
  assert.equal(emptyBody.native, true);
  assert.equal(emptyBody.externalModelRequired, false);
  assert.equal(emptyBody.latest, null);

  const denied = await api('/open-ended-lab/run', VIEWER, { method: 'POST', body: '{}' });
  assert.equal(denied.status, 403);

  const run = await api('/open-ended-lab/run', OWNER, { method: 'POST', body: JSON.stringify({ focus: 'combined' }) });
  assert.equal(run.status, 201);
  const evaluation = await run.json() as {
    native: boolean; externalModelRequired: boolean; accepted: boolean;
    candidate: { devSolved: number; holdoutSolved: number; macroReuseCount: number };
    baseline: { devSolved: number; holdoutSolved: number };
    discovered: { macros: Array<{ label: string }>; affineOperations: Array<{ a: number; b: number }> };
    verification: { status: string };
  };
  assert.equal(evaluation.native, true);
  assert.equal(evaluation.externalModelRequired, false);
  assert.equal(evaluation.accepted, true);
  assert.equal(evaluation.candidate.devSolved, 11);
  assert.equal(evaluation.candidate.holdoutSolved, 6);
  assert.equal(evaluation.baseline.devSolved, 9);
  assert.ok(evaluation.candidate.holdoutSolved > evaluation.baseline.holdoutSolved);
  assert.ok(evaluation.discovered.macros.some((macro) => macro.label === 'drop(k) > sortAsc'));
  assert.deepEqual(evaluation.discovered.affineOperations.map((op) => [op.a, op.b]), [[3, 2], [4, -1]]);
  assert.equal(evaluation.verification.status, 'passed');

  const listed = await api('/open-ended-lab');
  const listedBody = await listed.json() as { latest: { id: string } | null; history: unknown[] };
  assert.ok(listedBody.latest?.id);
  assert.ok(listedBody.history.length >= 1);
});

test('self-improvement runs the open-ended evaluator and schedules a cooled-down follow-up', async () => {
  const candidate = {
    key: 'open-ended.combined.api', question: 'Can WORA discover a reusable abstraction beyond fixed primitives?',
    hypothesis: 'A discovered parameterized macro and fitted affine operation beat fixed primitives on hidden tasks.',
    evaluator: 'open-ended-architecture', focus: 'combined', priority: 200,
    sources: [{ title: 'Program synthesis (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Program_synthesis', claim: 'Program synthesis constructs programs from specifications or examples.' }],
  };
  const denied = await api('/self-improvement/candidates', VIEWER, { method: 'POST', body: JSON.stringify(candidate) });
  assert.equal(denied.status, 403);
  const created = await api('/self-improvement/candidates', OWNER, { method: 'POST', body: JSON.stringify(candidate) });
  assert.equal(created.status, 201);
  const createdBody = await created.json() as { status: string; availableAt: string; focus: string };
  assert.equal(createdBody.status, 'pending');
  assert.equal(createdBody.focus, 'combined');
  assert.ok(createdBody.availableAt);

  const tick = await api('/self-improvement/tick', OWNER, { method: 'POST', body: '{}' });
  assert.equal(tick.status, 200);
  const tickBody = await tick.json() as { acted: boolean; jobStatus: string; jobId: string | null; candidateKey: string; nextCandidateKey: string | null };
  assert.equal(tickBody.acted, true);
  assert.equal(tickBody.jobStatus, 'queued', 'the tick schedules the evaluation instead of running it');
  assert.ok(tickBody.jobId);
  assert.equal(tickBody.candidateKey, 'open-ended.combined.api');

  // the evaluation happens when the queue is driven, and it produces exactly the same verdict
  const runCycle = await api('/self-improvement/research/run', OWNER, { method: 'POST', body: JSON.stringify({ maxJobs: 1 }) });
  assert.equal(runCycle.status, 200);
  const cycleBody = await runCycle.json() as { ran: number; completed: number; failed: number };
  assert.equal(cycleBody.ran, 1);
  assert.equal(cycleBody.completed, 1, JSON.stringify(cycleBody));
  assert.equal(cycleBody.failed, 0);

  const snapshot = await api('/self-improvement');
  const body = await snapshot.json() as {
    pending: number; availablePending: number; accepted: number;
    candidates: Array<{ key: string; status: string; focus: string | null; availableAt: string; result: { metrics: { candidate: { holdoutSolved: number }; baseline: { holdoutSolved: number } } } | null }>;
  };
  assert.equal(body.accepted, 1);
  assert.equal(body.pending, 1);
  assert.equal(body.availablePending, 0);
  const followUp = body.candidates.find((item) => item.status === 'pending');
  assert.ok(followUp);
  assert.equal(followUp.focus, 'macro-transfer');
  assert.ok(Date.parse(followUp.availableAt) > Date.now());
  const completed = body.candidates.find((item) => item.status === 'accepted');
  assert.equal(completed?.result?.metrics.candidate.holdoutSolved, 6);
  assert.equal(completed?.result?.metrics.baseline.holdoutSolved, 4);

  const second = await api('/self-improvement/tick', OWNER, { method: 'POST', body: '{}' });
  const secondBody = await second.json() as { acted: boolean; reason: string };
  assert.equal(secondBody.acted, false);
  assert.match(secondBody.reason, /no pending/iu);
});

test('generalization API is owner-only and evaluates procedural cross-domain holdouts', async () => {
  const denied = await api('/generalization-lab/run', VIEWER, { method: 'POST', body: '{}' });
  assert.equal(denied.status, 403);

  const run = await api('/generalization-lab/run', OWNER, { method: 'POST', body: JSON.stringify({ focus: 'generalization' }) });
  assert.equal(run.status, 201);
  const evaluation = await run.json() as {
    native: boolean; externalModelRequired: boolean; accepted: boolean; seeds: number[];
    candidate: { hiddenSolved: number; hiddenTotal: number; deepSolved: number; crossDomainTransferSolved: number; retentionDrop: number; falseConfident: number };
    baselines: { fixed: { hiddenSolved: number; hiddenTotal: number; deepSolved: number } };
    discovered: { representations: Array<{ label: string; support: number }> };
    verification: { status: string };
  };
  assert.equal(evaluation.native, true);
  assert.equal(evaluation.externalModelRequired, false);
  assert.equal(evaluation.accepted, true);
  assert.equal(evaluation.seeds.length, 5);
  assert.ok(evaluation.candidate.hiddenSolved > evaluation.baselines.fixed.hiddenSolved);
  assert.ok(evaluation.candidate.deepSolved > evaluation.baselines.fixed.deepSolved);
  assert.ok(evaluation.candidate.crossDomainTransferSolved > 0);
  assert.equal(evaluation.candidate.retentionDrop, 0);
  assert.equal(evaluation.candidate.falseConfident, 0);
  assert.ok(evaluation.discovered.representations.length > 0);
  assert.ok(evaluation.discovered.representations.every((fragment) => fragment.support >= 2));
  assert.equal(evaluation.verification.status, 'passed');

  const listed = await api('/generalization-lab');
  const listedBody = await listed.json() as { latest: { id: string } | null; history: unknown[] };
  assert.ok(listedBody.latest?.id);
  assert.ok(listedBody.history.length >= 1);
});

test('the continual lab is readable and its mutating endpoint is owner-only', async () => {
  const denied = await api('/continual-lab/run', VIEWER, { method: 'POST', body: '{}' });
  assert.equal(denied.status, 403);
  const listed = await api('/continual-lab');
  assert.equal(listed.status, 200);
  const body = await listed.json() as { native: boolean; externalModelRequired: boolean; architectures: string[]; seeds: number[]; latest: unknown };
  assert.equal(body.native, true);
  assert.equal(body.externalModelRequired, false);
  assert.ok(body.architectures.includes('hybrid'));
  assert.equal(body.seeds.length, 5);
  assert.equal(body.latest, null);
});

test('the cross-domain lab is readable and its mutating endpoint is owner-only', async () => {
  const denied = await api('/cross-domain-lab/run', VIEWER, { method: 'POST', body: '{}' });
  assert.equal(denied.status, 403);
  const listed = await api('/cross-domain-lab');
  assert.equal(listed.status, 200);
  const body = await listed.json() as { native: boolean; externalModelRequired: boolean; domains: string[]; architectures: string[]; latest: unknown };
  assert.equal(body.native, true);
  assert.equal(body.externalModelRequired, false);
  assert.equal(body.domains.length, 6);
  assert.ok(body.architectures.includes('relational-transfer'));
  assert.equal(body.latest, null);
});
