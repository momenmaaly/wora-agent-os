# Registered arm - twin-blind retention (intervention)

Registered before the run. This one is a hypothesis test, not an observation.

## Hypothesis

EVIDENCE-STAGE.md found that six of the fourteen primary tasks carry a competing coefficient
for the same render beside the correct one in the depth-1 beam, and that those six lose the
correct pair at a deeper depth. Hypothesis: the retention scan collapses the two twins into
one because it keys diversity on an eight-octant sign pattern of the residual, so two
candidates that differ only in a coefficient can share a key and one is dropped.

## Intervention, blind

`diverse-twin.mjs`, the pinned file plus one retention change: when `twinBlind` is set, the
diversity cap is keyed by the residual signature **and** the candidate's term structure
(sorted render and coefficient pairs), so candidates that differ only in a coefficient are
counted separately instead of collapsing. The truth is never consulted at selection time
and no candidate is scored against the truth; the change is symmetric and blind.

Second, logging only: each depth of the stage trace now also records the beam's best error,
`bestErr`, so the plateau question can be answered from the same run.

Equivalence, asserted before the run: with `twinBlind` unset the patched file returns
identical status, program and evaluation count to the pinned file.

## Population and measurements

The 19 failing design tasks on `wora-discovery-replication-v1`, same reference check as
before (the two tasks #85 records as solved still solve, the 19 still fail).

1. Which of the six drift cases (abs_bilinear-5, -7, -11; maxmin_square-0, -16, -18) stop
   drifting, and which of those solve.
2. Which of the eight composition cases (abs_bilinear-0, -2, -13, -14, -17;
   maxmin_square-13, -19; quartic_interaction-3) solve.
3. For the eight composition cases, the first depth at which `bestErr` stops strictly
   decreasing, which separates a plateau from a search that moves away from the answer.

## Falsifier, fixed before the run

If keeping both twins recovers no task, the twin is not what the rebuilt beam loses, and the
composition failure is the whole story. That is reported as the result, with the same
numbers, and no further retention arm is proposed on this basis.

## Rules

Metric untouched (`solved = accepted && heldout 40 && grid 961`). Branch and flag off, no
PR, nothing merged. Every negative result kept. If the change turns out to be more than a
retention tweak, that is reported before anything is built on it.
