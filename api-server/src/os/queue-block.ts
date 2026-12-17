/**
 * The mission queue, read and drained by a runner instead of a person.
 *
 * `missionRuntimeTick` already knows how to claim a ready backlog item, create a
 * mission for it, execute it and record the item's evidence. What no runner path
 * did was call it with `execute: true`: the worker loop ticks with `execute:
 * false` (worker.ts:135), so it reconciles and never drains, and the block runner
 * works from a fixture list rather than the backlog.
 *
 * This module is that drain, and nothing else. It reads the queue, prints it,
 * ticks until the queue stops moving or the budget runs out, and prints it again.
 * The caller owns persistence (the sealed store is checkpointed outside this
 * module) and the caller owns what may be printed: the summaries here carry ids,
 * statuses and counts, never task output or a mission's reason text.
 */
import { getOsDb, nowIso } from './db.js';
import {
  addBacklogItem, getActiveMasterMission, listBacklog, listMasterMissions, missionRuntimeTick,
  registerMasterMission, recordMasterEvent, type BacklogItem } from './mission-runtime.js';
import { inspectWorkerWorkspace } from './worker-workspace.js';
import { isRepairObjective } from './repair-plan-guard.js';
import { proposeFromHealth, type ProposalOutcome } from './propose-from-health.js';

export interface QueueEntry {
  id: string;
  title: string;
  kind: string;
  status: string;
  missionId: string | null;
  attempts: number;
  maxAttempts: number;
  requiresModel: boolean;
  blockerReason: string;
}

export interface QueueMission {
  id: string;
  status: string;
  artifactId: string | null;
  outcomeStatus: string;
}

export interface QueueSnapshot {
  workspaceId: string;
  masterId: string | null;
  masterStatus: string | null;
  knownWorkspaces: string[];
  items: QueueEntry[];
  missions: QueueMission[];
}

export interface QueueTick {
  tick: number;
  action: string;
  reason: string;
  backlogId: string | null;
  missionId: string | null;
  reconciled: Record<string, number>;
}

export interface DrainResult {
  before: QueueSnapshot;
  after: QueueSnapshot;
  ticks: QueueTick[];
  drained: boolean;
  stoppedBecause: string;
  /** The reason that stopped the drain early because an item cannot run in this block. */
  blockedBy: string | null;
  /** The item the machine proposed for itself, when the queue had nothing else to take. */
  proposed: ProposalOutcome | null;
}

/** The statuses a drain can still act on. Exported so a caller measures the queue the same way this does. */
export const OPEN_STATUSES = new Set(['pending', 'ready', 'running']);

/**
 * A failed item is not open, so the drain walks past it for good. That is how the 30-second
 * exec wall deleted work instead of failing it: the two assertion items that died at
 * "the command timed out after 30016 ms and was killed" left the queue's view entirely, and
 * the next block ran research items at priority 90 while the work the fix was for sat in
 * `failed`.
 *
 * So a block re-arms exactly the items whose blocker names a command timeout this build now
 * handles - nothing else, no matter how it failed. The cap is REARM_CAP per item: one
 * re-arm, ever. A cause that is genuinely fixed gets its second chance, and an item that
 * fails again for a different reason stays failed rather than cycling.
 */
export const REARM_CAP = 1;

/**
 * How many blocked items have spent their re-arms and will never be asked again.
 *
 * The re-arm reports count the items each pass walked past, but nothing counted the set as a
 * set, and a set nothing counts is a set nothing notices: on 16 December 38 of 60 open items
 * were in it. This is the number the block line carries so a reader can see whether the cap is
 * a cap or a place work goes to die - if it is 38 today and 45 tomorrow, the cap is not holding.
 */
export function rearmCapCount(workspaceId: string): number {
  return rearmCapSummary(workspaceId).atCap;
}

/**
 * The items at the cap, and how many distinct defects are behind them.
 *
 * 50 is not a number until a reader knows whether it is 50 defects or six defects filed eight
 * times: if it is six, the cap is doing its job on a small set, and if it is 50 the queue is
 * filling with things nothing will ever ask again. An item that did not come from a health
 * finding has no fingerprint, and is counted separately rather than folded into the distinct
 * count as if it were one.
 */
