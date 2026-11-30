import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-operations-api-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['AUTH_SECRET'] = 'test-operations-api-secret';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const express = (await import('express')).default;
const { createOsRouter } = await import('./router.js');
const { voiceToken } = await import('./briefing.js');
const { getOsDb, nowIso } = await import('./db.js');
const WS = 'wora-preview';
let server: Server;
let base = '';

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/os', createOsRouter({ production: false }));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/os`;
});

after(() => {
  server?.close();
  rmSync(TMP, { recursive: true, force: true });
});

test('operations, model, briefing and voice webhook endpoints are real and stateful', async () => {
  const operations = await fetch(`${base}/operations`);
  assert.equal(operations.status, 200);
  const snapshot = await operations.json() as Record<string, unknown>;
  assert.equal(snapshot['control'], 'paused');
  assert.ok((snapshot['scheduler'] as Record<string, unknown>)['durableStore'] !== undefined);
  assert.ok((snapshot['scheduler'] as Record<string, unknown>)['ticks']);
  assert.ok((snapshot['scheduler'] as Record<string, unknown>)['resources']);

  const resumed = await fetch(`${base}/operations/resume`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(resumed.status, 200);
  assert.equal(((await resumed.json()) as Record<string, unknown>)['control'], 'running');
  const paused = await fetch(`${base}/operations/pause`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(paused.status, 200);
  assert.equal(((await paused.json()) as Record<string, unknown>)['control'], 'paused');
  const readiness = await fetch(`${base}/operations/readiness`);
  assert.equal(readiness.status, 200);
  const readinessBody = await readiness.json() as Record<string, unknown>;
  assert.ok(['ready', 'degraded', 'blocked'].includes(String(readinessBody['overall'])));
  assert.ok(Array.isArray(readinessBody['items']));
  assert.ok((readinessBody['items'] as Array<Record<string, unknown>>).some((item) => item['id'] === 'worker'));
  assert.ok((readinessBody['items'] as Array<Record<string, unknown>>).some((item) => item['id'] === 'scheduler'));
  assert.ok((readinessBody['items'] as Array<Record<string, unknown>>).some((item) => item['id'] === 'resources'));
  assert.equal(JSON.stringify(readinessBody).includes(process.env['AUTH_SECRET']!), false);

  const scheduler = await fetch(`${base}/operations/scheduler`);
  assert.equal(scheduler.status, 200);
  const schedulerBody = await scheduler.json() as Record<string, unknown>;
  assert.ok(['not_started', 'alive', 'executing', 'stale'].includes(String(schedulerBody['liveness'])));
  assert.ok(Array.isArray(schedulerBody['recentTicks']));

  const resources = await fetch(`${base}/operations/resources`);
  assert.equal(resources.status, 200);
  const resourcesBody = await resources.json() as Record<string, unknown>;
  assert.equal(resourcesBody['source'], 'api-process-fallback');
  assert.ok(resourcesBody['apiProcess']);
  assert.ok(Array.isArray(resourcesBody['unavailable']));
  assert.equal(JSON.stringify(resourcesBody).includes(process.env['AUTH_SECRET']!), false);

  const stopped = await fetch(`${base}/operations/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(stopped.status, 200);
  const stoppedBody = await stopped.json() as Record<string, unknown>;
  assert.equal(stoppedBody['control'], 'stopped');
  assert.equal((stoppedBody['researchCycle'] as Record<string, unknown>)['cancelled'], false);

  const registry = await fetch(`${base}/models/registry`);
  assert.equal(registry.status, 200);
  const registryBody = await registry.json() as Record<string, unknown>;
  assert.equal(registryBody['deterministicFallback'], true);
  assert.ok(Array.isArray(registryBody['models']));

  const benchmark = await fetch(`${base}/models/benchmark`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'local-openai', model: 'unconfigured-fixture' }) });
  assert.equal(benchmark.status, 201);
  const benchmarkBody = await benchmark.json() as Record<string, unknown>;
  assert.equal(benchmarkBody['status'], 'failed');
  assert.equal(benchmarkBody['reachable'], false);
  assert.equal(JSON.stringify(benchmarkBody).includes(process.env['AUTH_SECRET']!), false);
  const benchmarks = await fetch(`${base}/models/benchmarks`);
  assert.equal(benchmarks.status, 200);
  const benchmarkList = await benchmarks.json() as Record<string, unknown>;
  assert.ok((benchmarkList['benchmarks'] as Array<Record<string, unknown>>).some((entry) => entry['id'] === benchmarkBody['id']));

  const voice = await fetch(`${base}/voice/status`);
  assert.equal(voice.status, 200);
  const voiceBody = await voice.json() as Record<string, unknown>;
  assert.equal(voiceBody['timezone'], 'Africa/Cairo');
  assert.match(String((voiceBody['next'] as Record<string, unknown>)['local']), /22:00 Africa\/Cairo/);

  const generated = await fetch(`${base}/briefings/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(generated.status, 201);
  const generatedBody = await generated.json() as Record<string, unknown>;
  const briefing = generatedBody['briefing'] as Record<string, unknown>;
  assert.equal(briefing['status'], 'ready');
  const token = voiceToken(String(briefing['id']), process.env);
  assert.ok(token);
  const twiml = await fetch(`${base}/voice/twiml/${encodeURIComponent(String(briefing['id']))}?token=${encodeURIComponent(token!)}`);
  assert.equal(twiml.status, 200);
  assert.match(await twiml.text(), /<Response>/u);

  getOsDb().prepare(`INSERT INTO os_voice_calls (id, workspace_id, briefing_id, provider, provider_call_id, status, to_last4, started_at, updated_at)
    VALUES ('call_api_test', ?, ?, 'twilio', 'CA_test', 'delivered', '7890', ?, ?)`)
    .run(WS, String(briefing['id']), nowIso(), nowIso());
  const response = await fetch(`${base}/voice/respond`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ SpeechResult: 'Continue with the next research objective.', token }) });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /تم تسجيل/u);

  const candidates = await fetch(`${base}/capabilities/candidates`);
  assert.equal(candidates.status, 200);
  assert.ok(Array.isArray(((await candidates.json()) as Record<string, unknown>)['candidates']));
});
