/**
 * WORA OS — the inbound line tests.
 *
 * What these carry is the part that cannot be walked back: a message from the
 * wrong chat must never become an instruction, a first run must not replay a
 * week of history as commands, a poison message must not stop the ones behind
 * it, and the bot token must never reach a log line. The decision tests read the
 * state back out of the store, because a return value can be right while the
 * store is wrong.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-owner-inbox-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_EXT_KEY_FILE'] = path.join(TMP, 'ext.key');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const {
  pollOwnerInbox, recordNotice, noticeFor, ownerInboxHealth, ownerSendEnabled, redact,
  readOffset, OWNER_CHAT_ID, NOT_A_REPLY_LINE,
} = await import('./owner-inbox.js');
const { createApproval } = await import('./governance.js');
const { getOsDb } = await import('./db.js');

const TOKEN = '123456789:AAF-not-a-real-token-value-here';
const ENV = {
  TELEGRAM_BOT_TOKEN: TOKEN,
  TELEGRAM_CHAT_ID: String(OWNER_CHAT_ID),
  WORA_TELEGRAM_API_BASE: 'http://local.test',
} as NodeJS.ProcessEnv;

interface Call { url: string; body: Record<string, unknown> | null }

function fakeFetch(updates: Array<Record<string, unknown>>, options: { failWith?: Error } = {}) {
  const calls: Call[] = [];
  const impl = (async (url: string, init?: { body?: string }) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) as Record<string, unknown> : null });
    if (options.failWith) throw options.failWith;
    if (url.includes('/getUpdates')) return jsonResponse({ ok: true, result: updates });
    if (url.includes('/sendMessage')) return jsonResponse({ ok: true, result: { message_id: 500 + calls.length } });
    return jsonResponse({ ok: false, description: 'unknown method' });
  }) as unknown as typeof fetch;
  const sends = () => calls.filter((call) => call.url.includes('/sendMessage'));
  return { impl, calls, sends };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

let counter = 0;

/** A parked mission with one live approval behind it, the shape the gate leaves. */
function seedParked(workspaceId: string): { missionId: string; approvalId: string } {
  const db = getOsDb();
  const n = (counter += 1);
  const now = new Date().toISOString();
  const missionId = `msn_inbox${n}`;
  const backlogId = `bkl_inbox${n}`;
  const taskId = `tsk_inbox${n}`;
  db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(missionId, workspaceId, 'push a patch', 'awaiting_approval', now, now);
  const masterId = `mmn_inbox${n}`;
  db.prepare('INSERT INTO os_master_missions (id, workspace_id, mission_key, title, objective, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(masterId, workspaceId, `inbox-${n}`, `Inbox ${n}`, 'push a patch', now, now);
  db.prepare('INSERT INTO os_master_mission_backlog (id, master_id, workspace_id, title, objective, status, mission_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(backlogId, masterId, workspaceId, 'Push a patch that needs owner approval', 'push', 'running', missionId, now, now);
  const approval = createApproval({
    workspaceId, missionId, taskId, toolId: 'code.push', risk: 'high', requestedBy: 'agent-x',
    actionSummary: '', toolInput: { repo: 'momenmaaly/wora-agent-os', missionId },
  });
  db.prepare('INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, detail, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(taskId, missionId, workspaceId, 0, 'push the patch', 'push', 'engineering', 'blocked', `awaiting_approval:${approval.id}`, now, now);
  return { missionId, approvalId: approval.id };
}

function approvalRow(id: string) {
  return getOsDb().prepare('SELECT status, decision_note, decided_by FROM os_approvals WHERE id = ?').get(id) as
    { status: string; decision_note: string; decided_by: string | null } | undefined;
}

function message(updateId: number, chatId: number, text: string, replyTo?: string, type = 'private') {
  return {
    update_id: updateId,
    message: {
      message_id: updateId + 100,
      chat: { id: chatId, type },
      from: { id: chatId },
      text,
      ...(replyTo ? { reply_to_message: { message_id: Number(replyTo) } } : {}),
    },
  };
}

test('a first run starts at the head and replays nothing', async () => {
  const ws = 'wora-inbox-first';
  const { impl, calls, sends } = fakeFetch([{ update_id: 900 }]);
  const result = await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  assert.equal(result.firstRun, true);
  assert.equal(result.ok, true);
  assert.equal(result.fetched, 0);
  assert.equal(result.handled.length, 0);
  assert.equal(readOffset(ws), 901);
  const probe = calls.find((call) => call.url.includes('/getUpdates'));
  assert.equal(probe?.body?.['offset'], -1);
  assert.equal(sends().length, 0, 'a first run must not send anything');
});

test('a message from another chat is dropped, recorded, and never parsed', async () => {
  const ws = 'wora-inbox-stranger';
  const { approvalId } = seedParked(ws);
  const { impl, sends } = fakeFetch([message(10, 999999, '1 تمام')]);
  const result = await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl, ownerChatId: OWNER_CHAT_ID });
  // The first call in this store has no offset yet, so it probes; the second run
  // is the one that reads the message.
  const second = result.firstRun
    ? await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl, ownerChatId: OWNER_CHAT_ID })
    : result;
  assert.equal(second.handled[0]?.kind, 'dropped');
  assert.match(second.handled[0]?.reason ?? '', /not the owner's private chat/u);
  assert.equal(approvalRow(approvalId)?.status, 'pending', 'a stranger must not decide an approval');
  assert.equal(sends().length, 0);
});

