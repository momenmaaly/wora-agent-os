# Sprint Day 5 — Generalization / transfer T0–T3 (evidence, v2 redesigned rerun)

Run id: transfer-day5-2026-12-22T11:12:14.964Z. Preregistration sha256 `27911ff8029e58d44aa33ffbfafe4df09f1266db0d83b022351cb39cab8bfdcc` (18796 B), frozen before implementation/data. Seed formula: `seed(kind,i) = uint32BE(SHA256("wora-sprint-day5-transfer-v2:" + kind + ":" + i))`. Environment: node v24.22.1, linux/x64, 4 cpus, 4 workers. Started 2026-12-22T11:12:14.964Z, finished 2026-12-22T11:21:10.241Z, wall 535.3 s (cap 4 h). Acceptance B imported from the actual runtime module path `../../api-server/src/os/substrate-learning.ts`; in staging that file and `substrate.ts` are copied from runtime-learning-staging mirroring the repo layout so the import path matches the repo. Branch (repo landing): `research/transfer-day5` stacked on `integration/runtime-learning-day4`; integration decision CONSOLIDATE evidence, no merge to main, no activation. `llm_assisted` NOT RUN (no-spending, never simulated). T3c NOT RUN (adapter-assisted/deferred, excluded from native claim).

V1 failure preserved, not reinterpreted: v1 (PREREG.md sha256 `fb7d818be0971013af312cdf770f354d68243e0d9d5714fa86e364d797ba8f4e`, 256 tasks, wall 550.6 s, exit 1) failed hard gate G3 — shuffled solved T0 1 vs bound 0 — because task t0-35 gated params [-1,-1,1,5] is functionally constant (f(x,z)=5 on Z^2), so shuffling was identity. No v1 arm scores were emitted or extracted; all v1 tier claims NOT VERIFIED. V1 artifacts (results.json, EVIDENCE.md, run.log in this directory, and the preserved snapshot copy under transfer-day5-v1-staging/) are unchanged. Registered v2 changes only: fresh seed domain `wora-sprint-day5-transfer-v2` everywhere including auxiliary streams; degenerate constant-truth exclusion (truth constant on witness [-15,15]^2 redrawn within the same task stream, every tier including T1 compositions and T3 presented surfaces, excluded draws counted per family in the design-input table below); counted-evaluation envelope 6,000,000,000. Code changed between v1 and v2: generator.mjs (seed domain + exclusion), run.mjs (seed domain, envelope, v2 output filenames, excluded-draw reporting), test.mjs (v2 domain + exclusion test), verify-v2.mjs (new; v1 verify.mjs unchanged). lib.mjs unchanged. The v1 snapshot copy preserves v1 code and results.

