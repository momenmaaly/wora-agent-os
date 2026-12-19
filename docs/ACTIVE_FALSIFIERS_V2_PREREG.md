# Active-discrimination falsifiers replication v2 — pre-registration

Frozen before any v2 code or experiment data. Verified first,
2026-12-19 late EET: PR #74 `integration/cognitive-loop-v1` head
b7df9a20dfe760c6f3185d5668d38fa65dc7a371 (expected b7df9a2,
unchanged), PR #69 `research/sealed-substrate-kernel` head
1b0813eeac5d9937faa771fc82a88300a7459a50 (expected 1b0813e,
unchanged); combined commit status success on both; latest-per-name
check runs at verification: PR #74 9/14 success, 5 in progress
(api 22, api 24, os 4, os 5, os 6), 0 failures; PR #69 13/14
success, 1 in progress (api 22), 0 failures. Final CI state on
these heads is rechecked before any label is reported; a red check
is fixed only in its own branch with tests/typecheck, never by
merge, activation, deployment, or production/config change.
`docs/REFOUNDATION_CLEANUP_PLAN.md` confirmed absent on PR #74
branch and is landed there this cycle as a document only, no
legacy deletion.

Prior cycle (item14, PR #69 prereg 77fd25b alone, sha256
541df302, impl 1b0813e, comment 7875210696): gate 71/72 —
continual seed 20262295 shuffled-B force-fit 0.325 > 0.25 bound
as-is — blocks both variant labels. Invariants 152/152.
N noisy-oracle: OOG final 0/40, clean 7/8, noisy 15/16, shuffled
0/72, continual 8/8+8/8, 360 oracle queries, NOT VERIFIED as
scoped. S square-pool: OOG final 0/40, clean 8/8, noisy 16/16,
shuffled 0/72, continual 8/8+8/8, NOT VERIFIED as scoped (gate
only). R reference: OOG 0/40, clean 8/8, noisy 16/16. General
native learning NOT VERIFIED. PR #74 b7df9a2 carries the
signature+active stack behind default-off WORA_COGNITIVE_LOOP via
evaluateProgramAcceptance, flag-off equivalence test-proven,
flag-on shadow counted, planner shadow dormant (comment
7875246736). No merge/activation/deployment this cycle; measured
runtime use remains gated on Instinct items 11-14 (now 15) and
momen's merge decision. Planner shadow dormant, integrity
branches untouched, no spending, no external publication.

Governing boundaries unchanged: persistent storage, retrieval,
acquisition, and native learning are four distinct capabilities
evaluated separately; infrastructure and cognitive progress
reported separately; native learning distinguished from
memorization, retrieval, and external-model inference; shadow/lab
only for the experiment.

## Why v2, and pricing the observed gate failure

V1's arm figures met every per-variant bound except N clean
(7/8 < 8/8) and noisy (15/16 >= 14/16 met); both labels were
blocked by one stochastic gate unit. The shuffled force-fit gate
is a leakage/degeneracy check: its estimand is the expected
held-out accuracy of the best in-grammar program fit to permuted
evidence for that dataset. V1 estimated that expectation with a
single permutation draw and required all 72 draws <= 0.25.
Across the six prior cycles recording this figure (misspec/
continual, Q1/guided, guided compute repair, graded/noisy,
active discrimination, active falsifiers v1), 232 gate units
produced 2 exceedances of 0.25 (0.375 and 0.325; per-unit rate
2/232 = 0.0086, unit mean about 0.03). At that rate an all-pass
single-draw gate over 72 units fails with probability
1-(1-0.0086)^72 = 0.46, and over 80 units 0.50, even with no
leakage — the design, not the bound, is mispriced. Enlarging the
continual count under the same single-draw all-pass rule would
make failure more likely, not less, so v2 does both of the
following, fixed here before data:

