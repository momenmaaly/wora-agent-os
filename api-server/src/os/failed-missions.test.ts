/**
 * The FAILED_MISSIONS line is printed into a public workflow log. It may say what
 * happened; it may not publish the words a person wrote.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdirSync } from 'node:fs';

process.env['WORA_OS_DB'] = ':memory:';
const TEST_WORKSPACE = path.join(os.tmpdir(), `wora-failed-missions-${process.pid}`);
process.env['WORA_WORKSPACE'] = TEST_WORKSPACE;
mkdirSync(TEST_WORKSPACE, { recursive: true });

const { getOsDb } = await import('./db.js');
const { failedMissionsReport } = await import('./failed-missions.js');

const WS = 'wora-failed-missions';
const now = new Date();

function seed(missionId: string, objective: string, taskDetail: string, issue: string): void {
  const db = getOsDb();
  const at = now.toISOString();
  db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run(missionId, WS, objective, 'failed', at, at);
  db.prepare('INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, tool, status, detail, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(`tsk_${missionId}`, missionId, WS, 0, 'A task', 'Do it', 'code.push', 'code.push', 'failed', taskDetail, at, at);
  db.prepare('INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at, issues) VALUES (?,?,?,?,?,?,?)')
    .run(`run_${missionId}`, `tsk_${missionId}`, missionId, WS, 'failed', at, JSON.stringify([issue]));
}

test('the report says what happened and publishes none of the words', () => {
  const objective = 'private objective he wrote to the bot';
  const detail = 'detail quoting his own message';
  const issue = 'tool output that echoed his request';
  seed('msn_leak_1', objective, detail, issue);

  const report = failedMissionsReport(WS, 24, now);
  const serialised = JSON.stringify(report);
  assert.equal(serialised.includes(objective), false, 'the objective must not be printed');
  assert.equal(serialised.includes(detail), false, 'the task detail must not be printed');
  assert.equal(serialised.includes(issue), false, 'run issues can quote output and must not be printed');

  const mission = report.missions.find((entry) => entry.id === 'msn_leak_1');
  assert.ok(mission, 'the mission is in the report');
  assert.deepEqual(Object.keys(mission).sort(), ['id', 'status', 'taskCount', 'tasks', 'updatedAt']);
  assert.equal(mission.taskCount, 1);
  const task = mission.tasks[0];
  assert.ok(task);
  assert.deepEqual(Object.keys(task).sort(), ['failedThenCompleted', 'id', 'runCount', 'runs', 'status', 'tool']);
  assert.equal(task.tool, 'code.push');
  assert.equal(task.runCount, 1);
  assert.equal(task.runs[0]?.status, 'failed');
});
