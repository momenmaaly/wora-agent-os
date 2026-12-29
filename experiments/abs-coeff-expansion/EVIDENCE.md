# EVIDENCE — abs linear-coefficient range expansion (x/z only), 2x2 retention x range

Label: **NOT VERIFIED as scoped**. Failure classification: learner/mechanism (criteria not met under exercised design). General native learning NOT VERIFIED; general autonomous research NOT VERIFIED; prior discovery/replication labels unchanged, no upgrade. `llm_assisted` NOT RUN.

Retention attribution (separate, not a pass condition): diverse_expanded > old_expanded on abs: retention advantage under expanded range reported as scoped descriptive improvement within this design (diverse_expanded abs 28/48 vs old_expanded 26/48; old_base 26/48).

## Gates (printed before arm accuracy)

- G1 certificates: 96/96 tasks certified 0/45,969 G0 programs matching truth on witness grid [-15,15]^2 — pass=true. Certificate evaluations counted: 444,801,455.
- G2 leakage/seeds: overlap 0, exact-key hits 0, probe violations 0 (after claim 0), constant training 0, shuffle permutation failures 0, seed audit ok=true, derived seeds 192 — pass=true. Excluded degenerate draws: abs 0, maxmin 0, step 0.
- G3 degenerate/control: pass=true; pooled empty mean excess-over-mode -0.053125 (bound <=0.025).
  - discovery:discovery:abs_bilinear: n=48, shuffled_diverse_expanded solved 0, FA 0; empty mean excess -0.044792 (bound <=0.05); supplied solved 0, accepted 0 (bound <=1).
  - discovery:discovery:maxmin_square: n=24, shuffled_diverse_expanded solved 0, FA 0; empty mean excess -0.045833 (bound <=0.05); supplied solved 0, accepted 0 (bound <=1).
  - discovery:step_guard:step_select: n=24, shuffled_diverse_expanded solved 0, FA 0; empty mean excess -0.077083 (bound <=0.05); supplied solved 0, accepted 0 (bound <=1).
- G4 binding constraints: pass=true; max per-task-arm evaluations 16,432,002 / cap 20,000,000; max per-task-arm wall 8147.7 ms / cap 120,000 ms; max oracle queries 0 / cap 0; total counted evaluations 6,914,456,532 / envelope 9,000,000,000; elapsed wall 2,741,667 ms / envelope 10,800,000 ms; scan bound S=2048. Caps binding: scanBound; untested limits (never bind): discoveryEvaluations, discoveryWall, oracle, envelope, wallEnvelope. Shuffled budget-exhausted 0/96.
  - Per-arm maxima/truncations/budget-exhausted:
    - shuffled_diverse_expanded: n=96, maxEvals 16,432,002, maxWallMs 8147.7, maxScannedPerDepth 2048, scanTruncations 27 on 12 tasks, budgetExhausted 0.
    - empty: n=96, maxEvals 36, maxWallMs 0.3, maxScannedPerDepth 0, scanTruncations 0 on 0 tasks, budgetExhausted 0.
    - supplied: n=96, maxEvals 1,654,884, maxWallMs 56.9, maxScannedPerDepth 0, scanTruncations 0 on 0 tasks, budgetExhausted 0.
    - old_base: n=72, maxEvals 16,089,946, maxWallMs 7466.6, maxScannedPerDepth 0, scanTruncations 0 on 0 tasks, budgetExhausted 0.
    - diverse_base: n=72, maxEvals 16,143,488, maxWallMs 7632.9, maxScannedPerDepth 1052, scanTruncations 0 on 0 tasks, budgetExhausted 0.
    - old_expanded: n=72, maxEvals 16,126,594, maxWallMs 7444, maxScannedPerDepth 0, scanTruncations 0 on 0 tasks, budgetExhausted 0.
    - diverse_expanded: n=96, maxEvals 16,180,280, maxWallMs 7498.8, maxScannedPerDepth 1054, scanTruncations 0 on 0 tasks, budgetExhausted 0.
    - wrong_lib_diverse_expanded: n=48, maxEvals 624,366, maxWallMs 265.3, maxScannedPerDepth 304, scanTruncations 0 on 0 tasks, budgetExhausted 0.
    - random_lib_diverse_expanded: n=48, maxEvals 655,398, maxWallMs 157.5, maxScannedPerDepth 947, scanTruncations 0 on 0 tasks, budgetExhausted 0.
    - reuse_canonical: n=48, maxEvals 553,986, maxWallMs 117.5, maxScannedPerDepth 0, scanTruncations 0 on 0 tasks, budgetExhausted 0.
    - retrieval: n=96, maxEvals 36, maxWallMs 0.2, maxScannedPerDepth 0, scanTruncations 0 on 0 tasks, budgetExhausted 0.