1. Gate statistic: per gate unit, the mean shuffled force-fit
   accuracy over K = 4 permutations (the generator's primary
   shuffle, exactly as v1, plus 3 additional permutations defined
   below) must be <= 0.25 — the bound is unchanged, the estimand
   is unchanged, only the estimator's variance is reduced
   (permutations share the dataset, so the reduction is less
   than the independent-draw factor 4; disclosed). Genuine
   leakage or degeneracy raises all permutations and still
   fails. The primary single-draw figure, its exceedance count
   over all units, and the maximum over all 320 draws are
   reported descriptively alongside, so v1-comparable numbers
   are preserved and nothing is hidden by averaging. The pooled
   mean over all units must also be <= 0.25.
2. Continual count enlarged 8 -> 16 sequences (the subset where
   the v1 failure occurred; family pairs i mod 8), giving a
   finer forgetting/retention estimate. All other counts and
   every rate bound are identical to v1; no bound is loosened
   in rate, and no bound, seed, or statistic changes after data.

Exact-rule abstention is strengthened, not weakened: all 4
permutations per unit must abstain under the exact rule (v1
required the primary only).

## Variants (paired, same datasets, same frozen stage 1)

Identical to v1. Stage 1 frozen: `induceProgramSignatureGraded`,
acceptance meanAbsError <= 0.5 AND signatureMargin >= 1. Stage 2:
up to 4 signature-distinct rivals, probe budget B = 8, summed
disagreement selection, Chebyshev >= 3 greedy then fill,
finalAccept = signatureGradedAccept AND 8 probes selected AND
probeMeanAbsError <= 0.5. Probes disjoint from acquisition and
held-out inputs. Zero spend when stage 1 does not accept. No
mechanism code change is expected or permitted this cycle;
runner-only change. If a mechanism change proves necessary, the
cycle stops and reports instead of improvising.

- Variant N (noisy oracle): pool [-10,10]^2; oracle answer =
  clean truth + delta, delta in {-1,0,+1} at {0.15,0.70,0.15},
  independent per query in selection order; noise stream
  mulberry32 seeded (seed XOR 0x9e3779b9 XOR taskCode), taskCodes
  oog 11, in-grammar 12, noisy 13, continual A 14, B 15, shuffled
  +100. Deltas/clean/noisy recorded per probe; mechanism sees
  only the noisy answer; held-out scoring clean.
- Variant S (square pool): clean oracle; pool integer (x,z) in
  [-6,6]^2 via existing `poolBound` option = 6 (default 10
  preserves prior behaviour). Pool size reported; exhaustion
  (<8 selectable) means finalAccept false, reported.
- Reference R (descriptive, no threshold): clean oracle, pool
  [-10,10]^2, mechanism default options, paired on identical
  searches.

## Data, seeds, counts (fresh, paired across variants)

Generators unchanged: `q1_repair_guided_generator.mjs`,
`graded_noisy_generator.mjs`, oracle
`active_discrimination_oracle.mjs`. Task shape unchanged: 36
acquisition examples in [-6,6]^2, 40 held-out (16 extrapolation
+ 12 composition + 12 aggregation). Counts: OOG 40 (32
family-stratified seedIndex i mod 8 + 8 step_select seedIndex 2;
step_select 16, others 8), clean in-grammar 8 (i mod 4), noisy
in-grammar 16 (i mod 8), continual 16 (pair index i mod 8).
Fresh seeds, none used before (checked: no 202623xx in staging):
OOG 20262301-20262340, in-grammar 20262351-20262358, noisy
20262371-20262386, continual 20262391-20262406.

Compared searches: native + shuffled for OOG/in-grammar/noisy
(128) and continual A/B/shuffled-B (48) = 176 searches; each
runs exhaustive `induceProgram`, signature-graded stage 1, and
active variants N, S, R on identical examples. Continual
retention per variant: final reports stored with provenance,
durable save, fresh child-process reload, fields/predictions
identical; forgetting and A-after identity per variant.

