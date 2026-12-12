/**
 * Send the daily digest to his phone, once a day, only when there is something to say.
 *
 * Runs inside the block, after the checkpoint upload, because the block is the thing
 * that actually fires; queue-block.yml, which renders the long digest, has not run
 * since 9 December. The transport is the owner-notice path, so WORA_TELEGRAM_SEND
 * gates it exactly as it gates a notice, and a suppressed send says so.
 *
 * Usage: WORA_OS_DB=<db> WORA_OS_WORKSPACE_ID=window npx tsx src/scripts/send-daily-digest.ts
 */
import { digestDue, recordDigestSent, renderTelegramDigest } from '../os/digest-telegram.js';
import { sendOwnerMessage } from '../os/notify.js';

const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? '').trim() || 'window';
const now = new Date();

if (!digestDue(workspaceId, now)) {
  console.log('DIGEST_SKIPPED reason=already-sent-today');
  process.exit(0);
}
const digest = renderTelegramDigest(workspaceId, now);
if (!digest.hasContent) {
  console.log('DIGEST_SKIPPED reason=the-store-has-nothing-to-say');
  process.exit(0);
}

const result = await sendOwnerMessage(digest.text, { caller: 'daily-digest' });
if (!result.delivered) {
  // Not recorded, so the next block tries again: an unsent digest is a missing
  // delivery, not a delivered one.
  console.log(`DIGEST_NOT_SENT reason=${result.error ?? 'unknown'} skipped=${String(result.skipped)} waiting=${digest.waiting}`);
  process.exit(result.skipped ? 0 : 1);
}
recordDigestSent(workspaceId, result.messageId ?? null, now);
console.log(`DIGEST_SENT messageId=${result.messageId ?? 'none'} waiting=${digest.waiting} completed=${digest.completed} failed=${digest.failed} bytes=${Buffer.byteLength(digest.text)}`);
