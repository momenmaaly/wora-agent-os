/**
 * Whether a merge may land now, decided from the checks rather than from intent.
 *
 * On 16 December the merge rule was a sentence in a working agreement - merge one branch at a
 * time, with no main-branch run in flight - and it was broken within the hour by a deadline.
 * A rule that lives in an intention is the same shape as every declared limit that failed in
 * this system: it is asserted, not applied. This is the rule at the point of use: it reads the
 * two main workflows and refuses while either is queued or in progress, naming the one it
 * waited on.
 */
export interface WorkflowRunLike {
  name: string;
  status: string;
  head_sha?: string;
}

export const MERGE_BLOCKING_WORKFLOWS = ['WORA CI', 'WORA os tests'] as const;

export interface MergeDecision {
  allowed: boolean;
  waitedOn: Array<{ name: string; status: string; sha: string }>;
  reason: string;
}

/** Runs as GitHub returns them, newest first, for the main branch. */
export function mergeDecision(runs: readonly WorkflowRunLike[], headSha?: string): MergeDecision {
  const busy = runs
    .filter((run) => (MERGE_BLOCKING_WORKFLOWS as readonly string[]).includes(run.name))
    .filter((run) => !headSha || String(run.head_sha ?? '').startsWith(headSha))
    .filter((run) => run.status === 'queued' || run.status === 'in_progress' || run.status === 'pending' || run.status === 'requested' || run.status === 'waiting')
    .map((run) => ({ name: run.name, status: run.status, sha: String(run.head_sha ?? '').slice(0, 7) }));
  if (!busy.length) {
    return { allowed: true, waitedOn: [], reason: 'no main-branch WORA CI or WORA os tests run is queued or in progress' };
  }
  return {
    allowed: false,
    waitedOn: busy,
    reason: `waiting on ${busy.map((run) => `${run.name} ${run.status} on ${run.sha}`).join(', ')}`,
  };
}
