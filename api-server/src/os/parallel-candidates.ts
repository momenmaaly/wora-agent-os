/**
 * Several candidate repairs for one defect, each verified on its own.
 *
 * A single model plan is one draw. Running three candidates and keeping the one
 * that passes its own verification raises the pass rate without pretending
 * anything about the model, and it produces something more useful than a
 * failure: a record of what the other two tried and why they lost.
 *
 * Two rules are structural here, not conventions:
 *   - A candidate that fails its own verification is never a pass, and it is
 *     never promoted because it was the only one that ran.
 *   - Two candidates never write to the same workspace at the same time. Each
 *     candidate declares the workspace it writes to, and a per-workspace lock
 *     serialises anything that shares one.
 */
import { createHash } from 'node:crypto';

export interface CandidateSpec {
  id: string;
  /** The tool input the candidate would run, kept for the record. */
  toolInput: Record<string, unknown>;
  rationale?: string;
  provider?: string | null;
  model?: string | null;
}

export interface CandidateOutcome {
  id: string;
  ok: boolean;
  reason: string;
  /** Why a candidate was dropped before it ran, e.g. a protected write. */
  rejectedBeforeRun?: string | null;
  evidence?: Record<string, unknown>;
  /** When this candidate started and finished, in epoch milliseconds. */
  startedAt?: number;
  finishedAt?: number;
}

export interface ParallelCandidateResult {
  winner: CandidateSpec | null;
  outcomes: CandidateOutcome[];
  /** How many candidates were handed in, including ones rejected before running. */
  considered: number;
  /** How many were in flight at the same moment, measured from the run itself. */
  maxConcurrency: number;
}

/** The workspace key a candidate writes to. Same key means serialise. */
export type IsolationKey = (spec: CandidateSpec) => string;

export interface RunParallelInput {
  candidates: CandidateSpec[];
  /** Runs one candidate and returns whether its own verification passed. */
  run: (spec: CandidateSpec) => Promise<{ ok: boolean; reason?: string; evidence?: Record<string, unknown> }>;
  isolation: IsolationKey;
  /** How many candidates may run at once. Default 3. */
  concurrency?: number;
  /** A candidate refused before it runs, with the reason. */
  reject?: (spec: CandidateSpec) => string | null;
  /**
   * Stop handing candidates to `run` once one has verified, and record the rest
   * as not run. For a tool whose success is written into a shared tree, a later
   * candidate would run against a tree the winner already fixed, and its failure
   * would say nothing about the candidate.
   */
  stopAfterWinner?: boolean;
}

function uniqueId(spec: CandidateSpec): string {
  if (spec.id && spec.id.trim()) return spec.id.trim();
  return `cand_${createHash('sha256').update(JSON.stringify(spec.toolInput)).digest('hex').slice(0, 10)}`;
}

/**
 * How many candidates were in flight at the same moment, measured from when each
 * one started and finished. A configured concurrency is not evidence that the run
 * reached it, so this is computed from what happened rather than from what was
 * asked for.
 */
export function peakConcurrency(outcomes: Array<{ startedAt?: number; finishedAt?: number }>): number {
  const events: Array<{ at: number; delta: number }> = [];
  for (const outcome of outcomes) {
    if (typeof outcome.startedAt !== 'number' || typeof outcome.finishedAt !== 'number') continue;
    // A candidate that started and finished inside one millisecond was still in
    // flight; it is given the millisecond it occupied rather than counted as zero.
    events.push({ at: outcome.startedAt, delta: 1 }, { at: Math.max(outcome.finishedAt, outcome.startedAt + 1), delta: -1 });
  }
  // Ends sort before starts at the same millisecond: one candidate finishing as
  // another begins is not two in flight.
  events.sort((a, b) => a.at - b.at || a.delta - b.delta);
  let current = 0;
  let peak = 0;
  for (const event of events) {
    current += event.delta;
    if (current > peak) peak = current;
  }
  return peak;
}

