/**
 * WORA OS — measured concurrent execution, queueing and recovery.
 *
 * These are real orchestrator missions against the durable task queue. The
 * numbers below are test-environment measurements, not production capacity
 * claims. They verify overlap, queue wait, retries, checkpoints and lease
 * recovery without inventing throughput.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-v23-concurrency-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
process.env['WORA_TEST_TOOL_DELAY_MS'] = '180';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createMission, executeMission, getMissionDetail } = await import('./orchestrator.js');
const { ensureSeedAgents } = await import('./registry.js');
const { setExecutionLimits, listTaskLeases, listTaskCheckpoints, claimTask, recoverExpiredTaskLeases } = await import('./task-queue.js');
const { getOsDb, newId, nowIso } = await import('./db.js');

const WS = 'wora-v23-concurrency';
ensureSeedAgents(WS);
setExecutionLimits(WS, { maxAttempts: 2, maxConcurrentTasks: 2 }, 'test');

function forceTasks(workspaceId: string, missionId: string, specs: Array<{ title: string; tool: string; input: unknown; dependsOn?: number[] }>): string[] {
  const db = getOsDb();
  db.prepare('DELETE FROM os_tasks WHERE mission_id = ?').run(missionId);
  const insert = db.prepare(`INSERT INTO os_tasks
    (id, mission_id, workspace_id, order_index, title, objective, specialization, status, agent_id, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'data_analyst', 'planned', NULL, ?, ?, ?, ?, 'concurrency fixture', ?, ?)`);
  return specs.map((spec, index) => {
    const id = newId('tsk');
    const ts = nowIso();
    insert.run(id, missionId, workspaceId, index, spec.title, spec.title,
      JSON.stringify((spec.dependsOn ?? []).map((position) => `__position_${position}`)),
      JSON.stringify(['Result independently verified']), spec.tool, JSON.stringify(spec.input), ts, ts);
    return id;
  });
}

function runs(missionId: string): Array<{ task_id: string; attempt: number; status: string; started_at: string; finished_at: string }> {
  return getOsDb().prepare('SELECT task_id, attempt, status, started_at, finished_at FROM os_runs WHERE mission_id = ? ORDER BY started_at').all(missionId) as Array<{ task_id: string; attempt: number; status: string; started_at: string; finished_at: string }>;
}

test('concurrency 2 overlaps two tasks, queues the rest, and leaves no lease behind', async () => {
  const missionId = createMission({ workspaceId: WS, objective: 'Concurrency fixture', actor: 'test' });
  const taskIds = forceTasks(WS, missionId, [
    { title: 'stats 1', tool: 'stats.describe', input: { series: [1, 2, 3] } },
    { title: 'stats 2', tool: 'stats.describe', input: { series: [4, 5, 6] } },
    { title: 'stats 3', tool: 'stats.describe', input: { series: [7, 8, 9] } },
    { title: 'stats 4', tool: 'stats.describe', input: { series: [10, 11, 12] } },
  ]);
  const started = Date.now();
  await executeMission(missionId, 'test', { concurrency: 2 });
  const wallMs = Date.now() - started;
  const detail = getMissionDetail(WS, missionId)!;
  assert.equal(detail.status, 'completed');
  const taskRuns = runs(missionId);
  assert.equal(taskRuns.length, 4);
  for (const run of taskRuns) {
    const executionMs = Date.parse(run.finished_at) - Date.parse(run.started_at);
    assert.ok(executionMs >= 150, `execution ${executionMs}ms should include the test delay`);
  }
  const ordered = [...taskRuns].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
  const firstPairOverlap = Date.parse(ordered[1]!.started_at) < Date.parse(ordered[0]!.finished_at);
  assert.equal(firstPairOverlap, true, 'the first two tasks must overlap at concurrency 2');
  const queued = ordered.filter((run) => Date.parse(run.started_at) >= Date.parse(ordered[0]!.finished_at)).length;
  assert.ok(queued >= 2, 'at least two tasks must wait for a slot');
  assert.ok(wallMs >= 360, `four tasks at 180ms with concurrency 2 should take at least two waves; took ${wallMs}ms`);
  assert.equal(listTaskLeases(WS, missionId).length, 0);
  for (const taskId of taskIds) {
    const checkpoints = listTaskCheckpoints(WS, taskId);
    assert.ok(checkpoints.length >= 1, `task ${taskId} must leave a checkpoint`);
  }
  console.log(`CONCURRENCY_REPORT ${JSON.stringify({
    tasks: 4, concurrency: 2, wallMs,
    executionMs: taskRuns.map((run) => Date.parse(run.finished_at) - Date.parse(run.started_at)),
    queuedTasks: queued, firstPairOverlap,
  })}`);
});

test('independent missions execute concurrently without database contention errors', async () => {
  const missionIds = Array.from({ length: 3 }, (_, index) => {
    const missionId = createMission({ workspaceId: WS, objective: `Contention fixture ${index}`, actor: 'test' });
    forceTasks(WS, missionId, [
      { title: `m${index} stats 1`, tool: 'stats.describe', input: { series: [index, index + 1, index + 2] } },
      { title: `m${index} stats 2`, tool: 'stats.describe', input: { series: [index + 3, index + 4, index + 5] } },
    ]);
    return missionId;
  });
  const started = Date.now();
  const results = await Promise.all(missionIds.map((missionId) => executeMission(missionId, 'test', { concurrency: 2 })));
  const wallMs = Date.now() - started;
  assert.equal(results.length, 3);
  for (const missionId of missionIds) {
    const detail = getMissionDetail(WS, missionId)!;
    assert.equal(detail.status, 'completed');
    assert.equal(detail.outcomeStatus, 'unverified', 'a mission with no runnable artifact and no fail-before/pass-after proof is unverified under the convergence rule');
  }
  const busy = getOsDb().prepare("SELECT COUNT(*) AS c FROM os_audit WHERE workspace_id = ? AND action LIKE '%busy%'").get(WS) as { c: number };
  assert.equal(Number(busy.c), 0);
  console.log(`CONTENTION_REPORT ${JSON.stringify({ missions: 3, tasksPerMission: 2, wallMs, busyErrors: Number(busy.c) })}`);
});

test('an expired lease is recovered into an honest blocked state and the task can be reclaimed', async () => {
  const missionId = createMission({ workspaceId: WS, objective: 'Lease recovery fixture', actor: 'test' });
  const [taskId] = forceTasks(WS, missionId, [{ title: 'lease task', tool: 'stats.describe', input: { series: [1, 2, 3] } }]);
  const lease = claimTask({ workspaceId: WS, taskId: taskId!, ownerId: 'worker-test', missionId, ttlMs: 1_000 });
  assert.ok(lease);
  assert.equal(listTaskLeases(WS, missionId).length, 1);
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  const recovered = recoverExpiredTaskLeases(WS);
  assert.ok(recovered >= 1);
  assert.equal(listTaskLeases(WS, missionId).length, 0);
  const task = getOsDb().prepare('SELECT status, detail FROM os_tasks WHERE id = ?').get(taskId!) as { status: string; detail: string };
  assert.equal(task.status, 'blocked');
  assert.match(task.detail, /lease_expired/u);
  const reclaimed = claimTask({ workspaceId: WS, taskId: taskId!, ownerId: 'worker-test-2', missionId, ttlMs: 1_000 });
  assert.ok(reclaimed, 'a blocked task with no live lease must be reclaimable');
});

test('a failing task retries up to the configured limit and records every attempt', async () => {
  const retryWs = 'wora-v23-concurrency-retry';
  ensureSeedAgents(retryWs);
  setExecutionLimits(retryWs, { maxAttempts: 2, maxConcurrentTasks: 1 }, 'test');
  const missionId = createMission({ workspaceId: retryWs, objective: 'Retry fixture', actor: 'test' });
  const [taskId] = forceTasks(retryWs, missionId, [{ title: 'invalid stats input', tool: 'stats.describe', input: {} }]);
  await executeMission(missionId, 'test', { concurrency: 1 });
  const detail = getMissionDetail(retryWs, missionId)!;
  assert.equal(detail.status, 'failed');
  assert.equal(detail.tasks[0]?.id, taskId);
  const attempts = runs(missionId);
  assert.equal(attempts.length, 2, 'the task must be attempted twice');
  assert.deepEqual(attempts.map((run) => run.attempt).sort(), [1, 2]);
  assert.deepEqual(attempts.map((run) => run.status).sort(), ['failed', 'retrying']);
  assert.equal(listTaskLeases(retryWs, missionId).length, 0);
});