export function rearmCapSummary(workspaceId: string): {
  atCap: number;
  withLinkedFinding: number;
  distinctFingerprints: number;
  withoutLinkedFinding: number;
  /** Items whose measurement was taken and then closed: the link survives, marked closed. */
  measuredThenClosed: number;
  /** Items with no measurement at all: no finding has ever pointed at them. */
  neverMeasured: number;
} {
  const db = getOsDb();
  const atCap = Number((db.prepare(
    "SELECT COUNT(*) AS n FROM os_master_mission_backlog WHERE workspace_id = ? AND status = 'blocked' AND rearm_count >= ?",
  ).get(workspaceId, REARM_CAP) as { n?: number } | undefined)?.n ?? 0);
  const linked = db.prepare(
    `SELECT COUNT(DISTINCT h.fingerprint) AS prints, COUNT(*) AS items
       FROM os_health_findings h
       JOIN os_master_mission_backlog b ON b.id = h.backlog_id
      WHERE h.workspace_id = ? AND b.status = 'blocked' AND b.rearm_count >= ?
        AND h.state = 'open' AND h.backlog_closed_at IS NULL`,
  ).get(workspaceId, REARM_CAP) as { prints?: number; items?: number } | undefined;
  const withLinkedFinding = Number(linked?.items ?? 0);
  /* The two histories that used to be one number.
     Until 17 December `recordHealthRun` cleared a finding's backlog_id when the finding closed, so
     an item whose measurement was taken and closed looked exactly like an item nobody had ever
     measured - 53 items at the cap, and no way to tell which was which. Migration 34 keeps the
     link and records `backlog_closed_at`, so the split below is now countable rather than
     asserted. Items closed before that migration have no link to recover; they are counted as
     neverMeasured and the number stays honest about it rather than guessing. */
  const closedLink = db.prepare(
    `SELECT COUNT(*) AS items
       FROM os_health_findings h
       JOIN os_master_mission_backlog b ON b.id = h.backlog_id
      WHERE h.workspace_id = ? AND b.status = 'blocked' AND b.rearm_count >= ?
        AND h.backlog_closed_at IS NOT NULL`,
  ).get(workspaceId, REARM_CAP) as { items?: number } | undefined;
  const measuredThenClosed = Number(closedLink?.items ?? 0);
  return {
    atCap,
    withLinkedFinding,
    distinctFingerprints: Number(linked?.prints ?? 0),
    withoutLinkedFinding: Math.max(0, atCap - withLinkedFinding),
    measuredThenClosed,
    neverMeasured: Math.max(0, atCap - withLinkedFinding - measuredThenClosed),
  };
}
const TIMEOUT_BLOCKER = /timed out after \d+ ms and was killed/u;

export interface RearmReport {
  /** Failed engineering items the drain could have considered. */
  candidates: number;
  /** How many of them carried a blocker that names a command timeout. */
  timeoutShaped: number;
  /** How many were actually put back in the queue. */
  rearmed: Array<{ id: string; blocker: string }>;
  /** Timeout-shaped items already at the cap: the trigger matched, the cap refused. */
  atCap: Array<{ id: string; blocker: string }>;
  /** Blockers that did not match the pattern at all, so a zero is never silent. */
  unmatched: string[];
}

