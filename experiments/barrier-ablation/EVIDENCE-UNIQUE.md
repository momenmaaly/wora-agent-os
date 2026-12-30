# EVIDENCE - uniqueness: how many failing tasks are refused for ambiguity

Run 2026-12-30, node v22.23.5, domain `wora-discovery-replication-v1`, the 19 design tasks
#85 records as unsolved. Instrument `diverse-unique.mjs`, logging only, `reportExactFits` on;
with the option unset it returns identical status, program and evaluation count to the
pinned file. Post-hoc truth check runs outside the search and never feeds selection.

## Answer

One of the 19. Eighteen end `no_exact_fit`; disc-maxmin_square-8 is the only task that
reaches an exact fit and is refused for ambiguity.

The registered falsifier therefore fires: this is a single case, not a category.

## What makes that one ambiguous

- 21 exact fits in the beam, which is every exact candidate in the pool at that depth.
- 3 distinct probe signatures among them, which is the harness's own ambiguity criterion.
- 15 of the 21 reproduce the truth on the full 31x31 grid (961 of 961); 6 differ from it on
  exactly one grid point (930 of 961).
- The truth is among the fitting programs.

So the ambiguity is real in the data, not a scoring artifact: the competing programs agree
with the truth on all 36 training examples and disagree with it on a single point of the
whole grid. The training set cannot separate them, and abstaining is the correct behaviour
for a procedure that has no other information.

## The sentence for the record

The harness's uniqueness requirement costs one task out of the nineteen, and on that task it
is not a false alarm: the fitting programs agree on every training example and differ on one
grid point, so no rule that sees only the training data could have chosen the truth.

## Instrument note, kept

The first version of the patch returned each exact fit's program as a single `+`-joined
string, which cannot be split back because renders contain `+` themselves. The run crashed
on the first task that had an exact fit, before any row was written; the patch now returns
structured terms, the equivalence check was re-run, and no committed row predates the fix.
