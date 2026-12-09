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
 *   WORA_QUEUE_EVIDENCE_DIR   write one evidence record per executed mission here
 *                             (default: an `evidence` directory beside the summary)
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
  /* An item whose mission is waiting at the gate reads as awaiting approval,
     not as running: the word a reader sees has to be the true state. */
  const waiting = new Set(snapshot.missions.filter((mission) => mission.status === 'awaiting_approval').map((mission) => mission.id));
  for (const item of snapshot.items) {
    const state = item.missionId && waiting.has(item.missionId) ? 'awaiting_approval' : item.status;
    console.log(`${label}   item ${item.id} status=${state} mission=${item.missionId ?? 'none'} attempts=${item.attempts}/${item.maxAttempts} requiresModel=${item.requiresModel}`);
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

/**
 * The evidence record for every mission this run executed: what was attempted, what
 * ran, what came out, where the artifact is, joined by id. A mission that cannot
 * produce a complete record fails the run instead of being reported as completed,
 * and the workflow reads these back from the store it stored, not from here.
 */
const { buildEvidenceRecord, assertEvidenceRecord } = await import('../os/mission-audit-record.js');
const evidenceDir = process.env['WORA_QUEUE_EVIDENCE_DIR']
  ?? (summaryPath ? path.join(path.dirname(summaryPath), 'evidence') : '');
const executed = [...new Set(result.ticks.map((tick) => tick.missionId).filter((id): id is string => Boolean(id)))];
const evidence: Array<Record<string, unknown>> = [];
const problems: string[] = [];
for (const missionId of executed) {
  const record = buildEvidenceRecord(workspaceId, missionId);
  const found = assertEvidenceRecord(record);
  if (record && evidenceDir) {
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(path.join(evidenceDir, `evidence-${missionId}.json`), `${JSON.stringify(record, null, 2)}\n`);
  }
  evidence.push({
    missionId, backlogId: record?.backlogId ?? null,
    /* The stored status word travels with the record. A summary that carried only
       the outcome would let a failed mission read as an unremarkable one. */
    missionStatus: record?.missionStatus ?? null,
    artifactId: record?.artifact?.id ?? null, artifactSha256: record?.artifact?.sha256 ?? null,
    outcomeStatus: record?.outcomeStatus ?? null, outcomeGapCount: record?.outcomeGap.length ?? 0,
    failureReason: record?.failure?.reason ?? null, attempts: record?.failure?.attempts ?? null,
    approvalId: record?.approval?.id ?? null, approvalStatus: record?.approval?.status ?? null,
    problems: found,
  });
  console.log(`evidence ${missionId} artifact=${record?.artifact?.id ?? 'none'} outcome=${record?.outcomeStatus ?? 'none'} gap=${record?.outcomeGap.length ?? 0} problems=${found.length}`);
  for (const problem of found) problems.push(`${missionId}: ${problem}`);
}

writeSummary({
  mode, workspaceId, startedAt, commit: process.env['GITHUB_SHA'] ?? null,
  drained: result.drained, stoppedBecause: result.stoppedBecause, ticks: result.ticks,
  before: summarizeQueue(result.before), after: summarizeQueue(result.after),
  evidence,
});

if (problems.length) {
  for (const problem of problems) console.error(`evidence: ${problem}`);
  console.error('a mission left an evidence record that is incomplete or contradicts the store');
  process.exit(4);
}
process.exit(0);
