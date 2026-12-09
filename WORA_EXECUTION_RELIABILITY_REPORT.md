# WORA execution reliability

This answers the eight items of the 2026-12-09 directive. It supersedes
`WORA_EXECUTION_RECOVERY_REPORT.md`, which stays on main as the record of what was
found on 2026-12-08 and is not edited.

Every item below carries where it was observed. The words are used in one sense
only:

- **proven**: observed in a run, a CI job or a live API response, with the
  observation named.
- **implemented-unproven**: the code is on main, green in CI, covered by tests,
  and has not been exercised on the path that runs in production.
- **experimental**: exercised once or in a narrow shape; generality unknown.
- **blocked**: cannot be settled from inside this repository.
- **not verified**: checked and not established.

A green CI run says the tests that exist passed. It does not say the thing works,
and where the two differ this report says so.

## 1. Commits before and after

The eight items of the directive, and where each is answered:

| item | section |
| --- | --- |
| 1. a real defect fixed end to end on the real path | 2 |
| 2. the three properties rebuilt on latest main | 3 |
| 3. parallel candidates wired in, with the concurrency actually achieved | 3 (C) and 4 |
| 4. the persistent ledger, with restore and duplicate-write tests | 5 |
| 5. scheduled automatic execution, proven or named as blocked | 6 |
| 6. independent verification, every result classified | 8 |
| 7. execution rules (Manus, Hermes, CUE, no OpenHands, no paid service, no unsafe merge) | 1 (merge discipline), 9 item 3 (no paid service), and this: nothing in this report attributes a proven capability to Manus, Hermes or CUE, because none of them has verified agents. OpenHands was not used. |
| 8. the final report itself: commits, proof, properties, concurrency, ledger, run counts, classification, blockers | this document |

Before: main at `0a1952b` (2026-12-08), the merge that carried the recovery report.

After: main at `d9e5a9b` when this was written. `48fd67b` was main for part of the
day and is not the final state: the merges after it are the label fix
(`d9e5a9b`), then the observed-failures entry for the research-isolation red, then
the field 2.3 branch, then this report, each on green CI and each its own merge
commit. The final sha is the merge commit that carries this file. Every merge is a merge commit, no branch was deleted,
no force push, no squash except where a red intermediate commit would otherwise
have entered main's history (see the label fix below).

| merge | what it put on main |
| --- | --- |
| `7e5493d` | persistent attempt ledger and parallel repair candidates |
| `d090f6c` | a stray-brace defect in structured input, landing check held by a test |
| `3bf8afb` | unrecognised failures reach the re-plan, candidates run in their own copies, the ledger keeps one row per attempt and stays private |
| `ca9d3e0` | a mission cannot be verified when the winner never landed, attempts keyed by task, concurrency and interval tests pinned |
| `2b83cb3` | `WORA_REPAIR_CONCURRENCY` dial, concurrency ladder, rungs 3 and 5 |
| `a675072` | ladder rungs 8 and 10 through the scheduler, both concurrency ceilings pinned |
| `3f80b79` | the repository states that the scheduler does not deliver, the probe is removed, block continuation is proven without a scheduler |
| `2734518` | the os-tests workflow names a failing file and keeps its log |
| `5426f75` | ladder hold lower bound allows 2 ms for timers that fire up to 1 ms early |
| `d9865c7` | the observed-failures record |
| `c53d930`, `273225b` | the E11 claim block, revision four, and the results document carrying it |
| `48fd67b` | the scheduler finding narrowed to run counts per workflow |

The branch that would have deleted 6186 lines was not merged. The three
properties were rebuilt on main in the merges above instead, and nothing was
deleted.

## 2. The real defect, end to end

Proven, with one limit that stays stated: the run was made on a local trial tree
that combined the branches, not on main after the merges (NOT VERIFIED 6 in the
recovery report, still true).

The defect is real and upstream: `lukeed/mri` at `40051e6`, with the tests the
upstream project added for it, in a subdirectory, with a dependency-based test
script. Missions `msn_52eb7505e5d34c61` and `msn_14404e10c5ca4283` both ended
`verified` with `mission_verified_with_proof` true, uncoached, on
`google/gemini-2.5-flash`. The tool's own proof records `beforeExitCode 1`,
`afterExitCode 0`, `command npm test`, `cwd mri`, and the same diff applied alone
to a clean copy of the pre-patch tree fixes the defect.

