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
import { drainQueue, OPEN_STATUSES, summarizeQueue, budgetDisagreement, rearmCapSummary } from '../os/queue-block.js';
import { parkedOnUnannouncedExpiry } from '../os/approval-reconcile.js';
import { consecutiveFailureStreak, executionBudgetSnapshot } from '../os/execution-budget.js';
import { getOsDb } from '../os/db.js';
import { formatMissionTaskTrace, readMissionTaskTrace } from '../os/mission-plan-trace.js';
import { getMissionDetail } from '../os/orchestrator.js';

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

/* The drain's own reading of the limit it is about to be judged by, printed with the
   store it was read from. Block 40's log held one budget line, printed by the block
   before the drain, and the drain then refused twelve ticks against a limit that line
   said was unused: with no second reading there was nothing to compare it with, and the
   block called the refusal a spent budget. The breakdown says which rows the count came
   from, so a count that disagrees can be attributed to the rows rather than to the limit. */
const dayStart = new Date();
dayStart.setUTCHours(0, 0, 0, 0);
const since = dayStart.toISOString();
const preDrain = executionBudgetSnapshot(workspaceId);
const db = getOsDb();
const count = (sql: string, ...params: Array<string | number>): number =>
  Number((db.prepare(sql).get(...params) as { n?: number } | undefined)?.n ?? 0);
const todayByRequester: Record<string, number> = {};
for (const row of db.prepare('SELECT requested_by AS by, COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND created_at >= ? GROUP BY requested_by').all(workspaceId, since) as Array<{ by?: string; n?: number }>) {
  todayByRequester[String(row.by ?? 'unknown')] = Number(row.n ?? 0);
}
console.log(`QUEUE_BUDGET_VIEW ${JSON.stringify({
  workspaceId,
  dbPath: process.env['WORA_OS_DB'] ?? null,
  allowed: preDrain.allowed,
  stopReason: preDrain.stopReason,
  missionsToday: preDrain.usage.missionsToday,
  maxMissionsPerDay: preDrain.limits.maxMissionsPerDay,
  todayByRequester,
  missionsAllTime: count('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ?', workspaceId),
  missionsLast24h: count('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND created_at >= ?', workspaceId, new Date(Date.now() - 86_400_000).toISOString()),
  dayStart: since,
})}`);

