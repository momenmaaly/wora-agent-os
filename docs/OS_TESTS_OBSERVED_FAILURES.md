# os-tests and CI: observed failures

A record of red runs of the `WORA os tests` and `WORA CI` workflows (`.github/workflows/os-tests.yml` and `.github/workflows/ci.yml`) that were seen on 8 and 9 December 2026, with what the run logs and the repository's own notes say. It lists what was observed. It does not explain causes. It is not a list of known-flaky tests: no such list exists in this repository, and nothing here establishes that any test below is flaky.

Written 9 December 2026. Source for every row: the GitHub Actions run and job logs, read through the API.

## Runs

Shard is the matrix job name: `os (N)`, N of 8, in `os-tests.yml`, or `api (N)` in `ci.yml`. Duration is the file's own time as the job printed it.

| Run | Workflow | Branch | Commit | Shard | File | Duration | Rerun |
|---|---|---|---|---|---|---|---|
| 48266124226 | os tests | main | 1b8ad8c | os (5) | src/os/sqlite-lease.test.ts | 8s | Attempt 2 was cancelled before it finished, by a later push to main (the workflow cancels in-progress runs per ref). No completed rerun. Unresolved and superseded by the run on bac7d6d (see below). Not rerun a third time by decision. |
| 48256205456 | os tests | docs/results-e7 | 349a928 | os (7) | src/os/process-recovery.test.ts | 8s | Attempt 2, failed jobs only: all 8 shards passed. |
| 48272554277 | os tests | docs/os-tests-observed-failures | 1e3a9a1 | os (7) | src/os/process-recovery.test.ts | 9s | Not rerun. Attempt 1 ran the branch's old `os-tests.yml` (the branch predates the workflow change), so no log tail was printed and no log was uploaded. The test name inside the file is not recorded. |
| 48194184608 | os tests | main | 2b83cb3 | os (5) | src/os/local-worker-process.test.ts | 58s | Attempt 2: shard 5 cancelled, the other 7 passed. Attempt 3: all 8 passed. |
| 48057695973 | os tests | fix/repair-dependencies-and-cwd | 2fa210f | os (3) | src/os/planner.test.ts | 1s | Not rerun. This is the only attempt. |
| 48048617667 | os tests | main | 99d3c64 | os (1) | not named in the log | n/a | Not rerun. This is the only attempt. |
| 48303756885 | CI | main | 327333e | api (22) | src/os/local-worker-process.test.ts | 55s | Attempt 2, failed job only: passed. |
| 48508588518 | os tests | ci/block-pacer | dcabd46 | os (5) | src/os/sqlite-lease.test.ts | 7s | Attempt 2, failed jobs only: passed. |
| 48509142009 | CI | main | fe2e11d | api (24) | src/os/process-faults.test.ts | 285s | Attempt 2, failed job only: passed. |

Notes on the rows:

- 48048617667: the shard ended with exit code 124 and no `FAIL` or `TIMEOUT` line for any file. The workflow comment in `os-tests.yml` describes this as the behaviour of the loop before it was changed to record a timeout per file. The file is not identifiable from the log.
- 48266124226 and 48256205456: the log shows `FAIL` for the file and no `not ok` line under it. The workflow prints only lines starting with `not ok` or `# pass` or `# fail` from the file's log, and keeps the file's full log only in `/tmp` on the runner. The failing test name and assertion were therefore not recorded. They cannot be recovered from these runs.
- The failing runs are on diffs that touch only docs or `experiments/` (48266124226, 48256205456). 48194184608, 48057695973 and 48048617667 were not checked for their diffs when this was written.
- 48303756885, the only `CI` row here: `src/os/local-worker-process.test.ts:150`, test `the actual local worker executes real browser actions and stores a screenshot artifact`, 55,009 ms against the test's own 90,000 ms budget. `assert.equal(opened.ok, true, ...)` failed with `{"ok":false,"tool":"browser.open","error":"Tool browser.open timed out after 55000ms","durationMs":55001}`. The test skips itself when no browser binary is available, so a browser was available in this job. The same tree passed `ci.yml` 48296272708 on branch `fix/restart-resume-in-place` (head 4fc81b0), and the three preceding main runs, 81423d0, adba4e1 and 408ddf0, were green. This is the second instance of this file in two days: the first is 48194184608 above, also a timeout, also green on identical code nearby. No cause is claimed here and it is not labelled a flake.

## Records in the repository

