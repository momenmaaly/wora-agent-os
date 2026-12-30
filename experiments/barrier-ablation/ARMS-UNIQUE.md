# Registered arm - uniqueness: how many failing tasks are refused for ambiguity

Registered before the run.

## Question

disc-maxmin_square-8 is the one failing task that is not a search failure: it reaches an
exact fit and is rejected because the fit is not unique. How many of the 19 failing tasks are
in that class, and what makes each one ambiguous, meaning how many distinct programs fit the
training data equally well?

## Population

Domain `wora-discovery-replication-v1`, the 19 design tasks #85 records as unsolved, pinned
arm unchanged (ranking `diverse`, beamWidth 64, maxDepth 5, evalCap 20,000,000,
wallCapMs 120,000, scanBound 2048).

## Instrument

`diverse-unique.mjs`, the pinned file plus one logging patch, declared and off by default:
when `reportExactFits` is set, on a run that found at least one exact fit it returns the
number of exact fits in the beam, the number of distinct probe signatures among them (the
harness's own ambiguity criterion, 33x33 probe points), and each exact fit's program as a
render list. Nothing in selection, ranking, caps, abstention or scoring changes, and with the
option unset the file returns identical status, program and evaluation count to the pinned
file.

Post-hoc, outside the search and never fed back into it: each exact fit is evaluated against
the task's truth on the full 31x31 grid, to record whether the truth itself is among the
equally-fitting programs. That is analysis of a returned artifact, not a selection signal.

## Measurements

- How many of the 19 reach an exact fit at all, and how many of those are `ambiguous_exact_fits`
  rather than `exact`.
- For each ambiguous case: number of exact fits in the beam, number of distinct signatures,
  and the distinct programs.
- Whether the truth function is among them.

## Falsifier, fixed before the run

If only disc-maxmin_square-8 is ambiguous and no other task is, that is the result: the hole
is a single case rather than a category, and no uniqueness arm is proposed beyond it.

## What the answer is for

One sentence for the record: whether the harness's uniqueness requirement costs anything
measurable, and on how many tasks.
