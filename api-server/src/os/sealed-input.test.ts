/**
 * A task whose stored input was sealed under a key this deployment does not have
 * cannot run. The block must record that and carry on; it must not throw out of
 * the claim loop, and it must not quietly re-plan a task whose input it cannot
 * read.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-sealed-input-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
// The deployment keyring, so the old generated key id is genuinely absent - the
// state the block restores into now that WORA_SECRET_KEYS is configured.
process.env['WORA_SECRET_KEYS'] = JSON.stringify({ active: 'v1', keys: { v1: Buffer.alloc(32, 7).toString('base64') } });

const { getOsDb, resetOsDbForTests, newId } = await import('./db.js');
const { openTaskInputForRun } = await import('./orchestrator.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

function task(toolInput: string | null): { id: string; tool_input: string | null } {
  const db = getOsDb();
  const id = newId('tsk');
  const missionId = newId('msn');
  const ts = new Date().toISOString();
  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, correlation_id, created_at, updated_at)
    VALUES (?, ?, ?, 'running', 'test', ?, ?, ?)`).run(missionId, 'sealed-workspace', 'read the stored input', id, ts, ts);
  db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, tool, tool_input, created_at, updated_at)
    VALUES (?, ?, ?, 0, 't', 'o', 'software_engineer', 'pending', 'code.repair', ?, ?, ?)`).run(id, missionId, 'sealed-workspace', toolInput, ts, ts);
  return { id, tool_input: toolInput };
}

test('an input sealed with a key this deployment does not have fails the task with the reason', () => {
  const db = getOsDb();
  const sealed = `wora:enc:v1:generated-v1:${Buffer.alloc(12).toString('base64url')}:${Buffer.alloc(16).toString('base64url')}:${Buffer.from('x').toString('base64url')}`;
  const subject = task(sealed);
  const opened = openTaskInputForRun(db, 'sealed-workspace', 'msn_test', subject);
  assert.equal(opened, null, 'a task that cannot be opened must not be handed to a tool');
  const row = db.prepare('SELECT status, detail FROM os_tasks WHERE id = ?').get(subject.id) as { status: string; detail: string };
  assert.equal(row.status, 'failed');
  assert.match(row.detail, /^sealed_input_unreadable: /);
  assert.match(row.detail, /generated-v1 is not configured/);
  const audited = db.prepare("SELECT count(*) AS n FROM os_audit WHERE action = 'task.sealed_input_unreadable'").get() as { n: number };
  assert.ok(audited.n >= 1, 'the failure must be auditable, not just a column change');
});

test('an ordinary input still opens and the task is untouched', () => {
  const db = getOsDb();
  const subject = task(JSON.stringify({ defect: 'add subtracts', patch: '--- a/x\n+++ b/x\n' }));
  const opened = openTaskInputForRun(db, 'sealed-workspace', 'msn_test', subject);
  assert.deepEqual(opened, { defect: 'add subtracts', patch: '--- a/x\n+++ b/x\n' });
  const row = db.prepare('SELECT status FROM os_tasks WHERE id = ?').get(subject.id) as { status: string };
  assert.equal(row.status, 'pending');
});