- `docs/audits/WORA_PERSONAL_PR20_PREMERGE_REVIEW.md`, line 151: a first push run on Node 22 "hit the pre-existing timing-sensitive test `sqlite: an expired owner cannot renew after another process takes over`", which waits 450 ms for another process's lease to expire. The failed job was rerun and passed. In `api-server/src/os/sqlite-lease.test.ts` that test is at line 141 and the 450 ms wait at line 149.
- `WORA_EXECUTION_RECOVERY_REPORT.md`, around line 230: attempt 1 of CI run 48062624529 failed on `mission-runtime-process.test.ts` and passed on a rerun with no code change; the report states the flake "is recorded here rather than smoothed over".

## What is not established

- Whether the sqlite-lease failure in run 48266124226 is the same test as the one in the PR20 review. The log of 48266124226 does not name a test. Treat it as unproven.
- Whether any of these failures share a cause.
- The CI runs use Node 24 (`os-tests.yml`). The PR20 note refers to Node 22.

## An observation, not a finding

`sqlite-lease.test.ts`, `process-recovery.test.ts` and `local-worker-process.test.ts` each involve other processes or waiting on timing. This was noticed while collecting the rows. No analysis was done to check whether it matters.

## One local check

`src/os/sqlite-lease.test.ts` was run three times locally on Node 22.23.5 in `api-server`: 7 of 7 tests passed each time. The CI failure was not reproduced. This is not evidence about CI.

## Run on the superseding commit

Main at bac7d6d (the merge of the results docs, 9 December 2026):

- `os-tests.yml` run 48269369627, attempt 1: all 8 shards passed. The sqlite-lease file did not fail.
- `ci.yml` run 48269369410, attempt 1: failed, job `api (24)`, step `Run npm test`. This is a different workflow from the rows above. The log names the test: `the ladder above the dial: every rung held at once, three repeats`, in `api-server/src/os/parallel-candidates-ladder.test.ts`, assertion at line 86, message `level 5 held its candidates for the hold` (`actual: false, expected: true`). The same log prints `LADDER level=5 repeat=1 ... wallMs=24`, and the assertion compares that first repeat's wall time against a 25 ms hold (`HOLD_MS = 25`). The other repeats printed 25 or 26. That test was added on 9 December 2026 (commit 073be60). Earlier `ci.yml` runs on main that day passed.
- The 1b8ad8c red is not resolved by the green `os-tests.yml` run on bac7d6d. A passing run does not show the earlier failure was harmless. Its test name was never recorded.

Recurring, cause unknown, not classified as a flake: `src/os/process-recovery.test.ts` failed on shard os (7) in two runs (48256205456 and 48272554277). This is recorded as a pattern still to be investigated. It is not recorded as noise, and no cause is claimed. These are the first two rows of the class recorded under "One class: process-survival tests" below, which adds a third red in a second file.

## One class: process-survival tests, three reds in one day, cause unknown

Three red runs on 9 December 2026 sit in the tests that guard one property: a
process survives a restart and a SIGKILL without duplicating work. They are
recorded as one class, not as three incidents.

| Run | Branch | Commit | Shard | File and assertion | Duration |
|---|---|---|---|---|---|
| 48256205456 | docs/results-e7 | 349a928 | os (7) | src/os/process-recovery.test.ts, test name not recorded (the log shows FAIL and no `not ok` line) | 8s |
| 48272554277 | docs/os-tests-observed-failures | 1e3a9a1 | os (7) | src/os/process-recovery.test.ts, test name not recorded (the branch predates the workflow change, so no log tail was printed) | 9s |
| 48283765705 | docs/observed-failures-research-isolation | 560c89c | api (22) | src/os/mission-runtime-process.test.ts:230, `worker process continues a master mission, survives API restart and SIGKILL without duplicate work`: AssertionError, `the recovered attempt completed`, expected true, actual false | 16.4s |

One earlier instance of the same file is already on record: attempt 1 of ci.yml run
48062624529 (8 December 2026) failed on `mission-runtime-process.test.ts` and
passed on a rerun with no code change (`WORA_EXECUTION_RECOVERY_REPORT.md`).

Established: three reds in one day, two files, one subject, all three on branches
whose diff touches only documentation, and the third names its test and assertion
because the workflow change described under "Change to make the next failure name
itself" had merged by then. Not established: a cause, or that the three share one.
None of them is classified as a flake here.

After the third red, ci.yml run 48283765705 attempt 2 passed with no code change,
on a rerun the owner authorised. A green rerun does not show the earlier red was
harmless and does not close this class.

## A failure in an assertion, not a flake: the ladder test