The fixture defect (an even-length `median()`) was repaired end to end by the real
planner in mission `msn_066793fc1fc44fe0` with all eight conditions true in one
run: the plan came from the model, the defect test failed before and printed its
marker, the patch applied (`git apply`, exit 0), the tests ran on the patched tree
and passed, the regression path passed 2/2, a diff came out (319 bytes, one file,
no `.orig`, no `.rej`), that diff re-applied alone to a clean pre-patch tree fixes
the defect, and the mission verified with proof. It is a fixture built for the
harness, so it is evidence about the loop, not about a defect Wora found.

The loop's measured hit rate on the mri defect is 4 of 17 uncoached attempts. That
is a small sample and the interval around it is wide: 17 attempts on one defect,
one provider and one model cannot pin a rate, so 4 in 17 is a count, not a
reliability figure to plan against. All four passing pairs came after the tree
mismatch was fixed and three stale outcome checks were corrected; before that, 0
of 4 measured pairs passed. Capable, and not yet reliable.

The three places that still encoded the old verification contract are corrected:
convergence, the repair outcome invariant, and the `cloud.verify_artifact` outcome
case now read the evidence that exists (recovery report Finding 3 and IMPLEMENTED
5).

## 3. The three properties and their tests

### A. Persistent memory that survives a process stop and a server restart

Proven:

- The store is sealed and private (`de739a3`, CI 47957311444). Restore proof: block
  run 47957862563 restored the sealed `wora-os.db` (1,613,860 bytes) from the
  private release, five checkpoints, zero failures, `integrity=ok`.
- Two separate processes continue one another without a scheduler:
  `api-server/src/os/block-continuation.test.ts`. Block 1 proves the defect "add"
  and writes the state file; block 2, a fresh process told only where the state
  came from, prints `already done: add`, runs "clamp" instead of repeating it, and
  the record ends with both blocks and both defects. The test fails when
  `loadState` is made to ignore the state file, measured by reverting it.
- A scheduled run restored the previous day's checkpoint and continued from it:
  run 48212083374, `event=schedule`, restored the 2026-12-08T10:28:55-57Z
  checkpoint, read `already done: add, clamp, slug, unique`, block index 4, and
  ran two missions.

Not observed: a second scheduled run reading back what the first one wrote. That
is stated again in section 5.

### B. Full transparency about failures and unproven results

Proven:

- Outcomes are separate states, not one success flag: `verified`,
  `partially_verified` with a named citation gap, `failed`, and `degraded` with its
  own count. A mission that read two of three sources and lost the third is
  `partial`, not verified, and earns no artifact credit.
- The misleading `already done:` label is fixed (branch `fix/block-done-label`,
  merged as one squashed commit so a red intermediate commit never entered main's
  history). `already done:` now lists only defects that passed; defects that ran
  and did not pass, which `nextDefect` will retry, are printed on a second line.
  `block-continuation.test.ts` was not edited to accommodate the change.
- The claim block and the results document carry their own revision history and
  the E11 section is byte-identical in both files.

Not trustworthy yet, and this belongs in the same section: the regression tests
that guard the process-survival property are intermittently red. See section 9.

### C. Real parallel execution

Implemented on main and wired into the mission path: `orchestrator.ts` imports
`runMissionCandidates` from `repair-candidates.ts`, the dial is
`WORA_REPAIR_CONCURRENCY` (default 3), the clamp is 5 (`repair-candidates.ts`
lines 165 to 173 and 261), and the scheduler ceiling is 8. Candidates run in their
own copies, one row per attempt is kept in the ledger, and a mission cannot verify
when the winner never landed (`ca9d3e0`).

Implemented-unproven: no production mission has been observed running concurrent
candidates. The concurrency that was measured was measured in the ladder harness
(section 4), not in a mission.

## 4. Measured concurrency

Measured in the ladder test, from the CI log of run 48283765705 attempt 1. That
run was red as a whole, on `research-isolation.test.ts`, an unrelated file. The
ladder test itself passed in that job, and the lines below are its own printed
output, not numbers recovered from a failing job:

| rung (requested) | measured concurrent | wall |
| --- | --- | --- |
| 3 | 3 | 27 ms |
| 5 | 5 | 25 ms |
| 8 | 8 | 25 ms |
| 10 | 8 | 50 ms |
| 1000 | 8 | 3161 ms |
| 8, shared key | 1 | 206 ms |