/**
 * Runs the candidates, keeps the first that verifies, and records every loser.
 * Nothing about the winner is assumed from the order it was handed in: an
 * earlier candidate that fails cannot block a later one that passes.
 */
export async function runParallelCandidates(input: RunParallelInput): Promise<ParallelCandidateResult> {
  const concurrency = Math.max(1, Math.min(input.concurrency ?? 3, 8));
  const candidates = input.candidates.map((spec) => ({ ...spec, id: uniqueId(spec) }));
  const outcomes: CandidateOutcome[] = [];
  const seen = new Set<string>();
  const queue: CandidateSpec[] = [];
  for (const spec of candidates) {
    if (seen.has(spec.id)) continue;
    seen.add(spec.id);
    queue.push(spec);
  }

  // Rejections happen up front so a refused candidate never occupies a slot.
  const runnable: CandidateSpec[] = [];
  for (const spec of queue) {
    const rejection = input.reject?.(spec) ?? null;
    if (rejection) outcomes.push({ id: spec.id, ok: false, reason: rejection, rejectedBeforeRun: rejection });
    else runnable.push(spec);
  }

  const locks = new Map<string, Promise<void>>();
  let winner: CandidateSpec | null = null;

  /** Serialises per workspace: a second candidate for the same key waits. */
  const withLock = async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const previous = locks.get(key) ?? Promise.resolve();
    let release: () => void = () => {};
    const current = new Promise<void>((resolve) => { release = resolve; });
    locks.set(key, previous.then(() => current));
    await previous;
    try { return await work(); } finally { release(); }
  };

  let cursor = 0;
  const stopAfterWinner = input.stopAfterWinner === true;
  const worker = async (): Promise<void> => {
    for (;;) {
      if (stopAfterWinner && winner) return;
      const index = cursor;
      cursor += 1;
      const spec = runnable[index];
      if (!spec) return;
      const key = input.isolation(spec);
      const outcome = await withLock(key, async (): Promise<CandidateOutcome> => {
        // Checked inside the lock, not before it: with several workers queued on
        // one repository, a candidate that was already handed out must still see
        // that the tree has been fixed before it runs against it.
        if (stopAfterWinner && winner) {
          return { id: spec.id, ok: false, reason: 'not run: an earlier candidate already proved itself', rejectedBeforeRun: 'an earlier candidate already proved itself' };
        }
        const startedAt = Date.now();
        try {
          const result = await input.run(spec);
          return { id: spec.id, ok: result.ok === true, reason: result.reason ?? (result.ok ? 'verified' : 'failed its own verification'), evidence: result.evidence, startedAt, finishedAt: Date.now() };
        } catch (error) {
          return { id: spec.id, ok: false, reason: `the candidate threw: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`, startedAt, finishedAt: Date.now() };
        }
      });
      outcomes.push(outcome);
      if (outcome.ok && !winner) winner = spec;
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, runnable.length)) }, () => worker()));

  if (stopAfterWinner && winner) {
    const ran = new Set(outcomes.map((outcome) => outcome.id));
    for (const spec of runnable) {
      if (ran.has(spec.id)) continue;
      outcomes.push({ id: spec.id, ok: false, reason: 'not run: an earlier candidate already proved itself', rejectedBeforeRun: 'an earlier candidate already proved itself' });
    }
  }

  // The record is ordered the way the candidates were handed in, so a reader can
  // see the attempt order rather than the completion order.
  const order = new Map(queue.map((spec, index) => [spec.id, index]));
  outcomes.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return { winner, outcomes, considered: queue.length, maxConcurrency: peakConcurrency(outcomes) };
}

/** One line per candidate for a decision record or a step summary. */
export function candidateSummary(result: ParallelCandidateResult): string[] {
  return result.outcomes.map((outcome) => `${outcome.id}: ${outcome.ok ? 'passed' : 'failed'} — ${outcome.reason}`);
}
