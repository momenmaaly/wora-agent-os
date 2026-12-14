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
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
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
const { replanMessages, setTaskReplanner, validateReplannedInput } = await import('./task-replan.js');
const { listDecisionRecords } = await import('./decision.js');

after(() => { setTaskReplanner(null); });

function forceTask(workspaceId: string, missionId: string, tool: string, input: unknown, specialization = 'data_analyst'): string {
  const db = getOsDb();
  db.prepare('DELETE FROM os_tasks WHERE mission_id = ?').run(missionId);
  const id = newId('tsk');
  const ts = nowIso();
  db.prepare(`INSERT INTO os_tasks
    (id, mission_id, workspace_id, order_index, title, objective, specialization, status, agent_id, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
    VALUES (?, ?, ?, 0, 'invalid stats input', 'Describe a numeric series', ?, 'planned', NULL, '[]', '["Result independently verified"]', ?, ?, 'replan fixture', ?, ?)`)
    .run(id, missionId, workspaceId, specialization, tool, JSON.stringify(input), ts, ts);
  return id;
}

function attempts(missionId: string): Array<{ attempt: number; status: string }> {
  return getOsDb().prepare('SELECT attempt, status FROM os_runs WHERE mission_id = ? ORDER BY started_at').all(missionId) as Array<{ attempt: number; status: string }>;
}