What this says: the ceiling is 8 concurrent, and the 1000-attempt rung queues 992
of them rather than running them at once. No 1000-concurrency claim is made, here
or anywhere else. The repair path clamps at 5, so a mission can ask for at most 5
concurrent candidates. The ladder holds the same key across candidates and records
zero same-key overlaps at every rung, which is the isolation property in its
measurable form.

## 5. The ledger

On main: `attempt-ledger.ts` (`7e5493d`). `os_attempts` carries `mission_id`,
`task_id`, `attempt`, `tool`, `defect_type`, `raw_failure_reason`, `diff`,
`verdict`, `provider`, `model` and `at`. The dedup key is workspace, mission,
task, attempt and tool, so a retried write cannot double-count an attempt.

Observed in the scheduled run, not inferred: the sealed store was read back by a
read-only unseal workflow on a scoped branch (run 48284673391, one push, one run,
branch deleted afterwards, workflow never on main). The log lines it printed:

- `integrity: ok`
- `os_attempts rows, all missions: 4`
- `all missions, verdict converged: 2`, `failed: 1`, `stalled: 1`
- `msn_431f4592e6f44fa5 parse (degraded): os_attempts rows = 2` (attempt 1 failed,
  attempt 2 stalled; `os_missions` row present: 1)
- `msn_06f56093cf1148c4 slug (verified): os_attempts rows = 2` (both attempt 1,
  converged; `os_missions` row present: 1)

The labels "parse (degraded)" and "slug (verified)" came from the reading script,
not from the database.

Attempt numbers are per task, not per mission: `os_attempts` has a `task_id`, and
`attempt` starts at 1 for each task (`orchestrator.ts` line 1381, inside the
per-task loop that starts at line 1173). Two rows at attempt 1 are two tasks. Their
`task_id` values were not read from the database, so that last step is unverified.

Limitation, from reading the code rather than a run: a failed diff reaches the
planner as the first 400 characters of each patch (`BRIEF_DIFF_CHARS` in
`attempt-ledger.ts` line 214), and only the 3 newest attempts of that defect type
from other missions. A long diff is therefore re-planned from its opening, and a
long history is truncated to three.

Not observed: a second scheduled run reading back the rows the first one wrote.

## 6. Scheduled automatic execution

Run counts per workflow, from the Actions API:

- `wora-block.yml`: 2 `event=schedule` runs. 48039972041 (2026-12-08T10:27:58Z,
  `7aa0ec3`) and 48212083374 (2026-12-09T02:19:08Z, `b5fa268`, attempt 1,
  success; job `block` 02:19:11Z to 02:19:56Z).
- `mission-window.yml`: 1 `event=schedule` run, 48172070564
  (2026-12-08T22:03:16Z).

So: three scheduled runs in total, across two workflows, not "three scheduled runs"
of one workflow. Run 48212083374 started 19 minutes after its 02:00Z slot. No
`event=schedule` run exists after it; the hourly slots from 03:00Z to 10:00Z on
2026-12-09 produced none that the API lists. The cron `0 * * * *` is still on main,
unchanged since `e87b7b3` (2026-12-08 18:16), and the workflow state is `active`.
The cause of the missing fires is still not known. A cron line in a config file is
not proof that a scheduler fires, and this report does not treat it as any.

State persists and restores between runs: observed once, in 48212083374, which
restored the previous day's checkpoint and continued. Two consecutive scheduled
blocks, each restoring the last, have not been observed.

**Correction, 9 December 2026: that observation is weaker than it reads.** The
read-back step it rested on checked that the restored file opened and passed SQLite's
integrity check. It did not compare the restored rows with the rows the previous run
wrote. The checkpoint also uploaded `wora-os.db` without folding its write-ahead log,
so the uploaded file could be missing the newest writes of the run that produced it.
What was observed is that a block restored a database that opened; whether it held
what the previous block wrote was never checked, and with the code in place at the
time it could not have been assumed. The 12-block soak premise rests on carry-over, so
it does not stand on this evidence. `docs/STATE_STORE_AND_SEAL.md` records the fix:
the log is folded before upload, and the checkpoint is compared from the destination
against what the run reported.

The one route that does not depend on GitHub's scheduler is an external cron that
calls the dispatch endpoint, and it needs a write credential to Actions held
outside the repository. That route is not open: the owner closed it on 2026-12-08
when he forbade any credential with write access to his account or his
repositories. It is recorded here as a closed route, not as an option waiting on a
preference.

