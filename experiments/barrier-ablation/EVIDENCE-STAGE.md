# EVIDENCE - the stage after the first correct partial

Run 2026-12-29, node v22.23.5, domain `wora-discovery-replication-v1`, the 19 design tasks
#85 records as unsolved. Instrument `diverse-stage.mjs`, logging only, `refTerms` set to
each task's canonical truth terms. Equivalence check before the run: with `refTerms` unset
the patched file returns identical status, program and evaluation count to the pinned file
(disc-cubic_mixed-0 and -1, both `exact`). Reference check: the same two tasks that #85
records as solved still solve, and the 19 still fail.

## Answer

The coefficient on the right piece is never wrong from the start. In all 14 primary tasks
the truth's own (render, coefficient) pair is in the depth-1 beam. The failure is either
that the piece drifts to another coefficient at a deeper depth, or that the piece stays
right and the composition upward never completes.

| class | count | tasks |
| --- | --- | --- |
| stays right, composition fails | 8 | abs_bilinear-0, -2, -13, -14, -17; maxmin_square-13, -19; quartic_interaction-3 |
| starts right, drifts | 6 | abs_bilinear-5 (drop depth 2), -7 (4), -11 (4); maxmin_square-0 (2), -16 (2), -18 (2) |
| wrong from the start | 0 | - |

Drop depths among the drifting six are 2, 4, 4, 2, 2, 2: four of the six lose the piece at
depth 2, immediately after the depth where it was correct.

Depth-1 beams also often carry a competing coefficient for the same render beside the
correct one: abs_bilinear-0 has -2 and -1 with the truth at -2, abs_bilinear-7 has 1 and 2
with the truth at 1, abs_bilinear-14 and -17 the same, maxmin_square-13 has -2 and -1,
quartic_interaction-3 has -2 and -1. Six of the fourteen.

## Secondary five

- disc-abs_bilinear-15, -16, -18 and disc-maxmin_square-1: no truth pair in the depth-1
  beam at all, which is the same fact as EVIDENCE-WIDTH.md's present-not-retained, seen
  from the beam side.
- disc-maxmin_square-8: truth pair present, never drops, and the run reaches an exact fit
  but returns `ambiguous_exact_fits`, so it fails on uniqueness rather than on the piece.

## Verdict against the registered rule

There is a majority class, so the falsifier (no common pattern) is not triggered: 8 of 14
stay right while the composition fails, and none is wrong from the start. But the split is
not a single mechanism either. Two failure shapes are present, and only one of them, the
drift in 6 of 14, is about retention; the other 8 fail above the piece that was already
correct.

## What this rules out

Coefficient selection at the first step is not the bug: it is correct in 14 of 14. Neither
the alphabet, nor the harvest rule, nor the beam width is where the loss happens. The loss
is in what the search builds on top of a correct piece, and in six cases in keeping that
piece once the beam is rebuilt at the next depth.
