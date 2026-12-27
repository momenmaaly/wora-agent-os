# EVIDENCE - harvest arms, partial (59 of 96 pairs)

Run 2026-12-27, node v22.23.5, domain `wora-barrier-ablation-v1` (fresh, unused before
this run), arm settings as registered in ARMS-HARVEST.md, inputs `task.training`.

Coverage: 59 of 96 discovery tasks paired, covering cubic_mixed 12/12,
abs_bilinear 24/24, maxmin_square 23/24. quartic_interaction 12/12 outstanding.
The remaining 37 pairs are unrun; the runner is resumable and the partial file is kept.

| arm | solved | false acceptances | mean evaluations |
| --- | --- | --- | --- |
| B0 exact-only | 38/59 | 0 | 12,921,745 |
| B1 tolerant eps 0.5 | 34/59 | 0 | 13,836,332 |

Per family, B0 against B1: cubic_mixed 11/12 vs 10/12, abs_bilinear 13/24 vs 13/24,
maxmin_square 14/23 vs 11/23.

Paired comparison: B1 solved no task that B0 failed. B0 solved four that B1 lost:
disc-cubic_mixed-10, disc-maxmin_square-3, disc-maxmin_square-6, disc-maxmin_square-7.

Attempt index: B1's successes were first found at beam depth 3 (10 tasks), 4 (21 tasks)
and 5 (3 tasks). B0's attempt index is not available, because the pinned file does not
report the depth and is not modified to add it; its successes stop at the first exact
depth by construction, so the depth is implicit in the search but not recorded.

Verdict against the registered falsifier: barrier two is falsified. B1 solved no task
B0 failed, which is the registered condition for falsification, and it solved four fewer
at about 7 percent more evaluations.

Implementation note, disclosed: the first attempt to run B1 crashed on the first task
because a depth whose candidate pool was entirely outside the tolerance produced an empty
beam. The patch was corrected before any result row was written, with a non-empty
fallback to the unfiltered pool and a guard on the empty beam, and the equivalence check
was re-run afterwards: with `tolerantEps` unset the patched file still matches B0 exactly
on status, program and evaluation count. No row in the partial file predates the fix.