## 7. Field 2.3 harness calibration

Run on 2026-12-09, on branch `eval/field23-baseline-prereg`.

- Preregistration `3258ab8` was committed with no solver on disk: the closed form
  C(n-k+1, k), one seed and 30 problems, a pass threshold of 29 of 30,
  `generator-combinatorics@1`, `combinatorics-bruteforce@1`, and sha256 pins of the
  generator, checker and problem-record files. The seed was committed only as
  `sha256("field2.3-baseline|20261209")` =
  `1a3242c39d919fd67d9c442692ad402c04cbc2645639348e0e2da866024f2bf1`.
- `e25928d` added the baseline solver (`baseline-closed-form@1`, reading n and k
  from the prompt, importing neither the generator nor the checker) and the runner,
  which refuses a moved seed, a moved generator or checker version, a changed
  pinned file, or an unpinned baseline.
- `df0fbb7` appended only `baseline_sha256` to the prereg.
- The run: 30 of 30 answers accepted by the enumeration checker, 0 rejected, score
  1.0, threshold met. Seed revealed in the record and matching the commitment. No
  provider key, no network, about 0.6 s.

Two findings, at the same weight:

1. The harness works end to end: generator, baseline solver, enumeration checker
   and problem record, under one recorded seed.
2. Field 2.3 is a control family. A deterministic closed form scores 1.0 on it, so
   a family a closed form wins cannot separate a candidate from a baseline. This is
   a negative finding and it is recorded as one in the run record.

Neither is a capability result, and no capability claim is made from a baseline
run. The family that can discriminate is 2.2, propositional proof with a proof
kernel: the answer is a proof checked by a kernel with no automation, there is no
closed form to hand, and a wrong proof fails. It is not built yet.

Found while doing this: `src/os/eval/` was run by neither workflow, because
`npm test` never lists `src/os` and the os-tests glob did not descend a directory.
Every test in that directory had never executed in CI. A branch adding the
directory to the shard selection exists (`ci/os-eval-in-shards`); its result is
reported before it merges.

## 8. Independent verification: the classification

| item | class | what it rests on |
| --- | --- | --- |
| Sealed, private, restorable store | proven | `de739a3`, restore run 47957862563, `integrity=ok` |
| Block continuation across two processes | proven | `block-continuation.test.ts`, fails when `loadState` ignores the file |
| Restore on a scheduled run | proven once | run 48212083374 restored the 08 Dec checkpoint |
| Two scheduled runs restoring each other | not verified | no second run after 02:19:08Z |
| Ledger rows for a degraded and a verified mission | proven in one scheduled run | run 48284673391 log lines |
| Ledger read back by a later scheduled run | not verified | not observed |
| Ledger attempt numbering | proven per task | schema and per-task loop; task ids not read |
| Parallel candidates in the mission path | implemented-unproven | wired in `orchestrator.ts`, exercised only in tests |
| Concurrency ceiling | proven in the ladder harness | 8 measured at rungs 8, 10 and 1000 |
| Concurrency inside a real mission | not observed | no production mission with concurrent candidates |
| The loop fixes a real upstream defect | proven, with a limit | mri `40051e6`, 4 of 17 uncoached; on a merged trial tree, not on main after the merge |
| The loop fixes a fixture defect | proven | `msn_066793fc1fc44fe0`, eight conditions |
| Hit rate | measured | 4 of 17 uncoached attempts |
| GitHub's scheduler fires on its slots | blocked | 3 runs total, both workflows, cause unknown; not fixable in this repository |
| Phase 5 acceptance gate | blocked | needs a scheduler that fires, more than one defect, and a repair run on merged main |
| Field 2.3 harness calibration | proven as calibration | 30 of 30, threshold met, prereg chain intact |
| Field 2.3 as a capability test | not usable | a control family; a closed form wins it |
| Process-survival regression tests | unresolved intermittent | three reds in one class, cause unknown |
| The os-tests failure path (log tail, artifact upload) | implemented-unproven | it has still not run on a real red |

The executing agent is not the only decider of its own success: the phase 1
verifier is a separate agent, and its verdicts are recorded separately from this
report. Where this report and the verifier disagree, the verifier's observation is
the one to check first.

## 9. Remaining blockers and next steps

