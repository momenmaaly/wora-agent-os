import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-mission-runtime-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');
const { createMission } = await import('./orchestrator.js');
const { claimTask, heartbeatTask, recoverExpiredTaskLeases, getTaskLease } = await import('./task-queue.js');
const { setExecutionBudget, executionBudgetSnapshot } = await import('./execution-budget.js');
const { recordAiUsage } = await import('./usage.js');
const { pauseOperations, resumeOperations } = await import('./operations.js');
const {
  registerMasterMission, seedDefaultMasterMission, getMasterMission, listBacklog,
  missionRuntimeSnapshot, missionRuntimeTick,
} = await import('./mission-runtime.js');

let sequence = 0;
function workspace(): string {
  sequence += 1;
  return `mission-runtime-test-${sequence}`;
}

function masterSpec(key: string, objectives: Array<{
  title: string; priority?: number;
  milestones?: Array<{ title: string; acceptance?: string[] }>;
  backlog: Array<{ title: string; objective: string; kind?: 'research' | 'engineering' | 'verification' | 'operations' | 'recovery'; track?: string | null; priority?: number; status?: 'pending' | 'ready' | 'blocked'; dependsOn?: number[]; maxAttempts?: number; requiresModel?: boolean; milestoneIndex?: number; blockerReason?: string }>;
}>): Parameters<typeof registerMasterMission>[1] {
  return { key, title: `Master ${key}`, objective: `Maintain the durable test mission ${key} without repeated prompts.`, objectives };
}

test('master mission registration is versioned and durable backlog survives reopen', () => {
  const ws = workspace();
  const master = registerMasterMission(ws, masterSpec('alpha', [
    {
      title: 'Objective one', priority: 100,
      milestones: [{ title: 'Milestone one', acceptance: ['Evidence recorded'] }],
      backlog: [
        { title: 'First item', objective: 'Summarize the first durable item.', kind: 'verification', track: 'generic', priority: 100, milestoneIndex: 0 },
        { title: 'Second item', objective: 'Summarize the second durable item.', kind: 'verification', track: 'generic', priority: 90, dependsOn: [0] },
      ],
    },
  ]), 'owner');
  assert.equal(master.version, 1);
  assert.equal(master.status, 'active');
  const snapshot = missionRuntimeSnapshot(ws, master.id);
  assert.equal(snapshot.objectives.length, 1);
  assert.equal(snapshot.milestones.length, 1);
  assert.equal(snapshot.backlog.length, 2);
  assert.equal(snapshot.backlog[1]!.dependsOn[0], snapshot.backlog[0]!.id);

  const versioned = registerMasterMission(ws, {
    key: 'alpha', title: 'Master alpha v2', objective: 'Maintain the durable test mission alpha with a revised objective.', version: 2,
  }, 'owner');
  assert.equal(versioned.version, 2);
  assert.equal(listBacklog(ws, master.id).length, 2, 'versioning must not duplicate the backlog');

  resetOsDbForTests();
  const reopened = getMasterMission(ws, master.id);
  assert.equal(reopened?.version, 2);
  assert.equal(listBacklog(ws, master.id).length, 2);
});

test('multi-cycle integration: completion selects the next task and survives a database reopen', { timeout: 60_000 }, async () => {
  const ws = workspace();
  const master = registerMasterMission(ws, masterSpec('continuation', [
    {
      title: 'Durable continuation', priority: 100,
      milestones: [{ title: 'Both items complete', acceptance: ['Each item has mission evidence'] }],
      backlog: [
        { title: 'First durable task', objective: 'Summarize the first durable task evidence for the mission runtime.', kind: 'verification', track: 'generic', priority: 200, milestoneIndex: 0 },
        { title: 'Second durable task', objective: 'Summarize the second durable task evidence for the mission runtime.', kind: 'verification', track: 'generic', priority: 190, dependsOn: [0], milestoneIndex: 0 },
      ],
    },
  ]), 'owner');

  const first = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: true });
  assert.equal(first.action, 'executed');
  assert.ok(first.missionId);
  let backlog = listBacklog(ws, master.id);
  assert.equal(backlog[0]!.status, 'completed');
  assert.equal(backlog[1]!.status, 'ready', 'the dependent item must become ready after its dependency completes');
  const firstMissionId = first.missionId!;
  const firstRuns = Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_runs WHERE mission_id = ?').get(firstMissionId) as { n: number }).n);
  assert.ok(firstRuns >= 1);

  resetOsDbForTests();

  const second = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: true });
  assert.equal(second.action, 'executed');
  assert.notEqual(second.missionId, firstMissionId);
  backlog = listBacklog(ws, master.id);
  assert.equal(backlog[0]!.status, 'completed');
  assert.equal(backlog[1]!.status, 'completed');
  const after = missionRuntimeSnapshot(ws, master.id);
  assert.equal(after.master?.status, 'completed');
  assert.equal(after.objectives[0]?.status, 'completed');
  assert.equal(after.milestones[0]?.status, 'completed');
  assert.equal(Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_runs WHERE mission_id = ?').get(firstMissionId) as { n: number }).n), firstRuns, 'a completed mission must not execute again');
  assert.ok(backlog.every((item) => Object.keys(item.evidence).length > 0), 'each completed item keeps durable evidence');
});