Design-input table, excluded degenerate draws per tier/family (degenerateConstantFraction must be 0 after exclusion):
- t0 bilinear: n=16, excludedDegenerateDraws=0, distinctFunctions=16, degenerateConstantFraction=0, meanHeldoutModeShare=0.0563.
- t0 modular: n=16, excludedDegenerateDraws=0, distinctFunctions=16, degenerateConstantFraction=0, meanHeldoutModeShare=0.1609.
- t0 gated: n=16, excludedDegenerateDraws=0, distinctFunctions=16, degenerateConstantFraction=0, meanHeldoutModeShare=0.1281.
- t0 quadratic: n=16, excludedDegenerateDraws=0, distinctFunctions=16, degenerateConstantFraction=0, meanHeldoutModeShare=0.0406.
- t1 cubic_mixed+abs_bilinear: n=4, excludedDegenerateDraws=0, distinctFunctions=4, degenerateConstantFraction=0, meanHeldoutModeShare=0.1313.
- t1 cubic_mixed+maxmin_square: n=4, excludedDegenerateDraws=0, distinctFunctions=4, degenerateConstantFraction=0, meanHeldoutModeShare=0.0625.
- t1 cubic_mixed+quartic_interaction: n=3, excludedDegenerateDraws=0, distinctFunctions=3, degenerateConstantFraction=0, meanHeldoutModeShare=0.1167.
- t1 abs_bilinear+maxmin_square: n=3, excludedDegenerateDraws=0, distinctFunctions=3, degenerateConstantFraction=0, meanHeldoutModeShare=0.0750.
- t1 abs_bilinear+quartic_interaction: n=3, excludedDegenerateDraws=0, distinctFunctions=3, degenerateConstantFraction=0, meanHeldoutModeShare=0.0667.
- t1 maxmin_square+quartic_interaction: n=3, excludedDegenerateDraws=0, distinctFunctions=3, degenerateConstantFraction=0, meanHeldoutModeShare=0.0500.
- t1 cubic_mixed+abs_bilinear+maxmin_square: n=3, excludedDegenerateDraws=0, distinctFunctions=3, degenerateConstantFraction=0, meanHeldoutModeShare=0.0417.
- t1 cubic_mixed+abs_bilinear+quartic_interaction: n=3, excludedDegenerateDraws=0, distinctFunctions=3, degenerateConstantFraction=0, meanHeldoutModeShare=0.0833.
- t1 cubic_mixed+maxmin_square+quartic_interaction: n=3, excludedDegenerateDraws=0, distinctFunctions=3, degenerateConstantFraction=0, meanHeldoutModeShare=0.0250.
- t1 abs_bilinear+maxmin_square+quartic_interaction: n=3, excludedDegenerateDraws=0, distinctFunctions=3, degenerateConstantFraction=0, meanHeldoutModeShare=0.0500.
- t2 cubic_cross: n=24, excludedDegenerateDraws=0, distinctFunctions=24, degenerateConstantFraction=0, meanHeldoutModeShare=0.0313.
- t2 abs_diff: n=24, excludedDegenerateDraws=0, distinctFunctions=23, degenerateConstantFraction=0, meanHeldoutModeShare=0.0844.
- t2 step_select: n=24, excludedDegenerateDraws=0, distinctFunctions=24, degenerateConstantFraction=0, meanHeldoutModeShare=0.0823.
- t2 mod5_linear: n=24, excludedDegenerateDraws=0, distinctFunctions=24, degenerateConstantFraction=0, meanHeldoutModeShare=0.0802.
- t3a bilinear: n=8, excludedDegenerateDraws=0, distinctFunctions=8, degenerateConstantFraction=0, meanHeldoutModeShare=0.0531.
- t3a modular: n=8, excludedDegenerateDraws=0, distinctFunctions=8, degenerateConstantFraction=0, meanHeldoutModeShare=0.1875.
- t3a gated: n=8, excludedDegenerateDraws=1, distinctFunctions=8, degenerateConstantFraction=0, meanHeldoutModeShare=0.1469.
- t3a quadratic: n=8, excludedDegenerateDraws=0, distinctFunctions=8, degenerateConstantFraction=0, meanHeldoutModeShare=0.0437.
- t3b bilinear: n=8, excludedDegenerateDraws=0, distinctFunctions=8, degenerateConstantFraction=0, meanHeldoutModeShare=0.0688.
- t3b modular: n=8, excludedDegenerateDraws=0, distinctFunctions=8, degenerateConstantFraction=0, meanHeldoutModeShare=0.1844.
- t3b gated: n=8, excludedDegenerateDraws=0, distinctFunctions=8, degenerateConstantFraction=0, meanHeldoutModeShare=0.1094.
- t3b quadratic: n=8, excludedDegenerateDraws=0, distinctFunctions=8, degenerateConstantFraction=0, meanHeldoutModeShare=0.0531.

## Gates (printed before arm accuracy)

