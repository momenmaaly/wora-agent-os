/**
 * WORA OS — the reconcile tests.
 *
 * The two that carry the risk are the ones that decide whether an approval means
 * anything: an approved request has to put the mission back to running, and an
 * approval whose window closed before the decision has to resume nothing while
 * still leaving a reason behind. Both read the state back from the store rather
 * than from the function's return value, because a return value can be right
 * while the store is wrong.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-approval-reconcile-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_EXT_KEY_FILE'] = path.join(TMP, 'ext.key');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createApproval, decideApproval, setActionBudget } = await import('./governance.js');
const { expireStaleApprovals } = await import('./approval-attention.js');
const { reconcileApprovals, parkedOnUnannouncedExpiry } = await import('./approval-reconcile.js');
const { getOsDb: _db } = await import('./db.js');
const { getOsDb } = await import('./db.js');

let counter = 0;

function seed(workspaceId: string, options: { withApproval?: boolean; expiresInMinutes?: number } = {}) {
  const db = getOsDb();
  const n = (counter += 1);
  const now = new Date().toISOString();
  const masterId = `mmn_seed${n}`;
  const missionId = `msn_seed${n}`;
  const backlogId = `bkl_seed${n}`;
  const taskId = `tsk_seed${n}`;
  db.prepare('INSERT INTO os_master_missions (id, workspace_id, mission_key, title, objective, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(masterId, workspaceId, `seed-${n}`, `Seed ${n}`, 'seed objective', now, now);
  db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(missionId, workspaceId, 'seed objective', 'awaiting_approval', now, now);
  db.prepare('INSERT INTO os_master_mission_backlog (id, master_id, workspace_id, title, objective, status, mission_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(backlogId, masterId, workspaceId, 'Push a patch that needs owner approval', 'seed objective', 'running', missionId, now, now);
  let approvalId: string | null = null;
  if (options.withApproval !== false) {
    setActionBudget(workspaceId, { maxAmountUsd: 500 }, 'test');
    const approval = createApproval({
      workspaceId, missionId, taskId, toolId: 'code.push', risk: 'high', requestedBy: 'agent-x',
      actionSummary: '', toolInput: { repo: 'momenmaaly/wora-agent-os', missionId },
      ...(options.expiresInMinutes === undefined ? {} : { expiresAt: new Date(Date.now() + options.expiresInMinutes * 60_000).toISOString() }),
    });
    approvalId = approval.id;
    db.prepare('INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, detail, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(taskId, missionId, workspaceId, 0, 'push the patch', 'push', 'engineering', 'blocked', `awaiting_approval:${approval.id}`, now, now);
  } else {
    db.prepare('INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, detail, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(taskId, missionId, workspaceId, 0, 'push the patch', 'push', 'engineering', 'blocked', 'awaiting_approval:missing', now, now);
  }
  return { masterId, missionId, backlogId, taskId, approvalId };
}

/** Mark an approval as announced, which is what the send path records. */
function announce(workspaceId: string, approvalId: string) {
  const row = getOsDb().prepare('SELECT value FROM os_settings WHERE workspace_id = ? AND key = ?').get(workspaceId, 'approval.attention') as { value?: string } | undefined;
  const ids = row?.value ? (JSON.parse(row.value) as { ids?: string[] }).ids ?? [] : [];
  getOsDb().prepare('INSERT INTO os_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value')
    .run(workspaceId, 'approval.attention', JSON.stringify({ ids: [...ids, approvalId], attemptedAt: new Date().toISOString() }), new Date().toISOString());
}

const missionStatus = (id: string) => (getOsDb().prepare('SELECT status FROM os_missions WHERE id = ?').get(id) as { status: string }).status;
const itemStatus = (id: string) => (getOsDb().prepare('SELECT status, blocker_reason FROM os_master_mission_backlog WHERE id = ?').get(id) as { status: string; blocker_reason: string });
const events = (masterId: string) => (getOsDb().prepare('SELECT event, detail FROM os_master_mission_events WHERE master_id = ? ORDER BY created_at ASC').all(masterId) as Array<{ event: string; detail: string }>);
const approvalRows = (missionId: string) => (getOsDb().prepare('SELECT id, status FROM os_approvals WHERE mission_id = ? ORDER BY created_at ASC').all(missionId) as Array<{ id: string; status: string }>);

test('the runtime tick is where a decision lands: an approval resumes the mission there', async () => {
  const ws = 'wora-reconcile-tick';
  const seeded = seed(ws);
  decideApproval(ws, seeded.approvalId!, 'approved', 'ok', 'owner');
  const { missionRuntimeTick } = await import('./mission-runtime.js');
  const result = await missionRuntimeTick({ workspaceId: ws, actor: 'test' });
  assert.equal(result.approvals.resumed, 1);
  assert.equal(missionStatus(seeded.missionId), 'running');
  assert.equal(itemStatus(seeded.backlogId).status, 'running');
});

