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
const { approvalAttentionTick, expireStaleApprovals, pendingApprovalQueue, buildAttentionMessage, arabicAction } = await import('./approval-attention.js');
const { getOsDb } = await import('./db.js');
const { DECISION_WORDS } = await import('./approval-reply.js');
const { PACER_POLL_SLICE_SECONDS } = await import('./block-pacer.js');
const { CHECK_INTERVAL_MINUTES } = await import('./notify.js');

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
  assert.match(sent[0]!, /انتهت مدت/u);
  const again = await approvalAttentionTick({ workspaceId: ws, now: new Date(later.getTime() + 60 * 60_000), notify: ok(sent) });
  assert.equal(sent.length, 1);
});

test('a push is described as a change to the repo, and the ref, tool and class stay out of the text', () => {
  const message = buildAttentionMessage({
    pending: [{
      id: 'apr_1', actionSummary: 'Push scratch/gate#wora/msn_1 to the remote.', target: 'scratch/gate#wora/msn_1',
      amountUsd: null, expiresAt: null, minutesLeft: 1_440, toolId: 'code.push', actionClass: 'C',
    }],
    expired: [],
  });
  assert.match(message, /نشر تعديل على الكود/u);
  assert.ok(!message.includes('msn_1'), 'the ref is an implementation detail and does not belong in the text');
  assert.ok(!message.includes('scratch/gate'), 'the branch is not the repository, and naming it as one tells him something false');
  assert.ok(!/class C|code\.push/u.test(message), 'the tool and its class stay in the print contract');
  assert.match(message, /الشغل واقف لحد ما ترد/u);
  assert.match(message, /رد بـ تمام أو لا/u);
  // The cadence in the text is the one that actually reads his reply: the pacer
  // dispatches the poll after each of its fifteen-minute slices. The promise and the
  // mechanism read the same number, so they cannot drift apart.
  // The number he is told, stated as a literal so the test can fail: fifteen minutes.
  assert.match(message, /أنا بشيك كل 15 دقيقة/u);
  // And the drift guard: that number has to be the pacer's slice, so moving the slice
  // without moving the sentence fails here rather than in his chat.
  assert.equal(CHECK_INTERVAL_MINUTES, 15, 'the sentence promises fifteen minutes');
  assert.equal(CHECK_INTERVAL_MINUTES, Math.round(PACER_POLL_SLICE_SECONDS / 60), 'the promise and the mechanism read the same constant');
  assert.ok(!message.includes('كل 5 ساعات'), 'the boundary cadence is no longer how a reply is read');
  // The window belongs on the item line: he needs to know whether he must decide now.
  assert.match(message, /\(فاضل حوالي 24 ساعة\)/u);
});

test('the notice says what a yes does and what a no does, in the words the parser accepts', () => {
  const message = buildAttentionMessage({
    pending: [{
      id: 'apr_1', actionSummary: 'Push scratch/gate#wora/msn_1 to the remote.', target: 'scratch/gate#wora/msn_1',
      amountUsd: null, expiresAt: null, minutesLeft: 1_440, toolId: 'code.push', actionClass: 'C',
    }],
    expired: [],
  });
  // Both branches, so he can answer without opening anything to find out what the
  // answer costs him.
  assert.match(message, new RegExp(`لو قلت ${DECISION_WORDS.approved}: الشغل يكمل`, 'u'));
  assert.match(message, new RegExp(`لو قلت ${DECISION_WORDS.denied}: الشغل يفضل واقف`, 'u'));
  // The instruction line and the consequence line name the same two words: a sentence
  // that promised a word the parser refuses would be a notice he cannot answer.
  assert.ok(message.includes(`رد بـ ${DECISION_WORDS.approved} أو ${DECISION_WORDS.denied}`), 'the answer line uses the parser words');
});

test('an approval with no expiry gets no window in the text, rather than a default one', () => {
  const message = buildAttentionMessage({
    pending: [{
      id: 'apr_1', actionSummary: 'Push scratch/gate#wora/msn_1 to the remote.', target: 'scratch/gate#wora/msn_1',
      amountUsd: null, expiresAt: null, minutesLeft: null, toolId: 'code.push', actionClass: 'C',
    }],
    expired: [],
  });
  assert.match(message, /نشر تعديل على الكود/u);
  assert.ok(!message.includes('فاضل'), 'a window that was never stored is a number he would plan around');
});

test('a tool with no Arabic phrase falls back to a generic line and is reported as untranslated', () => {
  const action = arabicAction({ toolId: 'weird.tool', target: 'x', amountUsd: null });
  assert.equal(action.translated, false);
  assert.match(action.text, /تنفيذ إجراء/u);
  assert.equal(arabicAction({ toolId: 'code.push', target: 'scratch/gate#wora/msn_1', amountUsd: null }).translated, true);
});

test('an expiry caused by a schema change says so, instead of reading like a window nobody answered', () => {
  const message = buildAttentionMessage({
    pending: [],
    expired: [{
      id: 'apr_m', actionSummary: 'Push x', target: 'repo#wora/msn_1', amountUsd: null,
      toolId: 'code.push', actionClass: 'C', missionId: 'msn_1', decidedBy: 'system:approval-expiry-migration',
    }],
  });
  assert.match(message, /انتهت بسبب تحديث للنظام/u);
  const ordinary = buildAttentionMessage({
    pending: [],
    expired: [{
      id: 'apr_s', actionSummary: 'Push x', target: 'repo#wora/msn_1', amountUsd: null,
      toolId: 'code.push', actionClass: 'C', missionId: 'msn_1', decidedBy: 'system:approval-expiry',
    }],
  });
  assert.ok(!ordinary.includes('تحديث للنظام'), 'the sweep is not a schema change and must not say it is');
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
  assert.match(sent[0]!, /وورا عايزة موافقتك/u);
  assert.match(sent[0]!, /40\.00 دولار/u);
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
  assert.match(sent[0]!, /انتهت مدت/u);
  assert.match(sent[0]!, /لسه متوقف/u);
  const second = await approvalAttentionTick({ workspaceId: ws, now: later, notify: ok(sent) });
  assert.equal(sent.length, 1);
  assert.equal(second.expired.length, 0);
});
