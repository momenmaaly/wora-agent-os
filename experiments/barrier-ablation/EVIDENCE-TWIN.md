# EVIDENCE - twin-blind retention, and the plateau question

Run 2026-12-29, node v22.23.5, domain `wora-discovery-replication-v1`, the 19 design tasks
#85 records as unsolved. Arm as registered in ARMS-TWIN.md: `twinBlind` on, which keys the
diversity cap by residual signature and term structure so two candidates differing only in
a coefficient are counted separately. Blind: the truth is not consulted at selection.
Equivalence with `twinBlind` unset holds against the pinned file on two tasks.

## Result: the falsifier triggered

Zero of the 19 tasks recovered. None solved, none changed status. The six drift cases keep
exactly the same drop depths as before: abs_bilinear-5 at 2, -7 at 4, -11 at 4,
maxmin_square-0 at 2, -16 at 2, -18 at 2.

So keeping both twins does not stop the beam losing the correct one, and the twin is not
what the rebuilt beam loses. Per the registered falsifier, that is the result and no
further retention arm is proposed on this basis.

## Second measurement: plateau or divergence

For the eight composition cases, the beam's best error strictly decreases at every depth
through maxDepth = 5. None of them plateaus inside the search:

| task | best error by depth 1..5 |
| --- | --- |
| abs_bilinear-0 | 243, 151, 134, 119, 114 |
| abs_bilinear-2 | 436, 236, 124, 79, 36 |
| abs_bilinear-13 | 188, 162, 133, 126, 116 |
| abs_bilinear-14 | 447, 247, 180, 155, 139 |
| abs_bilinear-17 | 245, 167, 143, 108, 91 |
| maxmin_square-13 | 332, 240, 188, 150, 132 |
| maxmin_square-19 | 323, 261, 187, 173, 161 |
| quartic_interaction-3 | 1284, 424, 195, 57, 48 |

One drift case, abs_bilinear-5, does plateau: 141, 101, 44, 39, 39, flat from depth 4 to 5.

## What that means

The composition failure is neither a plateau nor a search moving away from the answer. The
beam is still descending when maxDepth stops it, and it is stopped by depth, not by error
and not by retention. That points at depth as the next variable, which is a different arm
and has not been run.

Caveat stated with the result: the beam's best error decreasing is partly a property of
greedy extension, since each depth extends the previous beam. What the table establishes is
that no plateau appears at this granularity within five depths; it does not establish that
the error would reach zero at greater depth.