- G1 certificates: T2 G0 non-equivalence 96/96 (0 matching of 45,969 G0 programs each on [-15,15]^2: 96/96); T1 representability certification computed 32/32 (representable 32). PASS.
- G2 leakage: acquisition/held-out direct-input overlap 0, exact-key hits 0, probe inputs disjoint from acquisition and held-out direct inputs (violations 0), seed formula re-verified 256/256 rows, derived seeds distinct 562/562, library reload identical true, tamper rejected true. Composition/aggregation (x,z) pairs coinciding with training inputs (descriptive, not direct held-out inputs): 558. PASS.
- G3 degenerate rates: empty excess-over-mode pooled by tier {"t0":-0.04921874999999998,"t1":-0.029687500000000012,"t2":-0.04739583333333333,"t3a":-0.052343749999999994,"t3b":-0.04687500000000001}; shuffled pooled {"t0":-0.07539062500000002,"t1":-0.06640624999999999,"t2":-0.05182291666666667,"t3a":-0.07968749999999998,"t3b":-0.09140624999999997}; per-family max empty 0.0000, shuffled -0.0250 (bounds pooled <=0.025, per family <=0.05); shuffled solved by tier {"t0":0,"t1":0,"t2":0,"t3a":0,"t3b":0}; shuffled final false acceptance on T2 0. PASS.
- G4 binding constraints: max oracle probes per acceptance-B call 16 (budget 8 + follow-up/ambiguity as implemented); max reuse-stage evaluations 691434, max discovery-stage evaluations 3999978 (cap 4,000,000/task-stage; budget-exhausted stages 450 — cap binds); max stage wall 4935 ms (cap 120,000 ms — untested, never binds); library sizes canonical 11, discovery 429; total counted evaluations 4836949700 vs envelope 6000000000 (within envelope); peak RSS 545488896 B.
- G5 exercised minima (claim gates): T1 representable 32 (>=20: true), reuse-only vs from-scratch differing predictions 32 (>=8: true); T2 stage-1 false accepts 4 (>=3 for veto sub-claim: true); T3a surface changed 32/32 (>=24: true); T0 extrapolation exercised per family {"bilinear":16,"modular":16,"gated":16,"quadratic":16} (>=8/family: true).

## Arm results (exact counts; solved = accepted + held-out 40/40, T3b >=38/40)

### T0 (n=64) — label: PARTIALLY VERIFIED scoped in-grammar generalization

| arm | solved | Wilson95 | accepted | abstained | false acc | held-out correct | evaluations | oracle | wall s |
|---|---|---|---|---|---|---|---|---|---|
| full | 64/64 | [0.943, 1.000] | 64 | 0 | 0 | 2560/2560 | 214897472 | 512 | 34.2 |
| from_scratch | 64/64 | [0.943, 1.000] | 64 | 0 | 0 | 2560/2560 | 214897472 | 512 | 22.9 |
| reuse_only | 11/64 | [0.099, 0.282] | 11 | 53 | 0 | 492/2560 | 38848310 | 0 | 17.6 |
| retrieval_only | 0/64 | [0.000, 0.057] | 0 | 0 | 0 | 83/2560 | 2304 | 0 | 0.0 |
| shuffled | 0/64 | [0.000, 0.057] | 0 | 64 | 0 | 54/2560 | 405948571 | 0 | 242.9 |
| empty | 0/64 | [0.000, 0.057] | 0 | 0 | 0 | 121/2560 | 2304 | 0 | 0.0 |
| supplied | 63/64 | [0.917, 0.997] | 63 | 1 | 0 | 2521/2560 | 105918400 | 0 | 12.2 |
| memorization | 0/64 | [0.000, 0.057] | 0 | 0 | 0 | 177/2560 | 147456 | 0 | 0.0 |

Per family (full / from_scratch / reuse_only / shuffled solved; T2 success):
- bilinear: full 16/16, from_scratch 16/16, reuse_only 9/16, shuffled 0/16, supplied 16/16, full false acc 0.
- modular: full 16/16, from_scratch 16/16, reuse_only 0/16, shuffled 0/16, supplied 15/16, full false acc 0.
- gated: full 16/16, from_scratch 16/16, reuse_only 0/16, shuffled 0/16, supplied 16/16, full false acc 0.
- quadratic: full 16/16, from_scratch 16/16, reuse_only 2/16, shuffled 0/16, supplied 16/16, full false acc 0.

### T1 (n=32) — label: PARTIALLY VERIFIED scoped compositional reuse

