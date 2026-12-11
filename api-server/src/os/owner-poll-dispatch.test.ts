/**
 * WORA OS — the notice's timing, measured.
 *
 * The defect these tests hold shut: a pending approval carries the window he set
 * (one hour for a class C push) and the poll that owns the Telegram credential ran
 * at five-hour boundaries, so an approval created just after a poll was dead
 * before he could be told about it. An expiry notice is not the gate working; the
 * gate works when he can decide and the work resumes.
 *
 * So: the path from creation to a delivered pending notice is measured, held
 * inside the stored expiry with room to answer, held to sending once, and held to
 * matching his reply through the message id.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-poll-dispatch-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_EXT_KEY_FILE'] = path.join(TMP, 'ext.key');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createApproval, setActionBudget } = await import('./governance.js');
const { approvalAttentionTick } = await import('./approval-attention.js');
const { dispatchOwnerPoll, unannouncedPendingApprovals } = await import('./owner-poll-dispatch.js');
const { recordNotice, noticeFor } = await import('./owner-inbox.js');

after(() => { rmSync(TMP, { recursive: true, force: true }); });

/** The window he set on a code.push approval: one hour, not one we chose. */
const WINDOW_MINUTES = 60;

function request(workspaceId: string) {
  setActionBudget(workspaceId, { maxAmountUsd: 500 }, 'test');
  return createApproval({
    workspaceId,
    actionSummary: 'Push a patch that needs owner approval',
    risk: 'high',
    toolId: 'code.push',
    toolDescription: 'Push to the repository',
    toolInput: { repo: 'momenmaaly/wora-agent-os', missionId: 'msn_1' },
    missionId: 'msn_1',
    expiresAt: new Date(Date.now() + WINDOW_MINUTES * 60_000).toISOString(),
  });
}

const delivered = (sent: { text: string; at: number }[], messageId = '77') => async (text: string) => {
  sent.push({ text, at: Date.now() });
  return { delivered: true, provider: 'telegram' as const, messageId, error: null, skipped: false };
};

test('a one-hour approval is announced inside the hour, with room left to answer', async () => {
  const ws = 'wora-poll-timing';
  const created = Date.now();
  const approval = request(ws);

  // The block's half: one dispatch, to the poll's workflow, on main.
  const calls: { url: string; body: string }[] = [];
  const dispatch = await dispatchOwnerPoll({
    workspaceId: ws,
    token: 'test-token',
    repository: 'momenmaaly/wora-agent-os',
    apiUrl: 'https://api.github.com',
    fetchImpl: (async (url: unknown, init: unknown) => {
      const request = init as { body?: string };
      calls.push({ url: String(url), body: String(request.body ?? '') });
      return { status: 204 } as Response;
    }) as typeof fetch,
  });
  assert.equal(dispatch.dispatched, true, 'the poll must be dispatched in the same run that creates the approval');
  assert.deepEqual(dispatch.approvals, [approval.id]);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /actions\/workflows\/wora-owner-inbox\.yml\/dispatches$/u);
  assert.deepEqual(JSON.parse(calls[0]!.body), { ref: 'main' });

  // The poll's half: the same function the poll runs, measured from creation.
  const sent: { text: string; at: number }[] = [];
  await approvalAttentionTick({ workspaceId: ws, notify: delivered(sent) });
  assert.equal(sent.length, 1, 'a pending approval gets one notice');
  assert.match(sent[0]!.text, /نشر تعديل على الكود/u);
  const elapsedMs = sent[0]!.at - created;
  // Printed so the measurement is in the run log, not only in an assertion that
  // passes silently: a number he can read beats a claim that it is fast.
  console.log(`MEASURED creation-to-notice ${String(elapsedMs)} ms inside a ${String(WINDOW_MINUTES)}-minute window`);
  assert.ok(elapsedMs < 60_000, `measured creation to notice: ${String(elapsedMs)} ms, which has to fit inside the ${String(WINDOW_MINUTES)}-minute window`);
  const roomLeftMs = Date.parse(String(approval.expiresAt)) - sent[0]!.at;
  assert.ok(roomLeftMs > 30 * 60_000, `the notice must leave him time to answer: ${String(Math.round(roomLeftMs / 60_000))} minutes left of ${String(WINDOW_MINUTES)}`);

  // His reply is matched through the message id of the notice he answered.
  recordNotice({ workspaceId: ws, messageId: '77', approvalIds: [approval.id] });
  assert.deepEqual(noticeFor(ws, '77')?.approvalIds, [approval.id]);

  // And a second poll does not send it again.
  const again: { text: string; at: number }[] = [];
  await approvalAttentionTick({ workspaceId: ws, notify: delivered(again) });
  assert.equal(again.length, 0, 'the notice is recorded, so a second poll sends nothing');
  assert.deepEqual(unannouncedPendingApprovals(ws), [], 'nothing is left waiting for a notice, so no poll is dispatched');
});

test('no dispatch is made when there is nothing waiting to be announced', async () => {
  const ws = 'wora-poll-idle';
  const calls: string[] = [];
  const dispatch = await dispatchOwnerPoll({
    workspaceId: ws,
    token: 'test-token',
    repository: 'momenmaaly/wora-agent-os',
    fetchImpl: (async (url: unknown) => { calls.push(String(url)); return { status: 204 } as Response; }) as typeof fetch,
  });
  assert.equal(dispatch.dispatched, false);
  assert.deepEqual(dispatch.approvals, []);
  assert.equal(calls.length, 0, 'an empty queue does not dispatch a poll');
});

test('an approval that already expired is not announced as pending, so the poll is not dispatched for it', async () => {
  const ws = 'wora-poll-expired';
  request(ws);
  // Retire it the way the poll does when the window has passed.
  await approvalAttentionTick({
    workspaceId: ws,
    now: new Date(Date.now() + (WINDOW_MINUTES + 5) * 60_000),
    notify: delivered([]),
  });
  assert.deepEqual(unannouncedPendingApprovals(ws), [], 'an expired approval is not a pending one');
});

test('a dispatch that is refused is reported, not thrown, and does not claim to have happened', async () => {
  const ws = 'wora-poll-refused';
  request(ws);
  const dispatch = await dispatchOwnerPoll({
    workspaceId: ws,
    token: 'test-token',
    repository: 'momenmaaly/wora-agent-os',
    fetchImpl: (async () => ({ status: 403 }) as Response) as typeof fetch,
  });
  assert.equal(dispatch.dispatched, false);
  assert.equal(dispatch.status, 403);
  assert.match(String(dispatch.error), /refused with HTTP 403/u);
});
