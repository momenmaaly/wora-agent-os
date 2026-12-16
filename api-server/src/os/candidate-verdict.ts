/**
 * One candidate's verdict, decided the same way in every lane.
 *
 * A wave runs several independent repairs of one defect, each in its own lane against the
 * real suite. A lane is only worth its runner if its verdict means something specific:
 * the target test failed before the patch and passes after it, no other test that passed
 * before fails after, and the patch is reported so the choice between candidates can be
 * read rather than trusted. Those three facts are decided here, once, so a lane cannot
 * grade itself by a looser rule than the next one.
 */

export interface RunOutcome {
  /** The command's exit code, or null when it never ran. */
  code: number | null;
  /** Test names that failed, as the runner reported them. */
  failed: string[];
  /** Test names that passed. */
  passed: string[];
  /** Why the run is not a result at all: a timeout, a missing file, a crash before tests. */
  note?: string;
}

export interface CandidateVerdict {
  /** The target failed before the patch: without this the patch proves nothing. */
  targetRedBefore: boolean;
  /** The target passed after it. */
  targetGreenAfter: boolean;
  /** Tests that passed before the patch and fail after it. A regression, by name. */
  regressions: string[];
  /** True only when all three hold. */
  ok: boolean;
  /** One sentence, so a lane's artifact explains itself without the log. */
  reason: string;
}

const failedSet = (outcome: RunOutcome | null): Set<string> => new Set((outcome?.failed ?? []).map((name) => name.trim()).filter(Boolean));

/**
 * The verdict for one candidate.
 *
 * `before` is the target run on the untouched tree, `after` the target run with the patch
 * applied, and `suite` the run of everything else with the patch applied. A missing or
 * crashed run is not a pass: an empty failure list from a run that never happened would
 * otherwise read as a green.
 */
export function candidateVerdict(input: {
  before: RunOutcome | null;
  after: RunOutcome | null;
  suite: RunOutcome | null;
  target: string;
}): CandidateVerdict {
  const target = input.target.trim();
  const beforeFailed = failedSet(input.before);
  const afterFailed = failedSet(input.after);
  const targetRedBefore = input.before != null && input.before.code !== null && input.before.code !== 0 && beforeFailed.has(target);
  /* The target passing is what matters here, not the whole run being green: another test
     failing is a regression, and it is reported by name below rather than by collapsing
     this flag. A run that never completed (code null) is not a pass. */
  const targetGreenAfter = input.after != null && input.after.code !== null && !afterFailed.has(target);
  const beforePassed = new Set((input.before?.passed ?? []).map((name) => name.trim()).filter(Boolean));
  const suiteFailed = failedSet(input.suite);
  const regressions = input.suite == null || input.suite.code === null
    ? []
    : [...suiteFailed].filter((name) => beforePassed.has(name) && name !== target).sort();
  const suiteRan = input.suite != null && input.suite.code !== null;
  const ok = targetRedBefore && targetGreenAfter && suiteRan && regressions.length === 0;
  const reason = !targetRedBefore
    ? `the target test did not fail before the patch (${input.before?.note ?? 'no failing target in the before run'})`
    : !targetGreenAfter
      ? `the target test did not pass after the patch (${input.after?.note ?? 'still failing, or the run did not complete'})`
      : !suiteRan
        ? `the suite did not run, so a regression cannot be ruled out (${input.suite?.note ?? 'no suite result'})`
        : regressions.length
          ? `${regressions.length} test(s) passed before the patch and fail after it: ${regressions.slice(0, 3).join(', ')}`
          : 'the target went red to green and nothing that passed before fails after';
  return { targetRedBefore, targetGreenAfter, regressions, ok, reason };
}

/**
 * The test names a TAP stream reported, split by outcome.
 *
 * `ok N - name` and `not ok N - name` are the runner's own lines, and a name is kept as the
 * runner wrote it so a verdict can be compared across two runs of the same file.
 */
export function parseTapNames(output: string): { failed: string[]; passed: string[] } {
  const failed: string[] = [];
  const passed: string[] = [];
  for (const line of output.split('\n')) {
    const notOk = /^\s*not ok \d+ - (.+?)\s*$/u.exec(line);
    if (notOk) { failed.push((notOk[1] ?? '').trim()); continue; }
    const ok = /^\s*ok \d+ - (.+?)\s*$/u.exec(line);
    if (ok) passed.push((ok[1] ?? '').trim());
  }
  return { failed, passed };
}
