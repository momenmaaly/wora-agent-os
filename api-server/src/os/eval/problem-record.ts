/**
 * Field 2 problem record (docs/WORA_EVAL_SPEC.md section 2).
 *
 * One shape for every problem in every field. The rules that matter for a
 * confirmatory run are checked here rather than trusted: a checker that carries
 * no version makes its problem unusable, and a family that cannot say how its
 * problems were made is refused the same way.
 */
export interface ProblemRecord {
  id: string;
  field: 'field1' | 'field2' | 'field3';
  domain: string;
  family: string;
  prompt: string;
  answer_format: string;
  /** A checker version, `name@number`. A problem without one is not usable. */
  checker: string;
  generator: { seed: number; template: string; [extra: string]: unknown };
  difficulty: number;
  held_back: boolean;
  created_at: string;
}

const CHECKER_VERSION = /^[a-z0-9][a-z0-9-]*@[0-9]+$/u;

export function checkerHasVersion(checker: string): boolean {
  return CHECKER_VERSION.test(checker);
}

/** Throws unless the record could take part in a confirmatory run. */
export function assertUsableProblem(problem: ProblemRecord): void {
  if (!problem.id) throw new Error('problem has no id');
  if (!problem.prompt) throw new Error(`problem ${problem.id} has no prompt`);
  if (!checkerHasVersion(problem.checker)) throw new Error(`problem ${problem.id} names no checker version (got "${problem.checker}")`);
  if (!Number.isFinite(problem.generator?.seed)) throw new Error(`problem ${problem.id} records no generator seed`);
  if (!problem.generator?.template) throw new Error(`problem ${problem.id} records no generator template`);
  if (typeof problem.held_back !== 'boolean') throw new Error(`problem ${problem.id} does not say whether it is held back`);
}
