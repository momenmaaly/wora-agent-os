/**
 * Field 2.3 calibration run: the rules a recorded pass has to satisfy, kept
 * apart from the CLI so they can be tested without a filesystem.
 *
 * What this refuses, rather than trusts (docs/eval/prereg-field2.3-baseline-2026-12-09.json
 * and docs/WORA_RND_PLAN.md P0):
 *   - a seed whose hash does not match the commitment made before the run;
 *   - a generator or checker whose version moved after preregistration;
 *   - a pinned file whose sha256 changed;
 *   - an unpinned baseline, or one whose source hash is not the pinned one.
 *
 * A refusal is a thrown error, never a warning: a run that would be void must
 * not produce a record that looks like a result.
 */
import { createHash } from 'node:crypto';
import { assertUsableProblem, type ProblemRecord } from './problem-record.js';
import { COMBINATORICS_CHECKER_VERSION, check } from './combinatorics-checker.js';
import { COMBINATORICS_GENERATOR, generateProblems } from './combinatorics-generator.js';

export interface Prereg {
  id: string;
  field: string;
  family: string;
  generator: string;
  checker: string;
  pinned_files: Record<string, string>;
  seed_set: {
    members: number;
    problems_per_seed: number;
    total_problems: number;
    template: string;
    commitment: string;
    commitment_sha256: string;
    revealed_after_run: boolean;
  };
  threshold: { metric: string; min_fraction: number; min_correct: number; of: number; attempts_per_problem: number };
  baseline_sha256: string | null;
  revisions: unknown[];
}

export interface Solver {
  id: string;
  solve(prompt: string): { answer: number | null; method: string; reason: string };
}

export interface ProblemOutcome {
  id: string;
  prompt: string;
  answer: number | null;
  method: string;
  accepted: boolean;
  checker_reason: string;
  checker_counted: number | null;
}

export interface RunRecord {
  id: string;
  prereg_id: string;
  prereg_sha256: string;
  field: string;
  family: string;
  seed: number;
  seed_commitment_sha256: string;
  generator: string;
  checker: string;
  baseline: { id: string; sha256: string };
  threshold: Prereg['threshold'];
  counts: { problems: number; accepted: number; rejected: number };
  score: number;
  threshold_met: boolean;
  verdict: 'calibrated' | 'harness-defect';
  reading: string;
  started_at: string;
  finished_at: string;
  git_commit: string | null;
  node_version: string;
  problems: ProblemOutcome[];
}

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

/** The exact string whose hash the prereg commits: `field2.3-baseline|<seed>`. */
export function seedCommitment(seed: number): string {
  return sha256Hex(`field2.3-baseline|${seed}`);
}

export function verifyPrereg(input: {
  prereg: Prereg;
  seed: number;
  /** sha256 of each pinned path, as read from disk. */
  fileHashes: Record<string, string>;
  /** sha256 of the baseline solver source that will answer. */
  baselineSha256: string;
}): void {
  const { prereg, seed, fileHashes, baselineSha256 } = input;
  if (prereg.generator !== COMBINATORICS_GENERATOR) {
    throw new Error(`the prereg names generator ${prereg.generator}, the code is ${COMBINATORICS_GENERATOR}`);
  }
  if (prereg.checker !== COMBINATORICS_CHECKER_VERSION) {
    throw new Error(`the prereg names checker ${prereg.checker}, the code is ${COMBINATORICS_CHECKER_VERSION}`);
  }
  const expected = seedCommitment(seed);
  if (prereg.seed_set.commitment_sha256 !== expected) {
    throw new Error(`seed ${seed} does not match the commitment (${expected} against ${prereg.seed_set.commitment_sha256})`);
  }
  const pinned = Object.keys(prereg.pinned_files);
  if (!pinned.length) throw new Error('the prereg pins no file, so a checker could have changed after it');
  for (const path of pinned) {
    const actual = fileHashes[path];
    if (!actual) throw new Error(`pinned file ${path} was not read, so it cannot be checked`);
    if (actual !== prereg.pinned_files[path]) {
      throw new Error(`pinned file ${path} changed after preregistration (${actual} against ${prereg.pinned_files[path]})`);
    }
  }
  if (!prereg.baseline_sha256) {
    throw new Error('the baseline is not pinned in the prereg, so a run now could not be attributed to one solver');
  }
  if (prereg.baseline_sha256 !== baselineSha256) {
    throw new Error(`the baseline source hash ${baselineSha256} is not the pinned ${prereg.baseline_sha256}`);
  }
}

/** One pass: generate from the seed, solve from the prompt, check by enumeration. */
export function runCalibration(input: {
  prereg: Prereg;
  seed: number;
  solver: Solver;
  baselineSha256: string;
  preregSha256: string;
  startedAt: string;
  finishedAt: string;
  gitCommit?: string | null;
  nodeVersion?: string;
}): RunRecord {
  const { prereg, seed, solver } = input;
  const count = prereg.seed_set.problems_per_seed;
  const problems: ProblemRecord[] = generateProblems({ seed, count, template: prereg.seed_set.template });
  if (problems.length !== count) throw new Error(`the generator made ${problems.length} problems, the prereg says ${count}`);

  const outcomes: ProblemOutcome[] = problems.map((problem) => {
    assertUsableProblem(problem);
    if (problem.checker !== prereg.checker) throw new Error(`problem ${problem.id} names checker ${problem.checker}`);
    const answer = solver.solve(problem.prompt);
    const verdict = check(problem, answer.answer);
    return {
      id: problem.id,
      prompt: problem.prompt,
      answer: answer.answer,
      method: answer.method,
      accepted: verdict.ok,
      checker_reason: verdict.reason,
      checker_counted: verdict.counted,
    };
  });

  const accepted = outcomes.filter((outcome) => outcome.accepted).length;
  const score = outcomes.length ? accepted / outcomes.length : 0;
  const thresholdMet = accepted >= prereg.threshold.min_correct;
  return {
    id: `run-${prereg.id}-seed-${seed}`,
    prereg_id: prereg.id,
    prereg_sha256: input.preregSha256,
    field: prereg.field,
    family: prereg.family,
    seed,
    seed_commitment_sha256: seedCommitment(seed),
    generator: prereg.generator,
    checker: prereg.checker,
    baseline: { id: solver.id, sha256: input.baselineSha256 },
    threshold: prereg.threshold,
    counts: { problems: outcomes.length, accepted, rejected: outcomes.length - accepted },
    score,
    threshold_met: thresholdMet,
    verdict: thresholdMet ? 'calibrated' : 'harness-defect',
    reading: thresholdMet
      ? 'Harness calibration only, not a capability result. The generator, the baseline solver, the enumeration checker and the problem record worked together under one recorded seed. Because a deterministic closed form solves field 2.3 exactly, this family cannot separate a candidate from a baseline: it is a control family.'
      : 'Below the preregistered threshold. This is a harness defect, recorded as such; the seed and the threshold are not changed in response and no reroll happens.',
    started_at: input.startedAt,
    finished_at: input.finishedAt,
    git_commit: input.gitCommit ?? null,
    node_version: input.nodeVersion ?? process.version,
    problems: outcomes,
  };
}