1. **The scheduler.** Three `event=schedule` runs exist across two workflows, none
   on a slot, and none since 2026-12-09T02:19:08Z. The cause is not identified and
   cannot be fixed from inside this repository. The externally triggered dispatch
   route is closed rather than pending: it needs a write credential to Actions held
   outside the repository, and the owner forbade any credential with write access
   to his account or his repositories on 2026-12-08. It stays recorded as a route
   he closed, not as an open option.
2. **The process-survival tests are not trustworthy yet.** One class, three reds in
   one day: `process-recovery.test.ts` at `349a928` (run 48256205456) and at
   `1e3a9a1` (run 48272554277), and `mission-runtime-process.test.ts:230` "the
   recovered attempt completed" (expected true, actual false, 16.4 s) at `560c89c`
   (ci 48283765705 attempt 1). An earlier instance of the same file appears in the
   recovery report (CI 48062624529 attempt 1, green on rerun with no code change).
   Cause unknown. These guard the exact property this report calls proven, so the
   green paths above are not the whole picture: the guards are intermittently red
   and the property's protection is therefore weaker than its evidence.
   Root cause of the third red, read off the code path rather than a rerun, and
   fixed in this commit: on the mission-runtime path a restart could replace the
   mission it killed and redo the work that mission had already finished, which it
   did. `reconcileMaster` (`os/mission-runtime.ts`) now resumes a mission carrying
   boot recovery's restart marker in place, so its completed task checkpoints are
   kept and only the unfinished tasks run again; retry-and-replace stays for
   missions that failed on their own merits. `mission-restart-resume.test.ts` fails
   before that change, with reconciliation reporting `retried: 1`, `resumed: 0` and
   a replacement mission, and passes after it.
3. **Quota.** The free Gemini tier allows 20 requests per project per day, which is
   the limit on any further model-driven run today.
4. **Token accounting.** `os_ai_usage` records input and output tokens per call
   (`planner.ts` line 603, `audit_id` = `plan:<promptHash>`), and the prompt hash
   is stored per mission in `os_plan_versions.planner`. A per-mission total is
   therefore a join, not a schema change: `os_ai_usage.audit_id =
   'plan:' || json_extract(os_plan_versions.planner, '$.promptHash')`. Two limits:
   the token figures are estimates when a provider returns no usage (characters
   divided by four).

   Run once against the sealed store, read-only, one push and one run, branch
   deleted afterwards (run 48288552496, `integrity: ok`). Each mission of the
   02:19Z block joined to exactly one planner call: `msn_431f4592e6f44fa5` 9,407
   input and 655 output tokens, `msn_06f56093cf1148c4` 9,403 input and 581 output.
   The window total, 2 calls, 18,810 input and 1,236 output, is exactly their sum,
   so no planner call in that window belongs to a mission other than these two.
   **Every one of those figures is an estimate**, not a measurement: they are
   `input_tokens_est` and `output_tokens_est`, which are characters/4 when the
   provider returned no usage. A 2.2 candidate run of 30 problems, one attempt
   each, is therefore on the order of 282,000 input and 19,000 output tokens by
   this estimate, before any retry. That projection is an estimate built on an
   estimate and is not a quote.
5. **`src/os/eval` in CI.** Branch `ci/os-eval-in-shards` adds it to the shard
   selection. Whatever it shows is reported and merged only when green; a test that
   was never executed is not a test that passed.
6. **Field 2.2 is the next field**, not the next thing built: kernel, generator and
   their tests, then a prereg with a cheap baseline named before the run, the same
   refusal harness, and no capability claim until a candidate runs on it.

## Evidence index

- Recovery report: `WORA_EXECUTION_RECOVERY_REPORT.md` (main), VERIFIED 1 to 13,
  IMPLEMENTED 1 to 8, Findings 1 to 7, EXPERIMENTAL, BLOCKED, NOT VERIFIED.
- Runs cited: 47957311444, 47957862563, 48039972041, 48172070564, 48212083374,
  48283765705, 48284673391.
- Field 2.3: `docs/eval/prereg-field2.3-baseline-2026-12-09.json`,
  `docs/eval/field2.3-baseline-run-2026-12-09.json`,
  `api-server/src/os/eval/`, `api-server/src/os/field23-baseline-run.test.ts`.
- Code cited: `api-server/src/os/attempt-ledger.ts`,
  `api-server/src/os/repair-candidates.ts`, `api-server/src/os/orchestrator.ts`,
  `api-server/src/os/block-state.ts`, `api-server/src/scripts/block-run.ts`,
  `api-server/src/os/usage.ts`, `api-server/src/os/planning.ts`.
