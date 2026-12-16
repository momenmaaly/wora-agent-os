/**
 * A late writer must not rewrite an outcome that already happened.
 *
 * On 16 December a worker was killed, the resumed worker completed the task, and the mission
 * reported "1 task(s) completed with evidence" - while the run row for that work said "Result
 * rejected: lease was lost before commit". Two writers on one row and the late one won, so
 * the record contradicted itself on the question this phase exists to answer: did a repair
 * land, and is there proof it did.
 *
 * These are the three cases the guard has to tell apart: an open run the late writer may
 * still fail, a completed run it may not, and a cancelled run it may not.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-stale-commit-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'os.db');

const { getOsDb, resetOsDbForTests } = await import('./db.js');
const { recordStaleCommitRejection } = await import('./orchestrator.js');

before(() => { getOsDb(); });
after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

function parents(): void {
  const db = getOsDb();
  const ts = new Date().toISOString();
  db.prepare(`INSERT OR IGNORE INTO os_missions (id, workspace_id, objective, status, requested_by, created_at, updated_at)
    VALUES ('msn_test', 'window', 'repair a defect', 'running', 'mission-runtime', ?, ?)`).run(ts, ts);
  db.prepare(`INSERT OR IGNORE INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, created_at, updated_at)
    VALUES ('tsk_test', 'msn_test', 'window', 0, 'repair', 'repair a defect', 'engineering', 'running', ?, ?)`).run(ts, ts);
}

function runRow(id: string, status: string): void {
  parents();
  const db = getOsDb();
  db.prepare(`INSERT OR REPLACE INTO os_runs (id, mission_id, task_id, workspace_id, agent_id, status, started_at, evidence, issues)
    VALUES (?, 'msn_test', 'tsk_test', 'window', 'worker-a', ?, ?, '[]', '[]')`)
    .run(id, status, new Date().toISOString());
}

function read(id: string): { status: string; issues: string; summary: string | null } {
  return getOsDb().prepare('SELECT status, issues, summary FROM os_runs WHERE id = ?').get(id) as { status: string; issues: string; summary: string | null };
}

test('a completed run keeps its status and gains the reason as an issue', () => {
  runRow('run_done', 'completed');
  const outcome = recordStaleCommitRejection({ runId: 'run_done', reason: 'lease_lost_before_commit', evidence: [{ tool: 'web.fetch_read' }] });
  assert.equal(outcome.rewritten, false, 'a completed run must not be rewritten');
  const row = read('run_done');
  assert.equal(row.status, 'completed', 'the work was done; the row still says so');
  assert.match(row.issues, /lease_lost_before_commit/u, 'the rejection is kept, not dropped');
});

test('a cancelled run keeps its status too', () => {
  runRow('run_cancelled', 'cancelled');
  assert.equal(recordStaleCommitRejection({ runId: 'run_cancelled', reason: 'lease_lost_before_commit', evidence: [] }).rewritten, false);
  assert.equal(read('run_cancelled').status, 'cancelled');
});

test('a run that is still open is failed, exactly as before', () => {
  runRow('run_open', 'running');
  assert.equal(recordStaleCommitRejection({ runId: 'run_open', reason: 'lease_lost_before_commit', evidence: [{ ok: true }] }).rewritten, true);
  const row = read('run_open');
  assert.equal(row.status, 'failed');
  assert.match(String(row.summary), /Result rejected: lease was lost before commit/u);
  assert.match(row.issues, /lease_lost_before_commit/u);
});
