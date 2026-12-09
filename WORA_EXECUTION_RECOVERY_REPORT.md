# WORA execution recovery

This report answers the execution directive of 2026-12-08 00:33 (five phases) with
five labels and nothing else: **VERIFIED**, **IMPLEMENTED**, **EXPERIMENTAL**,
**BLOCKED**, **NOT VERIFIED**. A claim appears under the label its evidence earns.
Where a number is a count of things that happened, the run id or commit sha that
proves it is next to it.

Two facts are permanent and belong here rather than in a footnote, because they
cannot be undone: six task inputs that can never be read again, and the window in
which plaintext operational data was downloadable by anyone with a GitHub account.

## Permanent facts

### 1. Six dead task inputs

The recovered operational store holds six tasks, and all six `tool_input` values
in it are sealed with key id `generated-v1`. The keyring that travels with the
store carries key id `v1`. No key for `generated-v1` exists in any copy that
survives, so those six inputs are permanently unreadable:

| task | tool |
| --- | --- |
| `tsk_602ac77e7846400d` | `cloud.exec` |
| `tsk_d60fa7b5df744aaf` | `code.repair` |
| `tsk_d04357c0be234337` | `cloud.exec` |
| `tsk_34b5195ee5064889` | `code.repair` |
| `tsk_f3a8103eabb44c7c` | `cloud.exec` |
| `tsk_264ee81840aa494e` | `code.repair` |

Measured by opening every sealed row with the shipped keyring: 6 of 6 raise
"Secret key generated-v1 is not configured; cannot decrypt field". The same holds
for the 12-row pre-seal copy of the window database: 12 of 12 unreadable.

Consequence: the three patches and three commands the model wrote in that window
cannot be audited from their inputs. What survives about those attempts is their
run evidence (apply output, test output, review issues), not the inputs
themselves. Phase 3's root cause was found from that run evidence, not from the
lost inputs, which is why it could still be found.

### 2. The public exposure window

Thirteen GitHub Actions artifacts in the public repository contained a plaintext
`wora-os.db`. A signed-in GitHub account could download any of them.

- Created between 2026-12-07T16:24:36Z and 2026-12-07T18:24:04Z (13 artifacts, 62 KB to 227 KB each).
- Deleted on 2026-12-08 after an independent audit found them; the deletion and the values the API reported before it are recorded in `docs/WORA_ARTIFACT_INVENTORY.md` (commit `d679c1f`).
- A frozen public release in the same repository also served the sealed checkpoint anonymously. Release and tag were deleted; the old URL returns 404.

Measured span: about ten and a half hours from the first artifact to deletion, not
a full two days. The directive describes a two-day exposure; the artifacts' own
timestamps give the shorter window, and the sealed release asset is the only part
that may have been live longer. Nothing in the repository's git history ever
contained a database file (`git log --all -- '*wora-os.db*'` is empty), so the
exposure was the artifact and release path only.

Making the repository private would not undo either fact.

## VERIFIED

Each item below was observed in a run, a CI job or a live API response.

1. **The operational store is sealed, private, and restorable by Wora.**
   `de739a3` on main (CI run 47957311444, success). Restore proof: block run
   47957862563 restored from the private store `momenmaaly/wora-state` — sealed
   `wora-os.db`, 1613860 bytes, updated 2026-12-08T00:48:06Z — five checkpoints,
   zero failures, `integrity=ok`. The two plaintext assets, the public release and
   the tag are gone (404).
2. **The plaintext artifacts are deleted and the record survives them.**
   13 artifacts deleted, listed with their pre-deletion values in
   `docs/WORA_ARTIFACT_INVENTORY.md`; the research content extracted first to
   `docs/evidence/window-artifacts.json` (18 missions, 38 tasks, 42 runs, 32
   handoffs). CI 47960546466, success (`d679c1f`).
3. **The operating status no longer describes a live plaintext store.** Line 215
   rewritten in Arabic (`2020a09`); log hygiene stops printing mission rows and row
   counts (`21dfd0c`, CI 47958944822, success).
4. **Phase 3's root cause is identified, with five distinct defects reproduced.**
   The chain from defect intake to patch apply failed at the patch for reasons that
   are now each reproducible and each fixed with a test that fails when the fix is
   reverted:
   - the patch author never received the file it was patching: the plan request
     carried the objective text only, and the re-plan resolved the plan's relative
     `repoPath` against the process cwd, found nothing, and went out blind. Two
     independent attempts wrote hunks for `[...numbers]` against a file that says
     `[...values]` (missions `msn_21131bd8773d44f3`, `msn_144a3878f7ef4caf`);
   - a hunk header whose line counts disagreed with its own body: `patch(1)`
     called the diff malformed before reading a context line (mission
     `msn_297a0f9772774889`);
   - a fuzzy hunk: `patch(1)` ignores up to two mismatched context lines and
     reports success, so a patch that landed near the defect read as a fix;
   - a fuzzy apply left `<name>.orig` behind and the produced diff carried it as a
     second file section;
   - a provider outage fell back to the deterministic plan and the mission then
     read as a failed repair rather than as an outage.
