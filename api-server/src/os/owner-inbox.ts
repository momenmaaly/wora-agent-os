/**
 * WORA OS — the owner's inbound line.
 *
 * The gate asks him a question and the reconcile acts on the answer, but until
 * this module existed nothing read his reply: the notice would have been a
 * message he could answer into a void. This is the reading half of the loop, and
 * it is deliberately the smallest half that can work.
 *
 * One poll, one exit. `pollOwnerInbox` starts, asks Telegram for updates newer
 * than the offset it holds, handles what is there, writes the offset, and
 * returns. There is no loop, no sleep and no long-running process: a scheduled
 * job restores the store, runs one poll and checkpoints. That is why it is safe
 * to start twice — the second start finds the offset already moved.
 *
 * Four rules this file exists to keep:
 *
 *   * The offset lives in the store beside the approval marker and moves only
 *     after the work for that update is committed. A crash mid-batch leaves the
 *     offset where it was, so the updates come back and the handlers run again;
 *     they are idempotent, because a decision is written against a row that must
 *     still be pending.
 *   * A first run with no offset starts at the current head and replays nothing.
 *     `getUpdates` with no offset returns everything Telegram still holds, which
 *     includes his `/start` from days ago; processing that as a fresh instruction
 *     is how a restart becomes a burst of stale commands.
 *   * The sender check is one chat id in a private chat, and nothing else ever.
 *     A message from anywhere else is dropped, recorded with the reason, and
 *     never parsed.
 *   * Nothing in this cut sends a general command path. A reply to a notice we
 *     hold decides approvals; anything else gets one line saying what is
 *     accepted and changes nothing.
 *
 * The send side is behind `WORA_TELEGRAM_SEND=1`, which defaults off. The poller
 * is safe to schedule with the flag off: it reads, decides and records, and every
 * outbound line comes back as skipped with the reason. Turning it on is one
 * variable, deliberately set.
 */
import { getOsDb, audit, nowIso } from './db.js';
import { decideApproval } from './governance.js';
import { reconcileApprovals, type ReconcileOutcome } from './approval-reconcile.js';
import { parseApprovalReply, acceptanceLine, DECISION_WORDS, type NoticeMapping, type ReplyIntent } from './approval-reply.js';
import { classifyOwnerMessage, enqueueOwnerRequest, requestEchoLine, GREETING_LINE } from './owner-request.js';
import { notificationStatus, sendOwnerMessage, ownerSendEnabled, SEND_FLAG, type NotifyResult } from './notify.js';

/** The owner's private chat with the bot, and the only sender that is ever read. */
export const OWNER_CHAT_ID = 1439076741;

/** Where the update offset and the heartbeat live: beside `approval.attention`. */
const OFFSET_KEY = 'approval.telegram.offset';
const HEARTBEAT_KEY = 'approval.telegram.heartbeat';

/** One poll handles at most this many updates and finishes well inside a minute. */
const MAX_UPDATES = 20;
const POLL_BUDGET_MS = 45_000;

/** A poller quiet for longer than this is reported, not assumed healthy. */
export const STALE_AFTER_MS = 45 * 60_000;

const DEFAULT_API_BASE = 'https://api.telegram.org';

/**
 * The send flag lives in the transport, not here: one switch in front of every
 * outbound message is the only version of it that stays true when a caller is
 * added. Re-exported so a reader of this module does not have to know that.
 */
export { ownerSendEnabled };

/**
 * The bot token is in the request URL, so an error message that carries the URL
 * carries the token. Nothing leaves this module without passing through here.
 */
export function redact(value: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = value;
  const token = (env['TELEGRAM_BOT_TOKEN'] ?? '').trim();
  if (token) out = out.split(token).join('<redacted>');
  out = out.replace(/\bbot\d{6,12}:[A-Za-z0-9_-]+/gu, 'bot<redacted>');
  out = out.replace(/\b\d{6,12}:[A-Za-z0-9_-]{20,}\b/gu, '<redacted-token>');
  return out;
}

