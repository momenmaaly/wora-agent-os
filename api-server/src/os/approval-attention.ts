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
import { sendOwnerMessage, type NotifyResult } from './notify.js';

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
  const rows = getOsDb().prepare(`SELECT id, action_summary, target, amount_usd, expires_at FROM os_approvals
    WHERE workspace_id = ? AND status = 'pending'
      AND expires_at IS NOT NULL AND trim(expires_at) <> '' AND julianday(expires_at) > julianday(?)
    ORDER BY julianday(expires_at) ASC`).all(workspaceId, now.toISOString()) as Array<Record<string, string | number | null>>;
  return rows.map((row) => {
    const expiresAt = row['expires_at'] === null ? null : String(row['expires_at']);
    const parsed = expiresAt ? Date.parse(expiresAt) : Number.NaN;
    return {
      id: String(row['id']),
      actionSummary: String(row['action_summary'] ?? ''),
      target: String(row['target'] ?? ''),
      amountUsd: row['amount_usd'] === null || row['amount_usd'] === undefined ? null : Number(row['amount_usd']),
      expiresAt,
      minutesLeft: Number.isFinite(parsed) ? Math.max(0, Math.round((parsed - now.getTime()) / 60_000)) : null,
    };
  });
}

function line(item: PendingApproval): string {
  const amount = item.amountUsd === null ? '' : `$${item.amountUsd.toFixed(2)} `;
  const target = item.target ? ` -> ${item.target}` : '';
  const left = item.minutesLeft === null ? '' : ` (${item.minutesLeft} min left)`;
  return `- ${amount}${item.actionSummary || 'approval requested'}${target}${left}`;
}

/** The message the owner receives. Plain text: no markup, no links to break. */
export function buildAttentionMessage(input: { pending: PendingApproval[]; expired: ExpiredApproval[] }): string {
  const parts: string[] = [];
  if (input.pending.length > 0) {
    parts.push(`WORA needs a decision: ${input.pending.length} approval${input.pending.length === 1 ? '' : 's'} waiting.`);
    parts.push(input.pending.slice(0, MAX_LISTED).map(line).join('\n'));
    if (input.pending.length > MAX_LISTED) parts.push(`...and ${input.pending.length - MAX_LISTED} more in the app.`);
    parts.push('Approve or deny in WORA. The missions waiting on these stay paused until you do.');
  }
  if (input.expired.length > 0) {
    parts.push(`${input.expired.length} request${input.expired.length === 1 ? '' : 's'} expired unanswered and can no longer be approved:`);
    parts.push(input.expired.slice(0, MAX_LISTED).map((item) => `- ${item.actionSummary || item.id}`).join('\n'));
    parts.push('The missions that were waiting on them are still blocked. Ask WORA to re-raise the action if you still want it.');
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
  const pending = pendingApprovalQueue(input.workspaceId, now);
  const state = readState(input.workspaceId);
  const fresh = pending.filter((item) => !state.ids.includes(item.id));
  const freshExpired = expired.filter((item) => !state.ids.includes(item.id));
  const result: ApprovalAttentionResult = {
    acted: expired.length > 0, expired, pending: pending.length, notified: [], message: null, notification: null,
  };
  if (fresh.length === 0 && freshExpired.length === 0) return result;

  const attemptedAt = state.attemptedAt ? Date.parse(state.attemptedAt) : Number.NaN;
  const coolingDown = Number.isFinite(attemptedAt) && now.getTime() - attemptedAt < RETRY_COOLDOWN_MS;
  if (coolingDown) return result;

  const message = buildAttentionMessage({ pending: fresh, expired: freshExpired });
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