5. **A real defect was repaired end to end by the real planner, and the fix is in the diff.**
   Mission `msn_066793fc1fc44fe0`, plan from `google/gemini-2.5-flash`, all eight
   conditions true in one run: the plan came from the model; the defect test failed
   before and printed its marker; the patch applied (`git apply`, exit 0); the tests
   ran on the patched tree and passed; the regression path `test` passed 2/2; a diff
   was produced (319 bytes, one file, no `.orig`, no `.rej`); that diff, applied on
   its own to a clean copy of the pre-patch tree, applies and the defect test then
   passes 1/1; and the mission verified with proof. The defect is a fixture built
   for the harness (an even-length `median()`), not a defect found in Wora's own
   code, and it is one defect: see EXPERIMENTAL 1. The run was made on a local
   trial tree that merged the branches, not on main after the merge (see NOT
   VERIFIED 6).
6. **GNU patch 2.7.6 cannot apply an exact patch at `--fuzz=0`.** A patch generated
   from the file's own bytes, with correct hunk counts, is refused by `patch
   --fuzz=0` and applied cleanly by `git apply -p0` on the same tree. Verified by
   hand on the tenth run's patch, which was correct and could not land. The applier
   is therefore `git apply`, which has no fuzz at all.

7. **The window log leaks nothing credential-shaped.** Run 47889866595's log,
   downloaded from the API on 2026-12-08, contains zero matches for `ghp_`,
   `github_pat_`, `AIza`, `sk-`, a private-key header or `xoxb-`; the secrets appear
   only as `***` (five occurrences). This is the check behind the log-hygiene change
   (`21dfd0c`), not an assumption about it.
8. **The sealed-fields checkpoint bug is fixed.** The checkpoint carried task rows
   sealed under key id `generated-v1` while the workflow's keyring held `v1`, so
   those inputs were unreadable the moment they were restored anywhere else. The
   `WORA_SECRET_KEYS` repository secret now carries the same key the rows were
   sealed with, so a restored checkpoint keeps its sealed fields readable. The six
   rows listed under permanent facts predate that secret and stay unreadable.

9. **One run started by itself, restored state, continued and handled a failure.**
   Run 48039972041, workflow Wora block, `event=schedule`, branch `main`, commit
   `7aa0ec3`, created 2026-12-08T10:27:58Z, `run_attempt` 1, conclusion success. It
   restored the sealed checkpoint from the private release (`block-state.json` 1485
   bytes and `wora-os.db` 1880100 bytes, both written by the earlier manual run),
   skipped the two defects already done (`add`, `clamp`), and ran block 3 on the next
   two: `slug` failed and was recorded as degraded ("task-completion: 1/2
   completed", no proof) without a retry or duplicate, and `unique` verified with
   proof. Block result: 1 passed, 0 stalled, 1 degraded, 8 checkpoints, 0 checkpoint
   failures; read-back `integrity=ok`. **Caveat, stated plainly:** the fire time
   matches none of the workflow's cron slots (`0 0,6,12,18 * * *`), so what
   triggered it at that minute is unexplained. The schedule is not demonstrated to
   be reliable or on time: before this, two slots and a probe produced no run, and
   this is one run of unknown cause. One scheduled run is not a schedule.

10. **`cloud.verify_artifact` produces the pair, uncoached, on an external repo.**
    Missions `msn_52eb7505e5d34c61` and `msn_14404e10c5ca4283` both ended
    `verified` with `mission_verified_with_proof` true, the tool's own proof
    recording `beforeExitCode 1`, `afterExitCode 0`, `command npm test`, `cwd mri`,
    and the same diff applied alone to a clean copy of the pre-patch tree fixing
    the defect. Two earlier missions (`msn_47055333704c4a41`,
    `msn_26001d3496ec40c4`) produced the same passing pair and were still recorded
    as failed and partially verified, because two outcome checks still demanded
    the old contract (Finding 3). The defect is a real one in `lukeed/mri`
    (`40051e6`) with the tests upstream added for it, not a fixture built here.
11. **The loop's measured hit rate is 4 of 17 uncoached attempts.** The full
    attempt table, with every attempt kept, is Finding 5. Before the tree mismatch
    was fixed, 0 of 4 measured pairs passed; after it, 4 of 4 did. Capable, and
    not yet reliable.
12. **A completed repair lands its diff in the repository the mission runs in.**
    `code.repair` proves the patch in the isolated copy (apply, targeted test,
    regression path), then applies the same bytes to the workspace with `git
    apply`; `sourceUnchanged` is false for a completed repair. A patch that fails
    the copy never reaches the tree. Both directions are covered by tests that
    fail when the ordering is reverted (five tests fail when the workspace apply
    moves ahead of the copy verification).
13. **A local typecheck is possible, and the OOM was not a type error.**
    `cd api-server && node --max-old-space-size=6144 ./node_modules/typescript/bin/tsc
    --noEmit -p tsconfig.json` exits 0 with 0 errors on the branch tip, where the
    default heap aborts out of memory. Recorded in `README.md` so the next person
    does not read an OOM as "typecheck impossible locally" and wait for CI.

## IMPLEMENTED

Code that is on main with green CI and covered by tests. Items 1 to 3 were
exercised together in the one clean run of VERIFIED 5, on one defect. Item 4 was
not exercised by any model run, only by its tests.

Merge state: all four branches below and this report were merged to main on
2026-12-08 as merge commits, branches kept, each after green CI on the previous
one:

| branch | merged as | CI run | verdict |
| --- | --- | --- | --- |
| `feat/repair-proof` `94e7619` | `2d434ca` | 48011434566 | green |
| `fix/repair-file-context` `bfbc522` | `4caf378` | 48013077830 | green |
| `fix/patch-hunk-counts` `e01301a` | `eada1ae` | 48014197144 | green |
| `fix/chat-model-selection` `f1daa51` | `75284a1` | 48016148755 | green |
| `docs/execution-recovery-report` `0774618` | `0a1952b` | 48018028964 | green |

The `75284a1` merge had one conflict, in the import block of
`api-server/src/os/planner.ts`, resolved by hand keeping all three imports. A local
typecheck of that merge crashed out of memory and proved nothing; CI is its only
verdict. Before this merge sequence `fix/patch-hunk-counts` on GitHub was at
`5926260`; `e01301a` was pushed to it first as a fast-forward.

1. `api-server/src/scripts/repair-proof.ts` (branch `feat/repair-proof`, head
   `94e7619`). One defect the loop was not
   developed against (an even-length `median()` that never averages the two
   middles, with a correct `mean()` beside it so a patch that breaks something else
   fails regression). It runs the real planner, executes the mission, and judges
   eight conditions rather than a status field: the plan came from the model, the
   defect test failed before and printed its marker, the patch applied, the tests ran on the patched tree,
   regression passed, a diff came out, the mission verified with proof, and the diff
   alone re-applied to a clean copy fixes the defect. `--dry` builds the fixture and
   runs the exact command a planner reaches for (`npm test`) red-before and
   green-after with no model call.
2. `fix/repair-file-context` (`bfbc522`): the plan request carries the content of
   the files the objective names; the re-plan resolves `repoPath` inside the
   workspace; a named repository is the only one its context may speak for.
3. `fix/patch-hunk-counts` (`e130087`, `6bcb2fb`, `7590158`, `5926260`, `e01301a`):
   hunk counts recomputed from the body; the applier is `git apply`, which cannot
   fuzz, with whitespace-insensitive context matching (indentation is tolerated,
   wording is not) and that tolerance recorded in the run evidence; `.orig`/`.rej`
   never reach the produced diff.

4. `fix/chat-model-selection` (`f1daa51`): a discovered model is only tagged
   `general` if it can hold a conversation. A safety classifier, an embedding model
   or a speech model can never be selected for a chat-shaped task, and the planner
   refuses a `WORA_PLANNER_MODEL` that names one. This closes the case where the
   cheapest row on a free plan - a prompt-injection classifier - is chosen as the
   planner or the patch author.

The merge was held until after the 06:00 UTC slot so the scheduler could be judged
on the seal rather than on a main that changed underneath it; the slot produced no
run, so nothing was confounded.

5. `fix/repair-dependencies-and-cwd` (`4f4dba4`, `4de989f`, `318d6c1`, `de206a3`,
   `13c6de1`, `35173ed`, `ae661d4`, `475b784`, `d3d8a08`, `436834f`, `02f24b7`,
   `47b3fc3`, `2fa210f`, `379b299`): the repair runs the repository's own test
   script with its `node_modules` linked, the planner's cwd is anchored to the
   repository the objective names, `cloud.verify_artifact` takes a `cwd` and
   resolves the artifact against it, the artifact anchor rewrites the command's own
   references when the directory moves, a malformed hunk header is refused with its
   line number, the proved diff lands in the mission workspace, the proof guard
   accepts the repository's declared test script while the pair stays mandatory,
   and convergence, the repair outcome invariant and the `cloud.verify_artifact`
   outcome case all read the evidence that now exists. Merged to main as `cb1b7c2`
   after WORA CI 48062624529 (attempt 2) and WORA os tests 48062624534 were both
   green on `6192694`; attempt 1 of that CI run failed on
   `mission-runtime-process.test.ts` and passed on a rerun with no code change, and
   that flake is recorded here rather than smoothed over.

6. `fix/discovery-chain-inheritance` (`1428755`): merged to main as `7092934` after
   WORA CI 48068818823 and WORA os tests 48068818658 were green on `1428755` (8/8
   shards), branch kept. A follow-up inherits the chain of the mission that
   produced it, `chain_id` is written on the discovery row so a line can be
   measured before its first mission exists, and the autonomy and experiment paths
   pass the chain into `createMission`. Six tests in
   `api-server/src/os/discovery-chain.test.ts`; the autonomy-path test fails when
   the tick stops passing the chain, which is the defect Finding 6 records.

7. `fix/chain-own-limit` (`61a1dd3`): merged to main as `de1fde1` after WORA CI
   48069745307 and WORA os tests 48069745207 were green on `61a1dd3`, branch kept.
   The chain counter reads its own setting `maxChainFailures` (default 5); the
   workspace counter keeps `maxConsecutiveFailures` as a backstop on its own number
   (default raised to 10); the autonomy tick consults the chain before the
   backstop, skips a capped chain so an open one still runs, and names the capped
   chain when no other candidate exists. Tests in
   `api-server/src/os/chain-limit.test.ts`, each measured by reverting. One
   existing test in `chain-cap.test.ts` asserted the old coupling ("one number
   governs both counters"); that coupling is what this change removes, so the test
   now asserts the new contract.

8. `fix/research-citation-gap` (`5e40a52`, `39612ef`, `4b72001`): merged to main as
   `00a22a9` after WORA CI 48074048182 and WORA os tests 48074048226 were green on
   `4b72001`, branch kept. A failed `web.fetch_read` task with at least one readable
   sibling is recorded as a `citation-gap` check carrying its URL and HTTP status;
   the mission outcome is `partially_verified`, never verified; zero readable
   sources still fails the mission. Partial work has its own mission status
   (`partial`) so the OS state counts and the briefing do not report it as a
   success, and it is terminal and non-convergent: the chain limit counts it, it is
   measured as a mission in its chain, and it earns no artifact credit. Artifact
   credit and proof now require the producing mission's own outcome to be
   `verified`, so a `completed/unverified` mission cannot move a chain closer to
   convergence. Tests in `api-server/src/os/citation-gap.test.ts` and
   `chain-distance.test.ts`, each measured by reverting.

## Findings

### 1. The workspace root was assumed to be the repository, in three places

Every fixture the loop had ever been given was built at the workspace root with
nothing installed, so "the workspace root" and "the repository" were the same
directory and the assumption never showed. A repo that sits in a subdirectory
and has real dependencies broke it in three separate places, each found only
once a mission ran against `mri`:

- the planner ran `npm test` with cwd `.`, against its own prompt instruction to
  run in the repository (mission `msn_8baafebb04064743`), and repeated the miss
  on retry;
- `cloud.verify_artifact` resolved the artifact path against the workspace root,
  so a repo-relative path was reported as "Artifact not found in the session";
- the cloud file tools resolved paths against a per-session scratch directory
  while commands ran in the mission workspace, which is why the artifact was
  missing even after the path was anchored.

Each is fixed and each is covered by a test that fails when the fix is reverted:
planner cwd anchoring (`4f4dba4`), path and command anchoring with an explicit
`cwd` (`318d6c1`, `35173ed`, `ae661d4`), and `sessionWorkingDirectory()`
(`de206a3`, `379b299`). The last one is deliberately narrow: paths that a
command produced resolve where commands run, while a session's own files stay
in its own directory. Applying it to session files as well broke session
isolation, one session reading another's file, and the runtime tests caught it.
That leaves one known mismatch, stated here rather than hidden: a file written
with `cloud.write_file` lives in the session directory, so a plan that writes a
file and then verifies it with `cloud.verify_artifact` will not find it. No
mission in the hunt used that shape.

### 2. Repair and verification measured different trees

This is the reason no mission could ever prove a fix, and it survived every
earlier fix because each tool looked correct on its own. `code.repair` proved a
patch in an isolated copy under `.repairs/` and returned a diff with
`sourceUnchanged: true`. `cloud.verify_artifact` measured the artifact in the
mission workspace. The workspace never received the patch, so the restore side
of the pair could not pass however good the command was: eight measured pairs,
zero passing, across every attempt before this change.

The repair now keeps the copy as the proving ground (validate, apply, run the
targeted test, run the regression path there) and only then applies the same
bytes to the workspace with `git apply`, which is atomic, so a patch that fails
or regresses never reaches the tree. `sourceUnchanged` is false for a completed
repair. Tests cover both directions, and moving the workspace apply ahead of the
copy verification makes five tests fail.

### 3. Three places still encoded "the source must stay untouched", one of them silently

Changing the repair was not enough, and each of these alone was enough to mark a
proved mission unverified:

- `convergence` required `sourceUnchanged: true` for a repair to count as
  converged;
- the `code.repair` outcome invariant required the same;
- `outcome-verification` had no `cloud.verify_artifact` case at all, so the one
  tool that proves a fix fell through to "no tool-specific independent outcome
  invariant" and was graded as unverified without saying so.

The third is the one worth remembering: a missing case in an outcome switch does
not fail loudly, it reports the tool as having nothing to check. All three now
read the evidence that exists (the pair for verification, the landed diff for a
repair), and a historical result that recorded the source as untouched is still
accepted for the run it came from, so the five earlier results stand unedited.

### 4. The CI added yesterday could report red without saying what ran

Shard `os (1)` of run 48048617667 hit the 300s per-file timeout on
`continual-lab.test.ts` and, because the step shell runs with `-e`, exit 124
aborted the loop: no TIMEOUT line, no step summary, and 14 of that shard's 20
files never ran. The run was red and the cause was invisible. Fixed in `4de989f`
(600s per file, `|| code=$?` so the loop continues and records the failure). The
lesson is about the CI we added, not only about the test: a shard loop without
that guard converts one slow file into a silent coverage hole.

### 5. What the loop can and cannot do, measured

The mri hunt is one real upstream defect (`lukeed/mri` at `40051e6`, with the
tests upstream added for it, in a subdirectory, with a dependency-based test
script) run uncoached with `google/gemini-2.5-flash`. Every attempt is kept.

| # | mission | model plan | patch applied | reached verify | pair measured | passing pair |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `msn_dcc9b91238bc4e8a` | yes | yes | yes | no, artifact not found | no |
| 2 | `msn_e029e2a84740432d` | yes | yes | yes | no, artifact not found | no |
| 3 | `msn_59a416fec5684ff4` | no, plan rejected | - | - | - | - |
| 4 | `msn_3128b384e5514be5` | yes | yes | yes | no, artifact not found | no |
| 5 | `msn_27112f6383f9441f` | yes | yes | yes | 254 / 254 | no |
| 6 | `msn_396419e79e4f4562` | yes | yes | yes | 1 / 1 | no |
| 7 | `msn_73fb66c2d69040be` | yes | no, corrupt patch | no | - | - |
| 8 | `msn_8f87fcc4014f4205` | yes | no, corrupt patch | no | - | - |
| 9 | `msn_23b2633e7083424b` | yes | yes | yes | 1 / 1 | no |
| 10 | `msn_13a99cfe925a4531` | yes | yes | yes | 1 / 1 | no |
| 11 | `msn_38ba6df616874055` | no, provider fallback | - | - | - | - |
| 12 | `msn_eeca90985daf4dab` | yes | yes | yes | not recorded | no |
| 13 | `msn_47055333704c4a41` | yes | yes | yes | 1 / 0 | yes |
| 14 | `msn_26001d3496ec40c4` | yes | yes | yes | 1 / 0 | yes |
| 15 | `msn_93ee572e016344fb` | yes | no, patch apply | no | - | - |
| 16 | `msn_52eb7505e5d34c61` | yes | yes | yes | 1 / 0 | yes |
| 17 | `msn_14404e10c5ca4283` | yes | yes | yes | 1 / 0 | yes |

Totals: 17 uncoached attempts, 15 with a model plan, 12 with an applicable
patch, 12 that reached `cloud.verify_artifact`, 8 that produced a measured pair,
4 that produced the passing pair. All four passing pairs come after the tree
mismatch was fixed and the three stale checks were corrected; before that, 0 of
4 measured pairs passed. The loop is capable, and its hit rate on this defect is
4 in 17. Attempts 3 and 11 are not evidence about the loop: one plan was
rejected by validation and one was a provider fallback.

### 6. Built, correct, and unreachable: three times in one day

A live, model-free exercise of the discovery chain found both chain features
correct and both unreachable. Three discoveries went in through the production
follow-up writer, eight autonomy ticks ran the real tick and the real executor,
and every one of the five missions that came out carried `chain=null`. The cause:
`chain_id` was assigned only on the master-mission runtime path
(`mission-runtime.ts`), and the autonomy and research path called `createMission`
without one (`research-engine.ts`). So `chainDistance` returned `unmeasured` for
every discovery, ranking fell back to insertion order, and `chainBudgetStatus`
was never asked about a chain two missions shared. The unit tests passed because
they built the chain by hand.

Two earlier cases the same day have the same shape: `outcome-verification` had no
`cloud.verify_artifact` case, so the one tool that proves a fix reported "nothing
to check" (Finding 3), and the planner cwd, the `verify_artifact` path and the
session file directory were each correct in themselves with no caller passing the
repository root (Finding 1).

The lesson, and it is the lesson rather than a footnote: a feature is not built
until it is reached from the entry point that runs in production, and the test
that proves it has to go through that entry point. `fix/discovery-chain-inheritance`
is the repair: a follow-up inherits the chain of the mission that produced it,
`chain_id` is written on the discovery row, and one of its tests fails when the
autonomy tick stops passing the chain - measured by reverting it, not assumed.

### 7. One unreadable source fails the whole research mission

Every autonomy mission in the exercise ended `status=failed`, and the cause is in
the research path, not the model quota. Mission `msn_3317030924f143b8` read two of
its three sources and then failed:

- what it did: tasks 1 and 2 completed with readable text; task 3
  (`web.fetch_read`) fetched `https://example.org/signal-3`, which answered
  `HTTP 404`, and the task was retried three times and marked failed. Outcome
  `failed`, reasons `task-completion: 2/3 completed`,
  `task-...-execution: status=failed; tool=web.fetch_read`,
  `task-...-verification: wora.verifier/independent: failed`,
  `At least one task failed.`
