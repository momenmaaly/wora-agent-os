/**
 * WORA OS — opt-in durable mission worker.
 *
 * This is not a distributed scheduler. It is a small, explicit worker loop over
 * the existing SQLite-backed missions, task leases and checkpoints. It can be
 * run as a separate process with `npm run worker:os`; the API process remains
 * usable without it. Task leases still prevent duplicate side effects when more
 * than one worker is started against the same database.
 */
import { audit, getOsDb, nowIso } from './db.js';
import { executeMission } from './orchestrator.js';
import { getExecutionLimits, listTaskLeases, claimMissionLease, releaseMissionLease, listMissionLeases } from './task-queue.js';
import { recoveryReport } from './recovery.js';
import { autonomyTick, getAutonomyState } from './autonomy.js';
import { briefingTick } from './briefing.js';
import { approvalAttentionTick } from './approval-attention.js';
import { noteDeliveredNotice } from './owner-inbox.js';
import { continuousTestStatus, heartbeatContinuousTest, touchContinuousTest } from './operations.js';
import { experimentTick } from './experiment.js';
import { asiExperimentTick } from './asi-experiments.js';
import { getAsiProgram } from './asi-program.js';
import { researchLoopTick } from './research-loop.js';
import { missionRuntimeTick } from './mission-runtime.js';
import { selfImprovementTick, seedGeneralizationResearch, seedContinualResearch, seedCrossDomainResearch, seedCausalResearch, seedCausalLatentResearch, seedCausalNonStationaryResearch, seedCausalFeedbackResearch, seedCausalRepresentationResearch, seedCausalLagOrderResearch } from './self-improvement.js';
import { executionBudgetSnapshot } from './execution-budget.js';
import { normalizeWorkerIntervalMs } from './worker-health.js';
import { ownerRetryDecision, ownerRetryPolicy } from './retry-policy.js';
import {
  beginSchedulerTick, finishSchedulerTick, newWorkerBootId, resourceObservability, resourcePressure,
  schedulerTickStatus, type SchedulerTickWork,
} from './scheduler-ticks.js';

export interface WorkerStatus {
  mode: 'opt-in-worker';
  durableStore: boolean;
  workerBootId: string;
  schedulerTicks: true;
  missionLease: true;
  taskLeases: true;
  checkpoints: true;
  independentWorkers: 'supported-with-sqlite-serialization';
  limitations: string[];
}

export interface WorkerRunResult {
  workspaceId: string | null;
  attempted: string[];
  completed: string[];
  failed: string[];
  skipped: string[];
  budgetStopped: string[];
  resourceStopped: string[];
  /** Owner missions skipped because their backoff window has not elapsed. */
  retryDeferred: string[];
  /** Owner missions paused because they reached the failed-run cap. */
  retryExhausted: string[];
  work: SchedulerTickWork;
}

const WORKER_BOOT_ID = newWorkerBootId();

export function workerStatus(): WorkerStatus {
  return {
    mode: 'opt-in-worker',
    durableStore: process.env['WORA_OS_DB'] !== ':memory:',
    workerBootId: WORKER_BOOT_ID,
    schedulerTicks: true,
    missionLease: true,
    taskLeases: true,
    checkpoints: true,
    independentWorkers: 'supported-with-sqlite-serialization',
    limitations: [
      'SQLite WAL serializes writes; workers are separate write clients protected by mission and task leases, not a distributed queue.',
      'Mission leases prevent two workers from executing the same mission, but there is no cross-host consensus or queue.',
      'A worker process killed mid-tool leaves a started checkpoint; idempotent tools may retry, side-effecting tools require manual review.',
      'No paid queue or external service is required or configured.',
    ],
  };
}