`ci.yml` run 48269369410 (main bac7d6d), job `api (24)`, test `the ladder above the dial: every rung held at once, three repeats` in `api-server/src/os/parallel-candidates-ladder.test.ts`. Line 86 asserted `seen[0].wallMs >= HOLD_MS` with `HOLD_MS = 25` and failed with `level 5 held its candidates for the hold`; the measured wall time was 24 ms. The concurrency assertions in the same test passed.

Evidence for the cause, measured on one sandbox with Node 22.23.5: 3000 sequential `setTimeout(25)` calls. Measured with `Date.now()`, the minimum was 24 ms and 21 of 3000 read below 25. Measured with `performance.now()`, the minimum was 24.074 ms and 25 of 3000 read below 25. A Node timer can fire up to about 1 ms early under both clocks, so an exact lower bound equal to the hold was never reliable. This was one sandbox, not a CI runner.

Fix: commit 1b794b4 on branch `fix/ladder-hold-tolerance`, merged to main as 5426f75. It changes only the lower bound to `HOLD_MS - 2` (`HOLD_TOLERANCE_MS = 2`) and adds a comment giving the reason. Local revert checks on that file: serialising the fan-out (`concurrency: 1`) made 2 of 4 tests fail, with `level 3 measured 1`; setting the candidates' timer to 0 while leaving the bound at 25 made 2 of 4 fail, with `level 3 held its candidates for the hold`. Branch CI was green on `ci.yml` (48273120522) and `os-tests.yml` (48273120619).

## A red in ci.yml: the research-isolation test

This one is in `ci.yml`, not `os-tests.yml`. Run 48276458412 (branch `docs/e11-claim-block-v4`, commit 14e0064, a change to one markdown file), attempt 1, job `api (24)`, step `Run npm test`: 970 of 971 tests passed. The failing test was `a research evaluation does not take the operational thread` in `api-server/src/os/research-isolation.test.ts`, assertion at line 115 (`gap < 1_000`), message: `event loop was blocked for 3516ms out of a 16700ms evaluation`. The threshold is 1000 ms. Attempt 2 of the same job passed. The test file was last changed in commit a559b46.

History before it, from the logs of every `api` job in `ci.yml`: 141 passes out of 142 job instances over 71 runs, from 08 December 07:32Z to 09 December 09:59Z. One red is not a rate, and it does not separate a regression from a first occurrence.

Margin: measured locally with an untracked probe copy of the test that printed the gap (not committed): 44 ms when idle and 59 ms with a CPU-bound process competing on a single vCPU. The margin on the CI runner is unmeasured: passing runs print no blocked-ms. The failing run's test time of 18.9 s lies inside the 8.7 to 19.8 s range of the passing runs, so test duration does not separate it either.

Classification: unresolved intermittent. It is not classified as a flake. Attempt 2 passing is not evidence that the test is safe against timing.

## A red that is not a test: the queue workflow's parse error

`queue-block.yml` was added on 9 December 2026 (commit a6ea101) and GitHub rejected
the file itself. Run 48316778462, branch `ci/queue-block-stage-3`, completed failure
with no jobs and one annotation: "(Line: 103, Col: 33): Unexpected symbol: '*'.
Located at position 33 within expression: fromJSON(inputs.minutes || '3') * 60000".
Actions expressions support no arithmetic, so a multiplication cannot live in one.

It never reached `WORA CI` or `WORA os tests`: those ran the same commit separately
and were unaffected. Fixed in 5e9000e by passing the minutes to the script and doing
the multiplication there.

It is recorded here because it is a red run on the record, not because it is a test
failure. It is not a flake and not intermittent: the file could not parse, so the
workflow could not start.

## The sqlite-lease test, still open (9 December 2026)

WORA CI on main `acaa07b`, run 48328303346, job 148389401666 (`api (22)`):

- test: `sqlite: an expired owner cannot renew after another process takes over`
- file and line: `api-server/src/os/sqlite-lease.test.ts:151`
- assertion: `assert.equal(result.status, 0)` -> `2 !== 0`
- the run's own message: `DENIED:SQLite writer lease is held by probe:10891 until ...; run a single API replica with this database, or migrate to PostgreSQL before scaling out`

It is the timing-sensitive test already recorded above: it waits 450 ms for another
process's lease to expire (line 149) and the earlier instance is in the PR20 review
note, where a rerun passed. On the same afternoon it passed on `096a81e` and on three
branch heads, and it failed once on main.

It is left open, not called a flake and not edited. If it keeps failing on main after
the restart fix, that is a finding about the lease itself and it goes to the owner.

## Change to make the next failure name itself