- what it should have done: record the unreadable source as a citation gap on the
  mission - named, with its URL and status - and carry on with the two sources
  that did read, so the dossier is marked partial rather than the mission dead.
- which source could not be read: `https://example.org/signal-3`, `HTTP 404`.

No provider key was set in that run, so the spent Gemini key is not the cause. The
rule that produces this is `anyFailed` in `outcome-verification.ts`: one failed
task fails the mission, whatever the other tasks produced. The autonomy loop reads
public pages it did not choose, so a dead URL is its normal diet, and every such
mission is counted as a failure by the workspace backstop as well.

Not verified: whether degrading to the readable sources produces a passing mission.
That change is not written yet.

## EXPERIMENTAL

1. **The proof harness's own coverage.** Eleven model-driven runs today; the first
   ten failed on a real defect each, and those failures are the evidence for the
   five root causes above. What remains experimental is the fixture's generality:
   one defect, one repository shape, one provider. A second, structurally different
   defect has not been run through it.

2. **The five-mission window** (continual-lab, generalization-lab) is not runnable
   in this environment and was not run.

3. **Discovery chains, exercised live once.** Rank discoveries by measured
   distance to a converging artifact, and cap a chain that keeps producing
   missions without one. Part 1 is proven live in the negative: the exercise
   showed both features unreachable (Finding 6). Part 2 is proven live after the
   fix - every autonomy mission now carries a chain, and `chainDistance` reports a
   measured distance instead of `unmeasured` for the discoveries in it. Part 3,
   the cap, is covered by tests that fail when reverted, including one through
   `autonomyTick` itself, but it is **not** proven live: `chainBudgetStatus` takes
   its limit from the same `maxConsecutiveFailures` the workspace counter uses,
   and the workspace counter is checked first, so five failures in one chain stop
   the loop with the workspace message before the chain limit is reached. A live
   trip needs a converging mission in another chain between the chain's failures.
   **Proven live on the run after the chain-limit change**: the exercise produced
   `chain dsc_251e5bb4bbe1411c {"allowed":false,"stopReason":"chain limit reached
   (5/5) for chain dsc_251e5bb4bbe1411c","consecutiveFailures":5,"limit":5}`, and
   the tick moved on to another chain instead of stopping the workspace. In the same
   run, six of eight missions ended `status=partial outcome=partially_verified` on
   the dead source `https://example.org/signal-3`, and partial missions stayed at
   distance 1 in the ranking.