test('a reply to a held notice approves the approval and the mission runs again', async () => {
  const ws = 'wora-inbox-approve';
  const { missionId, approvalId } = seedParked(ws);
  recordNotice({ workspaceId: ws, messageId: '700', approvalIds: [approvalId] });
  const { impl } = fakeFetch([message(11, OWNER_CHAT_ID, '1 تمام', '700')]);
  await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl, ownerChatId: OWNER_CHAT_ID }); // first run, sets offset
  const result = await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl, ownerChatId: OWNER_CHAT_ID });
  assert.equal(result.handled[0]?.kind, 'decision');
  assert.equal(result.handled[0]?.decisions[0]?.applied, true);
  assert.equal(result.handled[0]?.decisions[0]?.outcome, 'resumed');
  assert.equal(approvalRow(approvalId)?.status, 'approved');
  assert.equal(approvalRow(approvalId)?.decided_by, 'owner:telegram');
  const mission = getOsDb().prepare('SELECT status FROM os_missions WHERE id = ?').get(missionId) as { status: string };
  assert.equal(mission.status, 'running', 'the reconcile has to have moved the mission, not just the row');
});

test('the offset moves only after the work for that update is committed', async () => {
  const ws = 'wora-inbox-offset';
  const { approvalId } = seedParked(ws);
  recordNotice({ workspaceId: ws, messageId: '701', approvalIds: [approvalId] });
  const { impl } = fakeFetch([message(20, OWNER_CHAT_ID, '1 ok', '701')]);
  await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  const result = await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  assert.equal(result.handled.length, 1);
  assert.equal(readOffset(ws), 21);
  assert.equal(approvalRow(approvalId)?.status, 'approved');
});

test('a message that is not a reply decides nothing and gets one line', async () => {
  const ws = 'wora-inbox-plain';
  const { approvalId } = seedParked(ws);
  const { impl, sends } = fakeFetch([message(30, OWNER_CHAT_ID, '1 ok')]);
  await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  const result = await pollOwnerInbox({ workspaceId: ws, fetchImpl: impl, env: { ...ENV, WORA_TELEGRAM_SEND: '1' } });
  assert.equal(result.handled[0]?.kind, 'not-a-reply');
  assert.equal(approvalRow(approvalId)?.status, 'pending', 'a bare number is not a decision without a notice to attach it to');
  assert.equal(sends().length, 1);
  assert.equal(sends()[0]?.body?.['text'], NOT_A_REPLY_LINE);
  assert.match(NOT_A_REPLY_LINE, /تمام أو لا/u);
  assert.match(NOT_A_REPLY_LINE, /لسه مش باخد طلبات/u, 'the line must not invite requests, and must not say the door is closed for good');
});

test('with the send flag off, a decision is still recorded and nothing is sent', async () => {
  const ws = 'wora-inbox-flag-off';
  const { approvalId } = seedParked(ws);
  recordNotice({ workspaceId: ws, messageId: '702', approvalIds: [approvalId] });
  const { impl, sends } = fakeFetch([message(40, OWNER_CHAT_ID, '1 تمام', '702')]);
  await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  const result = await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  assert.equal(approvalRow(approvalId)?.status, 'approved');
  assert.equal(sends().length, 0, 'the flag defaults off and the poller must not message him');
  assert.match(result.sendSkipped ?? '', /send flag is off/u);
  assert.equal(ownerSendEnabled({}), false);
  assert.equal(ownerSendEnabled({ WORA_TELEGRAM_SEND: '0' }), false);
  assert.equal(ownerSendEnabled({ WORA_TELEGRAM_SEND: '1' }), true);
});

test('the confirmation says whether the work resumed, not only that a row changed', async () => {
  const ws = 'wora-inbox-confirm';
  const { approvalId } = seedParked(ws);
  recordNotice({ workspaceId: ws, messageId: '703', approvalIds: [approvalId] });
  const { impl, sends } = fakeFetch([message(50, OWNER_CHAT_ID, '1 تمام', '703')]);
  await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  await pollOwnerInbox({ workspaceId: ws, fetchImpl: impl, env: { ...ENV, WORA_TELEGRAM_SEND: '1' } });
  assert.equal(sends().length, 1);
  assert.match(String(sends()[0]?.body?.['text'] ?? ''), /رجع يشتغل/u);
});

