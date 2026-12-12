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
const { failedMissionsReport, isFixtureMission } = await import('./failed-missions.js');
const { DEFECTS } = await import('./fixture-defects.js');

const WS = 'wora-failed-missions';
const now = new Date();

function seed(missionId: string, objective: string, taskDetail: string, issue: string, track: string | null = null): void {
  const db = getOsDb();
  const at = now.toISOString();
  db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run(missionId, WS, objective, 'failed', at, at);
  db.prepare('INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, tool, status, detail, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(`tsk_${missionId}`, missionId, WS, 0, 'A task', 'Do it', 'code.push', 'code.push', 'failed', taskDetail, at, at);
  db.prepare('INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at, issues) VALUES (?,?,?,?,?,?,?)')
    .run(`run_${missionId}`, `tsk_${missionId}`, missionId, WS, 'failed', at, JSON.stringify([issue]));
  if (track) {
    const at2 = at;
    db.prepare('INSERT INTO os_master_missions (id, workspace_id, mission_key, title, objective, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(`mmn_${missionId}`, WS, `k-${missionId}`, 'Queue', 'Objective of the queue', at2, at2);
    db.prepare('INSERT INTO os_master_mission_backlog (id, master_id, workspace_id, title, objective, kind, priority, status, mission_id, track, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(`bkl_${missionId}`, `mmn_${missionId}`, WS, 'An item', 'objective', 'operations', 100, 'failed', missionId, track, at2, at2);
  }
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

test('a fixture defect mission prints its issue text, because a diagnosis needs it', () => {
  const defect = DEFECTS[0]!;
  const objective = `${defect.objective.replaceAll('fixture/', 'fixture-parse/')} The repository root is fixture-parse/.`;
  assert.equal(isFixtureMission(objective, null), true);
  seed('msn_fixture_1', objective, 'detail', 'Expected output to include "WINDOW-DEFECT-parse" but it did not');
  const report = failedMissionsReport(WS, 24, now);
  const mission = report.missions.find((entry) => entry.id === 'msn_fixture_1');
  assert.ok(mission);
  assert.match(String(mission.tasks[0]?.runs[0]?.issues ?? ''), /WINDOW-DEFECT-parse/u);
});

test('a request he wrote prints no issue text even when its objective looks like a fixture', () => {
  const defect = DEFECTS[0]!;
  const objective = `${defect.objective} (this came from a request)`;
  assert.equal(isFixtureMission(objective, 'owner-request'), false, 'the owner-request track is excluded outright');
  seed('msn_request_1', objective, 'detail', 'his own words in an issue', 'owner-request');
  const report = failedMissionsReport(WS, 24, now);
  const mission = report.missions.find((entry) => entry.id === 'msn_request_1');
  assert.ok(mission);
  assert.equal(mission.tasks[0]?.runs[0]?.issues, undefined, 'nothing of his is printed');
  assert.equal(JSON.stringify(report).includes('his own words'), false);
});