## BLOCKED

1. **Quota.** The free Gemini tier allows 20 requests per project per day. A second
   model-driven run, such as the structurally different defect in EXPERIMENTAL 1,
   needs quota that may not be available inside a day.
2. **A GitHub schedule that fires on its slots.** Settled on 2026-12-09 at
   01:05:32Z, and the answer is that this repository's scheduled events are not
   being delivered at all. Measured: the Wora block hourly cron (`0 * * * *`, on
   main since 2026-12-08T16:16:30Z) has nine elapsed slots, 17:00Z through
   01:00Z, and zero runs for any of them. A probe workflow at a different minute
   (`23 * * * *`, added for exactly this test) has nine elapsed slots, 16:23Z
   through 00:23Z, and zero runs under any event. That is 18 elapsed slots across
   two workflows at two different minutes of the hour, and zero fires. The
   repository has produced exactly two `event=schedule` runs in its whole
   history, both hours late: 48039972041 at 10:27:58Z, 4h28m late, and
   48172070564 at 22:03:16Z, 11h23m late. The minute of the hour is therefore not
   the cause, because the probe sits at minute 23 and never fired either. GitHub's
   status page showed Actions operational with no incidents at 00:35:03Z, so this
   is not an announced outage. The scheduler cannot be relied on to exercise the
   repair loop unattended, and no change inside this repository can fix it.
   **Narrowed on 2026-12-09 (after 12:40 EET).** The statements above were true
   for the window they measured, which ends at 01:05:32Z. They are too wide for
   the repository's full history, because a third scheduled run exists. Observed
   through the Actions API: `event=schedule` runs now total three. In
   `wora-block.yml`: 48039972041 (2026-12-08T10:27:58Z) and 48212083374
   (2026-12-09T02:19:08Z, commit `b5fa268`, attempt 1, conclusion success, job
   `block` 2026-12-09T02:19:11Z to 02:19:56Z). In `mission-window.yml`: 48172070564
   (2026-12-08T22:03:16Z). Run 48212083374 started 19 minutes after the 02:00Z
   hourly slot. It restored the checkpoint, ran two missions with the Gemini
   planner (`parse`: degraded, task-completion 0/2; `slug`: verified, with
   proof), stored 11 checkpoints with 0 failures, and its read-back printed
   `integrity=ok tables=5`. No `event=schedule` run exists after it; the hourly
   slots from 03:00Z to 10:00Z produced none that the API lists. The cron line
   `0 * * * *` is still on main and unchanged since `e87b7b3` (2026-12-08 18:16);
   the workflow state is `active`. The cause of the missing fires is still not
   known.