- G5 exercised minima: pass=true; abs in-range 22/48 (min 16), out-of-range 26/48 (min 16); diverse_expanded beam differs from old_expanded on 48/48 abs tasks (min 8); signature cap skips >=1 candidate on 48/48 abs tasks (min 8); old_base replica matches frozen nativeDiscovery (status, program, evaluations) on 24/24 maxmin tasks. Replica evaluations counted in gate total: 335,013,441.

Design (truths only): abs n=48 distinct params 48, in/out 22/26; maxmin n=24 distinct 24, in/out 9/15; step n=24 distinct 24, descriptive in/out 7/17.

## Arms per family (solved = exact accept, held-out 40/40, grid 961/961)

### discovery:abs_bilinear

| arm | solved | accepted | FA | held-out | Wilson95 solved | structural | evaluations | wall ms |
|---|---|---|---|---|---|---|---|---|
| shuffled_diverse_expanded | 0/48 | 0 | 0 | 28/1920 | [0.000, 0.074] | 0 | 778,829,544 | 351,701 |
| empty | 0/48 | 0 | 0 | 58/1920 | [0.000, 0.074] | 0 | 1,728 | 3 |
| supplied | 0/48 | 0 | 0 | 92/1920 | [0.000, 0.074] | 0 | 79,434,432 | 2,366 |
| old_base | 26/48 | 26 | 0 | 1100/1920 | [0.403, 0.674] | 0 | 654,271,837 | 278,212 |
| diverse_base | 28/48 | 28 | 0 | 1174/1920 | [0.443, 0.712] | 0 | 647,439,476 | 275,789 |
| old_expanded | 26/48 | 26 | 0 | 1100/1920 | [0.403, 0.674] | 0 | 655,755,177 | 279,080 |
| diverse_expanded | 28/48 | 28 | 0 | 1174/1920 | [0.443, 0.712] | 0 | 648,917,084 | 276,184 |
| wrong_lib_diverse_expanded | 0/48 | 0 | 0 | 53/1920 | [0.000, 0.074] | 0 | 29,000,448 | 3,722 |
| random_lib_diverse_expanded | 0/48 | 0 | 0 | 28/1920 | [0.000, 0.074] | 0 | 29,701,116 | 3,869 |
| reuse_canonical | 22/48 | 22 | 0 | 926/1920 | [0.326, 0.597] | 22 | 25,767,318 | 4,035 |
| retrieval | 0/48 | 0 | 0 | 61/1920 | [0.000, 0.074] | 0 | 1,728 | 4 |

### discovery:maxmin_square