export function rearmTimeoutFailures(workspaceId: string, actor: string): RearmReport {
  const db = getOsDb();
  /* No rearm_count filter in the query on purpose. Filtering there would hide the
     difference between "nothing matched the pattern" and "everything that matched was
     already re-armed", and that difference is the whole point: a regex that stops matching
     the stored text fails exactly the way the timeout itself did, silently. */
  const rows = db.prepare(
    "SELECT id, master_id, blocker_reason, rearm_count FROM os_master_mission_backlog WHERE workspace_id = ? AND status = 'failed' AND kind = 'engineering'",
  ).all(workspaceId) as Array<{ id: string; master_id: string; blocker_reason: string; rearm_count: number }>;
  const report: RearmReport = { candidates: rows.length, timeoutShaped: 0, rearmed: [], atCap: [], unmatched: [] };
  for (const row of rows) {
    const blocker = String(row.blocker_reason ?? '');
    if (!TIMEOUT_BLOCKER.test(blocker)) {
      const seen = blocker.slice(0, 200);
      if (seen && !report.unmatched.includes(seen)) report.unmatched.push(seen);
      continue;
    }
    report.timeoutShaped += 1;
    if (row.rearm_count >= REARM_CAP) { report.atCap.push({ id: row.id, blocker: blocker.slice(0, 200) }); continue; }
    db.prepare("UPDATE os_master_mission_backlog SET status = 'ready', mission_id = NULL, rearm_count = rearm_count + 1, updated_at = ? WHERE id = ? AND status = 'failed'")
      .run(nowIso(), row.id);
    recordMasterEvent(String(row.master_id), workspaceId, 'backlog.rearmed', { previousBlocker: blocker.slice(0, 300), rearmCount: row.rearm_count + 1 }, row.id);
    report.rearmed.push({ id: row.id, blocker: blocker.slice(0, 200) });
  }
  /* Printed on every drain, including when every count is zero. A line that only appears
     when something was re-armed cannot tell "nothing needed it" from "the pattern matched
     nothing". The unmatched list is the real blocker text, so the pattern can be checked
     against it instead of against a guess. */
  console.log(`BACKLOG_REARMED ${JSON.stringify({ workspaceId, actor, cap: REARM_CAP, candidates: report.candidates, timeoutShaped: report.timeoutShaped, rearmed: report.rearmed.length, atCap: report.atCap.length, unmatched: report.unmatched.slice(0, 5) })}`);
  return report;
}

/**
 * Re-arm the items parked by a refused repair plan.
 *
 * On 16 December 26 items sat blocked with "repair_plan_refused: ... it plans
 * text.extract_summary" and rearmTimeoutFailures never matched them, because a refused plan is
 * not a timeout. Nothing ever asked them again: the tree's own failing tests were filed and then
 * parked for good. A refusal is a verdict about the plan, not about the defect, and the plan can
 * change - the provider chain, the planning-time acceptance check and the model route for
 * repairs all changed after those refusals were written.
 *
 * Bounded twice, and neither bound is reset here: the item's own planRefusals count keeps
 * climbing toward the mission-runtime cap (past it the item is 'failed', not 'blocked', and
 * stops matching), and rearm_count is capped here. A re-arm that is refused again costs one
 * refusal, so the loop terminates on its own.
 */
export function rearmPlanRefusals(workspaceId: string, actor: string): RearmReport {
  const db = getOsDb();
  const rows = db.prepare(
    "SELECT id, master_id, objective, evidence, blocker_reason, rearm_count FROM os_master_mission_backlog WHERE workspace_id = ? AND status = 'blocked' AND blocker_reason LIKE 'repair_plan_refused:%'",
  ).all(workspaceId) as Array<{ id: string; master_id: string; objective: string; evidence: string | null; blocker_reason: string; rearm_count: number }>;
  const report: RearmReport = { candidates: rows.length, timeoutShaped: rows.length, rearmed: [], atCap: [], unmatched: [] };
  for (const row of rows) {
    if (row.rearm_count >= REARM_CAP) { report.atCap.push({ id: row.id, blocker: String(row.blocker_reason ?? '').slice(0, 200) }); continue; }
    /* A rearm's job is to make the item eligible again, not to pin the plan that was just
       refused. A prescribed plan suppresses the model route (mission-runtime's planWithModel
       is false when the item already carries one), so an item rearmed with its plan still
       attached goes straight back to the deterministic builder and is refused for the same
       reason, every block, forever. The plan is cleared for repair objectives only: everything
       else is planned deterministically anyway and its prescribed plan is how it is meant to run. */
    let evidence = String(row.evidence ?? '{}');
    if (isRepairObjective(String(row.objective ?? ''))) {
      try {
        const parsed = JSON.parse(evidence) as Record<string, unknown>;
        if ('plan' in parsed) { delete parsed['plan']; evidence = JSON.stringify(parsed); }
      } catch { /* unreadable evidence is left alone rather than replaced */ }
    }
    db.prepare("UPDATE os_master_mission_backlog SET status = 'ready', blocker_reason = '', mission_id = NULL, evidence = ?, rearm_count = rearm_count + 1, updated_at = ? WHERE id = ? AND status = 'blocked'")
      .run(evidence, nowIso(), row.id);
    recordMasterEvent(String(row.master_id), workspaceId, 'backlog.rearmed', { previousBlocker: String(row.blocker_reason ?? '').slice(0, 300), rearmCount: row.rearm_count + 1, reason: 'repair_plan_refused' }, row.id);
    report.rearmed.push({ id: row.id, blocker: String(row.blocker_reason ?? '').slice(0, 200) });
  }
  console.log(`BACKLOG_REARMED_PLANS ${JSON.stringify({ workspaceId, actor, cap: REARM_CAP, candidates: report.candidates, rearmed: report.rearmed.length, atCap: report.atCap.length })}`);
  return report;
}