3. **An unattended trigger that does not depend on GitHub's scheduler.** Prepared,
   not deployed, waiting on the owner's decision. Shape: an external cron on the
   same 00/06/12/18 UTC slots calls the workflow-dispatch endpoint
   (`POST /repos/momenmaaly/wora-agent-os/actions/workflows/wora-block.yml/dispatches`
   with `{"ref":"main"}`) using a fine-grained token limited to this repository with
   Actions: write. It needs: one token stored outside the repository, one scheduler
   that fires on time (a free cron service, a small always-on host, or a scheduled
   job on another platform), and a recorded HTTP status per call so a missed slot is
   visible. It costs nothing on free tiers; the token is the only asset and it is a
   write credential to this repository's Actions. How it must be labelled: every run
   it produces is `workflow_dispatch` triggered from outside GitHub and has to be
   reported as an externally triggered dispatch, never as a GitHub scheduled run. It
   answers "does Wora run unattended", not "does GitHub's scheduler fire", and
   Phase 2 names the event source, so the label is part of the evidence. The call
   itself: `POST /repos/momenmaaly/wora-agent-os/actions/workflows/wora-block.yml/dispatches`
   with the header `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`
   and the body `{"ref":"main"}` (the workflow declares no inputs); success is HTTP
   204, and 404, 403 and 422 mean no access, no permission and a bad ref. The
   smallest credential is a fine-grained personal access token scoped to that one
   repository with the single permission Actions: write - it can start the workflow
   and cannot read or change code.