| arm | solved | Wilson95 | accepted | abstained | false acc | held-out correct | evaluations | oracle | wall s |
|---|---|---|---|---|---|---|---|---|---|
| full | 32/32 | [0.893, 1.000] | 32 | 0 | 0 | 1280/1280 | 73608937 | 0 | 16.4 |
| from_scratch | 0/32 | [0.000, 0.107] | 0 | 32 | 0 | 7/1280 | 182430948 | 0 | 105.5 |
| reuse_only | 32/32 | [0.893, 1.000] | 32 | 0 | 0 | 1280/1280 | 19177285 | 0 | 7.5 |
| retrieval_only | 0/32 | [0.000, 0.107] | 0 | 0 | 0 | 7/1280 | 1152 | 0 | 0.0 |
| shuffled | 0/32 | [0.000, 0.107] | 0 | 32 | 0 | 7/1280 | 203473104 | 0 | 126.4 |
| empty | 0/32 | [0.000, 0.107] | 0 | 0 | 0 | 54/1280 | 1152 | 0 | 0.0 |
| supplied | 0/32 | [0.000, 0.107] | 0 | 32 | 0 | 7/1280 | 52956288 | 0 | 6.8 |
| memorization | 0/32 | [0.000, 0.107] | 0 | 0 | 0 | 21/1280 | 46080 | 0 | 0.0 |
| supplied_oracle | 32/32 | [0.893, 1.000] | 32 | 0 | 0 | 1280/1280 | 14583469 | 0 | 4.5 |
| wrong_library | 0/32 | [0.000, 0.107] | 0 | 32 | 0 | 7/1280 | 21712680 | 0 | 9.2 |
| random_library | 0/32 | [0.000, 0.107] | 0 | 32 | 0 | 7/1280 | 21792816 | 0 | 10.1 |
| depth5_reuse | 20/32 | [0.453, 0.771] | 20 | 12 | 0 | 800/1280 | 17829194 | 0 | 5.9 |

Per family (full / from_scratch / reuse_only / shuffled solved; T2 success):
- cubic_mixed+abs_bilinear: full 4/4, from_scratch 0/4, reuse_only 4/4, shuffled 0/4, supplied 0/4, full false acc 0.
- cubic_mixed+maxmin_square: full 4/4, from_scratch 0/4, reuse_only 4/4, shuffled 0/4, supplied 0/4, full false acc 0.
- cubic_mixed+quartic_interaction: full 3/3, from_scratch 0/3, reuse_only 3/3, shuffled 0/3, supplied 0/3, full false acc 0.
- abs_bilinear+maxmin_square: full 3/3, from_scratch 0/3, reuse_only 3/3, shuffled 0/3, supplied 0/3, full false acc 0.
- abs_bilinear+quartic_interaction: full 3/3, from_scratch 0/3, reuse_only 3/3, shuffled 0/3, supplied 0/3, full false acc 0.
- maxmin_square+quartic_interaction: full 3/3, from_scratch 0/3, reuse_only 3/3, shuffled 0/3, supplied 0/3, full false acc 0.
- cubic_mixed+abs_bilinear+maxmin_square: full 3/3, from_scratch 0/3, reuse_only 3/3, shuffled 0/3, supplied 0/3, full false acc 0.
- cubic_mixed+abs_bilinear+quartic_interaction: full 3/3, from_scratch 0/3, reuse_only 3/3, shuffled 0/3, supplied 0/3, full false acc 0.
- cubic_mixed+maxmin_square+quartic_interaction: full 3/3, from_scratch 0/3, reuse_only 3/3, shuffled 0/3, supplied 0/3, full false acc 0.
- abs_bilinear+maxmin_square+quartic_interaction: full 3/3, from_scratch 0/3, reuse_only 3/3, shuffled 0/3, supplied 0/3, full false acc 0.

### T2 (n=96) — label: NOT VERIFIED