`os-tests.yml` (merged to main as 2734518 from branch `ci/os-tests-name-the-failure`) prints the last 80 lines of a failing file's log and uploads capped logs of failed files. It was checked only by running the changed step locally against one passing and one failing test file, and two green CI runs of the branch (8 shard jobs each). It has not been exercised by a real red run in CI, so it is unproven until one happens. The next red `os-tests.yml` run should record the test name and assertion, and this document can be updated with them. Until then, a red run on a file with no `not ok` line has no recorded test name, which is the gap this change targets, not an explanation of any failure above.

## The browser-open timeouts: diagnosed by configuration, not a flake (9 December 2026)

Three reds in two days pointed at the same place, and the numbers settle what they
were. The test is `the actual local worker executes real browser actions and stores
a screenshot artifact` (`api-server/src/os/local-worker-process.test.ts`).

- run **48356048829** (commit `d76778a`): `browser.open` returned nothing for
  55,002 ms and the tool gave up at its 55,000 ms limit; the assertion at line 150
  read `expected true, actual false`.
- run **48303756885**: red on its first attempt, green on attempt 2.
- run **48194184608**: red on its first two attempts, green on attempt 3.

The first two are confirmed only as rerun histories. Their attempt logs are no
longer downloadable (the archive holds only the job system logs, no step output),
so whether their reds were this same test is not established, and it is not
claimed here. The pattern stands at one confirmed red and two rerun histories.

What decides it is the timing of the same test on this runner when it passes:

- run **48352088545** (commit `7ee7df5`): 19,316.8 ms for the whole test;
- run **48346359127** (commit `2de55fd`): 43,879.0 ms for the whole test.

So the whole test, browser launch included, takes between about 19 and about 44
seconds, and the per-call limit was 55 seconds: eleven seconds of margin over the
slowest full test, with the launch being one step inside it. That is a timeout
sized for the best case, and on a cold runner it expires on a launch that had not
failed yet.

The fix is configuration, not a test change: `browser.open`'s timeout is now
150,000 ms in `api-server/src/runtime/tools.ts`, and the test's own budget is
240,000 ms in `local-worker-process.test.ts`, each with a comment carrying these
numbers. No assertion was relaxed; a browser that does not open still fails the
test.

The condition that keeps this from becoming a way to hide a hang: if it fails again
after this change, the message must show how long it actually waited, and a 150 s
wait is a real defect that gets an investigation rather than another increase.

## A green that ran nothing: the repeat harness (9 December 2026)

Run **48365296796**, workflow `Recovery repeat` on branch `ci/recovery-repeat`,
commit `7471e4f`: conclusion success, and zero iterations executed.

The count of repeats came from a `workflow_dispatch` input
(`REPEATS: ${{ inputs.repeats }}`). A run started by a push has no inputs, so the
value was empty, the loop's `seq 1 "$REPEATS"` produced nothing, the loop body
never ran, and the step exited 0. The log says it plainly, which is the only reason
it was caught:

```
REPEAT-SUMMARY repeats= failed=0 passed=0
```

Fixed in `3827e32`: the count defaults to ten, and a count that is not a positive
integer fails the step. The harness is diagnostic and lives only on
`ci/recovery-repeat`; it is not part of the pipeline.

The lesson is the one the queue workflow's skipped assertion already taught, in a
different shape: a pass condition has to assert that the work happened, not that
nothing errored. A loop that runs zero times must fail. Read the count, not the
green check.

## The recovery red of 9 December: documented, not fixed (9 December 2026)

Run **48360765113**, `WORA CI`, branch `ci/stage6-digest`, commit `ce2cb32`, job
`api (24)`: `src/os/mission-runtime-process.test.ts:230`, test `worker process
continues a master mission, survives API restart and SIGKILL without duplicate
work`, `AssertionError: the recovered attempt completed`, expected true, actual
false, with the runs at that point `[{"status":"interrupted"},{"status":"failed"}]`.
A rerun of the failed job on the same commit passed.

The cause of that red is unknown and now unrecoverable. It happened before the test
could write a reason: the assertion printed statuses only, and the job's store was a
temp file that died with the job.

It was then looked for under both conditions, at the head that carries the verdict
dump (`de53187`):

- the file alone, ten sequential repeats, one process each: ten passed, 11 to 13
  seconds each;
- the whole `src/os` selection in its normal parallel mode, as `npm test` reaches it,
  three passes: three passed, 378s, 387s and 369s per pass, with the recovery test
  itself at 14,001.8 ms, 13,930.5 ms and 16,323.8 ms inside them.

Thirteen runs at that head, twenty-three in total counting ten more file-alone runs
at the earlier head `3827e32`, and none of them reproduced it. Three full-suite
passes bound nothing useful: if the true rate were one in ten, three clean passes
would happen 73 percent of the time.

