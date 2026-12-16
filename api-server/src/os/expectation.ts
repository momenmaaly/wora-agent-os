/**
 * What the machine expected, written before it ran, and whether it was right.
 *
 * Every mission already records what happened. Nothing recorded what was predicted, so a
 * reader could not tell a machine that understood the work from one that ran a plan and
 * described the result afterwards. These four columns are that prediction and its verdict:
 *
 *   expectation          the predicted outcome, in words, with the observable that decides it
 *   expected_outcome     the one value the prediction is about ('verified')
 *   expectation_at       when it was written - before the first task ran, never after
 *   expectation_verdict  held | disagreed | unknown, written only at finalize
 *
 * The verdict is a comparison, not a restatement: 'disagreed' is the value that makes the
 * column worth having, so it is computed from the expectation and the final outcome rather
 * than from the mission's own idea of how it went.
 *
 * A mission with no measurable observable gets no expectation. An expectation that cannot be
 * checked is worse than none, because it would come back 'held' whatever happened.
 */
import { getOsDb, nowIso } from './db.js';
import { getExecutionLimits } from './task-queue.js';

export type ExpectationVerdict = 'held' | 'disagreed' | 'unknown';

export interface MissionExpectation {
  /** What is predicted, in words, and the observable that decides it. */
  prediction: string;
  /** The one outcome value the prediction is about. */
  expectedOutcome: string;
  /** What would refute it, named so a reader can see the prediction was falsifiable. */
  refutedBy: string;
  /** What the machine assumed it had: attempts, lease, concurrency. */
  budget: Record<string, unknown>;
  /** Where the expectation came from, so a later reader can judge it. */
  source: Record<string, unknown>;
}

export interface MissionExpectationRow {
  missionId: string;
  expectation: string | null;
  expectedOutcome: string | null;
  expectationAt: string | null;
  verdict: ExpectationVerdict;
  outcomeStatus: string | null;
}

/** The row a reader sees: the expectation, the outcome, and the verdict between them. */
export function readExpectation(missionId: string): MissionExpectationRow | null {
  const row = getOsDb().prepare('SELECT id, expectation, expected_outcome, expectation_at, expectation_verdict, outcome_status FROM os_missions WHERE id = ?')
    .get(missionId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    missionId: String(row['id']),
    expectation: row['expectation'] ? String(row['expectation']) : null,
    expectedOutcome: row['expected_outcome'] ? String(row['expected_outcome']) : null,
    expectationAt: row['expectation_at'] ? String(row['expectation_at']) : null,
    verdict: String(row['expectation_verdict'] ?? 'unknown') as ExpectationVerdict,
    outcomeStatus: row['outcome_status'] ? String(row['outcome_status']) : null,
  };
}

/**
 * Write the expectation once, before the first task runs.
 *
 * The guard is the mission's own status: a mission is 'planning' from the insert until
 * execution starts, so a write that lands after execution began changes nothing and says so.
 * The database refuses the second write as well (the migration's trigger), which is what makes
 * this immutability rather than a convention.
 */
export function recordExpectation(missionId: string, expectation: MissionExpectation): boolean {
  const db = getOsDb();
  const result = db.prepare(
    "UPDATE os_missions SET expectation = ?, expected_outcome = ?, expectation_at = ? WHERE id = ? AND status = 'planning' AND expectation IS NULL",
  ).run(JSON.stringify(expectation), expectation.expectedOutcome, nowIso(), missionId);
  if (Number(result.changes ?? 0) === 1) return true;
  const row = db.prepare('SELECT status, expectation FROM os_missions WHERE id = ?').get(missionId) as { status?: string; expectation?: string | null } | undefined;
  const why = !row ? 'the mission does not exist'
    : row.expectation ? 'an expectation is already recorded and cannot change'
      : `the mission is ${String(row.status)}, so it has left planning`;
  throw new Error(`expectation refused for ${missionId}: ${why}`);
}

/**
 * The verdict, from the expectation and the final outcome.
 *
 * 'unknown' is not a soft 'disagreed': a mission whose outcome nobody verified has not tested
 * the expectation, and calling that a disagreement would fill the column with the same value
 * as a real one. Only a definite outcome compares.
 */
export function verdictFor(expectedOutcome: string | null, outcomeStatus: string | null): ExpectationVerdict {
  if (!expectedOutcome) return 'unknown';
  if (!outcomeStatus || outcomeStatus === 'unverified') return 'unknown';
  return outcomeStatus === expectedOutcome ? 'held' : 'disagreed';
}

/** Written at finalize, in the same transaction as the outcome it is compared against. */
export function recordExpectationVerdict(missionId: string, expectedOutcome: string | null, outcomeStatus: string): ExpectationVerdict {
  const verdict = verdictFor(expectedOutcome, outcomeStatus);
  getOsDb().prepare('UPDATE os_missions SET expectation_verdict = ? WHERE id = ?').run(verdict, missionId);
  return verdict;
}

/**
 * The expectation for a queue item, when the item has an observable that can decide it.
 *
 * A health-filed item does: the finding names a test file and a test, and the check is
 * failing today - that is why it was filed - so the prediction is that this test goes green
 * and the exit code of its file goes from non-zero to zero. An item with no such observable
 * returns null and records nothing.
 */
export function expectationForHealthItem(input: {
  workspaceId: string;
  item: { id: string; objective: string; attempts: number; maxAttempts: number };
  finding: { file: string; test: string; fingerprint: string; kind: string; state: string };
}): MissionExpectation {
  const limits = getExecutionLimits(input.workspaceId);
  const test = input.finding.test.trim();
  return {
    prediction: test
      ? `After this mission, the check "${test}" in ${input.finding.file} passes, and that file's test run exits 0.`
      : `After this mission, the checks in ${input.finding.file} pass, and that file's test run exits 0.`,
    expectedOutcome: 'verified',
    refutedBy: `The named check still fails, its file still exits non-zero, or the mission reports any outcome other than verified. A patch that edits the test file refutes the prediction even if the suite goes green.`,
    budget: { attempts: input.item.maxAttempts, thisAttempt: input.item.attempts + 1, leaseTtlMs: limits.leaseTtlMs, maxConcurrentTasks: limits.maxConcurrentTasks },
    source: { kind: 'health-finding', finding: input.finding.fingerprint, file: input.finding.file, test, failureKind: input.finding.kind, state: input.finding.state },
  };
}