## NOT VERIFIED

1. **That the scheduler is reliable, on time, or understood.** Until 2026-12-08
   10:27:58Z no workflow in this repository had ever produced a run with
   `event=schedule`: checked at 06:08:11Z, eight minutes after the 06:00 UTC slot,
   `total_count` was 0 and the Wora block workflow's five runs were all
   `workflow_dispatch`. Every documented cause of a silent cron was excluded (not a
   fork, not archived, not disabled, not private, default branch `main`, all four
   workflows `active`, `wora-block.yml` carries `schedule:` and the cron at the top
   level). Then run 48039972041 appeared (VERIFIED 9) at a time that matches no
   slot of that cron. So the repository has produced a scheduled run once, for a
   reason not identified. Whether the 12:00 and 18:00 UTC slots, or the Mission
   window cron added in `7aa0ec3` (`40 10 * * *`), fire on their own at their own
   times is not known. **Answered on 2026-12-09 at 01:05:32Z: they do not fire.**
   Nine elapsed hourly slots on the block and nine on a probe at minute 23, zero
   runs from either, and two scheduled runs in the repository's entire history,
   both hours late. These are findings about this repository as observed, not
   claims about GitHub.

   **Narrowed on 2026-12-09 (after 12:40 EET).** "Two scheduled runs in the
   repository's entire history" was true at 01:05:32Z and is not true now. See
   BLOCKED 2: there are three, one of them 19 minutes after its slot (run
   48212083374, `wora-block.yml`, 2026-12-09T02:19:08Z, success). "They do not
   fire" is narrowed to: since that run, the hourly slots up to 10:00Z on
   2026-12-09 produced none.
