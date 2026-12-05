import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-asi-api-'));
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
const BOB = issueSessionToken('bob', SECRET, 30);
let server: Server;
let baseUrl = '';

before(async () => {
  setWorkspaceRole('wora-alice', 'alice', 'owner', 'test');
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

test('owner bootstraps the ASI program and viewer is denied', async () => {
  setWorkspaceRole('wora-alice', 'alice', 'viewer', 'test');
  const viewerBootstrap = await api('/asi/program/bootstrap', ALICE, { method: 'POST', body: JSON.stringify({ runExperiments: false }) });
  assert.equal(viewerBootstrap.status, 403);
  setWorkspaceRole('wora-alice', 'alice', 'owner', 'test');

  const bootstrap = await api('/asi/program/bootstrap', ALICE, { method: 'POST', body: JSON.stringify({ runExperiments: false }) });
  assert.equal(bootstrap.status, 201);
  const body = await json<{ program: { id: string; status: string; workstreams: unknown[] }; experiments: unknown[] }>(bootstrap);
  assert.equal(body.program.status, 'active');
  assert.equal(body.program.workstreams.length, 13);
  assert.equal(body.experiments.length, 0);

  const read = await api('/asi/program', ALICE);
  assert.equal(read.status, 200);
  const program = await json<{ id: string }>(read);
  assert.equal(program.id, body.program.id);
});

test('ASI program and experiment runs are isolated between workspaces', async () => {
  const bobProgram = await api('/asi/program', BOB);
  assert.equal(bobProgram.status, 404);
  const aliceProgram = await api('/asi/program', ALICE);
  assert.equal(aliceProgram.status, 200);
  const id = (await json<{ id: string }>(aliceProgram)).id;
  assert.ok(id);
});

test('owner runs an experiment, reads the run, refreshes the roadmap and generates a report', async () => {
  const runResponse = await api('/asi/experiments/verification_discrimination/run', ALICE, { method: 'POST' });
  assert.equal(runResponse.status, 201);
  const run = await json<{ id: string; result: string; metrics: Array<{ name: string }>; reproducible: { inputDigest: string } }>(runResponse);
  assert.equal(run.result, 'supported');
  assert.ok(run.metrics.some((metric) => metric.name === 'invalid_output_rejection'));
  assert.ok(run.reproducible.inputDigest.length === 64);

  const list = await json<{ runs: unknown[] }>(await api('/asi/experiments', ALICE));
  assert.ok(list.runs.length >= 1);
  const detail = await api(`/asi/experiments/${run.id}`, ALICE);
  assert.equal(detail.status, 200);
  const bobDetail = await api(`/asi/experiments/${run.id}`, BOB);
  assert.equal(bobDetail.status, 404);

  const roadmap = await api('/asi/roadmap/refresh', ALICE, { method: 'POST' });
  assert.equal(roadmap.status, 201);
  const roadmapBody = await json<{ stages: Array<{ id: string; status: string }> }>(roadmap);
  assert.equal(roadmapBody.stages.find((stage) => stage.id === 'verification-substrate')?.status, 'evidence-backed');

  const report = await api('/asi/report', ALICE, { method: 'POST', body: JSON.stringify({ period: 'weekly' }) });
  assert.equal(report.status, 201);
  const reportBody = await json<{ period: string; costs: { spentUsd: number }; experiments: unknown[] }>(report);
  assert.equal(reportBody.period, 'weekly');
  assert.equal(reportBody.costs.spentUsd, 0);
  assert.ok(reportBody.experiments.length >= 1);

  const latest = await api('/asi/report', ALICE);
  assert.equal(latest.status, 200);
  const latestText = JSON.stringify(await latest.json());
  assert.equal(latestText.includes(SECRET), false);
});

test('hypotheses, portfolio and cost plan are readable without secrets', async () => {
  const hypotheses = await json<{ hypotheses: Array<{ status: string; priorArt: string[] }> }>(await api('/asi/hypotheses', ALICE));
  assert.equal(hypotheses.hypotheses.length, 4);
  assert.ok(hypotheses.hypotheses.every((hypothesis) => hypothesis.status === 'unverified_hypothesis'));
  assert.ok(hypotheses.hypotheses.every((hypothesis) => hypothesis.priorArt.length >= 3));

  const portfolio = await json<{ experiments: Array<{ baseline: string; holdout: string }> }>(await api('/asi/portfolio', ALICE));
  assert.equal(portfolio.experiments.length, 3);

  const cost = await json<{ freeLocal: unknown[]; paidOptions: Array<{ approvalRequired: boolean }>; status: string }>(await api('/asi/cost-plan', ALICE));
  assert.ok(cost.freeLocal.length >= 2);
  assert.ok(cost.paidOptions.every((option) => option.approvalRequired === true));
  assert.match(cost.status, /no-purchase-authorized/u);
  assert.equal(JSON.stringify(cost).includes(SECRET), false);
});