/** Failed-run count and the most recent finish time for one mission. */
function ownerRetryState(db: ReturnType<typeof getOsDb>, missionId: string): { failedRuns: number; lastFinishedAt: string | null } {
  const failed = db.prepare("SELECT COUNT(*) AS n FROM os_runs WHERE mission_id = ? AND status IN ('failed', 'interrupted')").get(missionId) as { n?: number } | undefined;
  const last = db.prepare('SELECT finished_at FROM os_runs WHERE mission_id = ? AND finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1').get(missionId) as { finished_at?: string } | undefined;
  return { failedRuns: Number(failed?.n ?? 0), lastFinishedAt: last?.finished_at ?? null };
}

function runnableMissions(workspaceId: string | null): Array<{ id: string; workspace_id: string; status: string; requested_by: string }> {
  const db = getOsDb();
  const rows = workspaceId
    ? db.prepare("SELECT id, workspace_id, status, requested_by FROM os_missions WHERE workspace_id = ? AND status IN ('failed', 'running', 'planning') ORDER BY updated_at ASC LIMIT 50").all(workspaceId)
    : db.prepare("SELECT id, workspace_id, status, requested_by FROM os_missions WHERE status IN ('failed', 'running', 'planning') ORDER BY updated_at ASC LIMIT 50").all();
  return rows as Array<{ id: string; workspace_id: string; status: string; requested_by: string }>;
}

/** Execute at most `maxMissions` resumable failed missions once. */
export async function runWorkerOnce(options: { workspaceId?: string | null; actor?: string; maxMissions?: number } = {}): Promise<WorkerRunResult> {
  const workspaceId = options.workspaceId ?? null;
  const work: SchedulerTickWork = {};
  let tick: { tickId: string } | null = null;
  if (workspaceId) {
    try { tick = beginSchedulerTick({ workspaceId, schedulerId: options.actor ?? 'durable-worker', workerBootId: WORKER_BOOT_ID }); }
    catch { tick = null; }
  }
  try {
    const result = await runWorkerCycle(options, work);
    if (tick && workspaceId) {
      try { finishSchedulerTick({ tickId: tick.tickId, workspaceId, status: 'completed', work }); } catch { /* tick evidence failure must not lose completed work */ }
    }
    return result;
  } catch (error) {
    if (tick && workspaceId) {
      try { finishSchedulerTick({ tickId: tick.tickId, workspaceId, status: 'failed', work, error: error instanceof Error ? error.message : String(error) }); }
      catch { /* preserve the original error */ }
    }
    throw error;
  }
}

