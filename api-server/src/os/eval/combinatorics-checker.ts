/**
 * Field 2.3 — combinatorics checker: count k-subsets of {1..n} with no two
 * consecutive elements, by enumerating the subsets.
 *
 * This file never imports the generator. It reads the problem as the problem
 * states it (the prompt carries n and k in the family's own notation) and counts
 * by enumeration, which is a different method from the generator's closed form.
 * A formula bug therefore cannot hide: the two would have to agree on the same
 * wrong number, which enumeration does not do.
 */
import type { ProblemRecord } from './problem-record.js';

export const COMBINATORICS_CHECKER_VERSION = 'combinatorics-bruteforce@1';

/** Enumeration is the honest method only while it is affordable. */
export const MAX_ENUMERABLE_N = 22;

export interface CheckResult {
  ok: boolean;
  reason: string;
  /** The count the checker computed for itself, when it could. */
  counted: number | null;
}

const PROMPT = /Let S = \{1,\.\.\.,(\d+)\}\. Count the subsets T of S with \|T\| = (\d+) and no two consecutive elements\./u;

export function parseProblem(prompt: string): { n: number; k: number } | null {
  const match = PROMPT.exec(prompt);
  if (!match) return null;
  const n = Number(match[1]);
  const k = Number(match[2]);
  if (!Number.isInteger(n) || !Number.isInteger(k) || n < 1 || k < 0) return null;
  return { n, k };
}

/** Every subset of {1..n} with exactly k elements, no two consecutive. */
export function enumerateCount(n: number, k: number): number {
  let count = 0;
  for (let mask = 0; mask < 1 << n; mask += 1) {
    let size = 0;
    let consecutive = false;
    let previous = false;
    for (let bit = 0; bit < n; bit += 1) {
      const chosen = (mask & (1 << bit)) !== 0;
      if (chosen) {
        size += 1;
        if (previous) { consecutive = true; break; }
      }
      previous = chosen;
    }
    if (!consecutive && size === k) count += 1;
  }
  return count;
}

export function check(problem: ProblemRecord, answer: unknown): CheckResult {
  const parsed = parseProblem(problem.prompt);
  if (!parsed) return { ok: false, reason: 'the prompt is not in this family\'s notation, so the checker cannot read it', counted: null };
  if (parsed.n > MAX_ENUMERABLE_N) {
    return { ok: false, reason: `n=${parsed.n} is above the enumeration limit ${MAX_ENUMERABLE_N}; this checker refuses rather than trusting a formula`, counted: null };
  }
  if (parsed.k > parsed.n) return { ok: false, reason: `k=${parsed.k} is larger than n=${parsed.n}`, counted: null };
  const counted = enumerateCount(parsed.n, parsed.k);
  const claimed = typeof answer === 'number' ? answer : Number(answer);
  if (!Number.isInteger(claimed)) return { ok: false, reason: `the answer is not an integer count (got ${JSON.stringify(answer)})`, counted };
  if (claimed !== counted) return { ok: false, reason: `claimed ${claimed}, enumerated ${counted} subsets of {1,...,${parsed.n}} of size ${parsed.k} with no two consecutive elements`, counted };
  return { ok: true, reason: `enumerated ${counted}`, counted };
}