What the passing runs do say about the shape of a recurrence: in a passing
full-suite repeat the killed attempt was recorded `interrupted` at
18:02:37.887Z and the resumed attempt `completed` at 18:02:41.429Z, six seconds after
the kill and well inside the 60,000 ms the test allows. The green path therefore has
roughly a tenfold margin, so a recurrence is most likely the recovered attempt never
completing rather than completing late. That is a reading of the green timings. It is
not evidence from the red, which left none.

The pipeline now carries the verdict, so the next occurrence names itself without
anyone guessing: the test dumps the run rows with their timestamps, the task rows,
the mission row and the master events to the job log and to an artifact uploaded on
failure, and records `completionVsDeadline` as `completed-before-deadline`,
`completed-after-deadline` or `never-completed` against the same 60,000 ms constant
the wait itself uses.

One correction that belongs in this record, from the repository owner: the browser
launch timeout change (`54cc02f`, `browser.open` raised to 150,000 ms and the browser
test's budget to 240,000 ms) was already in `ce2cb32`'s tree when this red happened.
`54cc02f` is an ancestor of `ce2cb32`, committed one second earlier, and the tree
carries both numbers. The owner merged it as a guess at the class of the browser-open
timeouts recorded above. It does not cover this red: this test opens no browser, and
the change neither caused the failure nor fixed it. The browser timeouts above remain
diagnosed by configuration on the timing evidence; that diagnosis is not confirmed by
anything here.

Until a recurrence lands with its dump, the protection here is weaker than the tests
imply: the suite would catch the failure when it happens, but nothing establishes
that it happens rarely or under a condition this record has identified, and these
tests are not claimed to be deterministic.

## Two reds on 10 December 2026, and a structural reason reds land on unrelated diffs

Neither red below is called a flake. Both were rerun with the repository owner's
explicit authorisation for those two runs, and a green rerun does not close either one.

### os tests on `ci/block-pacer` `dcabd46`, run 48508588518, job 149020804647 (`os (5)`)

- test: `sqlite: an expired owner cannot renew after another process takes over`
- file and line: `api-server/src/os/sqlite-lease.test.ts:141`, assertion at line 151
- assertion: `assert.strictEqual(...)` -> `2 !== 0`
- the run's own message: `DENIED:SQLite writer lease is held by probe:3730 until 2026-12-10T08:52:32.815Z`
- the file's other six tests passed, and the shard's other files passed.
- attempt 2, failed jobs only: passed.

This is the same test and the same assertion as the 9 December entry above. The branch
it failed on touches no file in the lease path. What is new is that it ran in a
different shard than on main (see below), so the failure is evidence about the
neighbourhood it ran in, not about the branch's code.

### WORA CI on main `fe2e11d`, run 48509142009, job 149022598090 (`api (24)`)

- test: `kill after handoff recovers the completed checkpoint without a duplicate handoff`
- file and line: `api-server/src/os/process-faults.test.ts:147`, harness start at line 48
- the run's own message: `Error: Timed out waiting for API health` after 20005.76 ms,
  then `Error: listen EADDRINUSE: address already in use 127.0.0.1:45904`
- 1010 tests passed in that job and this one failed.
- attempt 2, failed job only: passed.

`fe2e11d` is a merge of a docs-only branch: the only file it changed is
`docs/HOSTING_OUTSIDE_THE_RUNNER.md`. A documentation change cannot make a test harness
fail to bind a port, so the red is about the harness and the runner, not about the
commit. Open item, not built: the harness should ask the operating system for a free
port and read back what it got, or retry when it gets EADDRINUSE, instead of binding a
port it chose itself and losing the race.

### Why a red can land on a diff that does not touch the failing file

`os-tests.yml` builds each shard by round robin over the sorted file list:

```
mapfile -t all < <(ls src/os/*.test.ts src/os/eval/*.test.ts | sort)
```

So a file's shard depends on how many test files sort before it. Adding one test file
moves every later file to a different shard. Measured on 10 December 2026, comparing
main `77021af` with `dcabd46`:

- the list went from 180 files to 181, because the branch adds `src/os/block-pacer.test.ts`;
- `src/os/sqlite-lease.test.ts` moved from index 164 (shard 4) to index 165 (shard 5);
- 157 of the 180 shared files also moved to a different shard.

That is why a timing-sensitive test can go red on a branch that never touches it, and it
will keep happening every time anyone adds a test file. Follow-up, not built before the
current proof: assign shards by hashing the filename, so a file's shard depends on the
file and not on how many files sort before it. Until that changes, a red in a
timing-sensitive file on a branch that adds a test file says something about the shard
layout first and about the branch second.