test('a failed task is retried with the re-planned input, not the identical one', async () => {
  const ws = 'wora-task-replan-a';
  ensureSeedAgents(ws);
  setExecutionLimits(ws, { maxAttempts: 2, maxConcurrentTasks: 1 }, 'test');
  // A holder, because an assignment inside the replanner closure does not
  // narrow `let asked` for the type checker.
  const seen: { value: { tool: string; failure: string[]; previousInput: Record<string, unknown> } | null } = { value: null };
  setTaskReplanner(async (request) => {
    seen.value = { tool: request.tool, failure: request.failure, previousInput: request.previousInput };
    return { applied: true, input: { series: [1, 2, 3] }, rationale: 'the failed input had no series', provider: 'test', model: 'test' };
  });

  const missionId = createMission({ workspaceId: ws, objective: 'Re-plan fixture', actor: 'test' });
  forceTask(ws, missionId, 'stats.describe', {});
  await executeMission(missionId, 'test', { concurrency: 1 });

  assert.ok(seen.value, 'the failed attempt must have been offered to the re-planner');
  assert.deepEqual(seen.value.previousInput, {}, 'the re-planner sees the input that failed');
  assert.ok(seen.value.failure.length > 0, 'the re-planner sees why it failed');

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

test('a re-plan may not delete a field the tool supports and the original carried', () => {
  // The failure that cost a diagnosis: cloud.exec's `expect` declares the failure a
  // repair mission means to see. A re-plan that removes it turns the retry into a
  // bare command whose non-zero exit can never pass.
  const previousInput = { command: 'node --test test/parse.test.mjs', cwd: 'fixture-parse', expect: { exitCode: 1, outputIncludes: 'WINDOW-DEFECT-parse' } };
  const dropped = validateReplannedInput({ workspaceId: 'wora-task-replan-c', tool: 'cloud.exec', previousInput, candidate: { command: 'node --test test/parse.test.mjs', cwd: 'fixture-parse' } });
  assert.deepEqual(dropped, { ok: false, gap: 'dropped_supported_field:expect' });

  // The same correction with the declaration kept is accepted, which is the fix
  // the retry actually needs: correct the path, keep the check.
  const kept = validateReplannedInput({
    workspaceId: 'wora-task-replan-c', tool: 'cloud.exec', previousInput,
    candidate: { command: 'node --test test/parse.test.mjs', cwd: '.', expect: { exitCode: 1, outputIncludes: 'WINDOW-DEFECT-parse' } },
  });
  assert.equal(kept.ok, true);
  assert.deepEqual(kept.ok ? kept.input['expect'] : null, { exitCode: 1, outputIncludes: 'WINDOW-DEFECT-parse' });
});

test('a re-plan that writes the test is refused and recorded, and the retry keeps the failed input', async () => {
  const ws = 'wora-task-replan-d';
  ensureSeedAgents(ws);
  setExecutionLimits(ws, { maxAttempts: 2, maxConcurrentTasks: 1 }, 'test');
  setTaskReplanner(async () => ({
    applied: true,
    input: {
      repoPath: 'fixture',
      defect: 'clamp() never applies the lower bound',
      testPath: 'test/clamp.test.mjs',
      patch: ['--- a/test/clamp.test.mjs', '+++ b/test/clamp.test.mjs', '@@ -1,2 +1,2 @@', '-  assert.equal(clamp(-5, 0, 10), 0);', '+  console.log("WINDOW-DEFECT-clamp");'].join('\n'),
    },
    rationale: 'make the test print the expected marker',
    provider: 'test', model: 'test',
  }));

  // The plan is passed at creation: a repair objective whose plan cannot change source is
  // now refused where a plan becomes a mission, and this fixture used to create the mission
  // first and install its code.repair task second.
  const missionId = createMission({
    workspaceId: ws, objective: 'Repair the defect in src/clamp.mjs', actor: 'test',
    plan: [{
      title: 'Repair clamp()', objective: 'Make clamp apply the lower bound.', specialization: 'software_engineer',
      tool: 'code.repair',
      toolInput: { repoPath: 'fixture-clamp', defect: 'clamp() never applies the lower bound', testPath: 'test/clamp.test.mjs', patch: '--- a/src/clamp.mjs\n+++ b/src/clamp.mjs' },
      dependsOn: [], acceptance: ['test/clamp.test.mjs passes'], detail: 'replan fixture',
    }] as never,
  });
  // A code.repair task whose first attempt fails, so the re-plan is the thing
  // under test rather than the fixture.
  forceTask(ws, missionId, 'code.repair', {
    repoPath: 'fixture-clamp', defect: 'clamp() never applies the lower bound', testPath: 'test/clamp.test.mjs',
    patch: '--- a/src/clamp.mjs\n+++ b/src/clamp.mjs\n@@ -1 +1 @@\n-  return Math.min(value, high);\n+  return Math.min(Math.max(value, low), high);\n',
  }, 'software_engineer');
  await executeMission(missionId, 'test', { concurrency: 1 });

  const detail = getMissionDetail(ws, missionId)!;
  assert.equal(detail.status, 'failed', 'a repair may not write its own evidence, so nothing may pass on it');
  const records = listDecisionRecords(ws, missionId);
  const applied = records.filter((record) => record.kind === 'task-input-replan');
  assert.equal(applied.length, 0, 'the test-writing re-plan must never be applied');
  const skipped = records.filter((record) => record.kind === 'task-input-replan-skipped');
  assert.equal(skipped.length, 1);
  const gap = String((skipped[0]!['payload'] as Record<string, unknown>)['gap']);
  assert.match(gap, /^protected_write:/u, 'the reason is recorded as a protected write');
  assert.match(gap, /test\/clamp\.test\.mjs/u, 'the reason names the path that was refused');
});

test('a repair re-plan is given the real file, and a repository it cannot read adds nothing', () => {
  const repo = mkdtempSync(path.join(os.tmpdir(), 'wora-replan-context-'));
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  writeFileSync(path.join(repo, 'src', 'clamp.mjs'), 'export function clamp(value, low, high) {\n  return Math.min(value, high);\n}\n');
  const objective = 'Repair the defect in fixture/src/clamp.mjs: clamp(-5, 0, 10) returns -5 instead of 0. The failing test is test/clamp.test.mjs.';

  const withRepo = replanMessages({
    workspaceId: 'wora-task-replan', missionId: 'm', taskId: 't', tool: 'code.repair', objective,
    previousInput: { repoPath: repo, patch: '--- a/src/clamp.mjs\n+++ b/src/clamp.mjs' },
    failure: ['Patch did not apply cleanly: Hunk #1 FAILED at 1.'],
  });
  assert.match(withRepo.user, /clamp\(value, low, high\)/u, 'the real signature, not the imagined one');
  assert.match(withRepo.user, /exactly as they are in the repository you are patching/u);

  const withoutRepo = replanMessages({
    workspaceId: 'wora-task-replan', missionId: 'm', taskId: 't', tool: 'code.repair', objective,
    previousInput: { repoPath: path.join(repo, 'does-not-exist'), patch: 'x' },
    failure: ['Patch did not apply cleanly'],
  });
  assert.doesNotMatch(withoutRepo.user, /not present in the repository/u, 'an unreadable repo must not claim the file is missing');
  assert.doesNotMatch(withoutRepo.user, /exactly as they are/u);
});
