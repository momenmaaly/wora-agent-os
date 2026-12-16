import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-budget-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');

test('execution budget stops new autonomous work at real persisted limits', async () => {
  const { getOsDb, newId, nowIso } = await import('./db.js');
  const { getExecutionBudget, setExecutionBudget, executionBudgetSnapshot } = await import('./execution-budget.js');
  const { recordAiUsage, getAiUsageSummary } = await import('./usage.js');
  const db = getOsDb();
  const WS = 'budget-test';
  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, summary, created_at, updated_at)
    VALUES (?, ?, ?, 'failed', 'autonomy', '', ?, ?)`).run(newId('msn'), WS, 'Budgeted mission', nowIso(), nowIso());

  assert.equal(getExecutionBudget(WS).maxMissionsPerDay, 48, 'the owner raised the throughput guard to 48 on 16 December; the money guards are unchanged');
  setExecutionBudget(WS, { maxMissionsPerDay: 1 }, 'owner');
  const blocked = executionBudgetSnapshot(WS);
  assert.equal(blocked.allowed, false);
  assert.match(String(blocked.stopReason), /daily mission limit/u);
  assert.equal(blocked.usage.missionsToday, 1);

  setExecutionBudget(WS, { maxMissionsPerDay: 10, maxAiTokensPerDay: 1_000, maxConsecutiveFailures: 5 }, 'owner');
  recordAiUsage({ workspaceId: WS, provider: 'local', model: 'qwen', inputTokens: 800, outputTokens: 400 });
  recordAiUsage({ workspaceId: 'other', provider: 'local', model: 'qwen', inputTokens: 999_999, outputTokens: 999_999 });
  const tokenBlocked = executionBudgetSnapshot(WS);
  assert.equal(tokenBlocked.allowed, false);
  assert.match(String(tokenBlocked.stopReason), /token limit/u);
  assert.equal(tokenBlocked.usage.aiTokensToday, 1_200);
  assert.equal(getAiUsageSummary(1, WS).totals.calls, 1);
  assert.equal(getAiUsageSummary(1, WS).totals.inputTokens, 800);
  assert.equal(getAiUsageSummary(1, 'other').totals.calls, 1);

  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, summary, outcome_status, created_at, updated_at)
    VALUES (?, ?, ?, 'completed', 'owner', '', 'verified', ?, ?)`).run(newId('msn'), WS, 'Verified mission', nowIso(), nowIso());
  recordAiUsage({ workspaceId: WS, provider: 'groq', model: 'llama-3.3-70b-versatile', inputTokens: 1_000, outputTokens: 1_000 });
  assert.equal(executionBudgetSnapshot(WS).usage.missionsToday, 1, 'owner missions must not consume the autonomous mission budget');
  const effective = getAiUsageSummary(1, WS);
  assert.equal(effective.effectiveness.verifiedMissions, 1);
  assert.ok((effective.effectiveness.costPerVerifiedMissionUsd ?? 0) > 0);

  setExecutionBudget(WS, { enabled: false }, 'owner');
  assert.equal(executionBudgetSnapshot(WS).allowed, false);
  assert.match(String(executionBudgetSnapshot(WS).stopReason), /disabled/u);

  rmSync(TMP, { recursive: true, force: true });
});

test('a zero cost limit blocks only real estimated spend and research runtime is persisted', async () => {
  const { getOsDb, newId, nowIso } = await import('./db.js');
  const { setExecutionBudget, executionBudgetSnapshot } = await import('./execution-budget.js');
  const { recordAiUsage } = await import('./usage.js');
  const db = getOsDb();
  const WS = 'budget-zero-cost-test';
  setExecutionBudget(WS, { maxCostUsdPerDay: 0, maxResearchRuntimeMinutesPerDay: 1 }, 'owner');
  assert.equal(executionBudgetSnapshot(WS).allowed, true, 'zero estimated spend must not block free deterministic work');

  db.prepare(`INSERT INTO os_research_runs (id, workspace_id, manifest_id, run_key, status, result, metrics, evidence, limitations, duration_ms, created_at)
    VALUES (?, ?, ?, ?, 'completed', 'supported', '[]', '{}', '[]', 60_000, ?)`)
    .run(newId('rrn'), WS, 'manifest-budget-test', 'budget:run1', new Date(Date.now() - 60_000).toISOString());
  const runtimeBlocked = executionBudgetSnapshot(WS);
  assert.equal(runtimeBlocked.allowed, false);
  assert.match(String(runtimeBlocked.stopReason), /research runtime limit/u);
  assert.equal(runtimeBlocked.usage.researchRuntimeMinutesToday, 1);

  const paidWs = 'budget-paid-cost-test';
  setExecutionBudget(paidWs, { maxCostUsdPerDay: 0 }, 'owner');
  recordAiUsage({ workspaceId: paidWs, provider: 'groq', model: 'llama-3.3-70b-versatile', inputTokens: 1_000, outputTokens: 1_000 });
  const paidBlocked = executionBudgetSnapshot(paidWs);
  assert.equal(paidBlocked.allowed, false);
  assert.match(String(paidBlocked.stopReason), /estimated cost limit/u);
  assert.ok(paidBlocked.usage.costUsdToday > 0);
});