const entry = (item: BacklogItem): QueueEntry => ({
  id: item.id,
  title: item.title,
  kind: item.kind,
  status: item.status,
  missionId: item.missionId,
  attempts: item.attempts,
  maxAttempts: item.maxAttempts,
  requiresModel: item.requiresModel,
  blockerReason: item.blockerReason,
});

function missionsOf(workspaceId: string, missionIds: string[]): QueueMission[] {
  if (!missionIds.length) return [];
  const db = getOsDb();
  const statement = db.prepare('SELECT id, status, artifact_id, outcome_status FROM os_missions WHERE workspace_id = ? AND id = ?');
  const rows: QueueMission[] = [];
  for (const id of missionIds) {
    const row = statement.get(workspaceId, id) as { id?: string; status?: string; artifact_id?: string | null; outcome_status?: string | null } | undefined;
    if (row?.id) rows.push({ id: row.id, status: String(row.status ?? 'unknown'), artifactId: row.artifact_id ?? null, outcomeStatus: String(row.outcome_status ?? 'unverified') });
  }
  return rows;
}

/** The queue as it stands, before anything is touched. */
export function readQueue(workspaceId: string): QueueSnapshot {
  const master = getActiveMasterMission(workspaceId) ?? listMasterMissions(workspaceId, 1)[0] ?? null;
  const items = master ? listBacklog(workspaceId, master.id).map(entry) : [];
  const missionIds = [...new Set(items.map((item) => item.missionId).filter((id): id is string => Boolean(id)))];
  return {
    workspaceId,
    masterId: master?.id ?? null,
    masterStatus: master?.status ?? null,
    knownWorkspaces: inspectWorkerWorkspace({ workspaceId, allowForeign: true }).knownWorkspaces,
    items,
    missions: missionsOf(workspaceId, missionIds),
  };
}

/**
 * Queue one item that needs no model and no network, so a run proves the queue
 * path and nothing else. Returns the item it created, ready to be picked up by a
 * later run.
 */
export function seedQueueItem(input: { workspaceId: string; actor: string; key?: string }): { masterId: string; item: QueueEntry } {
  const key = input.key ?? 'queue-block';
  const master = getActiveMasterMission(input.workspaceId) ?? registerMasterMission(input.workspaceId, {
    key,
    title: 'Mission queue',
    objective: 'Keep one queue of work that a runner picks up and executes without a person.',
    objectives: [{
      title: 'Queue drain',
      priority: 100,
      milestones: [{ title: 'One queued item executes', acceptance: ['The item has a mission and evidence'] }],
      backlog: [],
    }],
  }, input.actor);
  const item = addBacklogItem(input.workspaceId, master.id, {
    title: 'Queued item for the runner',
    objective: 'Summarize the queued item that a runner must pick up and execute without a person.',
    kind: 'verification',
    track: 'generic',
    priority: 100,
    requiresModel: false,
    status: 'ready',
  }, input.actor);
  return { masterId: master.id, item: entry(item) };
}

