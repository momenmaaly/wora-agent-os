import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-research-loop-api-'));
const SECRET = '0123456789abcdef0123456789abcdef';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
process.env['AUTH_SECRET'] = SECRET;
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createOsRouter } = await import('./router.js');
const { issueSessionToken } = await import('../lib/session.js');
const { setWorkspaceRole } = await import('./roles.js');
const { setAutonomyEnabled } = await import('./autonomy.js');
const express = (await import('express')).default;

const ALICE = issueSessionToken('alice', SECRET, 30);
const BOB = issueSessionToken('bob', SECRET, 30);
let server: Server;
let baseUrl = '';

before(async () => {
  setWorkspaceRole('wora-alice', 'alice', 'owner', 'test');
  setAutonomyEnabled('wora-alice', true, 'test');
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

test('owner bootstraps the program and generates a provenance-backed research backlog', async () => {
  const bootstrap = await api('/asi/program/bootstrap', ALICE, { method: 'POST', body: JSON.stringify({ runExperiments: false }) });
  assert.equal(bootstrap.status, 201);
  const generated = await api('/research-loop/backlog', ALICE, { method: 'POST', body: JSON.stringify({ max: 32 }) });
  assert.equal(generated.status, 201);
  const body = await json<{ created: Array<{ id: string; provenance: string; suggestedKind: string }> }>(generated);
  assert.ok(body.created.length >= 10);
  assert.ok(body.created.every((item) => item.provenance.length > 0));
  assert.ok(body.created.some((item) => item.suggestedKind === 'language_roundtrip'));

  const listed = await api('/research-loop/backlog', ALICE);
  assert.equal(listed.status, 200);
  const items = await json<{ items: Array<{ id: string }> }>(listed);
  assert.ok(items.items.length >= body.created.length);
});

test('the research kernel catalog is readable and does not expose executable functions', async () => {
  const response = await api('/research-loop/kernels', ALICE);
  assert.equal(response.status, 200);
  const body = await json<{ schemaVersion: string; kernels: Array<{ kind: string; label: string; metrics: string[] }> }>(response);
  assert.equal(body.schemaVersion, '1.0');
  assert.ok(body.kernels.some((kernel) => kernel.kind === 'extension_manifest_integrity'));
  assert.ok(body.kernels.every((kernel) => kernel.metrics.length >= 2));
  assert.ok(body.kernels.every((kernel) => !Object.prototype.hasOwnProperty.call(kernel, 'run')));
});

test('viewer is denied mutations but may read the research loop', async () => {
  setWorkspaceRole('wora-alice', 'alice', 'viewer', 'test');
  const denied = await api('/research-loop/backlog', ALICE, { method: 'POST', body: JSON.stringify({}) });
  assert.equal(denied.status, 403);
  const read = await api('/research-loop', ALICE);
  assert.equal(read.status, 200);
  setWorkspaceRole('wora-alice', 'alice', 'owner', 'test');
});

test('owner promotes, runs and reads a real language experiment with workspace isolation', async () => {
  const listed = await json<{ items: Array<{ id: string; suggestedKind: string }> }>(await api('/research-loop/backlog', ALICE));
  const language = listed.items.find((item) => item.suggestedKind === 'language_roundtrip');
  assert.ok(language);

  const promoted = await api(`/research-loop/backlog/${language.id}/promote`, ALICE, { method: 'POST' });
  assert.equal(promoted.status, 201);
  const manifest = await json<{ id: string; status: string; devCases: string[]; holdoutCases: string[] }>(promoted);
  assert.equal(manifest.status, 'validated');
  assert.ok(manifest.holdoutCases.every((id) => !manifest.devCases.includes(id)));

  const runResponse = await api(`/research-loop/manifests/${manifest.id}/run`, ALICE, { method: 'POST' });
  assert.equal(runResponse.status, 201);
  const run = await json<{ id: string; result: string; metrics: unknown[] }>(runResponse);
  assert.equal(run.result, 'supported');
  assert.ok(run.metrics.length >= 2);

  const snapshot = await json<{ counts: Record<string, number>; runs: Array<{ id: string }> }>(await api('/research-loop', ALICE));
  assert.ok((snapshot.counts['runs'] ?? 0) >= 1);
  assert.ok(snapshot.runs.some((entry) => entry.id === run.id));

  const bob = await api('/research-loop', BOB);
  assert.equal(bob.status, 200);
  const bobBody = await json<{ counts: Record<string, number> }>(bob);
  assert.equal(bobBody.counts['runs'], 0);
});

test('language designs and benchmark are readable without secrets and are honest', async () => {
  const response = await api('/language', ALICE);
  assert.equal(response.status, 200);
  const body = await json<{ designs: Array<{ id: string }>; priorArt: Array<{ url: string }>; latestBenchmark: { recommendation: string; comparisons: Array<{ candidate: string; supported: boolean }> } }>(response);
  assert.ok(body.designs.some((design) => design.id === 'wora-sx'));
  assert.ok(body.designs.some((design) => design.id === 'wora-graph'));
  assert.ok(body.priorArt.every((source) => source.url.startsWith('https://')));
  assert.equal(body.latestBenchmark.recommendation, 'continue-research');
  assert.equal(body.latestBenchmark.comparisons.find((entry) => entry.candidate === 'wora-graph')?.supported, false);
  assert.equal(JSON.stringify(body).includes(SECRET), false);
});

test('measured research quality is readable without URLs or secrets', async () => {
  const response = await api('/research/quality', ALICE);
  assert.equal(response.status, 200);
  const text = await response.text();
  const body = JSON.parse(text) as { schemaVersion: string; status: string; counts: { dossiers: number; experiments: number }; limitations: string[] };
  assert.equal(body.schemaVersion, '1.0');
  assert.ok(['verified', 'partial', 'unverified'].includes(body.status));
  assert.equal(typeof body.counts.dossiers, 'number');
  assert.equal(typeof body.counts.experiments, 'number');
  assert.ok(body.limitations.some((line) => /holdout/iu.test(line)));
  assert.ok(!/https?:\/\//u.test(text), 'quality report must not expose source URLs');
  assert.ok(!/secret|token|api[_-]?key/iu.test(text), 'quality report must not expose credentials');
});