async function runWorkerCycle(options: { workspaceId?: string | null; actor?: string; maxMissions?: number }, work: SchedulerTickWork): Promise<WorkerRunResult> {
  const workspaceId = options.workspaceId ?? null;
  const maxMissions = Math.min(Math.max(options.maxMissions ?? 1, 1), 10);
  const result: WorkerRunResult = { workspaceId, attempted: [], completed: [], failed: [], skipped: [], budgetStopped: [], resourceStopped: [], retryDeferred: [], retryExhausted: [], work };
  if (workspaceId) heartbeatContinuousTest(workspaceId);
  const pressure = workspaceId ? resourcePressure(workspaceId) : null;
  const resourceHeld = pressure?.blocked === true;
  if (resourceHeld) {
    work.resourceHeld = pressure.reasons;
    result.resourceStopped.push('workspace');
  }
  // The durable master-mission runtime creates or reconciles its next real
  // mission before the worker scans the queue, so a newly selected backlog item
  // can execute in this same cycle. It uses the existing mission/task leases.
  if (workspaceId && !resourceHeld) {
    try {
      const runtime = await withProgressHeartbeat(workspaceId, () => missionRuntimeTick({ workspaceId, actor: options.actor ?? 'os-worker', execute: false }));
      work.missionRuntimeActed = runtime.acted;
      work.missionRuntimeReason = runtime.reason;
    } catch { /* master-mission failure must not stop recovery work */ }
  }
  /* Every runnable mission is a candidate; the cap counts missions this cycle
     actually executes. Slicing first let one deferred or skipped mission at the
     head of the queue starve everything behind it: with the default cap of one,
     a mission waiting out its retry backoff consumed the only slot every cycle
     and later missions were never attempted at all. */
  const candidates = runnableMissions(workspaceId);
  // Autonomous discovery is a separate opt-in state; this is a no-op until the
  // owner enables it. It creates a cited research mission, then the normal
  // worker path owns execution on the next cycle.
  if (workspaceId && !resourceHeld) {
    try {
      const autonomy = await withProgressHeartbeat(workspaceId, () => autonomyTick({ workspaceId, actor: options.actor ?? 'os-worker' }));
      work.autonomyActed = autonomy.acted;
    } catch { /* autonomy failure must not stop recovery work */ }
    try {
      const briefing = await withProgressHeartbeat(workspaceId, () => briefingTick({ workspaceId, actor: options.actor ?? 'os-worker' }));
      work.briefingActed = briefing.acted;
    } catch { /* briefing generation/delivery must not stop recovery work */ }
    // An approval nobody hears about is a blocked mission that looks like an
    // idle one. Retire the expired requests, then say so once.
    try {
      const approvals = await withProgressHeartbeat(workspaceId, () => approvalAttentionTick({ workspaceId, actor: options.actor ?? 'os-worker' }));
      work.approvalAttentionActed = approvals.acted;
      // A notice he can answer is only answerable if the reply can be resolved
      // back to the rows it numbered. Record that mapping when the message was
      // delivered, in the same store the reply is read from.
      if (approvals.notification?.delivered && approvals.numbered.length) {
        noteDeliveredNotice({ workspaceId, notification: approvals.notification, approvalIds: approvals.numbered });
      }
    } catch { /* approval notification must not stop recovery work */ }
    try {
      const experiment = await withProgressHeartbeat(workspaceId, () => experimentTick({ workspaceId, actor: options.actor ?? 'os-worker' }));
      work.experimentActed = experiment.acted;
    } catch { /* experiment failure must not stop recovery work */ }
    try {
      if (getAutonomyState(workspaceId).enabled && getAsiProgram(workspaceId)) {
        const asi = await withProgressHeartbeat(workspaceId, () => asiExperimentTick({ workspaceId, actor: options.actor ?? 'os-worker' }));
        work.asiExperimentActed = asi.acted;
      }
    } catch { /* ASI experiment failure must not stop recovery work */ }
    try {
      const research = await withProgressHeartbeat(workspaceId, () => researchLoopTick({ workspaceId, actor: options.actor ?? 'os-worker' }));
      work.researchActed = research.acted;
      work.researchCycleId = research.cycle?.id ?? null;
      work.researchRunId = research.run?.id ?? null;
      work.researchStatus = research.run?.status ?? research.cycle?.status ?? null;
      work.researchResult = research.run?.result ?? null;
    } catch { /* research-loop failure must not stop recovery work */ }
    try {
      const seeded = seedGeneralizationResearch(workspaceId, options.actor ?? 'os-worker');
      work.generalizationSeeded = seeded?.key ?? null;
      const continualSeeded = seedContinualResearch(workspaceId, options.actor ?? 'os-worker');
      work.continualSeeded = continualSeeded?.key ?? null;
      const crossDomainSeeded = seedCrossDomainResearch(workspaceId, options.actor ?? 'os-worker');
      work.crossDomainSeeded = crossDomainSeeded?.key ?? null;
      const causalSeeded = seedCausalResearch(workspaceId, options.actor ?? 'os-worker');
      work.causalSeeded = causalSeeded?.key ?? null;
      const causalLatentSeeded = seedCausalLatentResearch(workspaceId, options.actor ?? 'os-worker');
      work.causalLatentSeeded = causalLatentSeeded?.key ?? null;
      const causalNonStationarySeeded = seedCausalNonStationaryResearch(workspaceId, options.actor ?? 'os-worker');
      work.causalNonStationarySeeded = causalNonStationarySeeded?.key ?? null;
      const causalFeedbackSeeded = seedCausalFeedbackResearch(workspaceId, options.actor ?? 'os-worker');
      work.causalFeedbackSeeded = causalFeedbackSeeded?.key ?? null;
      const causalRepresentationSeeded = seedCausalRepresentationResearch(workspaceId, options.actor ?? 'os-worker');
      work.causalRepresentationSeeded = causalRepresentationSeeded?.key ?? null;
      const causalLagOrderSeeded = seedCausalLagOrderResearch(workspaceId, options.actor ?? 'os-worker');
      work.causalLagOrderSeeded = causalLagOrderSeeded?.key ?? null;
    } catch { /* research seeding must not stop recovery work */ }
    try {
      const improvement = await withProgressHeartbeat(workspaceId, () => selfImprovementTick({ workspaceId, actor: options.actor ?? 'os-worker' }));
      // the tick only queues research now: the benchmark itself runs in the research runner,
      // so this cycle stays bounded no matter how expensive the experiment is
      work.selfImprovementActed = improvement.acted;
      work.selfImprovementCandidate = improvement.candidateKey ?? null;
      work.selfImprovementStatus = improvement.jobStatus ?? improvement.status ?? null;
      work.selfImprovementNext = improvement.nextCandidateKey ?? null;
      work.researchJobId = improvement.jobId ?? null;
    } catch { /* self-improvement failure must not stop recovery work */ }
  }
  const budget = workspaceId ? executionBudgetSnapshot(workspaceId) : null;
  let executedThisCycle = 0;
  for (const mission of candidates) {
    if (executedThisCycle >= maxMissions) break;
    const db = getOsDb();
    const missionBudget = budget ?? executionBudgetSnapshot(mission.workspace_id);
    const autonomousMission = mission.requested_by === 'autonomy' || mission.requested_by === 'mission-runtime';
    if (autonomousMission && resourceHeld) {
      result.resourceStopped.push(mission.id);
      continue;
    }
    if (autonomousMission && !missionBudget.allowed) {
      result.budgetStopped.push(mission.id);
      continue;
    }
    const runCount = Number((db.prepare('SELECT COUNT(*) AS n FROM os_runs WHERE mission_id = ?').get(mission.id) as { n?: number } | undefined)?.n ?? 0);
    if (autonomousMission && runCount >= missionBudget.limits.maxTaskRunsPerMission) {
      result.budgetStopped.push(mission.id);
      continue;
    }
    /* Owner missions are never budget-gated — they must stay available when the
       autonomous loop is stopped — but they are capped and backed off so a
       deterministic failure cannot be retried on every interval forever. */
    if (!autonomousMission) {
      const retry = ownerRetryDecision({
        ...ownerRetryState(db, mission.id),
        policy: ownerRetryPolicy(process.env),
      });
      if (retry.exhausted) {
        result.retryExhausted.push(mission.id);
        const paused = db.prepare("UPDATE os_missions SET status = 'paused', summary = ?, updated_at = ? WHERE id = ? AND status IN ('failed', 'running', 'planning')")
          .run(`Automatic retries stopped after ${retry.failedRuns} failed runs. Fix the cause and resume the mission, or raise WORA_OWNER_MISSION_MAX_FAILED_RUNS.`, nowIso(), mission.id);
        if (Number(paused.changes) > 0) {
          audit(db, { workspaceId: mission.workspace_id, actor: 'os-worker', action: 'mission.retry_exhausted', subject: mission.id, detail: { failedRuns: retry.failedRuns, reason: retry.reason } });
        }
        continue;
      }
      if (!retry.allowed) {
        result.retryDeferred.push(mission.id);
        continue;
      }
    }
    const tasks = db.prepare('SELECT status, detail FROM os_tasks WHERE mission_id = ?').all(mission.id) as Array<{ status: string; detail: string }>;
    const resumable = tasks.some((task) => ['created', 'planned', 'assigned', 'running'].includes(task.status))
      || tasks.some((task) => task.status === 'blocked' && /interrupted|orphaned_assignment|lease_expired/u.test(task.detail))
      || tasks.some((task) => task.status === 'failed');
    if (!resumable) {
      result.skipped.push(mission.id);
      continue;
    }
    const owner = options.actor === 'os-worker' ? `os-worker:${process.pid}:${mission.id}` : `${options.actor ?? 'worker'}:${process.pid}:${mission.id}`;
    const lease = claimMissionLease({ workspaceId: mission.workspace_id, missionId: mission.id, ownerId: owner, ttlMs: getExecutionLimits(mission.workspace_id).leaseTtlMs });
    if (!lease) { result.skipped.push(mission.id); continue; }
    result.attempted.push(mission.id);
    executedThisCycle += 1;
    try {
      await withProgressHeartbeat(mission.workspace_id, () => executeMission(mission.id, options.actor ?? 'os-worker', {
        missionLeaseOwner: owner, skipMissionLease: true,
        missionLeaseTtlMs: getExecutionLimits(mission.workspace_id).leaseTtlMs,
      }));
      const status = (db.prepare('SELECT status FROM os_missions WHERE id = ?').get(mission.id) as { status?: string } | undefined)?.status;
      if (status === 'completed') result.completed.push(mission.id);
      else result.failed.push(mission.id);
    } catch {
      result.failed.push(mission.id);
    } finally {
      releaseMissionLease({ workspaceId: mission.workspace_id, missionId: mission.id, ownerId: owner });
    }
  }
  work.attempted = result.attempted;
  work.completed = result.completed;
  work.failed = result.failed;
  work.skipped = result.skipped;
  work.budgetStopped = result.budgetStopped;
  work.resourceStopped = result.resourceStopped;
  return result;
}

