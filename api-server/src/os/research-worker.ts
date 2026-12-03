/**
 * The research runner.
 *
 * Kept deliberately separate from `worker.ts`: the operational loop must stay fast and its
 * cadence must not be set by how long a benchmark takes. This loop owns the other side of the
 * queue — it claims durable jobs and runs them, one at a time by default, within a wall-clock
 * budget per cycle, and it can be stopped between jobs.
 *
 * Because the queue is a table, several of these can run at once; the concurrency limit is
 * enforced inside the claim transaction rather than by coordination between processes.
 *
 * Stopping is a between-jobs affair. Aborting does not kill an experiment that is already running:
 * a half-run benchmark produces no evidence, and the job it belongs to would have to be re-run
 * anyway. It stops the loop from *starting* the next one, and the queue holds the rest.
 */

import { drainResearchJobs, researchJobSnapshot, type ResearchJob } from './research-jobs.js';
import { drainSelfImprovementJobs, executeResearchJob, selfImprovementTick } from './self-improvement.js';

export interface ResearchCycleSummary {
  enqueued: boolean;
  ran: number;
  completed: number;
  failed: number;
  requeued: number;
  cancelled: number;
  stoppedBy: string;
}

export interface ResearchWorkerOptions {
  workspaceId: string;
  actor?: string;
  owner?: string;
  intervalMs?: number;
  maxJobsPerCycle?: number;
  budgetMs?: number;
  signal?: AbortSignal;
  /** enqueue the next pending candidate before draining, so the queue keeps itself fed */
  autoEnqueue?: boolean;
  /** false starts nothing and returns an inert handle — used where research must not run */
  enabled?: boolean;
  /**
   * Where the evaluator runs. Default is `process` when the database is file-backed: the
   * operational worker shares its thread with everything else it does, and a synchronous benchmark
   * would take that thread for minutes.
   */
  mode?: 'inline' | 'process';
  onCycle?: (summary: ResearchCycleSummary) => void;
}

export interface ResearchWorkerHandle {
  stop: () => void;
  done: Promise<void>;
  /** run exactly one cycle; used by tests and by callers that schedule their own ticks */
  cycle: () => Promise<ResearchCycleSummary>;
}

export function normalizeResearchIntervalMs(value: number | string | undefined): number {
  const parsed = typeof value === 'number' ? value : Number(value ?? Number.NaN);
  if (!Number.isFinite(parsed)) return 30_000;
  return Math.min(Math.max(Math.floor(parsed), 1_000), 60 * 60_000);
}

export async function runResearchCycle(options: ResearchWorkerOptions): Promise<ResearchCycleSummary> {
  const actor = options.actor ?? 'research-worker';
  let enqueued = false;
  if (options.autoEnqueue !== false) {
    const tick = await selfImprovementTick({ workspaceId: options.workspaceId, actor });
    enqueued = Boolean(tick.jobId && tick.acted);
  }
  const drained = await drainSelfImprovementJobs({
    workspaceId: options.workspaceId,
    actor,
    owner: options.owner ?? `research-${process.pid}`,
    maxJobs: options.maxJobsPerCycle ?? 2,
    budgetMs: options.budgetMs ?? 120_000,
    mode: options.mode,
    signal: options.signal,
  });
  return { enqueued, ...drained };
}

export function startResearchWorker(options: ResearchWorkerOptions): ResearchWorkerHandle {
  const intervalMs = normalizeResearchIntervalMs(options.intervalMs);
  const controller = new AbortController();
  const signal = options.signal ?? controller.signal;
  if (options.enabled === false) {
    // an inert handle, so a caller that disables research needs no special case
    const idle: ResearchCycleSummary = { enqueued: false, ran: 0, completed: 0, failed: 0, requeued: 0, cancelled: 0, stoppedBy: 'empty' };
    return { stop: () => undefined, done: Promise.resolve(), cycle: async () => idle };
  }
  let stopped = false;
  const stop = () => { stopped = true; controller.abort(); };

  const cycle = async () => {
    const summary = await runResearchCycle({ ...options, signal });
    options.onCycle?.(summary);
    return summary;
  };

  const done = (async () => {
    while (!stopped && !signal.aborted) {
      try {
        await cycle();
      } catch {
        // a failing cycle must not kill the loop: the jobs it did not run stay queued, and the
        // next cycle reclaims whatever it lost by lease expiry
      }
      if (stopped || signal.aborted) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, intervalMs);
        timer.unref?.();
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
    }
  })();

  return { stop, done, cycle };
}

/** A one-shot run for scripts and tests: enqueue, drain what is available, report. */
export async function runResearchOnce(options: ResearchWorkerOptions): Promise<ResearchCycleSummary> {
  return runResearchCycle(options);
}

export { researchJobSnapshot, drainResearchJobs, executeResearchJob };
export type { ResearchJob };