test('a blocked item does not stop unrelated work, and expired task leases are recovered safely', async () => {
  const ws = workspace();
  const master = registerMasterMission(ws, masterSpec('blocked', [
    {
      title: 'Blocked and ready', priority: 100,
      backlog: [
        { title: 'Blocked external item', objective: 'This item waits for an external owner decision.', kind: 'operations', track: 'generic', priority: 100, status: 'blocked', blockerReason: 'external owner decision required' },
        { title: 'Unrelated ready item', objective: 'Summarize the unrelated ready item for the durable mission runtime.', kind: 'verification', track: 'generic', priority: 90 },
      ],
    },
  ]), 'owner');
  const tick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: true });
  assert.equal(tick.action, 'executed');
  const backlog = listBacklog(ws, master.id);
  assert.equal(backlog.find((item) => item.title === 'Blocked external item')!.status, 'blocked');
  assert.equal(backlog.find((item) => item.title === 'Unrelated ready item')!.status, 'completed');

  const missionId = createMission({ workspaceId: ws, objective: 'Summarize an expired lease probe for the runtime.', actor: 'test', track: 'generic' });
  const task = getOsDb().prepare('SELECT id FROM os_tasks WHERE mission_id = ?').get(missionId) as { id: string };
  const owner = 'worker-one';
  assert.ok(claimTask({ workspaceId: ws, taskId: task.id, ownerId: owner, ttlMs: 1000 }));
  assert.equal(claimTask({ workspaceId: ws, taskId: task.id, ownerId: 'worker-two', ttlMs: 1000 }), null, 'two workers must not hold the same task lease');
  getOsDb().prepare('UPDATE os_task_leases SET expires_at = ? WHERE task_id = ?').run(Date.now() - 1, task.id);
  assert.equal(heartbeatTask({ workspaceId: ws, taskId: task.id, ownerId: owner, ttlMs: 1000 }), false, 'an expired lease cannot be heartbeated');
  assert.equal(recoverExpiredTaskLeases(ws), 1);
  assert.equal((getOsDb().prepare('SELECT status FROM os_tasks WHERE id = ?').get(task.id) as { status: string }).status, 'blocked');
  assert.equal(getTaskLease(ws, task.id), null);
  assert.ok(claimTask({ workspaceId: ws, taskId: task.id, ownerId: 'worker-two', ttlMs: 1000 }), 'the recovered task is claimable by a new worker');
});

