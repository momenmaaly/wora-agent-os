/**
 * One dispatch of the mission queue block.
 *
 * A GitHub-hosted runner keeps nothing, so this script is given a restored store
 * and does exactly one thing with it: reads the mission queue and, in drain mode,
 * executes what is queued. The store is checkpointed by the workflow, not here.
 *
 * Usage:
 *   npx tsx src/scripts/queue-block.ts --seed
 *   npx tsx src/scripts/queue-block.ts            (drain)
 *
 * Environment:
 *   WORA_OS_DB                the restored store (file-backed; :memory: is refused)
 *   WORA_OS_WORKSPACE_ID      the workspace whose queue is read
 *   WORA_QUEUE_MODE           seed | drain (default drain)
 *   WORA_QUEUE_MAX_TICKS      the runaway guard (default 5)
 *   WORA_QUEUE_BUDGET_MINUTES the block's own budget in minutes (preferred)
 *   WORA_QUEUE_BUDGET_MS      the block's own budget in milliseconds (default 180000)
 *   WORA_QUEUE_SUMMARY        write the summary here as JSON
 *
 * The queue is printed whether or not anything happens: a run that finds it empty
 * is evidence, not silence. Only ids, statuses and counts are printed, never task
 * output or a mission's reason text.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

process.env['WORA_OS_ROLE'] = process.env['WORA_OS_ROLE'] ?? 'worker';

const workspaceId = process.env['WORA_OS_WORKSPACE_ID'] ?? process.argv[2] ?? '';
if (!workspaceId) {
  console.error('WORA_OS_WORKSPACE_ID (or argv[2]) is required');
  process.exit(2);
}
if (process.env['WORA_OS_DB'] === ':memory:') {
  console.error('The queue block needs a file-backed WORA_OS_DB; :memory: cannot be checkpointed');
  process.exit(2);
}

const mode = process.env['WORA_QUEUE_MODE'] ?? (process.argv.includes('--seed') ? 'seed' : 'drain');
const summaryPath = process.env['WORA_QUEUE_SUMMARY'] ?? '';
const maxTicks = Math.max(1, Number(process.env['WORA_QUEUE_MAX_TICKS'] ?? '5') || 5);
// Minutes or milliseconds: an Actions expression cannot multiply, so the
// workflow passes minutes and this is where they become a budget.
const budgetMinutes = Number(process.env['WORA_QUEUE_BUDGET_MINUTES'] ?? '');
const budgetMs = Number.isFinite(budgetMinutes) && budgetMinutes > 0
  ? Math.max(1_000, Math.round(budgetMinutes * 60_000))
  : Math.max(1_000, Number(process.env['WORA_QUEUE_BUDGET_MS'] ?? '180000') || 180_000);

const { readQueue, seedQueueItem, drainQueue, summarizeQueue } = await import('../os/queue-block.js');
type QueueSnapshot = Awaited<ReturnType<typeof readQueue>>;

function printQueue(label: string, snapshot: QueueSnapshot): void {
  console.log(`${label} workspace=${snapshot.workspaceId} master=${snapshot.masterId ?? 'none'} masterStatus=${snapshot.masterStatus ?? 'none'} items=${snapshot.items.length}`);
  if (!snapshot.items.length) console.log(`${label}   the queue is empty: no backlog item in this workspace`);
  for (const item of snapshot.items) {
    console.log(`${label}   item ${item.id} status=${item.status} mission=${item.missionId ?? 'none'} attempts=${item.attempts}/${item.maxAttempts} requiresModel=${item.requiresModel}`);
  }
  for (const mission of snapshot.missions) {
    console.log(`${label}   mission ${mission.id} status=${mission.status} outcome=${mission.outcomeStatus} artifact=${mission.artifactId ?? 'none'}`);
  }
}

function writeSummary(body: Record<string, unknown>): void {
  if (!summaryPath) return;
  mkdirSync(path.dirname(summaryPath), { recursive: true });
  writeFileSync(summaryPath, `${JSON.stringify(body, null, 2)}\n`);
  console.log(`summary written to ${path.basename(summaryPath)}`);
}

const startedAt = new Date().toISOString();
const before = readQueue(workspaceId);
printQueue('BEFORE', before);

if (mode === 'seed') {
  const seeded = seedQueueItem({ workspaceId, actor: 'queue-block' });
  const after = readQueue(workspaceId);
  printQueue('AFTER', after);
  console.log(`seeded item ${seeded.item.id} status=${seeded.item.status} in master ${seeded.masterId}`);
  writeSummary({
    mode, workspaceId, startedAt, commit: process.env['GITHUB_SHA'] ?? null,
    seededItemId: seeded.item.id, masterId: seeded.masterId,
    before: summarizeQueue(before), after: summarizeQueue(after),
  });
  process.exit(0);
}

const result = await drainQueue({ workspaceId, actor: 'queue-block', maxTicks, budgetMs });
for (const tick of result.ticks) {
  console.log(`tick ${tick.tick} action=${tick.action} backlog=${tick.backlogId ?? 'none'} mission=${tick.missionId ?? 'none'} reason=${tick.reason}`);
}
printQueue('AFTER', result.after);
console.log(`drained=${result.drained} stopped=${result.stoppedBecause}`);
writeSummary({
  mode, workspaceId, startedAt, commit: process.env['GITHUB_SHA'] ?? null,
  drained: result.drained, stoppedBecause: result.stoppedBecause, ticks: result.ticks,
  before: summarizeQueue(result.before), after: summarizeQueue(result.after),
});
process.exit(0);