test('the tick does not retry an item whose approval was denied', async () => {
  const ws = 'wora-reconcile-tick-deny';
  const seeded = seed(ws);
  decideApproval(ws, seeded.approvalId!, 'denied', 'not this patch', 'owner');
  const { missionRuntimeTick } = await import('./mission-runtime.js');
  const result = await missionRuntimeTick({ workspaceId: ws, actor: 'test' });
  assert.equal(result.approvals.blocked, 1);
  const item = itemStatus(seeded.backlogId);
  assert.equal(item.status, 'blocked');
  assert.match(item.blocker_reason, /not this patch/u);
  const attempts = (getOsDb().prepare('SELECT attempts FROM os_master_mission_backlog WHERE id = ?').get(seeded.backlogId) as { attempts: number }).attempts;
  assert.equal(attempts, 0, 'a denial is a decision, not a failure to retry');
});

test('an expiry he was never told about is reported and left alone, not re-asked', () => {
  const ws = 'wora-reconcile-unannounced';
  const seeded = seed(ws, { expiresInMinutes: 5 });
  const later = new Date(Date.now() + 2 * 60 * 60_000);
  expireStaleApprovals({ workspaceId: ws, now: later });
  const results = reconcileApprovals({ workspaceId: ws, now: later });
  assert.equal(results[0]!.outcome, 'waiting');
  assert.match(results[0]!.reason, /never|no notice|before any notice/u);
  assert.equal(approvalRows(seeded.missionId).length, 1, 'nothing was raised for a question he never saw');
  assert.equal(missionStatus(seeded.missionId), 'awaiting_approval');
  assert.equal(itemStatus(seeded.backlogId).status, 'running');
});

after(() => rmSync(TMP, { recursive: true, force: true }));

test('an approved request puts the mission back to running, read back from the store', () => {
  const ws = 'wora-reconcile-approve';
  const seeded = seed(ws);
  decideApproval(ws, seeded.approvalId!, 'approved', 'ok', 'owner');
  const results = reconcileApprovals({ workspaceId: ws });
  assert.equal(results.length, 1);
  assert.equal(results[0]!.outcome, 'resumed');
  assert.equal(missionStatus(seeded.missionId), 'running');
  const item = itemStatus(seeded.backlogId);
  assert.equal(item.status, 'running');
  assert.equal(item.blocker_reason, '');
  const recorded = events(seeded.masterId).map((entry) => entry.event);
  assert.ok(recorded.includes('approval.resumed'), 'a resume has to be evidence, not an inference');
  // Idempotent: a resumed mission is no longer parked, so a second pass is silent.
  assert.equal(reconcileApprovals({ workspaceId: ws }).length, 0);
});

test('an approval whose window closed before the decision resumes nothing and leaves the reason', () => {
  const ws = 'wora-reconcile-late';
  const seeded = seed(ws, { expiresInMinutes: 5 });
  // The failure that produced the two dead missions: an approved write on a row
  // that had already passed its window. consumeApproval would refuse it, so
  // resuming on it would only park the mission again one step later.
  getOsDb().prepare("UPDATE os_approvals SET status = 'approved', decision_note = 'late', decided_by = 'owner', decided_at = ? WHERE id = ?")
    .run(new Date().toISOString(), seeded.approvalId!);
  const later = new Date(Date.now() + 2 * 60 * 60_000);
  const results = reconcileApprovals({ workspaceId: ws, now: later });
  assert.equal(results[0]!.outcome, 'blocked');
  assert.notEqual(missionStatus(seeded.missionId), 'running', 'nothing may resume on a window that has closed');
  assert.equal(missionStatus(seeded.missionId), 'failed');
  const item = itemStatus(seeded.backlogId);
  assert.equal(item.status, 'blocked');
  assert.match(item.blocker_reason, /window closed/u);
  const late = events(seeded.masterId).find((entry) => entry.event === 'approval.approved_too_late');
  assert.ok(late, 'the event says why the mission did not resume');
  assert.match(late!.detail, /window closed/u);
});

test('a denied request blocks the item with the decision and records the event', () => {
  const ws = 'wora-reconcile-deny';
  const seeded = seed(ws);
  decideApproval(ws, seeded.approvalId!, 'denied', 'not this patch', 'owner');
  const results = reconcileApprovals({ workspaceId: ws });
  assert.equal(results[0]!.outcome, 'blocked');
  const item = itemStatus(seeded.backlogId);
  assert.equal(item.status, 'blocked');
  assert.match(item.blocker_reason, /not this patch/u);
  assert.equal(missionStatus(seeded.missionId), 'failed');
  assert.ok(events(seeded.masterId).some((entry) => entry.event === 'approval.denied'));
});

