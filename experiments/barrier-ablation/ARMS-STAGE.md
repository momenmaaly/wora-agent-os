# Registered arm - the stage between the first correct partial and the final program

Registered before any run.

## Question

On tasks where the correct partial is retained inside the beam and the task still fails,
what happens to it afterwards? Three candidates, and they are different bugs:
(a) the coefficient on that piece is wrong from the start;
(b) it starts right and drifts to another coefficient at a deeper depth;
(c) it stays right at every depth and the failure is in the composition upward.

## Population

Domain `wora-discovery-replication-v1`, the 19 design tasks #85 records as unsolved.
Split as measured in EVIDENCE-WIDTH.md and not pooled:
- primary, 14: the correct partial was retained at depth 1 and the task still failed.
  disc-abs_bilinear-0, -2, -5, -7, -11, -13, -14, -17, disc-maxmin_square-0, -13, -16,
  -18, -19, disc-quartic_interaction-3.
- secondary, 5: disc-abs_bilinear-15, -16, -18 and disc-maxmin_square-1 (partial present,
  not retained) plus disc-maxmin_square-8 (exact fit reached, ambiguous). Reported
  separately and not counted toward the primary verdict.

## Instrument

`diverse-stage.mjs`, the pinned `diverse.mjs` plus one observation-only logging patch,
declared: with `refTerms` set to the task's canonical truth terms, at every depth it records,
for each truth term, the set of coefficients carried by any candidate in the retained beam
for that render, whether the truth's own (render, coefficient) pair is in the beam, and the
pool rank of the best candidate carrying that exact pair. Selection, ranking, caps, scoring
and the returned program are untouched. Equivalence is asserted before the run: with
`refTerms` unset the patched file returns identical status, program and evaluation count to
the pinned file.

## Classification, fixed before the run

Per task, over the truth terms that the depth-1 partial covers:
- wrong from the start: the truth's own pair is absent from the depth-1 beam for every
  truth term while some other coefficient for that render is present.
- drift: the truth's pair is in the depth-1 beam and absent from the beam at some later
  depth, and that depth is recorded as the drop depth.
- stays right: the truth's pair is in the beam at every depth through maxDepth and the
  task still fails.

## Falsifier

If the primary 14 do not share a majority class, or their drop depths show no common
pattern, the stage is not a single mechanism and that is reported as the finding rather
than a story fitted to fourteen cases.

## Reference check

Before any row is used: the pinned arm reproduces #85 on this domain, the 19 fail, and two
tasks #85 records as solved still solve.
