import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-budget-restart-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');

const { getOsDb, resetOsDbForTests } = await import('./db.js');
const { setExecutionBudget, executionBudgetSnapshot } = await import('./execution-budget.js');

const WS = 'budget-restart-test';

after(() => {
  resetOsDbForTests();
  rmSync(TMP, { recursive: true, force: true });
});

test('active research runtime survives a database reopen without resetting the daily clock', () => {
  const nowMs = Date.parse('2026-11-30T12:00:00.000Z');
  const startedAt = new Date(nowMs - 60_000).toISOString();
  let db = getOsDb();
  setExecutionBudget(WS, { maxResearchRuntimeMinutesPerDay: 1 }, 'owner');
  db.prepare(`INSERT INTO os_research_workspace_leases
    (workspace_id, owner_token, fencing, cycle_id, manifest_id, acquired_at, heartbeat_at, expires_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`)
    .run(WS, 'restart-owner', 1, 'rcy-restart', nowMs - 60_000, nowMs - 1_000, nowMs + 60_000, startedAt);
  db.prepare(`INSERT INTO os_research_cycles
    (id, workspace_id, status, reason, error, started_at, created_at, owner_token, lease_fencing)
    VALUES (?, ?, 'started', '', '', ?, ?, ?, ?)`)
    .run('rcy-restart', WS, startedAt, startedAt, 'restart-owner', 1);
  assert.equal(executionBudgetSnapshot(WS, { nowMs }).usage.researchRuntimeActiveMinutesToday, 1);

  resetOsDbForTests();
  db = getOsDb();
  const reopened = executionBudgetSnapshot(WS, { nowMs });
  assert.equal(reopened.usage.researchRuntimeActiveMinutesToday, 1);
  assert.equal(reopened.usage.researchRuntimeMinutesToday, 1);
  assert.equal(reopened.allowed, false);
  assert.match(String(reopened.stopReason), /research runtime limit/u);
  assert.equal(Number((db.prepare('SELECT COUNT(*) AS n FROM os_research_workspace_leases WHERE workspace_id = ?').get(WS) as { n: number }).n), 1);
});
