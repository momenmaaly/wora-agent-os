import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-autonomy-control-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getAutonomyState } = await import('./autonomy.js');
const { heartbeatContinuousTest, operationsControl, operationsSnapshot, pauseOperations, resumeOperations } = await import('./operations.js');
const { resetOsDbForTests } = await import('./db.js');
const WS = 'wora-autonomy-control-test';

after(() => {
  resetOsDbForTests();
  rmSync(TMP, { recursive: true, force: true });
});

test('a fresh installation is paused until the owner explicitly enables autonomy', () => {
  assert.equal(getAutonomyState(WS).enabled, false);
  assert.match(getAutonomyState(WS).reason, /disabled by default/u);
  assert.equal(operationsControl(WS), 'paused');

  heartbeatContinuousTest(WS, Date.now());
  operationsSnapshot(WS);
  assert.equal(getAutonomyState(WS).enabled, false, 'heartbeats and snapshots must not enable autonomy');
});

test('explicit enablement and manual pause survive a database reopen', () => {
  const enabled = resumeOperations(WS, 'owner', 'test explicit enable');
  assert.equal(enabled.enabled, true);
  assert.equal(operationsControl(WS), 'running');

  resetOsDbForTests();
  assert.equal(getAutonomyState(WS).enabled, true, 'enablement must survive a process restart');
  assert.equal(operationsControl(WS), 'running');

  const paused = pauseOperations(WS, 'owner', 'test manual pause');
  assert.equal(paused.enabled, false);
  assert.match(paused.reason, /^paused:/u);
  assert.equal(operationsControl(WS), 'paused');

  resetOsDbForTests();
  assert.equal(getAutonomyState(WS).enabled, false, 'manual pause must survive a process restart');
  assert.equal(operationsControl(WS), 'paused');
});
