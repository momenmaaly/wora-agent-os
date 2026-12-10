# routing.tsp baseline, 40 instances at n = 16

The first row of the stage C score series: what the shipped `routing.tsp` solver
actually achieves, measured before anything is changed, so a later claim has
something to be better than.

**This is the row the score series starts from.** Measured 2026-12-10 (Cairo) at
`896f259cc7b9e3a950922fbf3247e9be2af6945e`, on these 40 instances and this seed.
Every later candidate is scored against this row; a candidate that does not report
its gap against these instances has not been measured.

## What was measured

| Field | Value |
| --- | --- |
| Solver | `solveTsp` in `api-server/src/os/routing.ts`, unmodified and untuned |
| Commit | `896f259cc7b9e3a950922fbf3247e9be2af6945e`; `routing.ts` is byte-identical to `f09386f`, so this is the incumbent named there |
| Instances | 40, `n = 16`, coordinates uniform in [0, 1000) to three decimals |
| Seed | `20261210`; instance `i` uses `mulberry32(20261210 + i)` |
| Optimum | independent Held-Karp in `api-server/src/scripts/tsp-baseline.mts` |
| Gap | `(solver - optimum) / optimum * 100` |

`n = 16` sits above the solver's own exact path. `solveTsp` takes
`exactLimit = min(14, max(2, floor(model.exactLimit ?? 12)))`, so the exact branch is
hard-capped at 14 points and nothing larger can ever be solved exactly by this solver,
whatever limit the caller passes. Probed directly: `solveTsp({ points: 16 points,
exactLimit: 16 })` returns `method=nearest-neighbor+2-opt`, `exact=false`,
`status=approximate`.

## The command

```
cd api-server
BENCH_OUT=/tmp/tsp-baseline.json npx tsx src/scripts/tsp-baseline.mts
```

Defaults are `BENCH_N=16`, `BENCH_COUNT=40`, `BENCH_SEED=20261210`. The raw numbers,
including every instance's points, are in `docs/evidence/tsp-baseline-2026-12-10.json`,
which is what this script wrote; re-running the command with the same seed reproduces
it.

## The optimum is not taken from the code being measured

The exact DP the script carries was checked two ways before its numbers were used:

- against brute-force enumeration at `n = 8`, 5 instances, difference 0 on all five;
- against the repository's own Held-Karp at `n = 14` (`exactLimit: 14`), 5 instances,
  `method=held-karp`, `status=optimal`, largest difference 4.4e-7, which is the
  repository rounding its reported cost to six decimals.

At `n = 16` the optimum rests on that same DP. It is not proven at that size by a
third independent method, only by the DP validated at the two smaller sizes.

## Result

| Statistic | Value |
| --- | --- |
| Mean gap | **2.0258%** |
| Median gap | 0.8559% |
| Standard deviation | 3.4720% |
| Min gap | -0.0000% (float noise; the instance is at the optimum) |
| Max gap | 19.4945% |
| Within 0.5% | 18 of 40 |
| Within 1% | 20 of 40 |
| Over 5% | 4 of 40 |
| Solver wall time, all 40 | 10.645 ms |
| Solver wall time, per instance | mean 0.2661 ms, max 1.9195 ms |
| Exact DP wall time, all 40 | 758.9 ms |

All 40 results came back `method=nearest-neighbor+2-opt`, `status=approximate`,
`exact=false`, which is the label the solver is supposed to apply above its exact limit.

## Per-instance numbers

