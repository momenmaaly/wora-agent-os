/**
 * WORA OS — retry policy for owner-created missions.
 *
 * Autonomous missions are already bounded by the execution budget. Owner
 * missions are deliberately not: they must stay available when the autonomous
 * loop is stopped. Without a separate floor, though, one deterministic failure
 * (a missing API key, a dead URL) is retried on every worker interval for as
 * long as the mission exists — about 5,760 attempts a day, each one spending
 * real tokens.
 *
 * This module bounds that without turning owner missions into budget-gated
 * work: a per-mission cap on failed runs, and exponential backoff between
 * attempts. A transient failure still recovers within a minute; a permanent one
 * settles to roughly one attempt an hour and then stops.
 */
export interface OwnerRetryPolicy {
  /** Failed runs after which automatic retries stop for this mission. */
  maxFailedRuns: number;
  /** Delay before the first retry; doubles with each further failure. */
  baseMs: number;
  /** Ceiling for the backoff delay. */
  maxMs: number;
}

export interface OwnerRetryDecision {
  allowed: boolean;
  failedRuns: number;
  exhausted: boolean;
  nextAttemptAt: string | null;
  reason: string;
}

const DEFAULT_BASE_MS = 60_000;
const DEFAULT_MAX_MS = 60 * 60_000;

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

/** Failed runs an owner mission gets before automatic retries stop, unless the environment overrides it. */
export const DEFAULT_OWNER_MAX_FAILED_RUNS = 5;

/**
 * Resolve the policy. The cap is deliberately its own number and does not follow
 * `maxTaskRunsPerMission`: that setting is the autonomous task-run budget, and
 * owner recovery has to stay available when it is set low. Tying the two together
 * marked an owner mission exhausted after a single failed run as soon as the
 * autonomous budget was 1, which is the opposite of what this module is for.
 */
export function ownerRetryPolicy(env: NodeJS.ProcessEnv = process.env): OwnerRetryPolicy {
  return {
    maxFailedRuns: boundedInt(env['WORA_OWNER_MISSION_MAX_FAILED_RUNS'], DEFAULT_OWNER_MAX_FAILED_RUNS, 1, 10_000),
    baseMs: boundedInt(env['WORA_OWNER_MISSION_RETRY_BASE_MS'], DEFAULT_BASE_MS, 1_000, 3_600_000),
    maxMs: boundedInt(env['WORA_OWNER_MISSION_RETRY_MAX_MS'], DEFAULT_MAX_MS, 1_000, 86_400_000),
  };
}

/** Decide whether an owner mission may be attempted again, and when. */
export function ownerRetryDecision(input: {
  failedRuns: number;
  lastFinishedAt: string | null;
  policy: OwnerRetryPolicy;
  nowMs?: number;
}): OwnerRetryDecision {
  const failedRuns = Math.max(0, Math.trunc(Number(input.failedRuns) || 0));
  if (failedRuns === 0) {
    return { allowed: true, failedRuns, exhausted: false, nextAttemptAt: null, reason: 'no failed runs yet' };
  }
  if (failedRuns >= input.policy.maxFailedRuns) {
    return {
      allowed: false,
      failedRuns,
      exhausted: true,
      nextAttemptAt: null,
      reason: `${failedRuns} failed runs reached the cap of ${input.policy.maxFailedRuns}`,
    };
  }
  const last = input.lastFinishedAt ? Date.parse(input.lastFinishedAt) : Number.NaN;
  if (!Number.isFinite(last)) {
    return { allowed: true, failedRuns, exhausted: false, nextAttemptAt: null, reason: 'no finished run recorded' };
  }
  const delay = Math.min(input.policy.baseMs * 2 ** (failedRuns - 1), input.policy.maxMs);
  const nextMs = last + delay;
  const nextAttemptAt = new Date(nextMs).toISOString();
  if (nextMs <= (input.nowMs ?? Date.now())) {
    return { allowed: true, failedRuns, exhausted: false, nextAttemptAt, reason: 'backoff elapsed' };
  }
  return { allowed: false, failedRuns, exhausted: false, nextAttemptAt, reason: `backing off until ${nextAttemptAt}` };
}
