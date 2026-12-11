/**
 * WORA OS — approvals nobody answers.
 *
 * A high-risk action is the one place the system stops on purpose and waits for
 * the owner. Two things were missing around that wait, and both are quiet:
 *
 *   1. Nothing retired the row. `expires_at` was enforced when a decision
 *      arrived, but the row stayed 'pending' forever after it passed, so the
 *      queue showed work that could never be decided and the mission behind it
 *      never moved.
 *   2. Nothing told the owner. In a process that is supposed to run for a week
 *      unattended, a pending approval that nobody hears about is the same as a
 *      denial, except the mission stays blocked instead of failing.
 *
 * This module adds both: a sweep that retires expired approvals, and one
 * notification per new pending approval through os/notify.ts. It is safe to run
 * on every worker cycle — a delivered notice is never repeated, and a failed one
 * waits for a cooldown instead of retrying every fifteen seconds.
 */
import { getOsDb, audit, nowIso } from './db.js';
import { notificationStatus, sendOwnerMessage, CHECK_INTERVAL_MINUTES, type NotifyResult } from './notify.js';
import { DECISION_WORDS, instructionLine } from './approval-reply.js';

/** Where the last notification attempt is recorded, per workspace. */
const ATTENTION_KEY = 'approval.attention';
/** A failed or skipped notification is not retried more often than this. */
const RETRY_COOLDOWN_MS = 30 * 60_000;
/** How many approvals a single message lists before it summarises the rest. */
const MAX_LISTED = 5;

export interface ExpiredApproval {
  id: string;
  actionSummary: string;
  target: string;
  amountUsd: number | null;
  toolId: string;
  actionClass: string;
  missionId: string | null;
  /** Who retired it: the sweep, or a schema change that had to expire pending rows. */
  decidedBy: string | null;
}

export interface PendingApproval {
  id: string;
  actionSummary: string;
  target: string;
  amountUsd: number | null;
  expiresAt: string | null;
  minutesLeft: number | null;
  /** The tool the approval is for, and its class: class C is the one that spends or pushes. */
  toolId: string;
  actionClass: string;
}

interface AttentionState {
  /** Approval ids already announced to the owner. */
  ids: string[];
  /** When the last attempt was made, successful or not. */
  attemptedAt: string | null;
}

function readState(workspaceId: string): AttentionState {
  const row = getOsDb().prepare('SELECT value FROM os_settings WHERE workspace_id = ? AND key = ?').get(workspaceId, ATTENTION_KEY) as { value?: string } | undefined;
  if (!row?.value) return { ids: [], attemptedAt: null };
  try {
    const parsed = JSON.parse(row.value) as { ids?: unknown; attemptedAt?: unknown };
    return {
      ids: Array.isArray(parsed.ids) ? parsed.ids.map((id) => String(id)).filter(Boolean) : [],
      attemptedAt: typeof parsed.attemptedAt === 'string' ? parsed.attemptedAt : null,
    };
  } catch {
    return { ids: [], attemptedAt: null };
  }
}