2. **Repeatability of state restore across scheduled runs.** Restore and
   continuation are observed once on a scheduled run (VERIFIED 9) and once on a
   manual one (47957862563). Several unattended blocks in a row, each restoring the
   last, have not been observed. What is proven without the scheduler, on
   2026-12-09: two separate `block-run.ts` processes against one state directory.
   Block 1 proves the defect "add" and writes the state file; block 2, a fresh
   process told only where the state came from, prints `already done: add`, runs
   "clamp" instead of repeating it, and the record ends with both blocks and both
   defects. It is pinned by `api-server/src/os/block-continuation.test.ts`, which
   fails when `loadState` is made to ignore the state file, verified by reverting
   it. So "state survives between runs and the next run continues from it" is
   proven independently of any scheduler; what stays unproven is that GitHub fires
   the runs at all.
3. **The six dead task inputs.** Their content is unrecoverable, so the three
   `code.repair` attempts in that window cannot be audited from what the model was
   asked to do, only from what the runs reported.
4. **Phase 4 (team coordination).** No claim here that Hermes is end-to-end, or
   that Manus or CUE are ready: neither has verified agents, and nothing in this
   report attributes a proven capability to them.
5. **Phase 5 acceptance gate.** Not passed. Secured data, the root cause, one clean
   end-to-end repair, and one self-started run with restore and continuation are
   verified. Not met: a scheduler that is understood and fires when it should, more
   than one repair defect, and a repair run on merged main.

