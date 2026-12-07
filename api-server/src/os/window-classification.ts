/**
 * WORA OS — how a window mission counts.
 *
 * A window reports three numbers and they have to stay separate: a mission that
 * proved its artifact, a mission that got stuck, and a mission whose run says
 * nothing about Wora because a dependency failed.
 *
 * The case that forced this module: Google returned HTTP 503 to every planner
 * call, the planner fell back to its deterministic plan, and the mission ran two
 * text tasks that touched no code. That landed in the window as "stalled", which
 * reads as Wora getting stuck. It is a provider failure and has to be counted,
 * and named, as degraded.
 */

export type WindowVerdict = 'passed' | 'degraded' | 'stalled';

export interface WindowRowFacts {
  /** The gated outcome status for the mission, e.g. verified, failed, unverified. */
  status: string;
  /** Whether convergence found a real before/after proof. */
  proof: boolean;
  /** Set when the plan did not come from the model because the provider failed. */
  plannerFallback: { provider: string; model: string; reason: string } | null;
}

export interface WindowRowVerdict {
  verdict: WindowVerdict;
  /** The line a human reads for this mission. */
  reason: string;
}

/** Read `planner` provenance into the fallback facts the window classifies on. */
export function readPlannerFallback(planner: unknown): { provider: string; model: string; reason: string } | null {
  if (!planner || typeof planner !== 'object' || Array.isArray(planner)) return null;
  const record = planner as Record<string, unknown>;
  const reason = typeof record['fallbackReason'] === 'string' ? record['fallbackReason'].trim() : '';
  if (!reason) return null;
  const provider = typeof record['provider'] === 'string' && record['provider'].trim() ? record['provider'].trim() : 'unknown provider';
  const model = typeof record['model'] === 'string' && record['model'].trim() ? record['model'].trim() : 'unknown model';
  return { provider, model, reason };
}

/**
 * Classify one mission. A proven mission passes. A mission that failed or was
 * blocked, or whose plan came from a provider fallback, is degraded. Only a
 * mission that neither proved nor failed nor lost its provider counts as
 * stalled: that is the one case where the mission itself got stuck.
 */
export function classifyWindowRow(row: WindowRowFacts, failureReason: string): WindowRowVerdict {
  // The fallback check comes first on purpose: a mission whose plan came from
  // the deterministic fallback says nothing about Wora even if it happens to
  // read verified, so it cannot be counted as a pass.
  if (row.plannerFallback) {
    const { provider, model, reason } = row.plannerFallback;
    return {
      verdict: 'degraded',
      reason: `planner provider failed (${provider} ${model}: ${reason}); the plan came from the deterministic fallback, so this mission says nothing about Wora`,
    };
  }
  if (row.status === 'verified' && row.proof) return { verdict: 'passed', reason: 'proved' };
  if (/failed|blocked/u.test(row.status)) return { verdict: 'degraded', reason: failureReason };
  return { verdict: 'stalled', reason: failureReason };
}