test('failed work creates an alternative recovery item while unrelated work continues', { timeout: 60_000 }, async () => {
  const ws = workspace();
  const master = registerMasterMission(ws, masterSpec('failure', [
    {
      title: 'Failure handling', priority: 100,
      backlog: [
        { title: 'Primary failing item', objective: 'Summarize the primary item that will be failed in this test.', kind: 'engineering', track: 'generic', priority: 500 },
        { title: 'Unrelated healthy item', objective: 'Summarize the unrelated healthy item for the durable mission runtime.', kind: 'verification', track: 'generic', priority: 500 },
      ],
    },
  ]), 'owner');
  const created = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  assert.equal(created.action, 'created');
  const firstItem = listBacklog(ws, master.id).find((item) => item.id === created.backlogId)!;
  assert.equal(firstItem.title, 'Primary failing item');
  getOsDb().prepare("UPDATE os_missions SET status = 'failed', summary = 'verification failed: acceptance evidence missing', updated_at = ? WHERE id = ?").run(nowIso(), created.missionId);
  getOsDb().prepare("UPDATE os_tasks SET status = 'failed', detail = 'verification failed: acceptance evidence missing', updated_at = ? WHERE mission_id = ?").run(nowIso(), created.missionId);

  const reconciled = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  assert.ok(reconciled.reconciled.recovered >= 1);
  const backlog = listBacklog(ws, master.id);
  assert.equal(backlog.find((item) => item.id === firstItem.id)!.status, 'failed');
  const recovery = backlog.find((item) => item.recoveryOf === firstItem.id);
  assert.ok(recovery, 'a failed non-recovery item must produce an alternative recovery item');
  assert.equal(recovery!.status, 'ready');
  assert.ok(backlog.find((item) => item.title === 'Unrelated healthy item')!.status !== 'failed', 'unrelated work must not be failed by a sibling failure');

  const next = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: true });
  assert.equal(next.action, 'executed');
  const after = listBacklog(ws, master.id);
  assert.equal(after.find((item) => item.title === 'Unrelated healthy item')!.status, 'completed');
  assert.equal(after.find((item) => item.id === recovery!.id)!.status, 'ready', 'the recovery item remains available after unrelated work completes');
});