/**
 * Whether a tick's reason is one the block cannot clear by trying the next item.
 *
 * `execution budget stop:` was missing from this list, and block 40 is what that cost:
 * twelve ticks, each blocked at "daily mission limit reached (24/24)", each treated as a
 * fact about one item rather than about the whole drain, so the drain walked every tick
 * it had and the block reported a spent budget. A budget stop is a fact about the block,
 * not about the item in front of it, and the same is true of the three that were already
 * here. Exported so a test can ask about the exact string a block printed.
 */
export function isPermanentBlockReason(reason: string): boolean {
  return /^(model_unavailable|budget:|resource:|chain:|execution budget stop:)/u.test(reason);
}

/**
 * A budget reading, as much of one as a comparison needs.
 */
export interface BudgetReading {
  allowed: boolean;
  missionsToday: number;
  stopReason: string | null;
}

/**
 * Whether the block's own budget reading and the drain's contradict each other.
 *
 * Block 40 printed "missionsToday 0 of 24, allowed true" at 20:46:32 and then had every
 * drain tick refused with "daily mission limit reached (24/24)" from 20:46:33. Two readings
 * of the same limit, one second apart, opposite answers - and the block treated the second
 * as a spent budget and sat on it. A disagreement between two readings of one limit is a
 * fault in the reading, not a condition of the queue, so it is named as one and the block
 * stops on it. Two readings that agree that the budget is spent are not a disagreement:
 * that is the budget doing its job, and the drain stops after one tick either way.
 */
export function budgetDisagreement(pre: BudgetReading, ticks: Array<{ action: string; reason?: string | null }>): string | null {
  const refusedAt = ticks.findIndex((tick) => tick.action === 'blocked' && /^execution budget stop:/u.test(String(tick.reason ?? '')));
  if (refusedAt < 0) return null;
  if (!pre.allowed) return null;
  /* The drain's own work spends the same budget, and it spends it inside this drain: block 43
     read 15 missions used, executed 9, and was then refused at "daily mission limit reached
     (24/24)" - 15 plus 9 is 24, so the second reading was the first one plus the work between
     them. Comparing the two as if they were taken at one instant made the cap look like a
     contradiction and stopped the block on its own arithmetic. A refusal is only a
     disagreement when the cap it names is above what the drain itself could have reached. */
  const executedBefore = ticks.slice(0, refusedAt).filter((tick) => tick.action === 'executed').length;
  const cap = Number(/\((\d+)\/(\d+)\)/u.exec(String(ticks[refusedAt]?.reason ?? ''))?.[2] ?? Number.NaN);
  if (Number.isFinite(cap) && pre.missionsToday + executedBefore >= cap) return null;
  const refused = ticks[refusedAt];
  return `the block read the budget as allowed (${pre.missionsToday} mission(s) today, no stop reason) and the drain was refused by the same limit: ${String(refused?.reason ?? '').slice(0, 200)}`;
}

/**
 * Drain the queue the way a runner should: read it, tick with execution on until
 * nothing is ready or running, then read it again. `execute: false` exists so a
 * test can measure the worker's current behaviour against this one; the script
 * never passes it.
 */