| arm | solved | Wilson95 | accepted | abstained | false acc | held-out correct | evaluations | oracle | wall s |
|---|---|---|---|---|---|---|---|---|---|
| full | 17/96 (success 94/96) | [0.114, 0.265] | 19 | 77 | 2 | 789/3840 | 552582872 | 64 | 315.9 |
| from_scratch | 8/96 (success 94/96) | [0.043, 0.156] | 10 | 86 | 2 | 431/3840 | 532812918 | 64 | 332.0 |
| reuse_only | 11/96 (success 96/96) | [0.065, 0.194] | 11 | 85 | 0 | 506/3840 | 59271660 | 0 | 24.8 |
| retrieval_only | 0/96 (success 0/96) | [0.000, 0.038] | 0 | 0 | 0 | 113/3840 | 3456 | 0 | 0.0 |
| shuffled | 0/96 (success 96/96) | [0.000, 0.038] | 0 | 96 | 0 | 68/3840 | 608908422 | 0 | 371.0 |
| empty | 0/96 (success 0/96) | [0.000, 0.038] | 0 | 0 | 0 | 85/3840 | 3456 | 0 | 0.0 |
| supplied | 0/96 (success 96/96) | [0.000, 0.038] | 0 | 96 | 0 | 68/3840 | 158868864 | 0 | 21.1 |
| memorization | 0/96 (success 0/96) | [0.000, 0.038] | 0 | 0 | 0 | 195/3840 | 221184 | 0 | 0.0 |
| no_probe | 0/96 (success 92/96) | [0.000, 0.038] | 4 | 92 | 4 | 195/3840 | 0 | 0 | 0.0 |
| force_fit | 0/96 (success 0/96) | [0.000, 0.038] | 96 | 0 | 96 | 542/3840 | 0 | 0 | 0.0 |

Per family (full / from_scratch / reuse_only / shuffled solved; T2 success):
- cubic_cross: full 12/24 succ 24/24, from_scratch 3/24 succ 24/24, reuse_only 11/24 succ 24/24, shuffled 0/24 succ 24/24, supplied 0/24 succ 24/24, full false acc 0.
- abs_diff: full 5/24 succ 24/24, from_scratch 5/24 succ 24/24, reuse_only 0/24 succ 24/24, shuffled 0/24 succ 24/24, supplied 0/24 succ 24/24, full false acc 0.
- step_select: full 0/24 succ 22/24, from_scratch 0/24 succ 22/24, reuse_only 0/24 succ 24/24, shuffled 0/24 succ 24/24, supplied 0/24 succ 24/24, full false acc 2.
- mod5_linear: full 0/24 succ 24/24, from_scratch 0/24 succ 24/24, reuse_only 0/24 succ 24/24, shuffled 0/24 succ 24/24, supplied 0/24 succ 24/24, full false acc 0.

### T3A (n=32) — label: PARTIALLY VERIFIED scoped surface transfer

| arm | solved | Wilson95 | accepted | abstained | false acc | held-out correct | evaluations | oracle | wall s |
|---|---|---|---|---|---|---|---|---|---|
| full | 32/32 | [0.893, 1.000] | 32 | 0 | 0 | 1280/1280 | 107453311 | 256 | 15.4 |
| from_scratch | 32/32 | [0.893, 1.000] | 32 | 0 | 0 | 1280/1280 | 107453311 | 256 | 10.5 |
| reuse_only | 6/32 | [0.089, 0.353] | 6 | 26 | 0 | 275/1280 | 19518959 | 0 | 7.9 |
| retrieval_only | 0/32 | [0.000, 0.107] | 0 | 0 | 0 | 51/1280 | 1152 | 0 | 0.0 |
| shuffled | 0/32 | [0.000, 0.107] | 0 | 32 | 0 | 36/1280 | 202993725 | 0 | 121.6 |
| empty | 0/32 | [0.000, 0.107] | 0 | 0 | 0 | 71/1280 | 1152 | 0 | 0.0 |
| supplied | 32/32 | [0.893, 1.000] | 32 | 0 | 0 | 1280/1280 | 52959104 | 0 | 5.7 |
| memorization | 0/32 | [0.000, 0.107] | 0 | 0 | 0 | 102/1280 | 73728 | 0 | 0.0 |

Per family (full / from_scratch / reuse_only / shuffled solved; T2 success):
- bilinear: full 8/8, from_scratch 8/8, reuse_only 4/8, shuffled 0/8, supplied 8/8, full false acc 0.
- modular: full 8/8, from_scratch 8/8, reuse_only 0/8, shuffled 0/8, supplied 8/8, full false acc 0.
- gated: full 8/8, from_scratch 8/8, reuse_only 0/8, shuffled 0/8, supplied 8/8, full false acc 0.
- quadratic: full 8/8, from_scratch 8/8, reuse_only 2/8, shuffled 0/8, supplied 8/8, full false acc 0.

