/**
 * Field 2.3 baseline solver: the deterministic closed form, standing in for a
 * candidate so the harness can be calibrated end to end.
 *
 * It reads the prompt as the problem states it, the way any solver would, and
 * imports neither the generator nor the checker. A baseline that shared code
 * with the thing that marks it would calibrate nothing, and one that read the
 * generator's own fields would be answering from the answer key.
 *
 * The method is C(n-k+1, k): subsets of {1..n} of size k with no two
 * consecutive elements are in bijection with k-subsets of {1..n-k+1}.
 */
export const BASELINE_SOLVER = 'baseline-closed-form@1';

/** The family's own notation, as the prompt carries it. */
const PROMPT = /Let S = \{1,\.\.\.,(\d+)\}\. Count the subsets T of S with \|T\| = (\d+) and no two consecutive elements\./u;

export interface BaselineAnswer {
  /** The count, or null when the prompt could not be read or the form does not apply. */
  answer: number | null;
  method: string;
  reason: string;
}

/** Exact binomial, so a large n cannot be rounded into a plausible wrong count. */
export function binomial(n: number, k: number): bigint {
  if (k < 0 || n < 0 || k > n) return 0n;
  const kk = Math.min(k, n - k);
  let out = 1n;
  for (let i = 1; i <= kk; i += 1) {
    out = (out * BigInt(n - kk + i)) / BigInt(i);
  }
  return out;
}

/** C(n-k+1, k), the closed form for this family. */
export function closedForm(n: number, k: number): number {
  return Number(binomial(n - k + 1, k));
}

export function solve(prompt: string): BaselineAnswer {
  const match = PROMPT.exec(prompt);
  if (!match) {
    return { answer: null, method: BASELINE_SOLVER, reason: 'the prompt is not in this family\'s notation, so the closed form does not apply' };
  }
  const n = Number(match[1]);
  const k = Number(match[2]);
  if (!Number.isInteger(n) || !Number.isInteger(k) || n < 1 || k < 0) {
    return { answer: null, method: BASELINE_SOLVER, reason: `the stated parameters are not counts (n=${match[1]}, k=${match[2]})` };
  }
  if (k > n) {
    return { answer: null, method: BASELINE_SOLVER, reason: `k=${k} is larger than n=${n}` };
  }
  return {
    answer: closedForm(n, k),
    method: `${BASELINE_SOLVER}: C(n-k+1, k) at n=${n}, k=${k}`,
    reason: 'closed form on the parameters the prompt states',
  };
}