function writeState(workspaceId: string, state: AttentionState): void {
  getOsDb().prepare('INSERT INTO os_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(workspaceId, ATTENTION_KEY, JSON.stringify({ ids: state.ids.slice(-200), attemptedAt: state.attemptedAt }), nowIso());
}

/**
 * Retire pending approvals whose expiry has passed. Returns the ones retired by
 * this call, so a caller can say what it did rather than what it found.
 */
export function expireStaleApprovals(input: { workspaceId: string; actor?: string; now?: Date }): ExpiredApproval[] {
  const db = getOsDb();
  const actor = input.actor ?? 'system:approval-expiry';
  const now = (input.now ?? new Date()).toISOString();
  const rows = db.prepare(`SELECT id, action_summary, target, amount_usd, tool_id, action_class, mission_id, decided_by FROM os_approvals
    WHERE workspace_id = ? AND status = 'pending'
      AND (expires_at IS NULL OR trim(expires_at) = '' OR julianday(expires_at) <= julianday(?))`)
    .all(input.workspaceId, now) as Array<Record<string, string | number | null>>;
  const expired: ExpiredApproval[] = [];
  for (const row of rows) {
    const update = db.prepare(`UPDATE os_approvals
      SET status = 'expired',
          decision_note = 'Expired without a decision: the request passed its expiry window',
          decided_by = ?, decided_at = ?
      WHERE workspace_id = ? AND id = ? AND status = 'pending'`).run(actor, now, input.workspaceId, String(row['id']));
    if (Number(update.changes ?? 0) !== 1) continue;
    expired.push(expiredView(row));
    audit(db, { workspaceId: input.workspaceId, actor, action: 'approval.expire', subject: String(row['id']), detail: { missionId: row['mission_id'] ?? null } });
  }
  return expired;
}

/** Pending approvals that can still be decided, soonest expiry first. */
export function pendingApprovalQueue(workspaceId: string, now: Date = new Date()): PendingApproval[] {
  const rows = getOsDb().prepare(`SELECT id, action_summary, target, amount_usd, expires_at, tool_id, action_class FROM os_approvals
    WHERE workspace_id = ? AND status = 'pending'
      AND expires_at IS NOT NULL AND trim(expires_at) <> '' AND julianday(expires_at) > julianday(?)
    ORDER BY julianday(expires_at) ASC`).all(workspaceId, now.toISOString()) as Array<Record<string, string | number | null>>;
  return rows.map((row) => view(row, now));
}

function view(row: Record<string, string | number | null>, now: Date): PendingApproval {
  const expiresAt = row['expires_at'] === null || row['expires_at'] === undefined ? null : String(row['expires_at']);
  const parsed = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  return {
    id: String(row['id']),
    actionSummary: String(row['action_summary'] ?? ''),
    target: String(row['target'] ?? ''),
    amountUsd: row['amount_usd'] === null || row['amount_usd'] === undefined ? null : Number(row['amount_usd']),
    expiresAt,
    minutesLeft: Number.isFinite(parsed) ? Math.max(0, Math.round((parsed - now.getTime()) / 60_000)) : null,
    toolId: String(row['tool_id'] ?? ''),
    actionClass: String(row['action_class'] ?? ''),
  };
}

/**
 * Pending rows whose expiry has already passed. A sweep retires these; until one
 * runs they stay pending, are not decidable, and are invisible to
 * pendingApprovalQueue. Reading them is how a caller can say how many approvals
 * have silently stopped being answerable.
 */
export function stalePendingApprovals(workspaceId: string, now: Date = new Date()): PendingApproval[] {
  const rows = getOsDb().prepare(`SELECT id, action_summary, target, amount_usd, expires_at, tool_id, action_class FROM os_approvals
    WHERE workspace_id = ? AND status = 'pending'
      AND (expires_at IS NULL OR trim(expires_at) = '' OR julianday(expires_at) <= julianday(?))
    ORDER BY created_at ASC`).all(workspaceId, now.toISOString()) as Array<Record<string, string | number | null>>;
  return rows.map((row) => view(row, now));
}

/**
 * Rows a sweep has already retired that the owner was never told about. Without
 * this an expiry whose notice failed to send is lost: the row is no longer
 * pending, so nothing else would ever report it.
 */
export function expiredApprovalsAwaitingNotice(workspaceId: string, limit = 20): ExpiredApproval[] {
  const rows = getOsDb().prepare(`SELECT id, action_summary, target, amount_usd, tool_id, action_class, mission_id, decided_by FROM os_approvals
    WHERE workspace_id = ? AND status = 'expired'
    ORDER BY decided_at DESC LIMIT ?`).all(workspaceId, Math.min(limit, 50)) as Array<Record<string, string | number | null>>;
  return rows.map(expiredView);
}

function expiredView(row: Record<string, string | number | null>): ExpiredApproval {
  return {
    id: String(row['id']),
    actionSummary: String(row['action_summary'] ?? ''),
    target: String(row['target'] ?? ''),
    amountUsd: row['amount_usd'] === null || row['amount_usd'] === undefined ? null : Number(row['amount_usd']),
    toolId: String(row['tool_id'] ?? ''),
    actionClass: String(row['action_class'] ?? ''),
    missionId: row['mission_id'] === undefined || row['mission_id'] === null ? null : String(row['mission_id']),
    decidedBy: row['decided_by'] === undefined || row['decided_by'] === null ? null : String(row['decided_by']),
  };
}

/**
 * The action in the owner's language and in his terms. The English review
 * summary names a ref and a tool id, neither of which tells him what will happen
 * to his repository, and he does not read English at a glance on a phone.
 *
 * A tool with no phrase here falls back to a generic line rather than leaking
 * the English one, and the preview reports it as untranslated so the table gets
 * extended instead of the fallback being shipped by default.
 */
export function arabicAction(item: { toolId: string; target: string; amountUsd: number | null }): { text: string; translated: boolean } {
  const tool = (item.toolId || '').toLowerCase();
  // No target and no repo name in the sentence: the ref is a fact about the
  // implementation, and a branch he cannot evaluate does no work in a line he has
  // to act on. An amount is different: he can judge money, so it stays.
  if (tool === 'code.push' || tool.startsWith('git.push')) return { text: 'نشر تعديل على الكود', translated: true };
  if (tool === 'code.repair') return { text: 'إصلاح الكود في نسخة مؤقتة وتشغيل الاختبارات', translated: true };
  if (item.amountUsd !== null && tool) return { text: `تحصيل مبلغ ${item.amountUsd.toFixed(2)} دولار`, translated: true };
  return { text: 'تنفيذ إجراء محتاج موافقتك', translated: false };
}

/* Western digits in the text, because that is what he writes: 24 and 5 and 9,
   never ٢٤. The parser still accepts Arabic-Indic digits, since his keyboard
   produces them whether the notice does or not. */

function pendingHeader(count: number): string {
  if (count === 1) return 'وورا عايزة موافقتك: حاجة واحدة مستنية.';
  if (count === 2) return 'وورا عايزة موافقتك: حاجتين مستنيين.';
  return `وورا عايزة موافقتك: ${String(count)} حاجات مستنية.`;
}

function expiredHeader(count: number): string {
  if (count === 1) return 'حاجة واحدة انتهت مدتها من غير رد ومش ممكن الموافقة عليها:';
  return `${String(count)} حاجات انتهت مدتها من غير رد ومش ممكن الموافقة عليها:`;
}

/**
 * How to answer, in one line. The number is the item's position in this notice
 * and it is matched back through the message he replied to, so a number from an
 * older notice cannot land on a newer approval.
 */
function intervalWords(minutes: number): string {
  if (minutes < 60) return `كل ${String(minutes)} دقيقة`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? 'كل ساعة' : `كل ${String(hours)} ساعات`;
}

function replyHint(count: number): string {
  // The interval is the one that actually reads his reply, from a single constant.
  // A vague interval is the thing that makes him wonder whether his reply was lost,
  // and a number copied from a schedule that does not fire is the thing that makes
  // this sentence false while it asks him to trust it. The instruction comes from
  // the parser's own accepted words, so the sentence cannot tell him to send
  // something the parser would refuse.
  const every = `أنا بشيك ${intervalWords(CHECK_INTERVAL_MINUTES)}.`;
  return `${instructionLine(count)} ${every}`;
}

/**
 * What his answer does, in one line and in his own words. Both decision words come
 * from the parser's own constant, so this sentence cannot promise a word the parser
 * would refuse, and it cannot drift from the instruction line above it.
 */
function consequenceLine(): string {
  return `لو قلت ${DECISION_WORDS.approved}: الشغل يكمل. لو قلت ${DECISION_WORDS.denied}: الشغل يفضل واقف ومش هيتنفذ.`;
}

/**
 * How long is left, on the item line, because he needs to know whether he has to
 * decide now. Rounded to hours: minutes on a day-long window is false precision.
 */
function timeLeft(minutesLeft: number | null): string {
  if (minutesLeft === null) return '';
  if (minutesLeft < 60) return ' (فاضل أقل من ساعة)';
  return ` (فاضل حوالي ${String(Math.round(minutesLeft / 60))} ساعة)`;
}

/**
 * Two approvals for the same action read identically, and then the number is the
 * only thing telling them apart. When the Arabic line repeats, the shortest
 * distinguishing fact available is appended: the tail of the ref. That is an id
 * and it is the one place one appears in the text, because the alternative is a
 * list where two numbered items look the same and he cannot know which is which.
 */
function listedPending(pending: PendingApproval[]): string[] {
  const texts = pending.slice(0, MAX_LISTED).map((item) => arabicAction(item).text);
  const counts = new Map<string, number>();
  for (const text of texts) counts.set(text, (counts.get(text) ?? 0) + 1);
  return pending.slice(0, MAX_LISTED).map((item, index) => {
    const base = texts[index]!;
    // Two approvals for the same action read identically, so the number would be
    // the only thing telling them apart. Six characters of the ref appear only
    // then: enough to separate them, short enough not to read as a database key.
    const ref = (item.target || '').split('#')[1] || '';
    const tag = (counts.get(base) ?? 0) > 1 && ref ? ` (#${ref.slice(-6)})` : '';
    return `${base}${tag}.${timeLeft(item.minutesLeft)}`;
  });
}

/** The message the owner receives. Plain text: no markup, no links to break. */
export function buildAttentionMessage(input: { pending: PendingApproval[]; expired: ExpiredApproval[] }): string {
  const parts: string[] = [];
  if (input.pending.length > 0) {
    parts.push(pendingHeader(input.pending.length));
    parts.push(listedPending(input.pending).map((text, index) => `${String(index + 1)}. ${text}`).join('\n'));
    if (input.pending.length > MAX_LISTED) parts.push(`وفيه ${String(input.pending.length - MAX_LISTED)} كمان.`);
    // The one fact he needs about the system: nothing moves until he answers.
    // No pointer to the app either: nothing runs one, and a notice that sends him
    // to a door that does not open spends the only channel there is.
    parts.push('الشغل واقف لحد ما ترد.');
    parts.push(consequenceLine());
    parts.push(replyHint(input.pending.length));
  }
  if (input.expired.length > 0) {
    parts.push(expiredHeader(input.expired.length));
    parts.push(input.expired.slice(0, MAX_LISTED).map((item) => {
      // A schema change that expires pending rows is a different event from a
      // window nobody answered, and he should be able to tell them apart.
      const cause = item.decidedBy === 'system:approval-expiry-migration' ? ' (انتهت بسبب تحديث للنظام)' : '';
      return `- ${arabicAction(item).text}.${cause}`;
    }).join('\n'));
    parts.push('الشغل اللي كان مستنيها لسه متوقف.');
  }
  return parts.join('\n\n');
}

/** Approval ids already announced to the owner, so a caller can tell a question he saw from one he did not. */
export function announcedApprovalIds(workspaceId: string): string[] {
  return readState(workspaceId).ids;
}

export interface ApprovalAttentionResult {
  /** Something changed this cycle: an approval was retired or a notice was delivered. */
  acted: boolean;
  expired: ExpiredApproval[];
  pending: number;
  notified: string[];
  /**
   * The approval ids the message actually numbered, in the order it numbered
   * them. This is the only list a reply's number may be resolved against: the
   * message numbers at most MAX_LISTED pending rows and lists expired ones
   * unnumbered, so `notified` is wider than what he can point at.
   */
  numbered: string[];
  message: string | null;
  notification: NotifyResult | null;
}

interface AttentionPlan {
  state: AttentionState;
  pending: PendingApproval[];
  fresh: PendingApproval[];
  stale: PendingApproval[];
  /** Expired rows the owner has not been told about, whether retired now or earlier. */
  unattended: ExpiredApproval[];
  coolingDown: boolean;
  message: string;
}

/**
 * What would be announced, computed in one place so the preview and the send
 * cannot drift apart. Reads only: it never retires, marks or sends anything.
 */
function planAttention(input: { workspaceId: string; now: Date; expired?: ExpiredApproval[] }): AttentionPlan {
  const state = readState(input.workspaceId);
  const pending = pendingApprovalQueue(input.workspaceId, input.now);
  const stale = stalePendingApprovals(input.workspaceId, input.now);
  const fresh = pending.filter((item) => !state.ids.includes(item.id));
  const retired = (input.expired ?? []).filter((item) => !state.ids.includes(item.id));
  const announcedStale = stale.filter((item) => state.ids.includes(item.id));
  // An expiry announced once must not come back, and one never announced must not be lost.
  const retiredEarlier = expiredApprovalsAwaitingNotice(input.workspaceId).filter((item) => !state.ids.includes(item.id));
  const seen = new Set(retired.map((item) => item.id));
  // A pending row whose time has passed is reported as expired: it can no longer be decided.
  const unattended: ExpiredApproval[] = [
    ...retired,
    ...(announcedStale.length === stale.length
      ? []
      : stale.filter((item) => !state.ids.includes(item.id)).map((item) => ({
        id: item.id, actionSummary: item.actionSummary, target: item.target, amountUsd: item.amountUsd,
        toolId: item.toolId, actionClass: item.actionClass, missionId: null, decidedBy: null,
      }))),
    ...retiredEarlier.filter((item) => !seen.has(item.id)),
  ];
  const attemptedAt = state.attemptedAt ? Date.parse(state.attemptedAt) : Number.NaN;
  const coolingDown = Number.isFinite(attemptedAt) && input.now.getTime() - attemptedAt < RETRY_COOLDOWN_MS;
  const message = fresh.length === 0 && unattended.length === 0
    ? ''
    : buildAttentionMessage({ pending: fresh, expired: unattended });
  return { state, pending, fresh, stale, unattended, coolingDown, message };
}

export interface ApprovalAttentionPreview {
  configured: boolean;
  provider: 'telegram' | null;
  missing: string[];
  /** Pending approvals the queue can still decide. */
  pending: number;
  /** Of those, the ones the owner has not been told about. */
  fresh: number;
  /** Pending rows whose expiry passed; a sweep would retire them, nobody was told. */
  stale: number;
  freshIds: string[];
  staleIds: string[];
  /** Ids already announced to the owner. */
  announced: string[];
  coolingDown: boolean;
  wouldSend: boolean;
  message: string;
  /** Everything the text leaves out on purpose: ids, tool, class, target, expiry. */
  details: {
    pending: Array<{ id: string; toolId: string; actionClass: string; target: string; expiresAt: string | null; minutesLeft: number | null; translated: boolean }>;
    expired: Array<{ id: string; toolId: string; actionClass: string; target: string; translated: boolean }>;
  };
}

/**
 * The dry run: exactly what approvalAttentionTick would send, and nothing else.
 * It writes no state, retires no approval and never touches the network, so it is
 * safe against a real store. An approval whose expiry has passed is reported as
 * stale with its id, because that is the case where the gate has quietly stopped
 * being answerable.
 */
export function previewApprovalAttention(input: {
  workspaceId: string; now?: Date; env?: NodeJS.ProcessEnv;
}): ApprovalAttentionPreview {
  const now = input.now ?? new Date();
  const plan = planAttention({ workspaceId: input.workspaceId, now });
  const status = notificationStatus(input.env ?? process.env);
  return {
    configured: status.configured,
    provider: status.provider,
    missing: status.missing,
    pending: plan.pending.length,
    fresh: plan.fresh.length,
    stale: plan.stale.length,
    freshIds: plan.fresh.map((item) => item.id),
    staleIds: plan.stale.map((item) => item.id),
    announced: plan.state.ids.slice(-200),
    coolingDown: plan.coolingDown,
    wouldSend: status.configured && plan.message !== '' && !plan.coolingDown,
    message: plan.message,
    details: {
      pending: plan.pending.map((item) => ({
        id: item.id, toolId: item.toolId, actionClass: item.actionClass, target: item.target,
        expiresAt: item.expiresAt, minutesLeft: item.minutesLeft, translated: arabicAction(item).translated,
      })),
      expired: plan.unattended.map((item) => ({
        id: item.id, toolId: item.toolId, actionClass: item.actionClass, target: item.target,
        translated: arabicAction(item).translated,
      })),
    },
  };
}

/**
 * Worker-safe: retire expired approvals, then tell the owner about anything new.
 * `notify` is injectable so tests never reach the network.
 */
export async function approvalAttentionTick(input: {
  workspaceId: string;
  actor?: string;
  now?: Date;
  notify?: (text: string) => Promise<NotifyResult>;
}): Promise<ApprovalAttentionResult> {
  const now = input.now ?? new Date();
  const expired = expireStaleApprovals({ workspaceId: input.workspaceId, actor: input.actor, now });
  const plan = planAttention({ workspaceId: input.workspaceId, now, expired });
  const state = plan.state;
  const fresh = plan.fresh;
  // Not just what this call retired: an expiry whose earlier notice failed is
  // still unannounced, and the row is no longer pending so nothing else reports it.
  const freshExpired = plan.unattended.filter((item) => !state.ids.includes(item.id));
  const result: ApprovalAttentionResult = {
    acted: expired.length > 0, expired, pending: plan.pending.length, notified: [], numbered: [], message: null, notification: null,
  };
  if (fresh.length === 0 && freshExpired.length === 0) return result;
  if (plan.coolingDown) return result;

  const message = plan.message;
  const notify = input.notify ?? ((text: string) => sendOwnerMessage(text, { caller: 'approval-attention' }));
  const notification = await notify(message);
  result.message = message;
  result.notification = notification;
  if (notification.delivered) {
    result.notified = [...fresh.map((item) => item.id), ...freshExpired.map((item) => item.id)];
    result.numbered = fresh.slice(0, MAX_LISTED).map((item) => item.id);
    result.acted = true;
    writeState(input.workspaceId, { ids: [...state.ids, ...result.notified], attemptedAt: now.toISOString() });
  } else {
    // Not delivered: remember the attempt so the next cycle waits out the
    // cooldown, but do not mark these ids as announced, so they are retried.
    writeState(input.workspaceId, { ids: state.ids, attemptedAt: now.toISOString() });
  }
  return result;
}
