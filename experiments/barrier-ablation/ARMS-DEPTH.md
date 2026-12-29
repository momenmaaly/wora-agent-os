# Registered arm - extension depth, with the evaluation cap held fixed

Registered before the run.

## Question

The eight composition cases are still descending when maxDepth = 5 stops them
(EVIDENCE-TWIN.md). Does more extension depth recover them **inside the same evaluation
cap**, or is the cap what binds?

The cap is the whole point: if raising depth also raises the budget, a solve proves
nothing except that more search finds more. The cap stays at 20,000,000 evaluations, the
registered value, in every arm. Only `maxDepth` varies.

## Arms

Pinned `diverse.mjs`, unmodified, same ranking, beamWidth 64, scanBound 2048, wallCapMs
120,000, evalCap 20,000,000:
- D5: maxDepth 5 (baseline, already measured).
- D7: maxDepth 7.
- D8: maxDepth 8, run only if D7 completes within the same cap on every task.

## Population

The 19 design tasks on `wora-discovery-replication-v1` that #85 records as unsolved.
Reference check before any row: the two tasks #85 records as solved still solve at depth 5.

## Measurements

- Solved per arm, and which tasks changed.
- Evaluations per task, and per solve, for each arm.
- Whether the cap binds: a task whose status is `budget_exhausted` hit the 20,000,000 cap,
  and that is reported as the cap binding rather than as a depth result.

## Decision rule, fixed before the run

- If D7 or D8 solves tasks that D5 did not, at the same cap, the bottleneck is extension
  depth. Report how many recovered and the evaluations per solve.
- If no task is recovered and no task reports `budget_exhausted`, depth is not the variable.
- If tasks report `budget_exhausted` at the same cap, the cap binds and the arm says
  nothing about depth; that is reported instead of a depth conclusion.

## Rules

Metric untouched (`solved = accepted && heldout 40 && grid 961`). Branch and flag off, no
PR, nothing merged. Negatives kept.