/** Idempotent: the poller and the notice path both need these tables to exist. */
export function ensureOwnerInboxSchema(): void {
  const db = getOsDb();
  db.exec(`
CREATE TABLE IF NOT EXISTS os_notice_messages (
  message_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  approval_ids TEXT NOT NULL,
  sent_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS os_inbox_dead_letters (
  update_id INTEGER NOT NULL,
  workspace_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (update_id, workspace_id)
);
`);
}

/* ------------------------------------------------------------------ state */

function readSetting(workspaceId: string, key: string): string | null {
  const row = getOsDb().prepare('SELECT value FROM os_settings WHERE workspace_id = ? AND key = ?')
    .get(workspaceId, key) as { value?: string } | undefined;
  return row?.value ?? null;
}

function writeSetting(workspaceId: string, key: string, value: string): void {
  getOsDb().prepare('INSERT INTO os_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(workspaceId, key, value, nowIso());
}

export function readOffset(workspaceId: string): number | null {
  const raw = readSetting(workspaceId, OFFSET_KEY);
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function writeOffset(workspaceId: string, offset: number): void {
  writeSetting(workspaceId, OFFSET_KEY, String(offset));
}

export interface InboxHealth {
  /** When the last poll ran, successful or not. Null when the poller has never run. */
  lastPollAt: string | null;
  minutesSince: number | null;
  stale: boolean;
  deadLetters: number;
  lastError: string | null;
}

/**
 * What a reader of the store can say about the poller without trusting it to
 * report on itself. A poller that never ran, and one that ran and failed, are
 * different sentences, and both are different from one that is fine.
 */
export function ownerInboxHealth(input: { workspaceId: string; now?: Date }): InboxHealth {
  const now = input.now ?? new Date();
  let heartbeat: { at?: string; error?: string | null } | null = null;
  try {
    const raw = readSetting(input.workspaceId, HEARTBEAT_KEY);
    heartbeat = raw ? JSON.parse(raw) as { at?: string; error?: string | null } : null;
  } catch { heartbeat = null; }
  let deadLetters = 0;
  try {
    deadLetters = Number((getOsDb().prepare('SELECT count(*) AS n FROM os_inbox_dead_letters WHERE workspace_id = ?')
      .get(input.workspaceId) as { n?: number } | undefined)?.n ?? 0);
  } catch { deadLetters = 0; }
  const at = heartbeat?.at ?? null;
  const parsed = at ? Date.parse(at) : Number.NaN;
  const minutesSince = Number.isFinite(parsed) ? Math.round((now.getTime() - parsed) / 60_000) : null;
  return {
    lastPollAt: at,
    minutesSince,
    stale: !Number.isFinite(parsed) || now.getTime() - parsed > STALE_AFTER_MS,
    deadLetters,
    lastError: heartbeat?.error ?? null,
  };
}

function writeHeartbeat(workspaceId: string, value: { at: string; offset: number | null; updates: number; handled: number; sent: number; error: string | null }): void {
  writeSetting(workspaceId, HEARTBEAT_KEY, JSON.stringify(value));
}

function recordDeadLetter(workspaceId: string, updateId: number, reason: string): void {
  getOsDb().prepare('INSERT INTO os_inbox_dead_letters (update_id, workspace_id, reason, recorded_at) VALUES (?, ?, ?, ?) ON CONFLICT(update_id, workspace_id) DO UPDATE SET reason = excluded.reason, recorded_at = excluded.recorded_at')
    .run(updateId, workspaceId, reason.slice(0, 400), nowIso());
}

/* ------------------------------------------------------- notice -> reply */

/**
 * Remember which approvals a sent notice numbered, so his reply can be matched
 * through the message it answers rather than through whatever is pending when it
 * arrives. A number without this is a number that can land on yesterday's row.
 */
export function recordNotice(input: { workspaceId: string; messageId: string; approvalIds: string[]; sentAt?: string }): void {
  ensureOwnerInboxSchema();
  if (!input.messageId) return;
  getOsDb().prepare('INSERT INTO os_notice_messages (message_id, workspace_id, approval_ids, sent_at) VALUES (?, ?, ?, ?) ON CONFLICT(message_id) DO UPDATE SET approval_ids = excluded.approval_ids')
    .run(String(input.messageId), input.workspaceId, JSON.stringify(input.approvalIds), input.sentAt ?? nowIso());
}

export function noticeFor(workspaceId: string, messageId: string): NoticeMapping | null {
  ensureOwnerInboxSchema();
  const row = getOsDb().prepare('SELECT approval_ids FROM os_notice_messages WHERE message_id = ? AND workspace_id = ?')
    .get(String(messageId), workspaceId) as { approval_ids?: string } | undefined;
  if (!row?.approval_ids) return null;
  let ids: unknown;
  try {
    ids = JSON.parse(row.approval_ids);
  } catch {
    // A row we cannot read is a real failure of the store, not a reply we can
    // ignore: throw so the update is dead-lettered with its reason.
    throw new Error(`the notice mapping for message ${messageId} is not readable`);
  }
  if (!Array.isArray(ids)) throw new Error(`the notice mapping for message ${messageId} is not a list`);
  return { messageId: String(messageId), approvalIds: ids.map((id) => String(id)).filter(Boolean) };
}

/* ------------------------------------------------------------- telegram */

interface TelegramCall { ok: boolean; result?: unknown; error?: string; status: number }

/**
 * One call to the bot API. A failure is classified, never quoted: a fetch error's
 * own message can carry the request URL, and the URL carries the token.
 */
async function callTelegram(method: string, params: Record<string, unknown>, options: {
  env: NodeJS.ProcessEnv; fetchImpl: typeof fetch;
}): Promise<TelegramCall> {
  const base = (options.env['WORA_TELEGRAM_API_BASE']?.trim().replace(/\/$/u, '') || DEFAULT_API_BASE);
  const token = (options.env['TELEGRAM_BOT_TOKEN'] ?? '').trim();
  try {
    const response = await options.fetchImpl(`${base}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await response.json().catch(() => ({})) as { ok?: boolean; result?: unknown; description?: string };
    if (!response.ok || data.ok !== true) {
      const detail = redact(String(data.description ?? 'no description').slice(0, 200), options.env);
      return { ok: false, error: `telegram ${method} HTTP ${response.status}: ${detail}`, status: response.status };
    }
    return { ok: true, result: data.result, status: response.status };
  } catch (error) {
    // Only the error's name and code: the message may contain the tokenised URL.
    const name = error instanceof Error ? error.name : 'Error';
    const code = (error as { code?: string } | null)?.code;
    return { ok: false, error: redact(`telegram ${method} failed: ${name}${code ? ` (${code})` : ''}`, options.env), status: 0 };
  }
}

/* ---------------------------------------------------------- the handling */

export type InboxKind = 'decision' | 'request' | 'refused' | 'not-a-reply' | 'dropped' | 'ignored';

export interface InboxDecision {
  index: number;
  approvalId: string;
  decision: 'approved' | 'denied';
  applied: boolean;
  reason: string | null;
  outcome: ReconcileOutcome | 'unknown';
}

export interface InboxOutcome {
  updateId: number;
  kind: InboxKind;
  /** Our own words about what happened. Never his message text. */
  reason: string | null;
  decisions: InboxDecision[];
  replied: boolean;
}

export interface PollResult {
  ok: boolean;
  firstRun: boolean;
  offsetBefore: number | null;
  offsetAfter: number | null;
  fetched: number;
  handled: InboxOutcome[];
  deadLettered: number[];
  sent: number;
  sendSkipped: string | null;
  error: string | null;
  elapsedMs: number;
}

/** What the confirmation says after a decision: whether the work moved, not just that it was written. */
export function decisionConfirmation(decisions: InboxDecision[]): string {
  const lines = decisions.map((item) => {
    if (!item.applied) {
      if (item.reason === 'already decided') return `${item.index} كان محسوم قبل كده، ما غيرتش حاجة.`;
      if (item.reason === 'expired') return `${item.index} فات وقتها ومش هينفع تتحسم.`;
      return `${item.index} ما قدرتش أسجله.`;
    }
    if (item.decision === 'denied') {
      return item.outcome === 'blocked' ? `${item.index} لا. اتقفلت ومش هتتنفذ.` : `${item.index} لا. اتسجل.`;
    }
    return item.outcome === 'resumed'
      ? `${item.index} تمام. الشغل رجع يشتغل.`
      : `${item.index} تمام. اتسجل، بس الشغل لسه واقف، هتشوفه في الديجست.`;
  });
  return lines.join('\n');
}

/**
 * What a message that is not a reply to a notice gets. One line, it does not
 * invite requests, and the words it names are the parser's own: the same
 * generation the notice's instruction line uses, so the two cannot disagree.
 */
export const NOT_A_REPLY_LINE = `لسه مش باخد طلبات من هنا. للرد على موافقة: ${DECISION_WORDS.approved} أو ${DECISION_WORDS.denied}.`;

function refusalLine(intent: ReplyIntent): string | null {
  switch (intent.kind) {
    case 'ambiguous': return 'مش فاهم. ارد على رسالة الموافقة برقم الطلب وبعده تمام أو لا، مثال: 1 تمام.';
    case 'stale': return 'الرسالة دي مش رد على إشعار عندي، فمش عارف أردها على أي طلب.';
    case 'unrecognised': return 'مقريتش قرار في الرسالة. ارد برقم الطلب وبعده تمام أو لا، مثال: 1 تمام.';
    default: return null;
  }
}

/** Apply one decision to the store. Idempotent: a row that is no longer pending is a no-op with a reason. */
function applyDecision(workspaceId: string, approvalId: string, decision: 'approved' | 'denied'): { applied: boolean; reason: string | null } {
  try {
    decideApproval(workspaceId, approvalId, decision, 'answered on telegram', 'owner:telegram');
    return { applied: true, reason: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/already decided/u.test(message)) return { applied: false, reason: 'already decided' };
    if (/expired/u.test(message)) return { applied: false, reason: 'expired' };
    return { applied: false, reason: redact(message) };
  }
}

interface HandleContext {
  workspaceId: string;
  env: NodeJS.ProcessEnv;
  fetchImpl: typeof fetch;
  ownerChatId: number;
}

async function handleUpdate(update: Record<string, unknown>, context: HandleContext): Promise<InboxOutcome> {
  const updateId = Number(update['update_id']);
  const message = update['message'] as Record<string, unknown> | undefined;
  if (!message) return { updateId, kind: 'ignored', reason: 'not a message update', decisions: [], replied: false };

  const chat = (message['chat'] ?? {}) as { id?: number | string; type?: string };
  const chatId = Number(chat.id);
  const chatType = String(chat.type ?? 'unknown');
  // The sender check, before anything reads the body: one chat id, private chat.
  if (chatId !== context.ownerChatId || chatType !== 'private') {
    return { updateId, kind: 'dropped', reason: `not the owner's private chat: chat ${Number.isFinite(chatId) ? chatId : 'unknown'}, type ${chatType}`, decisions: [], replied: false };
  }

  const text = typeof message['text'] === 'string' ? message['text'] : '';
  const replyTo = (message['reply_to_message'] ?? null) as { message_id?: number | string } | null;
  const mapping = replyTo?.message_id === undefined ? null : noticeFor(context.workspaceId, String(replyTo.message_id));

  // Not a reply to a notice we hold. Two cases, and only one of them does work:
  // a reply to something that is not one of our notices is never a request, because
  // he may be quoting; a message on its own that reads as a request becomes a queue
  // item, through the same backlog the drain already executes. A greeting or a
  // question about the system is answered and queues nothing.
  if (!mapping) {
    if (replyTo) {
      const notification = await sendOwnerNotice(NOT_A_REPLY_LINE, context);
      return { updateId, kind: 'not-a-reply', reason: 'reply to a message that is not a notice I hold', decisions: [], replied: notification.delivered };
    }
    const request = classifyOwnerMessage(text);
    if (request.kind !== 'request') {
      // A decision word with no notice quoted is answered with the line that says
      // how to answer one; a greeting or a question about the system gets a line
      // and nothing is queued.
      const line = request.kind === 'decision-like' ? NOT_A_REPLY_LINE : GREETING_LINE;
      const notification = await sendOwnerNotice(line, context);
      return { updateId, kind: 'not-a-reply', reason: `not a request: ${request.kind}`, decisions: [], replied: notification.delivered };
    }
    const enqueued = enqueueOwnerRequest({ workspaceId: context.workspaceId, text, actor: 'owner:telegram' });
    const notification = await sendOwnerNotice(requestEchoLine(request, enqueued.queued, enqueued.reason), context);
    return {
      updateId,
      kind: enqueued.queued ? 'request' : 'refused',
      reason: enqueued.queued ? `queued ${enqueued.backlogId ?? 'unknown'}` : enqueued.reason,
      decisions: [],
      replied: notification.delivered,
    };
  }

  const intents = parseApprovalReply({ text, mapping });
  const decisions: InboxDecision[] = [];
  const lines: string[] = [];
  for (const intent of intents) {
    if (intent.kind !== 'decision') {
      const line = refusalLine(intent);
      if (line) lines.push(line);
      continue;
    }
    const applied = applyDecision(context.workspaceId, intent.approvalId, intent.decision);
    decisions.push({ index: intent.index, approvalId: intent.approvalId, decision: intent.decision, applied: applied.applied, reason: applied.reason, outcome: 'unknown' });
  }

  if (decisions.length) {
    // The decision is written; now move the system on it, so the confirmation can
    // say whether the work actually resumed rather than only that a row changed.
    const reconciled = reconcileApprovals({ workspaceId: context.workspaceId, actor: 'owner:telegram' });
    const byApproval = new Map(reconciled.filter((item) => item.approvalId).map((item) => [String(item.approvalId), item.outcome]));
    for (const item of decisions) item.outcome = byApproval.get(item.approvalId) ?? 'unknown';
    lines.unshift(decisionConfirmation(decisions));
  }

  const body = lines.filter(Boolean).join('\n');
  const notification = body ? await sendOwnerNotice(body, context) : { delivered: false } as NotifyResult;
  return { updateId, kind: decisions.length ? 'decision' : 'refused', reason: intents.filter((intent) => intent.kind !== 'decision').map((intent) => intent.reason ?? intent.kind).join('; ') || null, decisions, replied: notification.delivered };
}

async function sendOwnerNotice(text: string, context: HandleContext): Promise<NotifyResult> {
  // The flag is enforced in the transport, for this caller and every other one.
  return sendOwnerMessage(text, { env: context.env, fetchImpl: context.fetchImpl, caller: 'owner-inbox' });
}

/* -------------------------------------------------------------- one poll */

/**
 * One poll. Reads, handles, writes the offset, returns. Nothing here loops.
 *
 * The offset is written per update, after that update's work is committed: a
 * crash leaves the offset at the last committed update, the update comes back,
 * and the handlers are idempotent. An update whose handling throws is recorded
 * as a dead letter and only then stepped over, because a poison message that is
 * never stepped over stops every later message forever, and one that is stepped
 * over silently is a message that vanished.
 */
export async function pollOwnerInbox(input: {
  workspaceId: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
  ownerChatId?: number;
  budgetMs?: number;
}): Promise<PollResult> {
  const startedAt = Date.now();
  const env = input.env ?? process.env;
  const fetchImpl = input.fetchImpl ?? fetch;
  const now = input.now ?? new Date();
  const budgetMs = input.budgetMs ?? POLL_BUDGET_MS;
  ensureOwnerInboxSchema();

  const result: PollResult = {
    ok: false, firstRun: false, offsetBefore: null, offsetAfter: null,
    fetched: 0, handled: [], deadLettered: [], sent: 0, sendSkipped: null, error: null, elapsedMs: 0,
  };
  const status = notificationStatus(env);
  if (!status.configured) {
    result.error = `not configured: ${status.missing.join(', ')}`;
    result.sendSkipped = result.error;
    writeHeartbeat(input.workspaceId, { at: now.toISOString(), offset: readOffset(input.workspaceId), updates: 0, handled: 0, sent: 0, error: result.error });
    result.elapsedMs = Date.now() - startedAt;
    return result;
  }

  const context: HandleContext = { workspaceId: input.workspaceId, env, fetchImpl, ownerChatId: input.ownerChatId ?? OWNER_CHAT_ID };
  const offsetBefore = readOffset(input.workspaceId);
  result.offsetBefore = offsetBefore;

  if (offsetBefore === null) {
    // First run: ask for the newest update only, so nothing older is fetched, and
    // store the offset past it. The backlog is not replayed as new instructions.
    const probe = await callTelegram('getUpdates', { offset: -1, limit: 1, timeout: 0, allowed_updates: ['message'] }, { env, fetchImpl });
    if (!probe.ok) {
      result.error = probe.error ?? 'the first poll could not read the head';
      writeHeartbeat(input.workspaceId, { at: now.toISOString(), offset: null, updates: 0, handled: 0, sent: 0, error: result.error });
      result.elapsedMs = Date.now() - startedAt;
      return result;
    }
    const updates = Array.isArray(probe.result) ? probe.result as Array<Record<string, unknown>> : [];
    const lastId = updates.length ? Number(updates[updates.length - 1]!['update_id']) : -1;
    const start = Number.isFinite(lastId) ? lastId + 1 : 0;
    writeOffset(input.workspaceId, start);
    result.firstRun = true;
    result.ok = true;
    result.offsetAfter = start;
    writeHeartbeat(input.workspaceId, { at: now.toISOString(), offset: start, updates: 0, handled: 0, sent: 0, error: null });
    result.elapsedMs = Date.now() - startedAt;
    return result;
  }

  const fetched = await callTelegram('getUpdates', { offset: offsetBefore, limit: MAX_UPDATES, timeout: 0, allowed_updates: ['message'] }, { env, fetchImpl });
  if (!fetched.ok) {
    result.error = fetched.error ?? 'the poll failed';
    writeHeartbeat(input.workspaceId, { at: now.toISOString(), offset: offsetBefore, updates: 0, handled: 0, sent: 0, error: result.error });
    result.elapsedMs = Date.now() - startedAt;
    return result;
  }

  const updates = Array.isArray(fetched.result) ? fetched.result as Array<Record<string, unknown>> : [];
  result.fetched = updates.length;
  let offset = offsetBefore;
  for (const update of updates) {
    if (Date.now() - startedAt > budgetMs) {
      // Out of time: stop where the committed offset is, so the rest come back.
      result.error = `poll budget of ${budgetMs}ms ran out with ${updates.length - result.handled.length} updates left; the offset did not move past them`;
      break;
    }
    const updateId = Number(update['update_id']);
    try {
      const outcome = await handleUpdate(update, context);
      result.handled.push(outcome);
      if (outcome.replied) result.sent += 1;
    } catch (error) {
      // A poison message: recorded first, stepped over second, never silently.
      const reason = redact(error instanceof Error ? error.message : String(error), env);
      recordDeadLetter(input.workspaceId, Number.isFinite(updateId) ? updateId : -1, reason);
      result.deadLettered.push(Number.isFinite(updateId) ? updateId : -1);
    }
    if (Number.isFinite(updateId)) {
      offset = updateId + 1;
      writeOffset(input.workspaceId, offset);
    }
  }

  result.offsetAfter = offset;
  result.ok = result.error === null;
  if (!ownerSendEnabled(env)) result.sendSkipped = `send flag is off (${SEND_FLAG}=1 turns it on)`;
  writeHeartbeat(input.workspaceId, { at: now.toISOString(), offset, updates: updates.length, handled: result.handled.length, sent: result.sent, error: result.error });
  result.elapsedMs = Date.now() - startedAt;
  return result;
}

/**
 * Record a notice this run sent, so a reply to it resolves. Called by the notice
 * path when a send is delivered; exported here because the mapping and the reader
 * are one contract and must not drift apart.
 */
export function noteDeliveredNotice(input: { workspaceId: string; notification: NotifyResult; approvalIds: string[] }): void {
  if (!input.notification.delivered || !input.notification.messageId) return;
  recordNotice({ workspaceId: input.workspaceId, messageId: input.notification.messageId, approvalIds: input.approvalIds });
  audit(getOsDb(), {
    workspaceId: input.workspaceId,
    actor: 'system:owner-inbox',
    action: 'approval.notice_sent',
    subject: input.notification.messageId,
    detail: { approvals: input.approvalIds, bytes: null },
  });
}

export { acceptanceLine };
