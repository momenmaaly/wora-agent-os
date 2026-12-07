/**
 * A failed task must not be retried with byte-identical input.
 *
 * These are real orchestrator missions against the durable task queue. The
 * failing fixture is a stats task with no series: it fails review, and the
 * question is what the second attempt runs. With a re-planned input the second
 * attempt can succeed; with a re-plan that changes nothing the task fails again,
 * which is the honest outcome and must not read as progress.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-task-replan-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createMission, executeMission, getMissionDetail } = await import('./orchestrator.js');
const { ensureSeedAgents } = await import('./registry.js');
const { setExecutionLimits } = await import('./task-queue.js');
const { getOsDb, newId, nowIso } = await import('./db.js');
const { setTaskReplanner, validateReplannedInput } = await import('./task-replan.js');
const { listDecisionRecords } = await import('./decision.js');

after(() => { setTaskReplanner(null); });

function forceTask(workspaceId: string, missionId: string, tool: string, input: unknown): string {
  const db = getOsDb();
  db.prepare('DELETE FROM os_tasks WHERE mission_id = ?').run(missionId);
  const id = newId('tsk');
  const ts = nowIso();
  db.prepare(`INSERT INTO os_tasks
    (id, mission_id, workspace_id, order_index, title, objective, specialization, status, agent_id, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
    VALUES (?, ?, ?, 0, 'invalid stats input', 'Describe a numeric series', 'data_analyst', 'planned', NULL, '[]', '["Result independently verified"]', ?, ?, 'replan fixture', ?, ?)`)
    .run(id, missionId, workspaceId, tool, JSON.stringify(input), ts, ts);
  return id;
}

function attempts(missionId: string): Array<{ attempt: number; status: string }> {
  return getOsDb().prepare('SELECT attempt, status FROM os_runs WHERE mission_id = ? ORDER BY started_at').all(missionId) as Array<{ attempt: number; status: string }>;
}

test('a failed task is retried with the re-planned input, not the identical one', async () => {
  const ws = 'wora-task-replan-a';
  ensureSeedAgents(ws);
  setExecutionLimits(ws, { maxAttempts: 2, maxConcurrentTasks: 1 }, 'test');
  let asked: { tool: string; failure: string[]; previousInput: Record<string, unknown> } | null = null;
  setTaskReplanner(async (request) => {
    asked = { tool: request.tool, failure: request.failure, previousInput: request.previousInput };
    return { applied: true, input: { series: [1, 2, 3] }, rationale: 'the failed input had no series', provider: 'test', model: 'test' };
  });

  const missionId = createMission({ workspaceId: ws, objective: 'Re-plan fixture', actor: 'test' });
  forceTask(ws, missionId, 'stats.describe', {});
  await executeMission(missionId, 'test', { concurrency: 1 });

  assert.ok(asked, 'the failed attempt must have been offered to the re-planner');
  assert.deepEqual(asked!.previousInput, {}, 'the re-planner sees the input that failed');
  assert.ok(asked!.failure.length > 0, 'the re-planner sees why it failed');

  const detail = getMissionDetail(ws, missionId)!;
  assert.equal(detail.status, 'completed', 'the second attempt must be able to succeed');
  assert.equal(attempts(missionId).length, 2);

  const replans = listDecisionRecords(ws, missionId).filter((record) => record.kind === 'task-input-replan');
  assert.equal(replans.length, 1, 'the re-plan is recorded');
  const comparison = replans[0]!['payload'] as Record<string, unknown>;
  assert.deepEqual(comparison['input'], { series: [1, 2, 3] });
  assert.deepEqual(comparison['previousInput'], {}, 'the record keeps the input that failed, not only the new one');
});

test('a re-plan that changes nothing leaves the retry identical and the task failed', async () => {
  const ws = 'wora-task-replan-b';
  ensureSeedAgents(ws);
  setExecutionLimits(ws, { maxAttempts: 2, maxConcurrentTasks: 1 }, 'test');
  setTaskReplanner(async () => ({ applied: false, gap: 'identical_input' }));

  const missionId = createMission({ workspaceId: ws, objective: 'Re-plan no-op fixture', actor: 'test' });
  forceTask(ws, missionId, 'stats.describe', {});
  await executeMission(missionId, 'test', { concurrency: 1 });

  const detail = getMissionDetail(ws, missionId)!;
  assert.equal(detail.status, 'failed', 'a no-op re-plan must not turn a failure into a success');
  assert.equal(attempts(missionId).length, 2);
  const skipped = listDecisionRecords(ws, missionId).filter((record) => record.kind === 'task-input-replan-skipped');
  assert.equal(skipped.length, 1, 'the reason the retry stayed identical is recorded');
  assert.equal((skipped[0]!['payload'] as Record<string, unknown>)['gap'], 'identical_input');
});

test('the re-plan gate rejects unknown fields, missing required fields and identical input', () => {
  const base = { workspaceId: 'wora-task-replan-c', tool: 'stats.describe', previousInput: {} as Record<string, unknown> };
  assert.deepEqual(validateReplannedInput({ ...base, candidate: { series: [1, 2, 3] } }), { ok: true, input: { series: [1, 2, 3] } });
  assert.deepEqual(validateReplannedInput({ ...base, candidate: { series: [1], extra: true } }), { ok: false, gap: 'unknown_fields:extra' });
  assert.deepEqual(validateReplannedInput({ ...base, candidate: {} }), { ok: false, gap: 'missing_required:series' });
  assert.deepEqual(validateReplannedInput({ ...base, previousInput: { series: [1, 2, 3] }, candidate: { series: [1, 2, 3] } }), { ok: false, gap: 'identical_input' });
  assert.deepEqual(validateReplannedInput({ ...base, candidate: [1, 2, 3] }), { ok: false, gap: 'not_an_object' });
  assert.deepEqual(validateReplannedInput({ ...base, tool: 'not.a.tool', candidate: { a: 1 } }), { ok: false, gap: 'tool_schema_unknown' });
});
