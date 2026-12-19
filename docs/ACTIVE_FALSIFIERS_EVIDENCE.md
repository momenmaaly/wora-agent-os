# Active-discrimination falsifiers — evidence

Pre-registration: `docs/ACTIVE_FALSIFIERS_PREREG.md`, sha256
541df3021a5c71319edb9944da4b6773df9e0431c50ab7940aa1a55fb09c8fd4,
12,921 bytes, landed alone as 77fd25b before code/data. Heads
verified first: PR #74 467eddb CI 27/27, PR #69 db7e25d CI 27/27.
Raw: `experiments/substrate/results_active_falsifiers.json`.
Runner exit nonzero because gates did not all pass (registered
behaviour); JSON written before exit. Mirror disclosure: run in a
local mirror tree (Node 24 type-stripping, `.js`->`.ts` import
rewrite only) because staging has no node_modules/tsx; mechanism
tests 12/12 in the same mirror; repo typecheck is PR CI.

## Gate first

Gates 71/72. Failing unit: continual seed 20262295,
shuffled-B force-fit accuracy 0.325 > 0.25 bound re-registered
as-is. All other gate figures passed: exactKeyHits/overlap 0,
shuffled exact-abstains, empty gated figures, retention identical
both variants, probe disjointness N/S/R native+shuffled, S probes
in [-6,6]^2, N deltas valid. Per the frozen rule this blocks both
scoped labels however the acceptance figures came out; seeds were
not re-drawn and the bound was not loosened.

## Invariants

152/152 compared searches: signature == exhaustive core, stage-1
identical across N/S/R and standalone, final implies stage-1,
probes only on stage-1 acceptance, oracleQueries <= 8 = probes,
rivals <= 4 distinct signatures, accounting identity, disjointness,
exact final rule, S in-square, N delta recording exact.

## Variant N — noisy oracle (pool [-10,10]^2)

OOG stage-1 false acceptance 5/40 (all step_select 5/16, seeds
20262207/19/27/39/40, gated programs with truth params), final
0/40 (step_select 0/16, others 0/8), Wilson95 [0,0.0876] overall,
[0,0.1936] step_select; all five vetoed, probeMAE
2/1.625/4.25/4.375/1.5. Shuffled final 0/72, zero probes. Clean
final 7/8 — seed 20262254 true program vetoed by oracle noise,
probeMAE 0.75. Noisy final 15/16 (>= 14/16 bound met), seed
20262279 vetoed probeMAE 0.625; final-accepted MAE 0 vs retrieval
1621.7333/empty 1646.8867/baseline 1635.6483. Continual final
A 8/8 B 8/8, forgetting 0, retention identical. Cost: 45 spending
searches, 360 oracle queries (8/spending search), shuffled 0.
Label: NOT VERIFIED as scoped (gate 71/72 and clean 7/8 < 8/8).
Descriptively, acquisition-magnitude oracle noise did not spare
any OOG false accept at this sample and vetoed 2/24 true accepts
(clean+noisy); that reading carries no label.

## Variant S — acquisition-square pool (clean oracle, [-6,6]^2)

OOG stage-1 5/40 (same seeds), final 0/40 (step_select 0/16,
others 0/8), Wilson95 as N; vetoed probeMAE
0.75/1.125/2.5/2.625/0.75 — smaller than reference R
(1.75/1.25/3.875/3.875/1.25) but every veto survived the square
restriction. Shuffled final 0/72 zero probes. Clean final 8/8,
noisy final 16/16, MAE 0 vs retrieval 1535.8516/empty 1561.2953.
Continual final A 8/8 B 8/8, forgetting 0, retention identical.
Cost: 45 spending searches, 360 oracle queries; probe-selection
evaluations roughly one third of N/R (smaller pool).
Label: NOT VERIFIED as scoped, solely on gate 71/72; every other
registered check passed. Descriptively the square pool did not
weaken vetoes at this sample; no label upgrade.

## Reference R (descriptive)

Clean oracle pool [-10,10]^2 on the same seeds: OOG final 0/40,
clean 8/8, noisy 16/16, continual A/B 8/8+8/8, shuffled 0/72.

## Four capabilities, infra vs cognitive

Storage: retention of N/S final reports identical after durable
save + fresh-process reload (infrastructure). Retrieval:
nearest-neighbour control mean accuracy OOG 0.0119 / clean 0.0313
/ noisy 0.0172; a retrieval figure, not learning. Acquisition:
360 counted oracle queries per variant as acquisition cost,
never held-out. Native learning: no upgrade; general native
learning NOT VERIFIED; item13 scoped label unchanged. Cognitive
progress this cycle: none claimed — two falsifier variants run,
both labels blocked by the registered gate, N additionally by
clean false-rejection. Infrastructure: poolBound option (default
preserves item13 exactly), tests 12/12 mirror.

## Next

Instinct package item14. Mainline: integrate signature+active
stack into PR #74 behind default-off flag only if flag-off
equivalence is test-proven (prereg integration step); activation
and measured runtime use remain gated on Instinct re-review
items 11-14 and momen's merge decision. A future falsifier
replication would need fresh seeds and its own preregistration;
the 0.25 shuffled gate failure rate at 72 units is now observed
once and must be priced into that design, not loosened post hoc.
