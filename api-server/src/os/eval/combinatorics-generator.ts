/**
 * Field 2.3 — combinatorics generator.
 *
 * Problems are made from a seed at evaluation time and never stored: the set does
 * not exist until the run, so it cannot have been seen in training. The answer is
 * computed here by a closed form, which is the generator's own method; the
 * checker in `combinatorics-checker.ts` counts by enumeration and never imports
 * this file. The two agreeing is evidence; either one alone is not.
 */
import type { ProblemRecord } from './problem-record.js';
import { COMBINATORICS_CHECKER_VERSION } from './combinatorics-checker.js';

export const COMBINATORICS_GENERATOR = 'generator-combinatorics@1';

/** Deterministic PRNG: the same seed must produce the same problems, always. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function binomial(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let out = 1;
  for (let i = 1; i <= k; i += 1) out = (out * (n - k + i)) / i;
  return Math.round(out);
}

/** Closed form for "k-subsets of {1..n}, no two consecutive": C(n-k+1, k). */
export function closedFormCount(n: number, k: number): number {
  return binomial(n - k + 1, k);
}

export function promptFor(n: number, k: number): string {
  return `Let S = {1,...,${n}}. Count the subsets T of S with |T| = ${k} and no two consecutive elements.`;
}

export function generateProblems(options: { seed: number; count: number; template?: string; createdAt?: string }): ProblemRecord[] {
  const random = mulberry32(options.seed);
  const template = options.template ?? 'no-consecutive-subsets';
  const createdAt = options.createdAt ?? '2026-12-08T00:00:00Z';
  const problems: ProblemRecord[] = [];
  for (let index = 0; index < options.count; index += 1) {
    const n = 8 + Math.floor(random() * 11); // 8..18
    const k = 2 + Math.floor(random() * 3); // 2..4
    const safeK = Math.min(k, Math.ceil(n / 2));
    problems.push({
      id: `field2.3/combinatorics-${String(index + 1).padStart(4, '0')}`,
      field: 'field2',
      domain: 'combinatorics',
      family: 'combinatorics',
      prompt: promptFor(n, safeK),
      answer_format: 'count',
      checker: COMBINATORICS_CHECKER_VERSION,
      generator: { seed: options.seed, template, n, k: safeK },
      difficulty: safeK - 1,
      held_back: true,
      created_at: createdAt,
    });
  }
  return problems;
}

/** The generator's own answer for one of its problems. */
export function answerFor(problem: ProblemRecord): number {
  const n = Number(problem.generator['n']);
  const k = Number(problem.generator['k']);
  return closedFormCount(n, k);
}
