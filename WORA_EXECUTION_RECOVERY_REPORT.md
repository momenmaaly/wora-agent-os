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

## EXPERIMENTAL

1. **The proof harness's own coverage.** Eleven model-driven runs today; the first
   ten failed on a real defect each, and those failures are the evidence for the
   five root causes above. What remains experimental is the fixture's generality:
   one defect, one repository shape, one provider. A second, structurally different
   defect has not been run through it.

2. **The five-mission window** (continual-lab, generalization-lab) is not runnable
   in this environment and was not run.

## BLOCKED

1. **Quota.** The free Gemini tier allows 20 requests per project per day. A second
   model-driven run, such as the structurally different defect in EXPERIMENTAL 1,
   needs quota that may not be available inside a day.
2. **A schedule that fires on time.** The 06:00 UTC slot produced nothing, and the
   one scheduled run that exists (VERIFIED 9) fired at 10:27Z, off every slot. A
   manual dispatch is not evidence for either, and no dispatch is counted as
   scheduled evidence.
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
   times is not known. These are findings about this repository as observed, not
   claims about GitHub.
2. **Repeatability of state restore across scheduled runs.** Restore and
   continuation are observed once on a scheduled run (VERIFIED 9) and once on a
   manual one (47957862563). Several unattended blocks in a row, each restoring the
   last, have not been observed.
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