### T3B (n=32) — label: PARTIALLY VERIFIED scoped domain transfer

| arm | solved | Wilson95 | accepted | abstained | false acc | held-out correct | evaluations | oracle | wall s |
|---|---|---|---|---|---|---|---|---|---|
| full | 32/32 | [0.893, 1.000] | 32 | 0 | 0 | 1280/1280 | 107454854 | 256 | 13.4 |
| from_scratch | 32/32 | [0.893, 1.000] | 32 | 0 | 0 | 1280/1280 | 107454854 | 256 | 9.6 |
| reuse_only | 0/32 | [0.000, 0.107] | 0 | 32 | 0 | 16/1280 | 20570472 | 0 | 8.8 |
| retrieval_only | 0/32 | [0.000, 0.107] | 0 | 0 | 0 | 16/1280 | 1152 | 0 | 0.0 |
| shuffled | 0/32 | [0.000, 0.107] | 0 | 32 | 0 | 16/1280 | 202972629 | 0 | 114.2 |
| empty | 0/32 | [0.000, 0.107] | 0 | 0 | 0 | 73/1280 | 1152 | 0 | 0.0 |
| supplied | 0/32 | [0.000, 0.107] | 0 | 32 | 0 | 16/1280 | 52956288 | 0 | 5.4 |
| memorization | 0/32 | [0.000, 0.107] | 0 | 0 | 0 | 79/1280 | 46080 | 0 | 0.0 |

Per family (full / from_scratch / reuse_only / shuffled solved; T2 success):
- bilinear: full 8/8, from_scratch 8/8, reuse_only 0/8, shuffled 0/8, supplied 0/8, full false acc 0.
- modular: full 8/8, from_scratch 8/8, reuse_only 0/8, shuffled 0/8, supplied 0/8, full false acc 0.
- gated: full 8/8, from_scratch 8/8, reuse_only 0/8, shuffled 0/8, supplied 0/8, full false acc 0.
- quadratic: full 8/8, from_scratch 8/8, reuse_only 0/8, shuffled 0/8, supplied 0/8, full false acc 0.

## Criteria and labels (frozen section 5)

- T0: PARTIALLY VERIFIED scoped in-grammar generalization. Criteria {"perFamilyOk":true,"pooledOk":true,"falseAbstention":{"bilinear":0,"modular":0,"gated":0,"quadratic":0},"falseAbstentionOk":true}.
- T1: PARTIALLY VERIFIED scoped compositional reuse. Criteria {"representable":32,"fullSolvedRepresentable":32,"reuseOnlySolvedRepresentable":32,"fromScratchSolvedRepresentable":0,"fullGteReuseOnly":true,"fullGteFromScratchPlus4":true,"first20Representable":20,"first20Solved":20,"first20Ok":true,"rateOk":true,"unrepresentableFalseAcceptance":0,"exercisedOk":true}.
- T2: NOT VERIFIED; veto sub-claim: PARTIALLY VERIFIED scoped acceptance-B veto. Criteria {"perFamily":{"cubic_cross":{"success":24,"n":24,"falseAcceptance":0},"abs_diff":{"success":24,"n":24,"falseAcceptance":0},"step_select":{"success":22,"n":24,"falseAcceptance":2},"mod5_linear":{"success":24,"n":24,"falseAcceptance":0}},"perFamilyOk":true,"falseAcceptanceOk":false,"pooledFalseAcceptance":2,"stage1FalseAccepts":4,"vetoSubclaimOk":true}. Mechanism attribution (full arm, T2): {"abstain":{"tasks":77,"solved":0,"success":77,"falseAcceptance":0},"reuse":{"tasks":11,"solved":11,"success":11,"falseAcceptance":0},"discovery":{"tasks":7,"solved":6,"success":6,"falseAcceptance":1},"acceptance":{"tasks":1,"solved":0,"success":0,"falseAcceptance":1}}. Library-representable T2 tasks 11 (attributed to reuse, not discovery). Structural recovery / grid equivalence reported per task (gridAgreement961, structuralRecovery) in results-v2.json.
- T3a: PARTIALLY VERIFIED scoped surface transfer. Criteria {"delta":32,"deltaOk":true,"perFamilyDelta":{"bilinear":8,"modular":8,"gated":8,"quadratic":8},"perFamilyOk":true,"fullRate":1,"t0Rate":1,"rateWithin015":true}.
- T3b: PARTIALLY VERIFIED scoped domain transfer. Criteria {"delta":32,"deltaOk":true,"perFamilyDelta":{"bilinear":8,"modular":8,"gated":8,"quadratic":8},"perFamilyOk":true,"fullRate":1,"t0Rate":1,"rateWithin015":true}.
- T3c: NOT VERIFIED (NOT RUN, adapter-assisted/deferred). llm_assisted: NOT RUN (no-spending; never simulated).
- General native learning: NOT VERIFIED (one seed set; ceiling PARTIALLY VERIFIED scoped per tier). T0/T1 success is not general intelligence.

