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
import { notificationStatus, sendOwnerMessage, type NotifyResult } from './notify.js';

/** Where the last notification attempt is recorded, per workspace. */
const ATTENTION_KEY = 'approval.attention';
/** A failed or skipped notification is not retried more often than this. */
const RETRY_COOLDOWN_MS = 30 * 60_000;
/** How many approvals a single message lists before it summarises the rest. */
const MAX_LISTED = 5;

export interface ExpiredApproval {
  id: string;
  actionSummary: string;
  missionId: string | null;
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
  const rows = db.prepare(`SELECT id, action_summary, mission_id FROM os_approvals
    WHERE workspace_id = ? AND status = 'pending'
      AND (expires_at IS NULL OR trim(expires_at) = '' OR julianday(expires_at) <= julianday(?))`)
    .all(input.workspaceId, now) as Array<{ id: string; action_summary?: string | null; mission_id?: string | null }>;
  const expired: ExpiredApproval[] = [];
  for (const row of rows) {
    const update = db.prepare(`UPDATE os_approvals
      SET status = 'expired',
          decision_note = 'Expired without a decision: the request passed its expiry window',
          decided_by = ?, decided_at = ?
      WHERE workspace_id = ? AND id = ? AND status = 'pending'`).run(actor, now, input.workspaceId, row.id);
    if (Number(update.changes ?? 0) !== 1) continue;
    expired.push({ id: row.id, actionSummary: String(row.action_summary ?? ''), missionId: row.mission_id ?? null });
    audit(db, { workspaceId: input.workspaceId, actor, action: 'approval.expire', subject: row.id, detail: { missionId: row.mission_id ?? null } });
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

function timeLeft(minutes: number | null): string {
  if (minutes === null) return '';
  if (minutes < 90) return ` (${minutes} min left)`;
  return ` (about ${Math.round(minutes / 60)} h left)`;
}

/**
 * Rows a sweep has already retired that the owner was never told about. Without
 * this an expiry whose notice failed to send is lost: the row is no longer
 * pending, so nothing would ever report it again.
 */
export function expiredApprovalsAwaitingNotice(workspaceId: string, limit = 20): ExpiredApproval[] {
  const rows = getOsDb().prepare(`SELECT id, action_summary, mission_id FROM os_approvals
    WHERE workspace_id = ? AND status = 'expired'
    ORDER BY decided_at DESC LIMIT ?`).all(workspaceId, Math.min(limit, 50)) as Array<{ id: string; action_summary?: string | null; mission_id?: string | null }>;
  return rows.map((row) => ({ id: row.id, actionSummary: String(row.action_summary ?? ''), missionId: row.mission_id ?? null }));
}

function line(item: PendingApproval, index: number): string {
  const amount = item.amountUsd === null ? '' : `$${item.amountUsd.toFixed(2)} `;
  const summary = item.actionSummary || 'approval requested';
  // The review summary usually already names the target; repeating it reads as noise on a phone.
  const target = item.target && !summary.includes(item.target) ? ` -> ${item.target}` : '';
  // The class is the part that says whether this is a push, a spend or a summary,
  // so it travels with the tool name rather than being left to the app.
  const kind = item.toolId ? ` [${item.toolId}${item.actionClass ? `, class ${item.actionClass}` : ''}]` : '';
  return `${index}. ${amount}${summary}${target}${timeLeft(item.minutesLeft)}${kind}`;
}

/**
 * How to answer, in one line. The number is the item's position in this notice,
 * and it is matched back through the message he replied to, so a number from an
 * older notice cannot land on a newer approval.
 */
function replyHint(count: number): string {
  return count === 1
    ? 'Reply 1 ok or 1 no. I check every few minutes.'
    : 'Reply with the number and ok or no. For example 1 ok. I check every few minutes.';
}

/** The message the owner receives. Plain text: no markup, no links to break. */
export function buildAttentionMessage(input: { pending: PendingApproval[]; expired: ExpiredApproval[] }): string {
  const parts: string[] = [];
  if (input.pending.length > 0) {
    parts.push(`WORA needs a decision: ${input.pending.length} approval${input.pending.length === 1 ? '' : 's'} waiting.`);
    parts.push(input.pending.slice(0, MAX_LISTED).map((item, index) => line(item, index + 1)).join('\n'));
    if (input.pending.length > MAX_LISTED) parts.push(`...and ${input.pending.length - MAX_LISTED} more.`);
    parts.push(replyHint(input.pending.length));
    // No pointer to the app: nothing runs one, and a notice that sends him to a
    // door that does not open spends the only channel there is.
    parts.push('These missions stay paused until you answer.');
  }
  if (input.expired.length > 0) {
    parts.push(`${input.expired.length} request${input.expired.length === 1 ? '' : 's'} expired unanswered and can no longer be approved:`);
    parts.push(input.expired.slice(0, MAX_LISTED).map((item) => `- ${item.actionSummary || item.id}`).join('\n'));
    parts.push('The missions that were waiting on them are still blocked.');
  }
  return parts.join('\n\n');
}

export interface ApprovalAttentionResult {
  /** Something changed this cycle: an approval was retired or a notice was delivered. */
  acted: boolean;
  expired: ExpiredApproval[];
  pending: number;
  notified: string[];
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
      : stale.filter((item) => !state.ids.includes(item.id)).map((item) => ({ id: item.id, actionSummary: item.actionSummary, missionId: null }))),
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
    acted: expired.length > 0, expired, pending: plan.pending.length, notified: [], message: null, notification: null,
  };
  if (fresh.length === 0 && freshExpired.length === 0) return result;
  if (plan.coolingDown) return result;

  const message = plan.message;
  const notify = input.notify ?? ((text: string) => sendOwnerMessage(text));
  const notification = await notify(message);
  result.message = message;
  result.notification = notification;
  if (notification.delivered) {
    result.notified = [...fresh.map((item) => item.id), ...freshExpired.map((item) => item.id)];
    result.acted = true;
    writeState(input.workspaceId, { ids: [...state.ids, ...result.notified], attemptedAt: now.toISOString() });
  } else {
    // Not delivered: remember the attempt so the next cycle waits out the
    // cooldown, but do not mark these ids as announced, so they are retried.
    writeState(input.workspaceId, { ids: state.ids, attemptedAt: now.toISOString() });
  }
  return result;
}