Additional gate permutations: for each of the 80 gate units
(OOG/in-grammar/noisy primary task; continual task B), 3 extra
permutations of the acquisition y-values (Fisher-Yates, same
algorithm as the generators) with mulberry32 seeded
(seed XOR 0x51ab3c9d XOR (taskCode * 256) XOR k) >>> 0 for
k = 1, 2, 3, taskCode as registered above without the shuffled
+100. Each extra permutation runs stage-1 signature-graded
search only (force-fit program, exact-rule abstention); no
probes, no oracle queries. Its evaluations are counted as gate
cost, reported per subset and in total, never folded into arm
evaluations. Permutation identity (y multiset preserved, inputs
unchanged) is checked per draw.

Six controls on every subset, as before: native (each variant's
final report is an arm of record; stage-1 signature-only,
program-margin, exact-rule, and force-fit outcomes reported
alongside), retrieval-only (nearest neighbour, never abstains;
pooled on continual), shuffled evidence (primary permutation,
same mechanism, both variants; extra permutations gate-only as
above), empty substrate (fixed prior), `llm_assisted` NOT RUN
(no external-model provider run inside WORA: no-spending
authorization; authoring-assistant answers would not be a WORA
arm; never simulated, reason in raw JSON), matched non-learning
baseline (rounded mean). Continual additionally pooled retrieval
and single-slot ablation (descriptive).

Cost accounting per variant per subset: searches spending
probes, total/mean/max oracle queries, rivalSearchEvaluations,
rivalSignatureEvaluations, probeSelectionEvaluations,
activeEvaluations vs stage-1 evaluations; gate permutation
evaluations separate. Oracle queries are acquisition cost, never
held-out, never folded into evaluations. Accounting identity
activeEvaluations = stage-1 + rivalSearch + rivalSignature +
probeSelection checked per search per variant.

## Gate (reported before arm results; bound unchanged)

80 gate units (40 OOG + 8 in-grammar + 16 noisy + 16 continual):
exactKeyHits 0 and overlap 0; all 4 permutations exact-rule
abstain; per-unit mean shuffled force-fit accuracy over the 4
permutations <= 0.25 (bound as-is); pooled mean over units
<= 0.25; empty accuracy <= 0.25 gated in-grammar, noisy, and
continual A/B (not OOG); retention identical (both variants);
shuffled-B sequence leaves A identical (continual); probe inputs
disjoint from acquisition/held-out for N, S, R on native and
primary-shuffled searches; S probes inside [-6,6]^2; N deltas in
{-1,0,+1} with noisy = clean + delta; extra-permutation identity
checks pass. Primary single-draw shuffled force-fit per unit,
exceedance count /80, and max over 320 draws reported
descriptively; they do not gate, by this pre-registration, and
that fact is stated wherever the gate result is reported. Any
gate failure blocks both scoped labels and is reported as the
failing figure. No re-drawing, no loosening, no statistic change
after data.

## Acceptance (per variant; bounds no looser in rate than v1)

Each variant judged separately; both outcomes preserved.

1. All gates pass (80/80).
2. Invariants 176/176: signature-graded core equals exhaustive;
   stage-1 identical across N/S/R and equal to standalone;
   finalAccept implies stage-1 acceptance; probes only on
   stage-1 acceptance; oracleQueries <= 8 and equal probes;
   rivals <= 4, signatures distinct; accounting identity; probe
   disjointness; finalAccept rule exact; N delta recording
   exact; S probes in [-6,6]^2.
3. OOG final false acceptance <= 5/40 (rate <= 1/8); per-family
   step_select <= 2/16, cubic_cross/abs_diff/mod5_linear each
   <= 1/8; shuffled final acceptance 0/80; clean in-grammar
   final acceptance 8/8, exact-rule false-abstention 0/8.
   Stage-1 and reference-R false acceptance on the same seeds
   alongside; every final false-accepted and probe-vetoed seed
   named with family, train meanAbsError, both margins,
   probeMeanAbsError, held-out accuracy/MAE (deltas for N, pool
   size for S).
