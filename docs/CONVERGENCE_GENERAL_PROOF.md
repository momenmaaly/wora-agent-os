# Generalising convergence proof: any mission, not just code.repair

Status: designed, NOT built (2026-12-07 16:45 EET). Needed before the rule can be
met by anything other than a code-change mission.

## The gap
`repairProof` in api-server/src/os/convergence.ts reads only `code.repair` runs and
looks for its two checks (`defect-reproduced`, `targeted-tests`). So convergence is
reachable only by missions that run code.repair. A "create a file, prove it exists"
mission leaves a runnable artifact but can never produce that proof, so it can never
converge. Main's instruction: generalise so any mission can converge by leaving a
runnable artifact plus a runnable verification that fails before and passes after,
with the bar unchanged.

## Why it cannot be done by reading existing runs
The executor fails a task when its command exits non-zero (orchestrator.ts:1035), so
a plan cannot contain a legitimate "before" run that fails: the mission would fail
before it ever produced the artifact. The proof needs a first-class record that
distinguishes an expected failure from a real one.

## Shape
1. New tool `verify.artifact` (or `proof.fail_then_pass`), input:
   `{ command: string, expect: 'fail' | 'pass', artifactPath?: string }`.
   - It runs the command in the mission's sandbox and records a check row with the
     command, its exit code, stdout tail, and the expectation it was run under.
   - Exiting non-zero under `expect: 'fail'` is a PASS of that step, not a task
     failure. Exiting zero under `expect: 'fail'` fails the step.
2. Convergence reads the mission's proof rows, not one tool's checks:
   - a proof needs, for the same command, one recorded `expect: 'fail'` that exited
     non-zero and one later `expect: 'pass'` that exited zero;
   - plus a runnable artifact (kind not in DESCRIPTIVE_ARTIFACT_KINDS).
   `code.repair`'s existing checks stay as a second accepted source.
3. Planner: for a build objective, plan the order as
   verify (expect fail) -> produce -> verify (expect pass). The prompt rule added
   today says this in words; the tool makes it executable.
4. Honesty guards:
   - A proof whose two runs are not ordered by time does not count.
   - A proof whose command does not mention the artifact path does not count, so a
     trivial `true` cannot stand in for verifying the artifact.
   - The degraded marker stays separate from the proof, as now.

## Test plan
- Unit: fail-then-pass pair with an artifact converges; pass-then-fail does not; a
  command that never touches the artifact does not; no artifact does not.
- End to end: a mission whose plan runs verify(expect fail), writes a file, runs
  verify(expect pass) comes out converged, and the same mission without the
  verification comes out unverified.
- Regression: the 12 assertions updated today keep their meaning.

## Cost
New tool, executor wiring for the expected-failure case, convergence reader, planner
guidance, tests. Estimate a focused session, not a bolt-on at the end of a day.
