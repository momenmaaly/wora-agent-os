/**
 * WORA OS — approval attention tests.
 *
 * Two behaviours carry the risk: an expired approval must stop being pending,
 * and a pending one must reach the owner exactly once. Both are checked against
 * a real SQLite database; the notifier is injected so nothing reaches the
 * network.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-approval-attention-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_EXT_KEY_FILE'] = path.join(TMP, 'ext.key');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createApproval, setActionBudget } = await import('./governance.js');
const { approvalAttentionTick, expireStaleApprovals, pendingApprovalQueue } = await import('./approval-attention.js');
const { getOsDb } = await import('./db.js');

type Result = { delivered: boolean; provider: 'telegram' | null; messageId: string | null; error: string | null; skipped: boolean };
const ok = (sent: string[]) => async (text: string): Promise<Result> => {
  sent.push(text);
  return { delivered: true, provider: 'telegram', messageId: '1', error: null, skipped: false };
};
const fails = async (): Promise<Result> => ({ delivered: false, provider: 'telegram', messageId: null, error: 'boom', skipped: false });

function request(workspaceId: string, expiresInMinutes?: number) {
  // The default action budget allows no spend at all, so a high-risk money
  // request cannot even be raised until the owner sets a limit.
  setActionBudget(workspaceId, { maxAmountUsd: 500 }, 'test');
  return createApproval({
    workspaceId,
    actionSummary: 'Charge a customer',
    risk: 'high',
    toolId: 'stripe.charge',
    toolDescription: 'Charge a customer card',
    toolInput: { target: 'cus_1', amountUsd: 40 },
    missionId: null,
    // The expiry tests state their own window instead of leaning on the default,
    // so changing a TTL cannot quietly turn an expiry test into a waiting test.
    ...(expiresInMinutes === undefined ? {} : { expiresAt: new Date(Date.now() + expiresInMinutes * 60_000).toISOString() }),
  });
}

test('a class C approval gets a day, not an hour, so the reply has room to arrive', () => {
  const ws = 'wora-attn-ttl';
  const approval = request(ws);
  const created = Date.parse(approval.createdAt);
  const expires = Date.parse(String(approval.expiresAt));
  assert.equal(Math.round((expires - created) / 60_000), 1_440);
});

test('an expiry whose notice failed to send is still announced on a later cycle', async () => {
  const ws = 'wora-attn-expiry-retry';
  request(ws, 5);
  const later = new Date(Date.now() + 2 * 60 * 60_000);
  const failed = await approvalAttentionTick({ workspaceId: ws, now: later, notify: fails });
  assert.equal(failed.expired.length, 1);
  assert.equal(failed.notification?.delivered, false);
  const sent: string[] = [];
  const retry = await approvalAttentionTick({ workspaceId: ws, now: new Date(later.getTime() + 31 * 60_000), notify: ok(sent) });
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /expired unanswered/u);
  const again = await approvalAttentionTick({ workspaceId: ws, now: new Date(later.getTime() + 60 * 60_000), notify: ok(sent) });
  assert.equal(sent.length, 1);
});

after(() => rmSync(TMP, { recursive: true, force: true }));

test('an approval past its expiry is retired instead of waiting forever', () => {
  const ws = 'wora-attn-expire';
  const approval = request(ws, 5);
  const later = new Date(Date.now() + 2 * 60 * 60_000);
  const expired = expireStaleApprovals({ workspaceId: ws, now: later });
  assert.equal(expired.length, 1);
  assert.equal(expired[0]!.id, approval.id);
  const row = getOsDb().prepare('SELECT status, decision_note, decided_by FROM os_approvals WHERE id = ?').get(approval.id) as Record<string, string>;
  assert.equal(row['status'], 'expired');
  assert.match(String(row['decision_note']), /Expired without a decision/u);
  assert.equal(row['decided_by'], 'system:approval-expiry');
  assert.equal(pendingApprovalQueue(ws, later).length, 0);
});

test('an approval inside its window is left pending', () => {
  const ws = 'wora-attn-window';
  const approval = request(ws);
  assert.equal(expireStaleApprovals({ workspaceId: ws }).length, 0);
  const queue = pendingApprovalQueue(ws);
  assert.equal(queue.length, 1);
  assert.equal(queue[0]!.id, approval.id);
  assert.ok((queue[0]!.minutesLeft ?? 0) > 0);
});

test('a pending approval is announced once, not on every cycle', async () => {
  const ws = 'wora-attn-notify';
  request(ws);
  const sent: string[] = [];
  const first = await approvalAttentionTick({ workspaceId: ws, notify: ok(sent) });
  assert.equal(sent.length, 1);
  assert.equal(first.acted, true);
  assert.match(sent[0]!, /needs a decision/u);
  assert.match(sent[0]!, /\$40\.00/u);
  const second = await approvalAttentionTick({ workspaceId: ws, notify: ok(sent) });
  assert.equal(sent.length, 1);
  assert.equal(second.acted, false);
});

test('a failed notification waits for the cooldown instead of retrying every cycle', async () => {
  const ws = 'wora-attn-retry';
  request(ws);
  const t0 = new Date();
  const failed = await approvalAttentionTick({ workspaceId: ws, now: t0, notify: fails });
  assert.equal(failed.notification?.delivered, false);
  const sent: string[] = [];
  const soon = await approvalAttentionTick({ workspaceId: ws, now: new Date(t0.getTime() + 60_000), notify: ok(sent) });
  assert.equal(sent.length, 0);
  assert.equal(soon.notification, null);
  const later = await approvalAttentionTick({ workspaceId: ws, now: new Date(t0.getTime() + 31 * 60_000), notify: ok(sent) });
  assert.equal(sent.length, 1);
  assert.equal(later.acted, true);
});

test('an expiry is announced once and names the blocked mission consequence', async () => {
  const ws = 'wora-attn-expired-notice';
  request(ws, 5);
  const sent: string[] = [];
  const later = new Date(Date.now() + 2 * 60 * 60_000);
  const first = await approvalAttentionTick({ workspaceId: ws, now: later, notify: ok(sent) });
  assert.equal(first.expired.length, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /expired unanswered/u);
  assert.match(sent[0]!, /still blocked/u);
  const second = await approvalAttentionTick({ workspaceId: ws, now: later, notify: ok(sent) });
  assert.equal(sent.length, 1);
  assert.equal(second.expired.length, 0);
});
