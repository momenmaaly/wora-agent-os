import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-worker-health-'));
const DB_PATH = path.join(TMP, 'wora-os.db');
const WS = 'wora-worker-health-test';
const NOW = Date.parse('2026-11-29T12:00:00.000Z');
process.env['NODE_ENV'] = 'test';

const { evaluateWorkerHealth, readWorkerHealth, workerHealthExitCode } = await import('./worker-health.js');
const { initializeBaselineSchema } = await import('./db.js');

function createDb(): DatabaseSync {
  const db = new DatabaseSync(DB_PATH);
  initializeBaselineSchema(db);
  return db;
}

function insertHeartbeat(db: DatabaseSync, lastHeartbeatAt: string, status = 'running'): void {
  db.prepare(`INSERT INTO os_continuous_tests
    (id, workspace_id, started_at, last_heartbeat_at, longest_gap_ms, cycles, status, notes, updated_at)
    VALUES (?, ?, ?, ?, 0, 3, ?, '', ?)
    ON CONFLICT(workspace_id) DO UPDATE SET last_heartbeat_at = excluded.last_heartbeat_at,
      status = excluded.status, updated_at = excluded.updated_at`)
    .run('run-health-test', WS, new Date(NOW - 10_000).toISOString(), lastHeartbeatAt, status, new Date(NOW).toISOString());
}

after(() => rmSync(TMP, { recursive: true, force: true }));

test('worker health distinguishes healthy, delayed and stale heartbeats', () => {
  const healthy = evaluateWorkerHealth({ lastHeartbeatAt: new Date(NOW - 500).toISOString(), cycles: 3, now: NOW, intervalMs: 1_000 });
  assert.equal(healthy.status, 'healthy');
  assert.equal(healthy.healthy, true);
  assert.equal(healthy.ageMs, 500);

  const delayed = evaluateWorkerHealth({ lastHeartbeatAt: new Date(NOW - 1_500).toISOString(), cycles: 3, now: NOW, intervalMs: 1_000 });
  assert.equal(delayed.status, 'delayed');
  assert.equal(delayed.healthy, true);
  assert.equal(delayed.staleAfterMs, 3_000);

  const stale = evaluateWorkerHealth({ lastHeartbeatAt: new Date(NOW - 3_001).toISOString(), cycles: 3, now: NOW, intervalMs: 1_000 });
  assert.equal(stale.status, 'stale');
  assert.equal(stale.healthy, false);
  assert.equal(workerHealthExitCode(stale), 1);
  assert.equal(workerHealthExitCode(healthy), 0);
});

test('worker health does not turn missing, invalid or stopped state into healthy', () => {
  assert.equal(evaluateWorkerHealth({ now: NOW, intervalMs: 1_000 }).status, 'not_started');
  assert.equal(evaluateWorkerHealth({ lastHeartbeatAt: 'not-a-date', now: NOW, intervalMs: 1_000 }).status, 'not_started');
  assert.equal(evaluateWorkerHealth({ lastHeartbeatAt: new Date(NOW - 10_000).toISOString(), storedStatus: 'stopped', now: NOW, intervalMs: 1_000 }).status, 'stopped');
  assert.equal(readWorkerHealth({ dbPath: path.join(TMP, 'missing.db'), workspaceId: WS, now: NOW }).status, 'not_started');
});

test('the read-only health probe uses the durable heartbeat and becomes stale with age', () => {
  const db = createDb();
  insertHeartbeat(db, new Date(NOW - 500).toISOString());
  db.close();
  const healthy = readWorkerHealth({ dbPath: DB_PATH, workspaceId: WS, now: NOW, intervalMs: 1_000 });
  assert.equal(healthy.status, 'healthy');
  assert.equal(healthy.cycles, 3);

  const update = createDb();
  insertHeartbeat(update, new Date(NOW - 5_000).toISOString());
  update.close();
  const stale = readWorkerHealth({ dbPath: DB_PATH, workspaceId: WS, now: NOW, intervalMs: 1_000 });
  assert.equal(stale.status, 'stale');
  assert.equal(stale.healthy, false);
});
