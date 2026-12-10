/**
 * The owner's approval notice - dry run only.
 *
 * There is deliberately no send path in this file. Nothing here calls Telegram,
 * nothing reads the bot token, and there is no flag that would make it send: the
 * first version of this exists so the message can be read before anyone receives
 * it. When a send path is added it belongs beside the poller that reads his replies,
 * because a notice he cannot answer is only half the loop.
 *
 * The text comes from approval-attention.ts's own builder, the same one the worker
 * tick uses, so what this prints is what would be sent rather than a copy of it.
 *
 * Usage: npx tsx src/scripts/approval-notice.ts
 * Environment:
 *   WORA_BLOCK_DB or WORA_OS_DB   the store to read
 *   WORA_OS_WORKSPACE_ID          the workspace whose approvals are reported
 */
import { previewApprovalAttention } from '../os/approval-attention.js';

const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? '').trim();
const dbPath = (process.env['WORA_BLOCK_DB'] ?? '').trim();
if (dbPath) process.env['WORA_OS_DB'] = dbPath;

if (!workspaceId) {
  console.log(`APPROVAL_PREVIEW_FAILED ${JSON.stringify({ failure: 'WORA_OS_WORKSPACE_ID is required' })}`);
  process.exit(2);
}

/* The clock is the wall clock unless --now moves it, so the stale case can be shown
   against a store whose rows are still inside their window. The effective time is in
   the print line, so a moved clock cannot be mistaken for a real reading. */
const nowFlag = process.argv.indexOf('--now');
const now = nowFlag > 0 && process.argv[nowFlag + 1] ? new Date(String(process.argv[nowFlag + 1])) : new Date();
if (Number.isNaN(now.getTime())) {
  console.log(`APPROVAL_PREVIEW_FAILED ${JSON.stringify({ failure: '--now needs an ISO timestamp' })}`);
  process.exit(2);
}
const preview = previewApprovalAttention({ workspaceId, now });
// The print contract: counts, ids and whether a send would even be attempted.
// Never the token, never any part of it, and the body only because this is a dry run.
console.log(`APPROVAL_PREVIEW ${JSON.stringify({
  mode: 'dry-run',
  readAt: now.toISOString(),
  configured: preview.configured,
  provider: preview.provider,
  missing: preview.missing,
  pending: preview.pending,
  fresh: preview.fresh,
  stale: preview.stale,
  freshIds: preview.freshIds,
  staleIds: preview.staleIds,
  announced: preview.announced.length,
  coolingDown: preview.coolingDown,
  wouldSend: preview.wouldSend,
  bytes: Buffer.byteLength(preview.message),
  // Ids, tool, class, target and expiry live here rather than in the message: the
  // owner reads what will happen, this line says exactly which rows it came from.
  details: preview.details,
  untranslated: [...preview.details.pending, ...preview.details.expired].filter((item) => !item.translated).map((item) => item.toolId),
})}`);
if (preview.message) console.log(`\n--- message that would be sent ---\n${preview.message}\n--- end ---`);
else console.log('\n--- nothing would be sent: no unannounced approval and no unattended expiry ---');
