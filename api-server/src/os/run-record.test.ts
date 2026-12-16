/**
 * The record may not contradict the evidence, and the rule is not in the callers.
 *
 * A writer that has never read this file must not be able to record a failure over completed
 * work. These tests do not use the path that produced the contradiction on 16 December; they
 * write through the choke point the way any new writer would.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-run-record-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { recordRunOutcome, recordTaskStatus } = await import('./run-record.js');
const { getOsDb, newId, nowIso } = await import('./db.js');

const db = getOsDb();
const ws = 'run-record-ws';
const missionId = newId('msn');
db.prepare("INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES (?, ?, ?, 'running', ?, ?)").run(missionId, ws, 'Repair the thing', nowIso(), nowIso());

function taskWithRun(taskStatus: string, runStatus: string): { taskId: string; runId: string } {
  const taskId = newId('tsk');
  const runId = newId('run');
  db.prepare("INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, depends_on, acceptance, fallback_tools, created_at, updated_at) VALUES (?, ?, ?, 0, 't', 'o', 'software_engineer', ?, '[]', '[]', '[]', ?, ?)").run(taskId, missionId, ws, taskStatus, nowIso(), nowIso());
  db.prepare("INSERT INTO os_runs (id, task_id, mission_id, workspace_id, agent_id, status, started_at, attempt) VALUES (?, ?, ?, ?, 'a', ?, ?, 1)").run(runId, taskId, missionId, ws, runStatus, nowIso());
  return { taskId, runId };
}

test('a late writer cannot record a failure over a completed task, and the row says why', () => {
  const { taskId, runId } = taskWithRun('completed', 'running');
  const result = recordRunOutcome({ runId, status: 'failed', summary: 'Result rejected: lease was lost before commit', issues: ['lease_lost_before_commit'] });
  assert.equal(result.written, false, 'the write is refused');
  assert.match(String(result.contradiction), /may not contradict the evidence/u);
  assert.match(String(result.contradiction), new RegExp(taskId, 'u'), 'the refusal names the task');
  const row = db.prepare('SELECT status, issues FROM os_runs WHERE id = ?').get(runId) as { status: string; issues: string };
  assert.equal(row.status, 'running', 'the run keeps the status it had');
  assert.match(row.issues, /may not contradict the evidence/u, 'and the refusal is on the row, not only in the return value');
});

test('a run that already completed cannot be failed by a later writer either', () => {
  const { runId } = taskWithRun('completed', 'completed');
  const result = recordRunOutcome({ runId, status: 'failed', summary: 'Result rejected: lease was lost before commit' });
  assert.equal(result.written, false);
  const row = db.prepare('SELECT status FROM os_runs WHERE id = ?').get(runId) as { status: string };
  assert.equal(row.status, 'completed');
});

test('an honest write still lands', () => {
  const { runId } = taskWithRun('running', 'running');
  const result = recordRunOutcome({ runId, status: 'completed', summary: 'Completed by tester' });
  assert.equal(result.written, true);
  assert.equal((db.prepare('SELECT status FROM os_runs WHERE id = ?').get(runId) as { status: string }).status, 'completed');
});

test('a completed task cannot be moved back to failed or blocked', () => {
  const { taskId } = taskWithRun('completed', 'completed');
  assert.equal(recordTaskStatus({ taskId, status: 'blocked', detail: 'lease_lost_before_commit' }).written, false);
  assert.equal(recordTaskStatus({ taskId, status: 'failed' }).written, false);
  assert.equal((db.prepare('SELECT status FROM os_tasks WHERE id = ?').get(taskId) as { status: string }).status, 'completed');
});