export interface WorkerHandle {
  stop: () => void;
  done: Promise<void>;
}

async function withProgressHeartbeat<T>(workspaceId: string, task: () => Promise<T>): Promise<T> {
  const progressMs = Math.max(1_000, Math.floor(normalizeWorkerIntervalMs(process.env['WORA_OS_WORKER_INTERVAL_MS']) / 3));
  const timer = setInterval(() => {
    try { touchContinuousTest(workspaceId); } catch { /* health check will report a stale heartbeat */ }
  }, progressMs);
  timer.unref?.();
  try {
    return await task();
  } finally {
    clearInterval(timer);
  }
}

/** Start an opt-in polling worker. Abort or stop() is graceful between cycles. */
export function startWorker(options: { workspaceId?: string | null; actor?: string; intervalMs?: number; maxMissions?: number; signal?: AbortSignal } = {}): WorkerHandle {
  const intervalMs = normalizeWorkerIntervalMs(options.intervalMs ?? process.env['WORA_OS_WORKER_INTERVAL_MS']);
  const controller = new AbortController();
  const signal = options.signal ?? controller.signal;
  let stopped = false;
  const stop = () => { stopped = true; controller.abort(); };
  const done = (async () => {
    while (!stopped && !signal.aborted) {
      await runWorkerOnce({ workspaceId: options.workspaceId ?? null, actor: options.actor, maxMissions: options.maxMissions });
      if (stopped || signal.aborted) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, intervalMs);
        timer.unref?.();
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
    }
  })();
  return { stop, done };
}

export function workerSnapshot(workspaceId: string): Record<string, unknown> {
  return {
    ...workerStatus(),
    limits: getExecutionLimits(workspaceId),
    recovery: recoveryReport(workspaceId),
    continuous: continuousTestStatus(workspaceId),
    scheduler: schedulerTickStatus(workspaceId),
    resources: resourceObservability(workspaceId),
    activeLeases: listTaskLeases(workspaceId).length,
    activeMissionLeases: listMissionLeases(workspaceId).length,
    runnableMissions: runnableMissions(workspaceId).map((mission) => ({ id: mission.id, status: mission.status })),
  };
}
