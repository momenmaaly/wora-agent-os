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
  /** Set on a completed run; 'success' is the only conclusion a merge may build on. */
  conclusion?: string | null;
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

/**
 * The one red a merge may go past, named rather than categorised.
 *
 * On 16 December main's WORA CI went red on a tree whose code was sound: the docker-runtime
 * job failed fetching a Docker Hub token for its base image, first with 401 "incorrect username
 * or password" and then, on a re-run, with 429 "too many failed login attempts for username or
 * IP address". The workflow has no docker login step; those are anonymous pulls from a shared
 * runner IP hitting the registry's throttle. No code change can make that job green, and a
 * re-run extends the lockout.
 *
 * So the exception is written down with a name and two log signatures, not as "external
 * failures", because a rule with a name can be audited and a rule with a category cannot. It
 * never applies to the os-tests workflow: that one runs our code, and a red there is ours.
 */
export interface WorkflowJobLike { name: string; conclusion: string | null }

export const DOCKER_RUNTIME_JOB = 'docker-runtime';

/** The two registry answers that mean "we never got a token", not "the build broke". */
export const DOCKER_AUTH_SIGNATURES = [
  'failed to fetch oauth token',
  'incorrect username or password',
  'too many failed login attempts',
] as const;

/** A step that runs the project's own code. If one of these ran, the failure is not excused. */
const PROJECT_CODE_STEP = /\b(npm test|node --test|tsx --test|npx tsx|npm run build)\b/u;

export interface DockerExcuse {
  excused: boolean;
  /** The job the exception was applied to, or the failing jobs that made it impossible. */
  job: string;
  /** The exact log line, so a reader can disagree without opening the run. */
  line: string;
  why: string;
}

export function dockerRuntimeExcuse(jobs: readonly WorkflowJobLike[], jobLog: string): DockerExcuse {
  const failing = jobs.filter((job) => job.conclusion && !['success', 'skipped', 'neutral'].includes(job.conclusion));
  if (failing.length !== 1) {
    return { excused: false, job: failing.map((job) => job.name).join(', ') || 'none', line: '', why: `${failing.length} job(s) failed; the exception covers exactly one` };
  }
  const job = failing[0]!.name;
  if (job !== DOCKER_RUNTIME_JOB) return { excused: false, job, line: '', why: `the failing job is ${job}, and the exception names only ${DOCKER_RUNTIME_JOB}` };
  const line = jobLog.split('\n').map((row) => row.trim()).find((row) => {
    const lower = row.toLowerCase();
    return DOCKER_AUTH_SIGNATURES.some((signature) => lower.includes(signature));
  }) ?? '';
  if (!line) return { excused: false, job, line: '', why: 'the job log carries no Docker Hub token-endpoint auth or rate-limit line' };
  const codeStep = jobLog.split('\n').map((row) => row.trim()).find((row) => PROJECT_CODE_STEP.test(row));
  if (codeStep) {
    return { excused: false, job, line, why: `a step that runs project code ran in that job before the registry refused: ${codeStep.slice(0, 160)}` };
  }
  return { excused: true, job, line, why: `the only failing job is ${job}, it failed fetching a Docker Hub token for its base image, and no step in it ran project code` };
}

/**
 * Both conditions a merge has to clear, with the red it excused printed beside them.
 *
 * `mergeDecision` answers only "is anything in flight". This adds the other half - both
 * workflows must have finished green on this commit - and the single named exception, which
 * can only ever excuse a WORA CI red whose only failing job is the docker runtime failing to
 * get a registry token.
 */
export function mergeGate(input: {
  runs: readonly WorkflowRunLike[]; headSha?: string;
  jobs?: readonly WorkflowJobLike[]; jobLog?: string;
}): MergeDecision & { excuse: DockerExcuse | null } {
  const decision = mergeDecision(input.runs, input.headSha);
  if (!decision.allowed) return { ...decision, excuse: null };
  const onThisCommit = input.runs.filter((run) => (MERGE_BLOCKING_WORKFLOWS as readonly string[]).includes(run.name)
    && (!input.headSha || String(run.head_sha ?? '').startsWith(input.headSha))
    && run.status === 'completed');
  const reds = onThisCommit.filter((run) => run.conclusion !== 'success');
  if (!reds.length) return { ...decision, excuse: null };
  const osTestsRed = reds.some((run) => run.name === 'WORA os tests');
  const blocked: MergeDecision = {
    allowed: false, waitedOn: [],
    reason: reds.map((run) => `${run.name} ${String(run.conclusion ?? 'red')} on ${String(run.head_sha ?? '').slice(0, 7)}`).join(', '),
  };
  if (osTestsRed || reds.length !== 1 || !input.jobs || !input.jobLog) return { ...blocked, excuse: null };
  const excuse = dockerRuntimeExcuse(input.jobs, input.jobLog);
  return excuse.excused
    ? { allowed: true, waitedOn: [], reason: `merge allowed with one excused red: ${excuse.why}; log line: ${excuse.line.slice(0, 200)}`, excuse }
    : { ...blocked, excuse };
}