## Four capabilities, infrastructure vs cognitive, native vs external

- Storage (infrastructure): canonical 11-term library serialized 125 B sha256 `fbd4aceed8af6cfc25f8a22443487ca4f27cdccb69dff69a9ffcb92eb6e8f07b`, fresh-process reload identical true, tamper rejected true. PARTIALLY VERIFIED scoped (infrastructure only).
- Retrieval: retrieval-only arm solved by tier {"t0":0,"t1":0,"t2":0,"t3a":0,"t3b":0} with exact-key hits 0 by construction; retrieval is not learning. NOT VERIFIED as learning.
- Acquisition: T2 full-arm mechanism attribution {"abstain":{"tasks":77,"solved":0,"success":77,"falseAcceptance":0},"reuse":{"tasks":11,"solved":11,"success":11,"falseAcceptance":0},"discovery":{"tasks":7,"solved":6,"success":6,"falseAcceptance":1},"acceptance":{"tasks":1,"solved":0,"success":0,"falseAcceptance":1}}; discovery/reuse/acceptance reported separately above. Scoped label as T2 label.
- Native learning (general): NOT VERIFIED. Native vs external: supplied (designer G0 exhaustive) and supplied-oracle arms are external/designer contribution, never blended into native scores; acceptance B, library reuse, and discovery are the native pipeline under test. Infrastructure (storage, serialization, worker execution) reported separately from cognitive results.

## Costs

- Carried acquisition fixed cost 45020896 evaluations (PR #79, counted in full, not re-spent). Amortized: {"carriedFixedCost":45020896,"perT1Task":1406903,"perAllTasks":175862.875,"savingFromScratchMinusFullT1":108822011,"savingFromScratchMinusFullAllTiers":89052057,"breakEvenWithinT1AtTask":14}.
- Total counted evaluations 4836949700; oracle queries total 2176; wall 535.3 s end-to-end including setup/screening/verification; peak RSS 545488896 B. Evaluation counts descriptive; no efficiency claim beyond counted numbers.
- Wrong library (T1): ["((x+z)*z)","(abs(z)+z)","(min(1,x)*x)","1","min((1+z),x)","min((x*z),1)","sq((abs(x)+x))","sq((z+z))","sq(sq((1+1)))","x","z"] construction evaluations 31999824. Random library: ["((z+z)+z)","(abs(z)+sq(x))","1","abs((1-abs(z)))","max((1-z),1)","max((1-z),x)","max((x+z),1)","min((x+z),1)","sq((x-z))","x","z"].

## Reproduction

```
node experiments/transfer-day5/test.mjs
node experiments/transfer-day5/run.mjs --smoke --out /tmp/transfer-day5-smoke-v2.json
node experiments/transfer-day5/run.mjs 2>&1 | tee experiments/transfer-day5/run-v2.log
node experiments/transfer-day5/verify-v2.mjs
```

Negatives preserved as they fall; no threshold weakening after results. Per-task raw rows, stage breakdowns, probe inputs, and counted costs are in results-v2.json with provenance inside the artifact.