test('a poison message is recorded and stepped over, and the next one is still handled', async () => {
  const ws = 'wora-inbox-poison';
  const { approvalId } = seedParked(ws);
  // A notice row we cannot read stands in for whatever a corrupt store or a
  // handler bug will do in production. It must not stop the queue behind it.
  getOsDb().prepare('INSERT INTO os_notice_messages (message_id, workspace_id, approval_ids, sent_at) VALUES (?, ?, ?, ?)')
    .run('800', ws, 'not json', new Date().toISOString());
  recordNotice({ workspaceId: ws, messageId: '801', approvalIds: [approvalId] });
  const { impl } = fakeFetch([
    message(60, OWNER_CHAT_ID, '1 تمام', '800'),
    message(61, OWNER_CHAT_ID, '1 تمام', '801'),
  ]);
  await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  const result = await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  assert.deepEqual(result.deadLettered, [60]);
  const dead = getOsDb().prepare('SELECT reason FROM os_inbox_dead_letters WHERE workspace_id = ? AND update_id = 60').get(ws) as { reason: string } | undefined;
  assert.match(dead?.reason ?? '', /not readable/u);
  assert.equal(result.handled.length, 1, 'the update behind the poison one still runs');
  assert.equal(approvalRow(approvalId)?.status, 'approved');
  assert.equal(readOffset(ws), 62, 'the offset moved past both, one of them as a recorded failure');
});

test('a failed call never puts the token in the error', async () => {
  const ws = 'wora-inbox-token';
  const leaked = new Error(`request to http://local.test/bot${TOKEN}/getUpdates failed`);
  const { impl } = fakeFetch([], { failWith: leaked });
  await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl }); // first run probes and fails
  const result = await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  assert.equal(result.ok, false);
  const text = String(result.error ?? '');
  assert.ok(!text.includes(TOKEN), 'the token must never appear in an error');
  assert.doesNotMatch(text, /bot\d{6,12}:/u);
  assert.match(text, /telegram getUpdates failed: Error/u);
  const health = ownerInboxHealth({ workspaceId: ws });
  assert.ok(!String(health.lastError ?? '').includes(TOKEN));
  assert.equal(redact(`token ${TOKEN} here`, ENV).includes(TOKEN), false);
});

test('the heartbeat separates never-run from ran-and-failed', async () => {
  const never = 'wora-inbox-health-never';
  const before = ownerInboxHealth({ workspaceId: never });
  assert.equal(before.lastPollAt, null);
  assert.equal(before.stale, true);

  const ws = 'wora-inbox-health';
  const { impl } = fakeFetch([]);
  await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  const after = ownerInboxHealth({ workspaceId: ws });
  assert.ok(after.lastPollAt);
  assert.equal(after.stale, false);
  assert.equal(after.lastError, null);

  const old = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
  getOsDb().prepare('UPDATE os_settings SET value = ? WHERE workspace_id = ? AND key = ?')
    .run(JSON.stringify({ at: old, offset: 5, updates: 0, handled: 0, sent: 0, error: null }), ws, 'approval.telegram.heartbeat');
  const stale = ownerInboxHealth({ workspaceId: ws });
  assert.equal(stale.stale, true);
  assert.ok((stale.minutesSince ?? 0) >= 170);
});

test('the notice mapping survives a round trip, and an unknown message resolves to nothing', async () => {
  const ws = 'wora-inbox-mapping';
  recordNotice({ workspaceId: ws, messageId: '900', approvalIds: ['apr_a', 'apr_b'] });
  assert.deepEqual(noticeFor(ws, '900')?.approvalIds, ['apr_a', 'apr_b']);
  assert.equal(noticeFor(ws, '901'), null);
});

/*
 * "ماشي" is in the yes set, and in his dialect it is approval most of the time
 * and a shrug the rest. The thing that keeps a shrug from approving a deploy is
 * that a word only counts as a reply to a notice we sent: with no notice quoted
 * there is no request to attach it to, so it is read as text, answered once and
 * acted on never. This test is that property, not the wording.
 */
test('a bare "ماشي" that is not a reply to a notice approves nothing', async () => {
  const ws = 'wora-inbox-shrug';
  const { approvalId } = seedParked(ws);
  const { impl } = fakeFetch([message(70, OWNER_CHAT_ID, 'ماشي')]);
  await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  const result = await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  assert.equal(result.handled[0]?.kind, 'not-a-reply');
  assert.equal(result.handled[0]?.decisions.length, 0, 'a word with no notice quoted decides nothing');
  assert.equal(approvalRow(approvalId)?.status, 'pending');
});

test('the same word does decide when it answers a notice that quotes the request', async () => {
  const ws = 'wora-inbox-shrug-reply';
  const { approvalId } = seedParked(ws);
  recordNotice({ workspaceId: ws, messageId: '950', approvalIds: [approvalId] });
  const { impl } = fakeFetch([message(71, OWNER_CHAT_ID, 'ماشي', '950')]);
  await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  const result = await pollOwnerInbox({ workspaceId: ws, env: ENV, fetchImpl: impl });
  assert.equal(result.handled[0]?.kind, 'decision');
  assert.equal(approvalRow(approvalId)?.status, 'approved');
});
