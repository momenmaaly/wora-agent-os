# Registered arm - beam width: present-but-excluded against absent (approved by parent)

Registered before any run.

## Question

On the tasks that fail at beam width 64, is a correct partial present in the sorted
candidate pool and excluded by the width, or does it never appear in the pool at all?
Present-and-excluded is a retention barrier; absent is a generation barrier, which is a
different and larger finding.

## Population

Domain `wora-discovery-replication-v1`, the four design families only (72 tasks).
Failing set is taken from #85's committed `results.json`, the `diverse_bounded` arm, which
is the reference this run must reproduce. step_select is excluded: it is the guard family
and scores 0 of 24 for every arm, which is a different question.

Failing tasks:
19 disc-abs_bilinear-0,disc-abs_bilinear-2,disc-abs_bilinear-5,disc-abs_bilinear-7,disc-abs_bilinear-11,disc-abs_bilinear-13,disc-abs_bilinear-14,disc-abs_bilinear-15,disc-abs_bilinear-16,disc-abs_bilinear-17,disc-abs_bilinear-18,disc-maxmin_square-0,disc-maxmin_square-1,disc-maxmin_square-8,disc-maxmin_square-13,disc-maxmin_square-16,disc-maxmin_square-18,disc-maxmin_square-19,disc-quartic_interaction-3

## Reference representation R

For each failing task, the pinned beam is run at beamWidth 512 with the same depth, cap
and scan bound. If it returns an exact fit, its terms are R. If it does not, the task is
recorded as not reached at width 512 and reported in that category rather than guessed at.

## Instrument

`diverse-rank.mjs`, the pinned `diverse.mjs` plus one observation-only patch, declared:
- a `refTerms` option carrying R;
- at each depth, after the pool is sorted and before retention, each candidate is flagged
  when its terms are a subset of R by (render, coefficient) with multiplicity;
- after retention, the patch records the 1-based rank of the best flagged candidate in the
  sorted pool, the number of flagged candidates in the pool, and whether retention kept any
  of them.

Selection, ranking, caps and scoring are untouched. Equivalence is asserted before the arm
runs: with `refTerms` unset the patched file returns identical status, program and
evaluation count to the pinned file (checked on two tasks, recorded in EVIDENCE-WIDTH.md).

## Decision rule

- Barrier three holds as a width/retention barrier if, on a majority of failing tasks that
  have an R, the shallowest depth at which a correct partial appears in the pool has its
  best rank above 64, so the width excluded it.
- Barrier three is falsified as a width barrier if, on a majority, the correct partial is
  kept inside the beam at the shallowest depth it appears and the task still fails.
- A task whose correct partial never appears in the pool is recorded as absent, and that
  is the generation barrier rather than the width barrier.
- No metric is changed and no retention rule is added tonight: if the answer is
  present-and-excluded, the retention arm is a separate registration.