test('autonomous mission creation enforces the budget atomically while owner work stays available', async () => {
  const { getOsDb, newId, nowIso } = await import('./db.js');
  const { setExecutionBudget, executionBudgetSnapshot } = await import('./execution-budget.js');
  const { createMission } = await import('./orchestrator.js');
  const db = getOsDb();
  const WS = 'budget-create-test';
  for (let index = 0; index < 4; index += 1) {
    db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, summary, created_at, updated_at)
      VALUES (?, ?, ?, 'completed', 'owner', '', ?, ?)`).run(newId('msn'), WS, `Owner mission ${index}`, nowIso(), nowIso());
  }
  setExecutionBudget(WS, { maxMissionsPerDay: 1 }, 'owner');
  assert.equal(executionBudgetSnapshot(WS).allowed, true);
  assert.equal(executionBudgetSnapshot(WS).usage.missionsToday, 0);

  const first = createMission({ workspaceId: WS, objective: 'Autonomous budget probe one', actor: 'autonomy', requestedBy: 'autonomy' });
  assert.ok(first);
  assert.equal(executionBudgetSnapshot(WS).usage.missionsToday, 1);

  assert.throws(
    () => createMission({ workspaceId: WS, objective: 'Autonomous budget probe two', actor: 'autonomy', requestedBy: 'autonomy' }),
    /execution budget stop: daily mission limit reached/u,
  );
  const count = Number((db.prepare("SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND requested_by = 'autonomy'").get(WS) as { n: number }).n);
  assert.equal(count, 1, 'a rejected autonomous mission must roll back without leaving a partial row');

  const owner = createMission({ workspaceId: WS, objective: 'Owner work after budget stop', actor: 'owner', requestedBy: 'owner' });
  assert.ok(owner, 'owner-created work must remain available after the autonomous budget stops');
  assert.equal(executionBudgetSnapshot(WS).usage.missionsToday, 1);
});

test('the monthly cost cap blocks estimated spend independently of the daily cap', async () => {
  const { setExecutionBudget, executionBudgetSnapshot } = await import('./execution-budget.js');
  const { recordAiUsage } = await import('./usage.js');
  const WS = 'budget-monthly-cost-test';
  setExecutionBudget(WS, { maxCostUsdPerDay: 100, maxCostUsdPerMonth: 0.0001 }, 'owner');
  recordAiUsage({ workspaceId: WS, provider: 'groq', model: 'llama-3.3-70b-versatile', inputTokens: 1_000, outputTokens: 1_000 });
  const snapshot = executionBudgetSnapshot(WS);
  assert.ok(snapshot.usage.costUsdThisMonth > 0);
  assert.ok(snapshot.usage.costUsdToday < 100);
  assert.equal(snapshot.allowed, false);
  assert.match(String(snapshot.stopReason), /monthly estimated cost limit/u);
  assert.equal(snapshot.limits.maxCostUsdPerMonth, 0.0001);
});

test('active research lease time counts toward the daily runtime limit before a run is persisted', async () => {
  const { getOsDb } = await import('./db.js');
  const { setExecutionBudget, executionBudgetSnapshot } = await import('./execution-budget.js');
  const db = getOsDb();
  const WS = 'budget-active-cycle-test';
  const nowMs = Date.parse('2026-11-30T12:00:00.000Z');
  const startedAt = new Date(nowMs - 60_000).toISOString();
  setExecutionBudget(WS, { maxResearchRuntimeMinutesPerDay: 1 }, 'owner');
  db.prepare(`INSERT INTO os_research_workspace_leases
    (workspace_id, owner_token, fencing, cycle_id, manifest_id, acquired_at, heartbeat_at, expires_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`)
    .run(WS, 'active-owner', 1, 'rcy-active-cycle', nowMs - 60_000, nowMs - 1_000, nowMs + 60_000, startedAt);
  db.prepare(`INSERT INTO os_research_cycles
    (id, workspace_id, status, reason, error, started_at, created_at, owner_token, lease_fencing)
    VALUES (?, ?, 'started', '', '', ?, ?, ?, ?)`)
    .run('rcy-active-cycle', WS, startedAt, startedAt, 'active-owner', 1);
  const snapshot = executionBudgetSnapshot(WS, { nowMs });
  assert.equal(snapshot.usage.researchRuntimeActiveMinutesToday, 1);
  assert.equal(snapshot.usage.researchRuntimeCompletedMinutesToday, 0);
  assert.equal(snapshot.usage.researchRuntimeMinutesToday, 1);
  assert.equal(snapshot.allowed, false);
  assert.match(String(snapshot.stopReason), /research runtime limit/u);
});

test('an active run lease cannot evade the runtime limit while its cycle is still open', async () => {
  const { getOsDb } = await import('./db.js');
  const { setExecutionBudget, executionBudgetSnapshot } = await import('./execution-budget.js');
  const db = getOsDb();
  const WS = 'budget-active-run-test';
  const nowMs = Date.parse('2026-11-30T12:00:00.000Z');
  const cycleStart = new Date(nowMs - 30_000).toISOString();
  const runStart = new Date(nowMs - 60_000).toISOString();
  setExecutionBudget(WS, { maxResearchRuntimeMinutesPerDay: 1 }, 'owner');
  db.prepare(`INSERT INTO os_research_workspace_leases
    (workspace_id, owner_token, fencing, cycle_id, manifest_id, acquired_at, heartbeat_at, expires_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`)
    .run(WS, 'active-run-owner', 1, 'rcy-active-run', nowMs - 30_000, nowMs - 1_000, nowMs + 60_000, cycleStart);
  db.prepare(`INSERT INTO os_research_cycles
    (id, workspace_id, status, reason, error, started_at, created_at, owner_token, lease_fencing)
    VALUES (?, ?, 'started', '', '', ?, ?, ?, ?)`)
    .run('rcy-active-run', WS, cycleStart, cycleStart, 'active-run-owner', 1);
  db.prepare(`INSERT INTO os_research_run_leases
    (workspace_id, manifest_id, run_key, owner_token, fencing, status, attempt, heartbeat_at, expires_at, last_error, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, 'running', 1, ?, ?, '', ?, ?)`)
    .run(WS, 'manifest-active-run', 'active-run-key', 'active-run-owner', nowMs - 1_000, nowMs + 60_000, runStart, runStart);
  const snapshot = executionBudgetSnapshot(WS, { nowMs });
  assert.equal(snapshot.usage.researchRuntimeActiveMinutesToday, 1, 'the older active run start must not be hidden by the newer cycle start');
  assert.equal(snapshot.allowed, false);
  assert.match(String(snapshot.stopReason), /research runtime limit/u);
});

test('a runner that states the throughput limit in its environment wins over a stored budget', async () => {
  const { getExecutionBudget, setExecutionBudget } = await import('./execution-budget.js');
  const WS = 'budget-env-test';
  // A stored budget is the workspace's own configuration and normally wins over the default.
  setExecutionBudget(WS, { maxMissionsPerDay: 24 }, 'test');
  assert.equal(getExecutionBudget(WS).maxMissionsPerDay, 24, 'the stored value is honoured');
  // The runner that restores a checkpointed store cannot change that value from a commit, so it
  // states the limit it is running under, and that is the number every BUDGET line prints.
  process.env['WORA_BUDGET_MAX_MISSIONS_PER_DAY'] = '48';
  try {
    assert.equal(getExecutionBudget(WS).maxMissionsPerDay, 48);
    // Nothing else moves: the money guards stay where the owner left them.
    const budget = getExecutionBudget(WS);
    assert.equal(budget.maxAiTokensPerDay, 2_000_000);
    assert.equal(budget.maxCostUsdPerDay, 5);
    assert.equal(budget.maxResearchRuntimeMinutesPerDay, 180);
  } finally { delete process.env['WORA_BUDGET_MAX_MISSIONS_PER_DAY']; }
});
