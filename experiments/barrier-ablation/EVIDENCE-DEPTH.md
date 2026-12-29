# EVIDENCE - extension depth at a fixed evaluation cap

Run 2026-12-29, node v22.23.5, domain `wora-discovery-replication-v1`, the 19 design tasks
#85 records as unsolved. Pinned `diverse.mjs` unmodified, beamWidth 64, scanBound 2048,
evalCap 20,000,000 in both arms; only `maxDepth` varies, as registered in ARMS-DEPTH.md.

| arm | solved | status `budget_exhausted` | mean evaluations |
| --- | --- | --- | --- |
| D5 maxDepth 5 | 0/19 | 0 | 16,111,562 |
| D7 maxDepth 7 | 0/19 | 18 | 19,796,846 |

## Result: the cap binds, so this arm says nothing about depth

At maxDepth 7, 18 of the 19 tasks ended `budget_exhausted` at 19,999,998 evaluations. One
task completed inside the cap and still did not solve. Nothing was recovered and nothing
was lost relative to depth 5, but the reason is the cap, not the depth: at depth 7 the
search reaches the registered budget before it finishes its last two levels.

D8 was not run. ARMS-DEPTH.md allowed it only if D7 completed inside the same cap on every
task, and it did not.

## What this does and does not establish

It does not establish that depth is not the variable. It establishes that depth cannot be
tested inside the registered cap: depth 5 already spends a mean of 16.1M of the 20M, so
two more levels cannot fit. Testing depth needs either a larger budget, which was excluded
by design so that a solve could not be explained by a bigger search, or a cheaper per-level
cost, which is an efficiency question rather than a depth question.

The correct statement for the inventory is therefore that depth is untested, not falsified.