| # | optimum | solver | gap % | solver ms |
| --- | --- | --- | --- | --- |
| 0 | 3411.970 | 3707.039 | 8.6481 | 0.6700 |
| 1 | 3231.776 | 3249.996 | 0.5638 | 0.1407 |
| 2 | 3733.417 | 3838.207 | 2.8068 | 0.2147 |
| 3 | 3659.584 | 3667.295 | 0.2107 | 0.1654 |
| 4 | 3622.724 | 3666.837 | 1.2177 | 0.2226 |
| 5 | 3745.984 | 3869.682 | 3.3021 | 0.9546 |
| 6 | 3297.327 | 3297.327 | 0.0000 | 0.1519 |
| 7 | 3689.558 | 3733.997 | 1.2045 | 0.1166 |
| 8 | 4022.298 | 4022.298 | 0.0000 | 0.2692 |
| 9 | 3321.675 | 3321.675 | -0.0000 | 0.2089 |
| 10 | 3389.827 | 3424.368 | 1.0190 | 0.8662 |
| 11 | 3229.754 | 3229.754 | 0.0000 | 1.9195 |
| 12 | 3962.170 | 4080.401 | 2.9840 | 0.1150 |
| 13 | 3825.168 | 3843.302 | 0.4741 | 0.1283 |
| 14 | 3575.881 | 3575.881 | -0.0000 | 0.8747 |
| 15 | 3761.435 | 3777.617 | 0.4302 | 0.0893 |
| 16 | 3713.362 | 3739.089 | 0.6928 | 0.7908 |
| 17 | 3690.497 | 3743.759 | 1.4432 | 0.1060 |
| 18 | 2947.628 | 3074.145 | 4.2921 | 0.0911 |
| 19 | 3118.712 | 3118.712 | -0.0000 | 0.0708 |
| 20 | 3193.570 | 3193.570 | -0.0000 | 0.0687 |
| 21 | 3558.389 | 3608.115 | 1.3974 | 0.0726 |
| 22 | 3610.955 | 3723.136 | 3.1067 | 0.0886 |
| 23 | 3359.266 | 3587.072 | 6.7814 | 0.0825 |
| 24 | 3506.942 | 3506.942 | -0.0000 | 0.0934 |
| 25 | 3852.427 | 3852.427 | -0.0000 | 0.8950 |
| 26 | 3970.825 | 4030.134 | 1.4936 | 0.1091 |
| 27 | 3422.288 | 3512.802 | 2.6448 | 0.0556 |
| 28 | 3696.472 | 3696.472 | -0.0000 | 0.0542 |
| 29 | 3670.206 | 3670.206 | 0.0000 | 0.0512 |
| 30 | 3435.513 | 3435.513 | -0.0000 | 0.0633 |
| 31 | 3668.526 | 3722.613 | 1.4744 | 0.0944 |
| 32 | 3977.865 | 4236.121 | 6.4923 | 0.0725 |
| 33 | 3402.742 | 3402.742 | 0.0000 | 0.0511 |
| 34 | 3135.624 | 3135.624 | -0.0000 | 0.0469 |
| 35 | 3476.236 | 3598.102 | 3.5057 | 0.0471 |
| 36 | 3666.561 | 3666.561 | -0.0000 | 0.0655 |
| 37 | 3422.434 | 4089.620 | 19.4945 | 0.0634 |
| 38 | 3814.237 | 3900.138 | 2.2521 | 0.3332 |
| 39 | 3763.524 | 3880.196 | 3.1001 | 0.0708 |

## Caveats

- The shipped solver has no time budget. There is no parameter that caps its runtime,
  so "under a fixed time budget" has nothing to set: it runs to completion, and what is
  reported is its wall time, which is under a millisecond per instance at this size.
- The spread is the point of the per-instance numbers: a mean of 2.03%
  hides a solver that is at the optimum on some instances and 19.5% off on
  another. Four instances are more than 5% off, and 18 are within 0.5%.
- One seed. These are 40 instances from one seed at one size; nothing here measures how
  the gap moves with `n`, and the next row of the series should.
- **The solver cannot express an exact answer above 14 points.** `exactLimit` is
  `min(14, ...)`, so no caller can raise it and any instance above 14 is measured
  against a heuristic by construction. That ceiling is the argument for the bench's
  larger instances, each with an independently proven optimum, not for keeping the
  bench small.
