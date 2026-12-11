/**
 * One poll of the owner's inbound line, for a job that restores the store.
 *
 * Start, read what Telegram holds past the stored offset, handle it, write the
 * offset, exit. Nothing loops here; the schedule is the loop.
 *
 * The print contract, because this output lands in a run log that any signed-in
 * account can read for 90 days:
 *
 *   * ids, counts, kinds and outcomes - never the text of his message, never the
 *     bot token, never any part of it;
 *   * the offset before and after, so a reader can tell what this poll consumed;
 *   * one line per decision with the approval id and whether the reconcile
 *     actually moved the work;
 *   * the health line, so a run that did nothing still says whether the poller is
 *     alive.
 *
 * Exit codes, kept apart because they mean different things to whoever reads a
 * red run:
 *   0  a poll ran and handled what it found
 *   2  the workspace is not named: a poll with nowhere to write is a usage error
 *   3  the channel is not configured: no token or no chat id, so nothing could be read
 *   4  the poll failed: Telegram refused, the network failed, or the budget ran out
 *
 * Environment:
 *   WORA_OS_DB or WORA_BLOCK_DB   the store to read and write
 *   WORA_OS_WORKSPACE_ID          the workspace whose approvals are decided
 *   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID   the channel (the chat id is checked against
 *                                 the owner's own chat id inside the poller)
 *   WORA_TELEGRAM_SEND=1          turns the outbound side on; unset means off
 */
import { pollOwnerInbox, ownerInboxHealth } from '../os/owner-inbox.js';
import { approvalAttentionTick, pendingApprovalQueue } from '../os/approval-attention.js';
import { getOsDb } from '../os/db.js';
import { recordNotice } from '../os/owner-inbox.js';

const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? '').trim();
const dbPath = (process.env['WORA_BLOCK_DB'] ?? '').trim();
if (dbPath) process.env['WORA_OS_DB'] = dbPath;

if (!workspaceId) {
  console.log(`OWNER_INBOX_FAILED ${JSON.stringify({ failure: 'WORA_OS_WORKSPACE_ID is required' })}`);
  process.exit(2);
}

/**
 * The stored facts behind each pending notice: when the approval was created, when
 * it expires, and the tool whose Arabic line the notice carries. The notice text
 * itself does not belong in a log on a public repository; these are the fields it
 * is built from, so what the notice asked can be read back from the record rather
 * than from anyone's memory of an earlier message.
 */
function pendingFacts(ids: string[]): { id: string; toolId: string; actionClass: string; createdAt: string | null; expiresAt: string | null }[] {
  if (ids.length === 0) return [];
  const rows = getOsDb()
    .prepare(`SELECT id, tool_id, action_class, created_at, expires_at FROM os_approvals WHERE id IN (${ids.map(() => '?').join(',')})`)
    .all(...ids) as { id?: string; tool_id?: string; action_class?: string; created_at?: string; expires_at?: string }[];
  return rows.map((row) => ({
    id: String(row.id ?? ''),
    toolId: String(row.tool_id ?? ''),
    actionClass: String(row.action_class ?? ''),
    createdAt: row.created_at ?? null,
    expiresAt: row.expires_at ?? null,
  }));
}

const result = await pollOwnerInbox({ workspaceId });
// The other half of the same channel: a pending approval that nobody hears about is
// a stall, not a gate. This is the module the API worker runs every cycle, called
// here because the poll is the only process that runs at all in this deployment and
// it already holds the store and the channel. It is idempotent: a delivered notice is
// recorded and never repeated, and a failed one waits out its cooldown.
const attention = await approvalAttentionTick({ workspaceId, actor: 'owner-inbox' });
// A notice he can answer is a notice whose message id is recorded against the
// approvals it numbered: his reply is matched through the message it answers, and a
// number with no mapping can land on yesterday's row. Recorded only when Telegram
// accepted the message and returned an id.
if (attention.notification?.delivered && attention.notification.messageId) {
  recordNotice({ workspaceId, messageId: attention.notification.messageId, approvalIds: attention.numbered });
}
const health = ownerInboxHealth({ workspaceId });

console.log(`OWNER_INBOX ${JSON.stringify({
  workspaceId,
  ok: result.ok,
  firstRun: result.firstRun,
  offsetBefore: result.offsetBefore,
  offsetAfter: result.offsetAfter,
  fetched: result.fetched,
  sent: result.sent,
  sendSkipped: result.sendSkipped,
  elapsedMs: result.elapsedMs,
  error: result.error,
  deadLettered: result.deadLettered,
  // Kinds, ids and outcomes only: what he wrote stays in the store.
  handled: result.handled.map((item) => ({
    updateId: item.updateId,
    kind: item.kind,
    reason: item.reason,
    replied: item.replied,
    decisions: item.decisions.map((decision) => ({
      index: decision.index,
      approvalId: decision.approvalId,
      decision: decision.decision,
      applied: decision.applied,
      outcome: decision.outcome,
      reason: decision.reason,
    })),
  })),
  // Counts, ids and outcomes only, same rule as the rest of this line. The text that
  // left is in the message he received, not here.
  notices: {
    delivered: attention.notification?.delivered ?? false,
    messageId: attention.notification?.messageId ?? null,
    error: attention.notification?.error ?? null,
    pending: attention.pending,
    notified: attention.notified,
    expired: attention.expired.map((item) => item.id),
    // Measured, not inferred: the creation and expiry the notice was built from.
    pendingFacts: pendingFacts(pendingApprovalQueue(workspaceId).map((item) => item.id)),
  },
  health: {
    lastPollAt: health.lastPollAt,
    minutesSince: health.minutesSince,
    stale: health.stale,
    deadLetters: health.deadLetters,
  },
})}`);

if (result.error && /not configured/u.test(result.error)) process.exit(3);
if (!result.ok) process.exit(4);
