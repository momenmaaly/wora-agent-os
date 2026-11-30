import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-operations-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');

after(() => rmSync(TMP, { recursive: true, force: true }));

test('operations control changes durable autonomy state and reports an honest continuous test', async () => {
  const operations = await import('./operations.js');
  const WS = 'wora-operations-test';
  assert.equal(operations.operationsControl(WS), 'paused');
  const paused = operations.pauseOperations(WS, 'owner', 'test pause');
  assert.equal(paused.enabled, false);
  assert.equal(operations.operationsControl(WS), 'paused');
  const resumed = operations.resumeOperations(WS, 'owner', 'test resume');
  assert.equal(resumed.enabled, true);
  assert.equal(operations.operationsControl(WS), 'running');
  const first = operations.heartbeatContinuousTest(WS, Date.now() - 5_000);
  assert.equal(first.cycles, 1);
  const second = operations.heartbeatContinuousTest(WS, Date.now());
  assert.equal(second.cycles, 2);
  assert.ok(second.longestGapMs >= 4_000);
  assert.equal(second.status, 'running');
  const snapshot = operations.operationsSnapshot(WS);
  assert.equal(snapshot.scheduler.missionLeases, true);
  assert.equal(snapshot.control, 'running');
  assert.ok(Array.isArray(snapshot.blockers));
  const stopped = operations.stopOperations(WS, 'owner', 'test stop');
  assert.equal(stopped.state.enabled, false);
  assert.equal(operations.operationsControl(WS), 'stopped');
});

test('continuous operation reports delayed and stale heartbeats honestly', async () => {
  const operations = await import('./operations.js');
  const WS = 'wora-continuous-stale-test';
  const now = Date.parse('2026-11-29T12:00:00.000Z');
  operations.heartbeatContinuousTest(WS, now);

  const delayed = operations.continuousTestStatus(WS, now + 20_000, 15_000);
  assert.equal(delayed.status, 'running');
  assert.equal(delayed.health, 'delayed');
  assert.equal(delayed.healthy, true);

  const stale = operations.continuousTestStatus(WS, now + 45_001, 15_000);
  assert.equal(stale.status, 'stale');
  assert.equal(stale.health, 'stale');
  assert.equal(stale.healthy, false);
  assert.equal(stale.heartbeatAgeMs, 45_001);
  assert.equal(stale.staleAfterMs, 45_000);

  operations.touchContinuousTest(WS, now + 45_000);
  const refreshed = operations.continuousTestStatus(WS, now + 45_000, 15_000);
  assert.equal(refreshed.status, 'running');
  assert.equal(refreshed.health, 'healthy');
  assert.equal(refreshed.cycles, 1, 'in-cycle progress must not inflate the cycle count');
});
