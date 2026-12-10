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

const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? '').trim();
const dbPath = (process.env['WORA_BLOCK_DB'] ?? '').trim();
if (dbPath) process.env['WORA_OS_DB'] = dbPath;

if (!workspaceId) {
  console.log(`OWNER_INBOX_FAILED ${JSON.stringify({ failure: 'WORA_OS_WORKSPACE_ID is required' })}`);
  process.exit(2);
}

const result = await pollOwnerInbox({ workspaceId });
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
  health: {
    lastPollAt: health.lastPollAt,
    minutesSince: health.minutesSince,
    stale: health.stale,
    deadLetters: health.deadLetters,
  },
})}`);

if (result.error && /not configured/u.test(result.error)) process.exit(3);
if (!result.ok) process.exit(4);
