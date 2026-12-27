# Registered arms - alphabet barrier, revised design (approved by parent)

Registered before any arm runs. Section 5 of PREREG.md withdrew the unreachability
inference and said the revised arms would be registered here after approval. They are.

## Population

Seed domain `wora-discovery-replication-v1`, 96 discovery tasks, unmodified.
Out-of-alphabet (affected) = a truth term whose render is not `1` and whose |coeff| >= 3,
which the learner cannot emit as a multiplier.

Selection is outcome-blind: every affected task is taken, and controls are the
lowest-indexed tasks in the same family that lack such a coefficient. No seed, task or
result was inspected before this selection.

| family | affected | controls available | controls taken |
| --- | --- | --- | --- |
| cubic_mixed | 6 | 6 | 6 |
| abs_bilinear | 9 | 15 | 9 |
| maxmin_square | 12 | 12 | 12 |
| quartic_interaction | 8 | 4 | 4 |
| step_select | 0 | 24 | 0 |

Declared deviation: the control group is 31 tasks, not 35, because quartic_interaction
has only 4 tasks without an out-of-alphabet coefficient. Per-family matching is exact
where the family allows it and capped where it does not.

AFFECTED: disc-cubic_mixed-0,2,5,7,10,11; disc-abs_bilinear-2,6,9,10,11,13,14,15,18;
disc-maxmin_square-0,2,4,5,6,8,11,13,14,17,18,19; disc-quartic_interaction-0,1,2,3,5,6,8,11.

CONTROL: disc-cubic_mixed-1,3,4,6,8,9; disc-abs_bilinear-0,1,3,4,5,7,8,12,16;
disc-maxmin_square-1,3,7,9,10,12,15,16,20,21,22,23; disc-quartic_interaction-4,7,9,10.

## Arm

`diverse_bounded`, the arm #84 reports 15/24 for: `discoveryBeam` with
ranking `diverse`, scanBound `SCAN_BOUND`, beamWidth 64, maxDepth 5,
evalCap `DISC_EVAL_CAP`, wallCapMs `DISC_WALL_CAP_MS`. Input is the task's
`shuffledTraining`, as in the harness. No parameter is changed.

## Measurements

1. Solved rate per group and per family. The metric is unchanged and is the harness's
   own: `solved = accepted && heldoutCorrect === 40 && gridMatches === 961`. Nothing is
   redefined, and a render-mismatched exact fit is not counted as solved.
2. Evaluations per task and wall ms per task, per group.
3. Alignment, reported as its own number: the harness's existing `structuralRecovery`
   field, sorted program renders equal to sorted truth renders. It is a count of how
   often a program that computes the right function is written in the truth's own terms.
   It is not folded into the solved metric and does not change the denominator.

## What settles it

- Barrier one holds as a search-cost barrier if the affected group's solved rate is below
  the control group's by at least 3 tasks and its mean evaluations per task is higher.
- Barrier one is falsified as a cost barrier if the two groups solve at the same rate
  within 2 tasks, in which case the coefficient set costs nothing measurable.
- Alignment loss has no threshold attached: if any solved task renders differently from
  its truth, both numbers are reported side by side and the decision about what counts
  belongs to the user, not to this file.
- Every negative result is kept. Nothing is deleted.