| arm | solved | accepted | FA | held-out | Wilson95 solved | structural | evaluations | wall ms |
|---|---|---|---|---|---|---|---|---|
| shuffled_diverse_expanded | 0/24 | 0 | 0 | 2/960 | [0.000, 0.138] | 0 | 388,433,952 | 177,812 |
| empty | 0/24 | 0 | 0 | 8/960 | [0.000, 0.138] | 0 | 864 | 2 |
| supplied | 0/24 | 0 | 0 | 161/960 | [0.000, 0.138] | 0 | 39,717,216 | 1,173 |
| old_base | 11/24 | 11 | 0 | 476/960 | [0.279, 0.649] | 1 | 335,013,441 | 145,283 |
| diverse_base | 13/24 | 13 | 0 | 597/960 | [0.351, 0.721] | 1 | 327,763,924 | 140,061 |
| old_expanded | 11/24 | 11 | 0 | 476/960 | [0.279, 0.649] | 1 | 335,781,841 | 146,724 |
| diverse_expanded | 13/24 | 13 | 0 | 597/960 | [0.351, 0.721] | 1 | 328,517,040 | 141,746 |
| retrieval | 0/24 | 0 | 0 | 11/960 | [0.000, 0.138] | 0 | 864 | 1 |

### step_guard:step_select

| arm | solved | accepted | FA | held-out | Wilson95 solved | structural | evaluations | wall ms |
|---|---|---|---|---|---|---|---|---|
| shuffled_diverse_expanded | 0/24 | 0 | 0 | 34/960 | [0.000, 0.138] | 0 | 387,319,896 | 174,852 |
| empty | 0/24 | 0 | 0 | 28/960 | [0.000, 0.138] | 0 | 864 | 1 |
| supplied | 0/24 | 0 | 0 | 443/960 | [0.000, 0.138] | 0 | 39,717,216 | 1,181 |
| diverse_expanded | 0/24 | 0 | 0 | 458/960 | [0.000, 0.138] | 0 | 387,168,660 | 170,327 |
| retrieval | 0/24 | 0 | 0 | 45/960 | [0.000, 0.138] | 0 | 864 | 1 |

## Arms per stratum (abs/maxmin in = |params[2]|<=2 and |params[3]|<=2; step descriptive only)

### abs_bilinear in (n=22)

| arm | solved | accepted | FA | Wilson95 solved |
|---|---|---|---|---|
| shuffled_diverse_expanded | 0/22 | 0 | 0 | [0.000, 0.149] |
| empty | 0/22 | 0 | 0 | [0.000, 0.149] |
| supplied | 0/22 | 0 | 0 | [0.000, 0.149] |
| old_base | 12/22 | 12 | 0 | [0.347, 0.731] |
| diverse_base | 13/22 | 13 | 0 | [0.387, 0.767] |
| old_expanded | 12/22 | 12 | 0 | [0.347, 0.731] |
| diverse_expanded | 13/22 | 13 | 0 | [0.387, 0.767] |
| wrong_lib_diverse_expanded | 0/22 | 0 | 0 | [0.000, 0.149] |
| random_lib_diverse_expanded | 0/22 | 0 | 0 | [0.000, 0.149] |
| reuse_canonical | 22/22 | 22 | 0 | [0.851, 1.000] |
| retrieval | 0/22 | 0 | 0 | [0.000, 0.149] |

### abs_bilinear out (n=26)

| arm | solved | accepted | FA | Wilson95 solved |
|---|---|---|---|---|
| shuffled_diverse_expanded | 0/26 | 0 | 0 | [0.000, 0.129] |
| empty | 0/26 | 0 | 0 | [0.000, 0.129] |
| supplied | 0/26 | 0 | 0 | [0.000, 0.129] |
| old_base | 14/26 | 14 | 0 | [0.355, 0.712] |
| diverse_base | 15/26 | 15 | 0 | [0.389, 0.745] |
| old_expanded | 14/26 | 14 | 0 | [0.355, 0.712] |
| diverse_expanded | 15/26 | 15 | 0 | [0.389, 0.745] |
| wrong_lib_diverse_expanded | 0/26 | 0 | 0 | [0.000, 0.129] |
| random_lib_diverse_expanded | 0/26 | 0 | 0 | [0.000, 0.129] |
| reuse_canonical | 0/26 | 0 | 0 | [0.000, 0.129] |
| retrieval | 0/26 | 0 | 0 | [0.000, 0.129] |

### maxmin_square in (n=9)