6. **The merged main under a model run.** The clean repair run was made on a local
   trial tree that combined the branches, before they were merged. Main after the
   merges, including the hand-resolved `planner.ts` imports, has been verified by CI
   only. No model-driven repair has been run on it.
8. **The chain cap tripping in a live run.** Covered by tests including one
   through the autonomy tick, with the revert measured; see EXPERIMENTAL 3 for why
   a live trip was not reachable here.

7. **The classifier guard under a live provider.** `fix/chat-model-selection` is
   verified by its tests, which fail when reverted. It has not been exercised
   against a live provider's model list.

## Evidence index

- Store seal and private wiring: `de739a3`, CI 47957311444.
- Log hygiene and status correction: `21dfd0c`, `3c0e341`, `2020a09`, CI 47958944822.
- Artifact inventory and record: `d679c1f`, CI 47960546466.
- Restore from the private store: run 47957862563 (integrity=ok, five checkpoints).
- Scheduled run: 48039972041 (`event=schedule`, 2026-12-08T10:27:58Z, `7aa0ec3`).
- Credential proof: run 47956950508. Repo-empty failure kept for the record: run 47956643683.
- Phase 3 root-cause runs: `msn_144a3878f7ef4caf`, `msn_21131bd8773d44f3`,
  `msn_297a0f9772774889`, `msn_a69266ee6d0949d5`, `msn_7f96d9f9fe06462a`.
- The clean end-to-end proof: mission `msn_066793fc1fc44fe0`, eight of eight
  conditions, diff 319 bytes, `git apply`, regression 2/2, reapply 1/1.
- Branch heads, all merged to main (table under IMPLEMENTED): `feat/repair-proof`
  `94e7619`, `fix/repair-file-context` `bfbc522`, `fix/patch-hunk-counts` `e01301a`,
  `fix/chat-model-selection` `f1daa51`, `docs/execution-recovery-report` `0774618`.