export async function drainQueue(input: {
  workspaceId: string; actor: string; maxTicks?: number; budgetMs?: number; execute?: boolean;
}): Promise<DrainResult> {
  const maxTicks = Math.max(1, input.maxTicks ?? 5);
  const budgetMs = Math.max(1_000, input.budgetMs ?? 180_000);
  const execute = input.execute ?? true;
  const startedAt = Date.now();
  rearmTimeoutFailures(input.workspaceId, input.actor);
  rearmPlanRefusals(input.workspaceId, input.actor);
  /* The machine chooses its own next question only when there is nothing left to take. That is
     the whole of "it never competes with queued work": the check is the queue itself, not a
     priority or a promise, so a ready item means no proposal is made at all. */
  let proposed: ProposalOutcome | null = null;
  const claimable = readQueue(input.workspaceId).items.some((item) => item.status === 'ready' || item.status === 'pending');
  if (!claimable) {
    const master = getActiveMasterMission(input.workspaceId);
    if (master) {
      proposed = proposeFromHealth({ workspaceId: input.workspaceId, masterId: master.id, actor: input.actor });
      if (proposed.proposed) {
        console.log(`PROPOSAL ${JSON.stringify({
          workspaceId: input.workspaceId, itemId: proposed.itemId, fingerprint: proposed.candidate?.fingerprint ?? null,
          file: proposed.candidate?.file ?? null, proven: proposed.candidate?.proven ?? null,
          unblocks: proposed.candidate?.unblocks ?? null, untried: proposed.candidate?.untried ?? null,
          considered: proposed.considered, reason: proposed.reason.slice(0, 300),
        })}`);
      }
    }
  }
  const before = readQueue(input.workspaceId);
  const ticks: QueueTick[] = [];
  let stoppedBecause = 'nothing left to do';
  /* A tick that blocks an item for a reason the block cannot clear - no model, no budget,
     resource pressure - must not spend the next tick on the next item to block it too.
     That is what happened on 14 December: three ticks, three items turned from ready to
     blocked, nothing executed, and four ready items never reached. The drain now stops and
     says which reason stopped it, so a stopped block explains itself in one line. */
  const permanentBlock = isPermanentBlockReason;
  let blockedBy: string | null = null;
  for (let tick = 1; tick <= maxTicks; tick += 1) {
    const queue = readQueue(input.workspaceId);
    if (!queue.items.some((item) => OPEN_STATUSES.has(item.status))) { stoppedBecause = 'the queue has nothing pending, ready or running'; break; }
    if (Date.now() - startedAt > budgetMs) { stoppedBecause = `budget of ${budgetMs} ms spent`; break; }
    const result = await missionRuntimeTick({ workspaceId: input.workspaceId, masterId: queue.masterId ?? undefined, actor: input.actor, execute });
    ticks.push({
      tick,
      action: result.action,
      reason: result.reason,
      backlogId: result.backlogId,
      missionId: result.missionId,
      reconciled: { ...result.reconciled },
    });
    if (result.action === 'blocked' && permanentBlock(String(result.reason ?? ''))) {
      blockedBy = String(result.reason ?? '').slice(0, 200);
      stoppedBecause = `an item cannot run in this block: ${blockedBy}`;
      break;
    }
    if (tick === maxTicks) stoppedBecause = `tick cap of ${maxTicks} reached`;
  }
  const after = readQueue(input.workspaceId);
  const wasOpen = before.items.some((item) => OPEN_STATUSES.has(item.status));
  const stillOpen = after.items.some((item) => OPEN_STATUSES.has(item.status));
  return { before, after, ticks, drained: wasOpen && !stillOpen, stoppedBecause, blockedBy, proposed };
}

/** The counts a log may carry: ids, statuses, counts. Never output or reasons. */
export function summarizeQueue(snapshot: QueueSnapshot): Record<string, unknown> {
  return {
    workspaceId: snapshot.workspaceId,
    masterId: snapshot.masterId,
    masterStatus: snapshot.masterStatus,
    /* The same rule as the log: an item at the gate is awaiting approval, not running.
       A blocked item carries its reason, because a reader has to be able to tell a queue
       that is waiting from a queue that cannot move without opening the database. */
    items: snapshot.items.map((item) => ({
      id: item.id,
      status: item.missionId && snapshot.missions.some((mission) => mission.id === item.missionId && mission.status === 'awaiting_approval') ? 'awaiting_approval' : item.status,
      missionId: item.missionId, attempts: item.attempts, requiresModel: item.requiresModel,
      ...(item.blockerReason ? { blockedBecause: item.blockerReason.slice(0, 200) } : {}),
    })),
    missions: snapshot.missions.map((mission) => ({ id: mission.id, status: mission.status, artifactId: mission.artifactId, outcomeStatus: mission.outcomeStatus })),
  };
}