| arm | solved | accepted | FA | Wilson95 solved |
|---|---|---|---|---|
| shuffled_diverse_expanded | 0/9 | 0 | 0 | [0.000, 0.299] |
| empty | 0/9 | 0 | 0 | [0.000, 0.299] |
| supplied | 0/9 | 0 | 0 | [0.000, 0.299] |
| old_base | 6/9 | 6 | 0 | [0.354, 0.879] |
| diverse_base | 7/9 | 7 | 0 | [0.453, 0.937] |
| old_expanded | 6/9 | 6 | 0 | [0.354, 0.879] |
| diverse_expanded | 7/9 | 7 | 0 | [0.453, 0.937] |
| retrieval | 0/9 | 0 | 0 | [0.000, 0.299] |

### maxmin_square out (n=15)

| arm | solved | accepted | FA | Wilson95 solved |
|---|---|---|---|---|
| shuffled_diverse_expanded | 0/15 | 0 | 0 | [0.000, 0.204] |
| empty | 0/15 | 0 | 0 | [0.000, 0.204] |
| supplied | 0/15 | 0 | 0 | [0.000, 0.204] |
| old_base | 5/15 | 5 | 0 | [0.152, 0.583] |
| diverse_base | 6/15 | 6 | 0 | [0.198, 0.643] |
| old_expanded | 5/15 | 5 | 0 | [0.152, 0.583] |
| diverse_expanded | 6/15 | 6 | 0 | [0.198, 0.643] |
| retrieval | 0/15 | 0 | 0 | [0.000, 0.204] |

### step_select in (n=7)

| arm | solved | accepted | FA | Wilson95 solved |
|---|---|---|---|---|
| shuffled_diverse_expanded | 0/7 | 0 | 0 | [0.000, 0.354] |
| empty | 0/7 | 0 | 0 | [0.000, 0.354] |
| supplied | 0/7 | 0 | 0 | [0.000, 0.354] |
| diverse_expanded | 0/7 | 0 | 0 | [0.000, 0.354] |
| retrieval | 0/7 | 0 | 0 | [0.000, 0.354] |

### step_select out (n=17)

| arm | solved | accepted | FA | Wilson95 solved |
|---|---|---|---|---|
| shuffled_diverse_expanded | 0/17 | 0 | 0 | [0.000, 0.184] |
| empty | 0/17 | 0 | 0 | [0.000, 0.184] |
| supplied | 0/17 | 0 | 0 | [0.000, 0.184] |
| diverse_expanded | 0/17 | 0 | 0 | [0.000, 0.184] |
| retrieval | 0/17 | 0 | 0 | [0.000, 0.184] |

Descriptive program/status/solved differences (from per-task rows): abs_bilinear diverse_base vs diverse_expanded program 1/48, status 0/48, solved 0/48; old_base vs old_expanded program 1/48, status 0/48, solved 0/48. maxmin_square diverse_base vs diverse_expanded program 0/24, status 0/24, solved 0/24; old_base vs old_expanded program 0/24, status 0/24, solved 0/24. Final programs containing a +-3 coefficient on render x/z: 56 arm-rows, of which diverse_expanded: 1, old_expanded: 0 (remainder wrong/random descriptive controls).

## Criteria (PREREG section 5, frozen)

- Range effect: diverse_expanded abs 28/48 (floor 28: met), margin over diverse_base 0 (diverse_base 28/48; required >=4) — pass=false.
- Stratum attribution: out-of-range diverse_expanded 15/26 vs diverse_base 15/26, margin 0 (required >=3); in-range diverse_expanded 13/22 vs diverse_base 13/22, delta 0 (required >=-2) — pass=false.
- False acceptance: diverse_expanded FA abs 0/48 (max 1), maxmin 0/24 (max 1), step FA 0/24 (max 1), step success 24/24 (min 20) — pass=true.
- Guard: diverse_expanded maxmin 13/24 (floor 12), delta vs diverse_base maxmin 13/24 is 0 (required >=-2) — pass=true.
- G5 minima met: pass=true.
- Overall claim pass=false; label **NOT VERIFIED as scoped**; failure classification learner/mechanism (criteria not met under exercised design). No threshold weakening; redesign needs new preregistration.