test('an expiry raises exactly one fresh request, and the second expiry blocks', () => {
  const ws = 'wora-reconcile-renew';
  const seeded = seed(ws, { expiresInMinutes: 5 });
  announce(ws, seeded.approvalId!);
  const later = new Date(Date.now() + 2 * 60 * 60_000);
  expireStaleApprovals({ workspaceId: ws, now: later });
  const first = reconcileApprovals({ workspaceId: ws, now: later });
  assert.equal(first[0]!.outcome, 'renewed');
  assert.ok(first[0]!.renewedApprovalId);
  const rows = approvalRows(seeded.missionId);
  assert.equal(rows.length, 2, 'one renewal, not a chain');
  assert.equal(rows[1]!.status, 'pending');
  assert.equal(missionStatus(seeded.missionId), 'awaiting_approval');
  assert.equal(itemStatus(seeded.backlogId).status, 'running');
  assert.ok(events(seeded.masterId).some((entry) => entry.event === 'approval.renewed'));

  // The second window closes unanswered: no third request, and the item is visible.
  announce(ws, first[0]!.renewedApprovalId!);
  const muchLater = new Date(Date.now() + 48 * 60 * 60_000);
  expireStaleApprovals({ workspaceId: ws, now: muchLater });
  const second = reconcileApprovals({ workspaceId: ws, now: muchLater });
  assert.equal(second[0]!.outcome, 'blocked');
  assert.equal(approvalRows(seeded.missionId).length, 2, 'it never asks a third time');
  assert.equal(itemStatus(seeded.backlogId).status, 'blocked');
  assert.match(itemStatus(seeded.backlogId).blocker_reason, /twice/u);
  assert.equal(missionStatus(seeded.missionId), 'failed');
  assert.ok(events(seeded.masterId).some((entry) => entry.event === 'approval.expired_twice'));
});

test('a mission parked with no approval row is blocked instead of left silent', () => {
  const ws = 'wora-reconcile-missing';
  const seeded = seed(ws, { withApproval: false });
  const results = reconcileApprovals({ workspaceId: ws });
  assert.equal(results[0]!.outcome, 'blocked');
  assert.equal(itemStatus(seeded.backlogId).status, 'blocked');
  assert.match(itemStatus(seeded.backlogId).blocker_reason, /does not exist/u);
  assert.ok(events(seeded.masterId).some((entry) => entry.event === 'approval.missing'));
});

test('an unanswered request that is still inside its window is left alone', () => {
  const ws = 'wora-reconcile-waiting';
  const seeded = seed(ws);
  const results = reconcileApprovals({ workspaceId: ws });
  assert.equal(results[0]!.outcome, 'waiting');
  assert.equal(missionStatus(seeded.missionId), 'awaiting_approval');
  assert.equal(itemStatus(seeded.backlogId).status, 'running');
  assert.equal(events(seeded.masterId).length, 0);
});

/**
 * The record the unannounced branch never left.
 *
 * Reconcile looked at these missions on every drain tick and wrote nothing, so the mission read as
 * parked for no reason and the only evidence was an approval row nobody joins to it. Two items
 * from 9 December sat in that state for eight days. The fix records the fact once, changes no
 * status, and makes the count visible.
 */
test('an expiry he was never told about leaves one event and one audit, and changes no status', () => {
  const ws = 'wora-reconcile-unannounced-record';
  const seeded = seed(ws, { expiresInMinutes: 5 });
  const later = new Date(Date.now() + 2 * 60 * 60_000);
  expireStaleApprovals({ workspaceId: ws, now: later });

  reconcileApprovals({ workspaceId: ws, now: later });
  reconcileApprovals({ workspaceId: ws, now: later });
  reconcileApprovals({ workspaceId: ws, now: later });

  const recorded = events(seeded.masterId).filter((event) => event.event === 'approval.expired_unannounced');
  assert.equal(recorded.length, 1, 'recorded once, not once per drain tick');
  const detail = JSON.parse(recorded[0]!.detail) as { approvalId?: string; reason?: string };
  assert.equal(detail.approvalId, seeded.approvalId);
  assert.match(String(detail.reason), /expired before any notice reached the owner/u,
    'the fact, not a verdict on whose fault it was');

  const audits = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_audit WHERE workspace_id = ? AND action = 'approval.expired_unannounced'").get(ws) as { n: number };
  assert.equal(Number(audits.n), 1, 'and one audit row, so the action log agrees with the event');

  assert.equal(missionStatus(seeded.missionId), 'awaiting_approval', 'the status is untouched: this only records');
  assert.equal(itemStatus(seeded.backlogId).status, 'running', 'and the item is untouched');
});

test('the tick separates a question he can answer from one he was never asked', async () => {
  const ws = 'wora-reconcile-unannounced-count';
  const seeded = seed(ws, { expiresInMinutes: 5 });
  const later = new Date(Date.now() + 2 * 60 * 60_000);
  expireStaleApprovals({ workspaceId: ws, now: later });
  const { missionRuntimeTick } = await import('./mission-runtime.js');
  const result = await missionRuntimeTick({ workspaceId: ws, actor: 'test' });
  assert.equal(result.approvals.waiting, 1);
  assert.equal(result.approvals.waitingUnannounced, 1, 'the waiting count is split, not doubled');

  const parked = parkedOnUnannouncedExpiry(ws);
  assert.equal(parked.length, 1, 'and the mission is named, not only counted');
  assert.equal(parked[0]!.missionId, seeded.missionId);
  assert.equal(parked[0]!.approvalId, seeded.approvalId);
  assert.equal(parked[0]!.itemStatus, 'running');
});
