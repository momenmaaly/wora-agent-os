# EVIDENCE - beam width: present-and-excluded against absent

Run 2026-12-28, node v22.23.5, domain `wora-discovery-replication-v1`, the 19 design tasks
that #85's committed results record as unsolved by `diverse_bounded`. Instrument
`diverse-rank.mjs` with `refTerms` set to the task's canonical truth terms, as amended in
ARMS-WIDTH.md. Search unchanged: with `refTerms` unset the instrument returns identical
status, program and evaluation count to the pinned file.

## Answer

On all 19 failing tasks a correct partial is present in the sorted candidate pool at depth
1. None of them is absent. It is retained inside the beam on 14 of the 19. It is not
retained on 4: disc-abs_bilinear-15 (rank 49), disc-abs_bilinear-16 (rank 35),
disc-abs_bilinear-18 (rank 79) and disc-maxmin_square-1 (rank 243).

All 19 still fail at width 64. One of them, disc-maxmin_square-8, reaches an exact fit but
returns `ambiguous_exact_fits` rather than a unique program.

| class | tasks |
| --- | --- |
| present and retained, still failed | 14 |
| present and not retained | 4 |
| absent from the pool | 0 |

## Verdict against the registered rule

Barrier three is falsified as a width barrier. The registered condition was that a
majority retained the correct partial and still failed, which is what happened, 14 of 19.

## What the ranks actually show

Rank is not the same as retention in this arm. Retention is a signature-diverse scan over
the sorted pool bounded at 2048, so a partial at rank 35 or 49 can still be skipped when
its residual signature has already reached `SIGNATURE_CAP`, while disc-maxmin_square-8 kept
a partial at rank 511. So the audit's "correct partial at ranks 104 to 1,135" describes
where the partials sit, not whether the width excluded them: at width 64 most of them were
inside the beam anyway, and widening it would not have changed the outcome.

## Discarded first pass, kept in the record

The first definition of R was the terms of a width-512 run. That run ended
`budget_exhausted` at the evaluation cap on all 19 tasks, so its program was a best partial
rather than a representation and the subset test against it measured nothing. Those rows
are discarded and are not part of this file. The amendment redefining R as the canonical
truth terms was committed before the run above.