4. Noisy final acceptance >= 14/16 (rate >= 7/8); final-accepted
   noisy held-out aggregate MAE strictly below retrieval-only,
   empty, and baseline over the final-accepted seeds; stage-1/
   program-margin/exact alongside.
5. Continual A/B stage-1 and final acceptance, forgetting,
   A-after identity, retention identity reported per variant
   over 16 sequences; continual label remains as previously
   scoped. No native-learning upgrade is possible from this
   cycle; general native learning remains NOT VERIFIED
   regardless of outcome.
6. Rate estimation descriptive: OOG final false-acceptance
   count, rate, per-family counts, Wilson95 overall and
   step_select, per variant and reference; gate primary-draw
   exceedance count and pooled/mean/max shuffled force-fit.

If a variant meets all: PARTIALLY VERIFIED scoped strictly to
that variant's registered conditions (N: oracle noise delta in
{-1,0,+1} at {0.15,0.70,0.15} per query, pool [-10,10]^2; S:
clean oracle, pool [-6,6]^2), frozen stage-1 rule, budget 8,
tolerance 0.5, these families/seeds/counts, grammar size 45,969,
36 examples, shadow only, gate statistic as registered here.
If any item fails: NOT VERIFIED as scoped for that variant,
failing figures named, negative preserved; v1, item13, and all
prior labels unchanged.

## Limitations and falsifiers (declared in advance)

- The 4-permutation mean is a better estimator of the same
  leakage estimand, but it is not the v1 statistic: a dataset
  whose primary draw exceeds 0.25 while its 4-draw mean does
  not will pass v2's gate where v1's would have failed. That
  trade is the registered design decision, justified by the
  priced failure rate above; primary-draw figures are reported
  so an independent reviewer can apply the v1 rule to the same
  data and reach the stricter reading.
- Permutations share the dataset and held-out set; draws are
  not independent, and modular-family truths (bounded output
  range) can show persistently elevated shuffled force-fit.
- Variant N noise iid per query at acquisition magnitude; real
  oracle error may be correlated, biased, larger, or absent.
  One noise stream per search; near-boundary vetoes are
  stream-dependent; deltas recorded; no second stream drawn.
- Variant S pool is the acquisition square minus acquisition
  and excluded held-out inputs; it tests querying rights, not
  a redesigned selection rule.
- Paired datasets: N and S outcomes are not independent
  samples; per-variant bounds judged as registered. V2 seeds
  are fresh, so v2 is a replication, not a re-analysis of v1
  data; v1's gate failure stands as recorded.
- Rivals are best signature-distinct in-grammar programs, not
  truth or OOG hypotheses. Tolerance/margin/budget/rival
  count/diversity/noise/K remain designer-chosen.
- Falsifiers: any gate failure (incl. any unit 4-draw mean
  > 0.25, any permutation exact-fit, any probe collision);
  invariant mismatch; OOG/per-family bound exceeded; shuffled
  final acceptance > 0; clean < 8/8; noisy < 14/16; MAE not
  below a control; retention divergence; S probe outside
  [-6,6]^2; N delta outside {-1,0,+1}.

## Files and landing order

This preregistration alone first on PR #69 branch (one push
attempt; timed-out approval recorded as blocker, work proceeds
locally, landing stays first step of next continuation; head
re-verified before any retry). Then runner/results/evidence:
runner `experiments/substrate/run_active_falsifiers_v2.mjs`
(adapted from v1 runner, mechanism untouched), raw
`experiments/substrate/results_active_falsifiers_v2.json`,
evidence `docs/ACTIVE_FALSIFIERS_V2_EVIDENCE.md`; PR #69 comment
gate-first exact numbers/labels. Refoundation plan document
lands separately on PR #74 branch, document only. Tests/
typecheck: no mechanism change, so existing suite state is
reported from CI on exact heads; runner syntax checked locally
in the authoring mirror, disclosure if tooling differs.
Instinct package next item (item15); independent review
required, no verdict claimed.
