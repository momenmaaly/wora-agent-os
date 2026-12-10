/**
 * The queue step of a paced block: drain the real backlog before anything else.
 *
 * This runs as its own short-lived child because the store allows one writer at a
 * time. The block's process must not hold that lease while its fixture children
 * need it, so the drain opens the store here, ticks with execution on, prints one
 * line, and exits - and exiting is what releases the lease.
 *
 * The line is the contract the block reads. A non-zero exit is a queue failure the
 * block reports, never a reason for the block to run a self-test in its place.
 *
 * Usage: npx tsx src/scripts/block-queue-drain.ts
 * Environment:
 *   WORA_BLOCK_DB          the store the block restored (falls back to WORA_OS_DB)
 *   WORA_OS_WORKSPACE_ID   the workspace whose queue is drained
 *   WORA_QUEUE_MAX_TICKS   how many ticks one block may spend (default 3)
 *   WORA_QUEUE_BUDGET_MS   the cap for the whole drain (default 120000)
 */
import { drainQueue, OPEN_STATUSES, summarizeQueue } from '../os/queue-block.js';

const startedAtMs = Date.now();
const workspaceId = (process.env['WORA_OS_WORKSPACE_ID'] ?? '').trim();
const dbPath = (process.env['WORA_BLOCK_DB'] ?? '').trim();
if (dbPath) process.env['WORA_OS_DB'] = dbPath;
const maxTicks = Math.max(1, Number(process.env['WORA_QUEUE_MAX_TICKS'] ?? '3') || 3);
const budgetMs = Math.max(5_000, Number(process.env['WORA_QUEUE_BUDGET_MS'] ?? '120000') || 120_000);

if (!workspaceId) {
  // Loud and non-zero: the block has to be able to say why it did not drain.
  console.log(`QUEUE_DRAIN_FAILED ${JSON.stringify({ failure: 'WORA_OS_WORKSPACE_ID is required', spentMs: Date.now() - startedAtMs })}`);
  process.exit(2);
}

try {
  const result = await drainQueue({ workspaceId, actor: 'block-queue-drain', maxTicks, budgetMs, execute: true });
  const openCount = (items: Array<{ status: string }>): number => items.filter((item) => OPEN_STATUSES.has(item.status)).length;
  const executed = result.ticks.filter((tick) => tick.action === 'executed');
  const items = executed.map((tick) => tick.backlogId).filter((id): id is string => Boolean(id));
  console.log(`QUEUE_DRAIN ${JSON.stringify({
    workspaceId,
    masterId: result.after.masterId,
    itemsBefore: result.before.items.length,
    openBefore: openCount(result.before.items),
    openAfter: openCount(result.after.items),
    executed: executed.length,
    items,
    drained: result.drained,
    stoppedBecause: result.stoppedBecause,
    budgetMs,
    spentMs: Date.now() - startedAtMs,
    queue: summarizeQueue(result.after),
  })}`);
} catch (error) {
  const failure = error instanceof Error ? error.message : String(error);
  console.log(`QUEUE_DRAIN_FAILED ${JSON.stringify({ failure: failure.slice(0, 300), spentMs: Date.now() - startedAtMs })}`);
  process.exit(1);
}