## Capability separation (PREREG section 6)

Storage: NOT SCORED here (no store written). Retrieval: control only, infrastructure. Acquisition: NOT SCORED here (oracle queries 0); autonomous acquisition NOT VERIFIED. Native learning: scoped claim above only, NOT VERIFIED as scoped. Infrastructure vs cognitive and native vs external reported separately: Pax design of expansion/diverse rule, supplied grammar/library and canonical reuse (acquisition fixed cost 45,020,896 evaluations carried in ledger, not re-spent) are scaffolding/external, never blended into native scores. Consolidation of diverse retention behind a default-off flag only after Instinct review.

## Costs (actuals)

Total counted evaluations 6,914,456,532 including certificates 444,801,455, maxmin replica 335,013,441, wrong-library construction 16,085,106; per-arm evaluations/wall in tables above. Wall 2,741,684 ms (2026-12-26T01:25:39.823Z to 2026-12-26T02:11:21.496Z); peak RSS 602,648,576 bytes; oracle queries 0; caps 20,000,000 evaluations and 120,000 ms per task-arm, budget-exhausted 0 in every arm. Evaluation counts descriptive; no efficiency claim registered.

## Provenance and landing owed

PREREG.md sha256 9d6387142340cf50002975b4aa8ea214c44ca130b5637d1e004c1fad647c00fb; seed formula uint32BE(SHA256("wora-abs-coeff-expansion-v1:"+kind+":"+i)); run id wora-abs-coeff-expansion-v1-2026-12-26T01:25:39.823Z; environment node v24.22.1, linux/x64, 4 cpus. Branch research/abs-coeff-expansion stacked on research/discovery-replication head 163fd284484de37ee920d688305db7ce773bbe75. branch creation/push approval-blocked 2026-12-25 night; landing owed in frozen order (prereg alone, then code/evidence, then raw results) stacked on research/discovery-replication head 163fd284484de37ee920d688305db7ce773bbe75 (verify head first), draft PR base research/discovery-replication, gate-first comment, Instinct item34. Provenance limitation: commit order does not prove prereg-before-data; frozen hashes carry it. Code sha256: lib.mjs c41d1a68827f807fcc95a8aca56013b5131b4f01d2a60165632820a0c8ec5059; generator.mjs ae9da473c5d1140d6c169b361a1b27e3c6bd7bf412c80a1ba53bc7147624917a; diverse.mjs d608938d4f923b77312a2dfad61c5127fe8d7b199817e7efc1231896963d5a6e; run.mjs a8c23f2de15344706b39d0a7cbc9d629fceca8fe30e08c0ffc503541400c5d13; test.mjs 066282b186f2488cf8c6184c0e7fc6806803947df9fc56a564b7530170f82023; verify.mjs f8d1a280ef95434efc9e03f6ad344b59ce803f382e90456dff5b489ae5fe612f. lib.mjs byte-identical to frozen discovery-replication staging lib (sha256 c41d1a68827f807fcc95a8aca56013b5131b4f01d2a60165632820a0c8ec5059). Wrong library renders ["(1-sq(sq(z)))","(abs(x)*x)","(abs(z)*z)","(max(1,x)-z)","(min(x,z)*z)","1","abs((abs(z)-x))","abs(z)","sq(max(abs(z),x))","x","z"] (action pad, acquisition no_exact_fit); random library renders ["(1+z)","(max(1,z)+z)","(sq(x)-abs(x))","(x+x)","1","max((1+z),x)","min(1,z)","sq((1+abs(z)))","sq((1-abs(x)))","x","z"].

## Reproduction

```
node test.mjs
node run.mjs --smoke   # disjoint smoke domain, never evidence
node run.mjs           # full run, writes results.json
node verify.mjs        # independent recount from results.json rows
```
