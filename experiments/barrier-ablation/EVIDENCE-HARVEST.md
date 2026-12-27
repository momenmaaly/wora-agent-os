# EVIDENCE - harvest arms, complete (96 of 96 pairs)

Run 2026-12-27, node v22.23.5, domain `wora-barrier-ablation-v1` (fresh, unused before
this run), arm settings as registered in ARMS-HARVEST.md, inputs `task.training`.
Complete: 96 of 96 discovery tasks paired, four families plus the step_select guard.
The earlier partial file (59 pairs) is superseded by this complete run and is not kept
separately, since it is a prefix of the same rows.

| arm | solved | false acceptances | mean evaluations |
| --- | --- | --- | --- |
| B0 exact-only | 51/96 | 0 | 13,249,266 |
| B1 tolerant eps 0.5 | 47/96 | 0 | 13,687,393 |

Per family, B0 against B1: cubic_mixed 11/12 vs 10/12, abs_bilinear 13/24 vs 13/24,
maxmin_square 15/24 vs 12/24, quartic_interaction 12/12 vs 12/12, step_select 0/24 vs 0/24.

Paired comparison: B1 solved no task that B0 failed, on any family. B0 solved four that
B1 lost, named: disc-cubic_mixed-10, disc-maxmin_square-3, disc-maxmin_square-6,
disc-maxmin_square-7.

Attempt index for B1's successes: beam depth 3 for 19 tasks, depth 4 for 25, depth 5 for
3. B0's attempt index is not recorded: the pinned file does not report the depth and was
not modified to add one. Its successes stop at the first exact depth by construction.

Verdict against the registered falsifier: barrier two is falsified. B1 solved no task
B0 failed, the registered condition for falsification, and it solved four fewer at about
3.3 percent more evaluations, with zero false acceptances in both arms.

Implementation note, kept in the record: the first attempt to run B1 crashed on its first
task because a depth whose entire candidate pool fell outside the tolerance produced an
empty beam. The patch was corrected before any result row was written (non-empty fallback
to the unfiltered pool, plus a guard on the empty beam) and the equivalence check was
re-run: with `tolerantEps` unset the patched file still matches B0 exactly on status,
program and evaluation count. No committed row predates the fix.