try {
  const result = await drainQueue({ workspaceId, actor: 'block-queue-drain', maxTicks, budgetMs, execute: true });
  /* A disagreement is a fault in the reading, so it is printed with both numbers and the
     step exits non-zero. The block reads a non-zero exit as a queue failure and stops on
     it, which is what makes the next occurrence a stop rather than five idle hours. */
  const disagreement = budgetDisagreement({ allowed: preDrain.allowed, missionsToday: preDrain.usage.missionsToday, stopReason: preDrain.stopReason }, result.ticks);
  if (disagreement) {
    console.log(`QUEUE_BUDGET_DISAGREEMENT ${JSON.stringify({
      workspaceId,
      dbPath: process.env['WORA_OS_DB'] ?? null,
      preDrain: { allowed: preDrain.allowed, stopReason: preDrain.stopReason, missionsToday: preDrain.usage.missionsToday, maxMissionsPerDay: preDrain.limits.maxMissionsPerDay, todayByRequester },
      drain: { executed: result.ticks.filter((tick) => tick.action === 'executed').length, refused: result.ticks.filter((tick) => tick.action === 'blocked').length, blockedBy: result.ticks.find((tick) => tick.action === 'blocked')?.reason ?? null },
      fault: disagreement,
    })}`);
    process.exitCode = 3;
  }
  const openCount = (items: Array<{ status: string }>): number => items.filter((item) => OPEN_STATUSES.has(item.status)).length;
  const executed = result.ticks.filter((tick) => tick.action === 'executed');
  const items = executed.map((tick) => tick.backlogId).filter((id): id is string => Boolean(id));
  // Why the breaker was open or shut, in the line rather than only in the sealed store.
  // The count alone could not tell a block that found nothing to do from a block that was
  // refused before it looked, and on 14 December it was the second: ten failures left by
  // an older build stopped the drain for good. Both numbers are printed, and the commit
  // the count stopped at is named, so a reader can see the boundary without the key.
  const streak = consecutiveFailureStreak(workspaceId);
  const capSummary = rearmCapSummary(workspaceId);
  console.log(`QUEUE_DRAIN ${JSON.stringify({
    workspaceId,
    masterId: result.after.masterId,
    itemsBefore: result.before.items.length,
    openBefore: openCount(result.before.items),
    openAfter: openCount(result.after.items),
    executed: executed.length,
    items,
    // Every tick's action and reason, not only the ones that executed. Block 31 spent its
    // whole cap on twelve ticks that executed nothing and the line could not say what they
    // did: the only record of a no-op tick was the count. Reasons are bounded here because
    // this is a log line, and the point is to tell a blocked queue from an idle one.
    ticks: result.ticks.map((tick) => ({
      tick: tick.tick,
      action: tick.action,
      reason: String(tick.reason ?? '').slice(0, 160),
      backlogId: tick.backlogId ?? null,
    })),
    drained: result.drained,
    stoppedBecause: result.stoppedBecause,
    blockedBy: result.blockedBy,
    /* The items that have spent their re-arms and will never be asked again. Printed as one
       number so a rise is visible without opening the store; the mechanism itself is not
       changed by this line. */
    atRearmCap: capSummary.atCap,
    /* The same line answers the question the count alone cannot: is this 50 defects, or a few
       defects filed many times? An item with no health finding behind it has no fingerprint and
       is counted on its own rather than folded in. */
    atRearmCapDistinctFingerprints: capSummary.distinctFingerprints,
    atRearmCapWithLinkedFinding: capSummary.withLinkedFinding,
    /* One bucket, not two, and the comment in rearmCapSummary says why: a closed finding's link
       is cleared, so "never measured" and "measured, then closed" cannot be told apart yet. */
    atRearmCapWithoutLinkedFinding: capSummary.withoutLinkedFinding,
    /* The approval gate, counted rather than dropped. `waitingForAnswer` is a question in front
       of him; `waitingUnannounced` is work parked on a request that expired before any notice
       reached him. They used to be one number called `waiting`, which is how two items sat parked
       from 9 December with nothing saying why. */
    approvals: (() => {
      const waiting = Number(result.approvals?.['waiting'] ?? 0);
      const unannounced = Number(result.approvals?.['waitingUnannounced'] ?? 0);
      return {
        resumed: Number(result.approvals?.['resumed'] ?? 0),
        blocked: Number(result.approvals?.['blocked'] ?? 0),
        renewed: Number(result.approvals?.['renewed'] ?? 0),
        waitingForAnswer: Math.max(0, waiting - unannounced),
        waitingUnannounced: unannounced,
      };
    })(),
    /* The state those counts are a rate of: every mission parked right now on an approval that
       expired before it was announced, with the item behind it. Ids and timestamps only. */
    parkedUnannounced: parkedOnUnannouncedExpiry(workspaceId).slice(0, 20),
    streak: {
      headCommit: streak.headCommit,
      counted: streak.counted,
      discarded: streak.discarded,
      limit: streak.limit,
      boundary: streak.boundary,
      why: streak.discarded > 0
        ? `discarded ${streak.discarded} consecutive failure(s) recorded at ${streak.boundary?.commit ?? 'unrecorded'}, not at the running commit ${streak.headCommit}: they were produced by other code, so they do not arm the breaker`
        : streak.counted >= streak.limit
          ? `${streak.counted} consecutive failure(s) recorded at the running commit ${streak.headCommit} reached the limit of ${streak.limit}`
          : `${streak.counted} consecutive failure(s) at the running commit ${streak.headCommit}, below the limit of ${streak.limit}`,
    },
    /* Both bounds, printed side by side, so the next block says which one is binding instead
       of us reasoning about it afterwards. */
    ticksUsed: result.ticks.length,
    maxTicks,
    budgetMs,
    spentMs: Date.now() - startedAtMs,
    queue: summarizeQueue(result.after),
  })}`);
  // The same trace the fixture path prints, on the path a block actually uses. A
  // mission drained from the backlog is the one that can fail in ways nobody can read
  // afterwards: block 9 of 2026-12-10 executed one, it failed, and the log carried a
  // count and no task. Printed after the QUEUE_DRAIN line so that line stays where a
  // reader and the block both expect it.
  for (const tick of executed) {
    if (!tick.missionId) continue;
    for (const line of formatMissionTaskTrace(tick.missionId, readMissionTaskTrace(tick.missionId, workspaceId))) console.log(line);
    const mission = result.after.missions.find((row) => row.id === tick.missionId);
    console.log(`mission ${tick.missionId} status=${mission?.status ?? 'unknown'} outcome=${mission?.outcomeStatus ?? 'unknown'} reason=${String(tick.reason ?? 'none').slice(0, 400)}`);
    // Who wrote this mission's plan, in the log and in the summary. The single most
    // important fact about a block - model-authored or the deterministic fallback - used
    // to exist only inside the sealed store, which nobody without the key can read. It is
    // printed here so a stranger with the artifact can answer it.
    const detail = getMissionDetail(workspaceId, tick.missionId);
    const version = detail?.planVersions?.[detail.planVersions.length - 1] ?? null;
    const planner = version?.planner ?? null;
    console.log(`MISSION_PLAN ${JSON.stringify({
      missionId: tick.missionId,
      backlogId: tick.backlogId ?? null,
      source: planner?.source ?? 'unrecorded',
      provider: planner?.provider ?? null,
      model: planner?.model ?? null,
      fallbackReason: planner?.fallbackReason ?? null,
      modelPlanAccepted: planner?.modelPlanAccepted ?? null,
      tasks: detail?.tasks?.length ?? null,
      tools: (detail?.tasks ?? []).map((task) => task.tool ?? null),
      // Which file the plan pointed the repair at. Without it the record cannot tell a model
      // that could not fix the code from a model that was never shown it.
      sourcePath: (detail?.tasks ?? [])
        .map((task) => (task.toolInput && typeof task.toolInput === 'object' ? (task.toolInput as Record<string, unknown>)['sourcePath'] : null))
        .find((value): value is string => typeof value === 'string') ?? null,
    })}`);
  }
} catch (error) {
  const failure = error instanceof Error ? error.message : String(error);
  console.log(`QUEUE_DRAIN_FAILED ${JSON.stringify({ failure: failure.slice(0, 300), spentMs: Date.now() - startedAtMs })}`);
  process.exit(1);
}
