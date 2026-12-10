/**
 * The plan and each task's outcome are printed before the block exits.
 *
 * Block 8 of 2026-12-10 recorded `task-completion: 0/2 completed` and nothing else,
 * so nobody can say which of the two tasks failed or why. These tests hold the two
 * properties that make the printed trace useful: it names every task with its own
 * status and the latest run's issues, and it says so plainly when there are no task
 * rows instead of printing an empty list that reads like a clean plan.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-plan-trace-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');
const { formatMissionTaskTrace, readMissionTaskTrace } = await import('./mission-plan-trace.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

function seed(workspaceId: string): { missionId: string; failedTaskId: string } {
  const db = getOsDb();
  const ts = nowIso();
  const missionId = newId('msn');
  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, created_at, updated_at)
    VALUES (?, ?, 'Repair the parse() defect', 'failed', 'autonomy', ?, ?)`).run(missionId, workspaceId, ts, ts);
  const insertTask = db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, tool, tool_input, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'obj', 'software_engineer', ?, ?, '{}', ?, ?)`);
  const reproduce = newId('tsk');
  const repair = newId('tsk');
  insertTask.run(reproduce, missionId, workspaceId, 0, 'Reproduce the parse() defect', 'completed', 'cloud.exec', ts, ts);
  insertTask.run(repair, missionId, workspaceId, 1, 'Repair parse()', 'failed', 'code.repair', ts, ts);
  db.prepare(`INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at, finished_at, issues)
    VALUES (?, ?, ?, ?, 'completed', ?, ?, '[]')`).run(newId('run'), reproduce, missionId, workspaceId, ts, ts);
  db.prepare(`INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at, finished_at, issues)
    VALUES (?, ?, ?, ?, 'failed', ?, ?, ?)`).run(newId('run'), repair, missionId, workspaceId, ts, ts,
    JSON.stringify(['code.repair: the patch did not apply with patch -p1']));
  return { missionId, failedTaskId: repair };
}

test('the trace names every task with its status, tool and the latest run issues', () => {
  const workspaceId = newId('ws');
  const { missionId, failedTaskId } = seed(workspaceId);
  const rows = readMissionTaskTrace(missionId, workspaceId);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.status), ['completed', 'failed']);
  assert.equal(rows[1]!.id, failedTaskId);
  assert.match(rows[1]!.issues, /patch did not apply/);
  const lines = formatMissionTaskTrace(missionId, rows).join('\n');
  assert.match(lines, /plan \(2 tasks\)/);
  assert.match(lines, /1\. \[completed\] Reproduce the parse\(\) defect \| tool=cloud\.exec \| run=completed/);
  assert.match(lines, /2\. \[failed\] Repair parse\(\) \| tool=code\.repair \| run=failed \| issues=code\.repair: the patch did not apply/);
});

test('a mission with no task rows says so instead of printing an empty plan', () => {
  const lines = formatMissionTaskTrace('msn_missing', []);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /no task rows were found/);
});