test('owner financial and model restrictions cannot be bypassed by the runtime', async () => {
  const ws = workspace();
  setExecutionBudget(ws, { maxCostUsdPerDay: 0, maxCostUsdPerMonth: 30 }, 'owner');
  recordAiUsage({ workspaceId: ws, provider: 'groq', model: 'llama-3.3-70b-versatile', inputTokens: 1_000, outputTokens: 1_000 });
  const master = registerMasterMission(ws, masterSpec('budget', [
    {
      title: 'Budget-gated work', priority: 100,
      backlog: [{ title: 'Budget-gated item', objective: 'Summarize a task that must not run while the budget is stopped.', kind: 'verification', track: 'generic', priority: 100 }],
    },
  ]), 'owner');
  assert.equal(executionBudgetSnapshot(ws).allowed, false);
  const blocked = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  assert.equal(blocked.action, 'blocked');
  assert.match(blocked.reason, /execution budget stop/u);
  assert.equal(Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ?').get(ws) as { n: number }).n), 0);
  assert.equal(listBacklog(ws, master.id)[0]!.status, 'ready', 'budget-blocked work stays persisted and ready');
  assert.throws(
    () => createMission({ workspaceId: ws, objective: 'Mission runtime budget bypass probe', actor: 'test', requestedBy: 'mission-runtime' }),
    /execution budget stop/u,
  );

  setExecutionBudget(ws, { maxCostUsdPerDay: 5, maxCostUsdPerMonth: 30 }, 'owner');
  const modelItem = registerMasterMission(ws, masterSpec('model', [
    {
      title: 'Model-gated work', priority: 100,
      backlog: [
        { title: 'Model-required item', objective: 'Summarize a task that requires a verified local model.', kind: 'research', track: 'generic', priority: 200, requiresModel: true },
        { title: 'CPU-compatible item', objective: 'Summarize a CPU-compatible task for the durable mission runtime.', kind: 'verification', track: 'generic', priority: 100 },
      ],
    },
  ]), 'owner');
  const modelTick = await missionRuntimeTick({ workspaceId: ws, masterId: modelItem.id, actor: 'test', execute: false });
  assert.equal(modelTick.action, 'blocked');
  assert.match(modelTick.reason, /model_unavailable/u);
  assert.equal(listBacklog(ws, modelItem.id).find((item) => item.title === 'Model-required item')!.status, 'blocked');
  assert.equal(Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ?').get(ws) as { n: number }).n), 0);
  const cpuTick = await missionRuntimeTick({ workspaceId: ws, masterId: modelItem.id, actor: 'test', execute: false });
  assert.equal(cpuTick.action, 'created');
  assert.equal(listBacklog(ws, modelItem.id).find((item) => item.title === 'CPU-compatible item')!.status, 'running');
});

test('an interrupted linked mission is resumed in place after a restart, not replaced', async () => {
  const ws = workspace();
  const master = registerMasterMission(ws, masterSpec('restart', [
    {
      title: 'Restart recovery', priority: 100,
      backlog: [{ title: 'Interruptible item', objective: 'Summarize an interruptible item for restart recovery.', kind: 'verification', track: 'generic', priority: 100, maxAttempts: 2 }],
    },
  ]), 'owner');
  const first = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  assert.equal(first.action, 'created');
  getOsDb().prepare("UPDATE os_missions SET status = 'failed', summary = 'Interrupted by a process restart', updated_at = ? WHERE id = ?").run(nowIso(), first.missionId);
  getOsDb().prepare("UPDATE os_tasks SET status = 'blocked', detail = 'interrupted_by_restart', updated_at = ? WHERE mission_id = ?").run(nowIso(), first.missionId);
  resetOsDbForTests();
  const reconciled = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  assert.ok(reconciled.reconciled.resumed >= 1, JSON.stringify(reconciled.reconciled));
  assert.equal(reconciled.reconciled.retried, 0, JSON.stringify(reconciled.reconciled));
  const item = listBacklog(ws, master.id)[0]!;
  assert.equal(item.status, 'running');
  assert.equal(item.missionId, first.missionId, 'restart recovery must resume the interrupted mission, not replace it');
  assert.equal(Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ?').get(ws) as { n: number }).n), 1);
});

test('owner operations pause and resume the durable master mission', async () => {
  const ws = workspace();
  const master = registerMasterMission(ws, masterSpec('operations', [
    {
      title: 'Operations control', priority: 100,
      backlog: [{ title: 'Controlled item', objective: 'Summarize a controlled item for the operations pause test.', kind: 'verification', track: 'generic', priority: 100 }],
    },
  ]), 'owner');
  pauseOperations(ws, 'owner', 'test pause');
  assert.equal(getMasterMission(ws, master.id)?.status, 'paused');
  const pausedTick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  assert.equal(pausedTick.action, 'none');
  assert.equal(Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ?').get(ws) as { n: number }).n), 0);
  resumeOperations(ws, 'owner', 'test resume');
  assert.equal(getMasterMission(ws, master.id)?.status, 'active');
  const resumedTick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  assert.equal(resumedTick.action, 'created');
});

test('the default master mission seeds a real blocked dependency and does not execute it', () => {
  const ws = workspace();
  const master = seedDefaultMasterMission(ws, 'owner');
  const snapshot = missionRuntimeSnapshot(ws, master.id);
  assert.equal(snapshot.master?.key, 'wora-personal-private-alpha');
  assert.ok(snapshot.objectives.length >= 3);
  assert.ok(snapshot.backlog.some((item) => item.status === 'blocked' && /persistent isolated host/u.test(item.blockerReason)));
  assert.ok(snapshot.backlog.some((item) => item.status === 'pending' || item.status === 'ready'));
});

test('a configured planner admits model-requiring work, which is what starved the queue', async () => {
  // The registry only marks a model verified after a discovery probe, and no block ever
  // probes, so gating on "verified" alone blocked every research item with
  // model_unavailable while a working key sat in the environment. A configured planner is
  // the fact that matters: it can answer.
  const ws = workspace();
  const master = registerMasterMission(ws, masterSpec('planner', [{
    title: 'Planner-backed work', priority: 100,
    backlog: [{ title: 'Research item that needs a model', objective: 'Summarize a research question that needs a model to plan.', kind: 'research', track: 'generic', priority: 200, requiresModel: true }],
  }]), 'owner');
  const saved = { ...process.env };
  try {
    process.env['WORA_PLANNER_PROVIDER'] = 'openai-compatible';
    process.env['WORA_PLANNER_BASE_URL'] = 'http://127.0.0.1:9/v1';
    process.env['WORA_PLANNER_MODEL'] = 'test-model';
    process.env['WORA_PLANNER_API_KEY'] = 'test-key';
    const tick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
    assert.equal(tick.action, 'created', `expected the model-requiring item to be admitted, got ${tick.action}: ${tick.reason}`);
    assert.equal(listBacklog(ws, master.id)[0]!.status, 'running');
  } finally {
    for (const key of ['WORA_PLANNER_PROVIDER', 'WORA_PLANNER_BASE_URL', 'WORA_PLANNER_MODEL', 'WORA_PLANNER_API_KEY']) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
