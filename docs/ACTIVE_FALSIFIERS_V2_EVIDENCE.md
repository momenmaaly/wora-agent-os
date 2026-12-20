# Active-discrimination falsifiers replication v2 — evidence

Pre-registration `docs/ACTIVE_FALSIFIERS_V2_PREREG.md` frozen
before v2 code/data, sha256
4f8909eee7df09b157afafc0bb713d3d9b9a641a568db48d128260d786c883df,
15,311 bytes, landed alone ae93a14 on PR #69. Runner
`experiments/substrate/run_active_falsifiers_v2.mjs` (mechanism
untouched, runner-only adaptation of v1), raw
`experiments/substrate/results_active_falsifiers_v2.json`
sha256 981661010b21c79da376c5388d1290c3b6f3c608a0d93b98f8a0283478c6504f
(compact JSON formatting only, after the pretty-printed
6,897,054-byte original sha256 6fae6613… exceeded the push size
limit with HTTP 413 and nothing was pushed; parsed values
verified identical, pretty original preserved in the authoring
workspace).
Fresh seeds OOG 20262301-40, in-grammar 20262351-58, noisy
20262371-86, continual 20262391-20262406 (16). Variants paired
on identical datasets, frozen stage 1 (meanAbsError <= 0.5,
signatureMargin >= 1), budget 8: N noisy oracle (delta
{-1,0,+1} at {0.15,0.70,0.15}/query, pool [-10,10]^2), S clean
oracle square pool [-6,6]^2, R clean reference pool [-10,10]^2
(descriptive). Six controls every subset; `llm_assisted` NOT
RUN (no-spending; authoring-assistant answers would not be a
WORA arm; never simulated). No merge, activation, deployment,
production/config change, or spending; planner shadow dormant;
integrity branches untouched. PR #74 refoundation cleanup plan
document landed separately 108abd4 (document only, no legacy
deletion); its CI and PR #69 CI reported in the PR comments /
cycle record, not claimed here beyond the heads verified in the
preregistration.

## Gate first (80/80)

Gate statistic as pre-registered: per-unit mean shuffled
force-fit accuracy over K = 4 permutations <= 0.25 (bound
unchanged from v1; primary generator shuffle + 3 extra
permutations), pooled mean <= 0.25, all 4 permutations
exact-rule abstain. Result: gates 80/80, per-unit-mean
exceedances 0/80, pooled mean 0.025625, all-abstain 80/80,
extra-permutation identity 80/80. Descriptive primary
single-draw (v1 statistic, does not gate by preregistration):
exceedances 0/80, max 0.175, mean 0.021875 — the v1 rule would
also have passed the gate on these seeds. Maximum over all 320
draws 0.375 (an extra permutation; the averaging trade declared
in the preregistration is visible in the raw data). Gate cost:
408,656,050 extra-permutation evaluations + 11,483,890
signature-probe evaluations, counted separately, never folded
into arm evaluations. Invariants 176/176 for every variant.

## Variant N — noisy oracle: PARTIALLY VERIFIED (scoped)

All acceptance items pass. OOG stage-1 false acceptance 3/40
(all step_select 20262307/39/40, gated programs with truth
params, train meanAbsError 0.5/0.3333/0.1667, signatureMargin
28/26/34) -> final 0/40, Wilson95 [0,0.0876], step_select 0/16
Wilson95 [0,0.1936], other families 0/8 each; veto probeMAE
1.25/1.625/2 under recorded noise. Clean in-grammar final 8/8,
exact false-abstention 0/8. Noisy final 15/16 (stage-1 16/16;
20262386 quadratic vetoed, probeMAE 0.625), accepted held-out
MAE 0 vs retrieval 865.4233 / empty 888.0533 / baseline 878.18.
Shuffled stage-1/final 0/80. Continual final A 15/16 B 16/16
(20262391 A bilinear vetoed, probeMAE 0.625, deltas
[1,-1,1,0,0,0,1,-1]), forgetting 0 on all 16, A-after identical
16/16, retention identical 16/16. Oracle queries: 472 total
native+shuffled (native OOG 24, clean 64, noisy 128, continual
A 128, B 128). Label PARTIALLY VERIFIED scoped strictly to
variant N's registered conditions (oracle noise as above, pool
[-10,10]^2, frozen stage-1 rule, budget 8, tolerance 0.5,
these families/seeds/counts, grammar 45,969, 36 examples,
shadow only, gate statistic as registered). General native
learning NOT VERIFIED; no native-learning upgrade.

## Variant S — square pool: NOT VERIFIED as scoped

One failing check, preserved: OOG final false acceptance 3/40
(rate bound met) but step_select 3/16 > 2/16 per-family bound.
The same three stage-1 false accepts (20262307/39/40) survived
square-pool probes with probeMAE 0 and 8/8 exact probe matches
(pool sizes 119/119/125): inside [-6,6]^2 the gated near-fit
and the step_select truth do not disagree at the selected
probe points, while pool [-10,10]^2 probes veto all three
(R probeMAE 1.25/1.25/1.75). Held-out accuracy of the false
accepts 0.85/0.85/0.7, MAE 0.775/0.825/2.1. Everything else
passed: clean 8/8, noisy 16/16 (MAE 0 vs retrieval 1220.0375 /
empty 1247.2109 / baseline 1233.8812), shuffled 0/80, continual
16/16+16/16 forgetting 0 retention 16/16, 472 oracle queries.
Conclusion as registered: NOT VERIFIED as scoped for S; the
acquisition-square querying right is not sufficient for
step_select discrimination at budget 8 with this selection
rule. V1 S result (0/40 on its seeds, gate-blocked) and all
prior labels unchanged; the paired v2 seeds show the square
pool's veto power is seed-dependent, not a property.

## Reference R (descriptive)

OOG stage-1 3/40 -> final 0/40 (vetoes above), clean 8/8,
noisy 16/16, shuffled 0/80, continual 16/16+16/16, 472 queries.
Paired reading: extrapolation-region probes carry the veto;
oracle noise at acquisition magnitude (N) did not spare any
false accept on these seeds and cost 1 noisy + 1 continual-A
true accept; square restriction (S) spared all three.

## Four capabilities, infrastructure vs cognitive

Storage: durable save + fresh-process reload identical,
single-task 64/64 and continual 16/16 per variant — no label
change claimed. Retrieval: retrieval-only control mean
accuracy OOG 0.0113 / in-grammar 0.0281 / noisy 0.0531 — no
label change. Acquisition: oracle queries counted as
acquisition cost (472/variant native+shuffled), gate
evaluations separate — no label change. Native learning:
per-variant scoped labels above only; general native learning
NOT VERIFIED. Infrastructure progress (gate estimator,
retention, cost accounting) and cognitive progress (variant
acceptance) reported separately, as required.

## Limitations

As pre-registered: K=4 mean is not the v1 statistic (primary
figures reported; on these seeds both rules pass the gate);
permutations share dataset/held-out; N noise iid, one stream
per search, near-boundary vetoes stream-dependent; S tests
querying rights, not a redesigned selection rule; paired N/S
not independent; rivals are in-grammar near-fits, not OOG
hypotheses; tolerance/margin/budget/K designer-chosen. The S
failure identifies the next falsifiable question (probe
selection/budget inside the square, or acceptance rule change
for step_select-like near-fits) — any such change requires its
own pre-registration on fresh seeds, bounds no looser in rate.
Instinct item15; independent review required, no verdict
claimed. Measured runtime use remains gated on Instinct
re-review and momen's merge decision.
