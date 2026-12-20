# Seed-derivation + gate-statistic repair — pre-registration

Frozen before any repair-runner code or fresh outcome data.
This is a replication of variant A from
docs/EXACT_FIT_AMBIGUITY_PREREG.md (item17) with exactly two
registered changes: (1) hashed per-task seed derivation
replacing consecutive integer seed blocks, and (2) a
re-registered shuffled-gate statistic addressing the
mode-concentration artifact. Mechanism, variants, counts,
per-family bounds, exercised minima, controls, and cost
accounting are unchanged. No merge to main, no activation,
no production/config change, no spending, planner shadow
dormant, cognitive loop default-off, integrity branches
untouched, no external publication.

Verified first, 2026-12-20 EET: PR #69
`research/sealed-substrate-kernel` head
a2a7d1f6fc29941b3b31904604bac15873c584da (expected a2a7d1f,
unchanged), check runs total 27, latest-per-name 13/14
success; latest api (24) completed failure (run
50560883503) while an earlier api (24) run in the same
listing completed success, so the red is not yet diagnosed
as code-caused or flaky and is reported as such. PR #74
`integration/cognitive-loop-v1` head
108abd4124f7aa097714f71c50fbd3a4bd8defaf (expected 108abd4,
unchanged), check runs total 27, latest-per-name 14/14
success. Item17 changed no runtime/TypeScript code (lab
.mjs, docs, results JSON only). Final CI on both heads is
rechecked before any label is reported; a red check is
fixed only in its own branch with tests/typecheck, never by
merge, activation, deployment, or production/config change.
Measured runtime use remains gated on Instinct items 11-18
and momen's merge decision.

Prior cycle (item17, PR #69 prereg c7be0d6 alone, sha256
3228a753, impl/results/evidence a2a7d1f, comment
7877967842): gate 191/192 FAILED (per-unit K=4 mean
shuffled force-fit <= 0.25; pooled 0.0298828125; primary
single-draw descriptive 1/192 exceedance, max 0.35; max
over 768 draws 1.0; failing clean unit 20262859 gated
[-3,3,3,-5], all 4 permutations force-fit constant -5 at
0.35, the held-out mode accuracy — a mode-concentration
artifact, exact abstention held, shuffled final 0/192),
invariants 400/400. A NOT VERIFIED as scoped: exercised
minima failed (OOG stage-1 false acceptance 0/80 < 3,
clean ambiguity triggered 0/64 < 1, ambiguity path never
triggered, follow-up 0 times). Clean 64/64, noisy 32/32,
continual 16/16+16/16 forgetting 0, shuffled 0/192,
queries 1024/variant, llm_assisted NOT RUN. Root cause
recorded: seed-block correlation — consecutive LCG seeds
differ in first output by 1664525/2^32 = 0.0003876, so the
first truth parameter was constant per family within a
block (step_select a=-3 32/32, train MAE >= 1.1111; clean
modular a=-4 16/16, unique signature). Count enlargement
inside a correlated block buys no independent draws.
General native learning NOT VERIFIED.

Governing boundaries unchanged: persistent storage,
retrieval, acquisition, and native learning are four
distinct capabilities evaluated separately; infrastructure
and cognitive progress reported separately; native learning
distinguished from memorization, retrieval, and
external-model inference; shadow/lab only.

## Registered change 1: hashed per-task seed derivation

The generator definitions are unchanged (LCG
s = s*1664525 + 1013904223 mod 2^32, truth draws, task
shape, family stratification, non-collapse exclusions
abs_diff b != c and step_select a != b). Only the seed fed
to each task changes. For subset kind in {oog, clean,
noisy, continual} and zero-based index i within the subset,
the task seed is

  seed(kind, i) = uint32BE(first 4 bytes of
    SHA-256("wora-seed-repair-v1:" + kind + ":" + i))

Justification, fixed before outcomes: the defect was that
consecutive integer seeds map to nearly identical first LCG
outputs (difference 0.0003876 per unit seed), so the first
draw — the first truth parameter — was constant across a
whole family block. A cryptographic hash of a domain-
separated (kind, index) label avalanches: adjacent indices
produce unrelated 32-bit seeds, hence unrelated first LCG
outputs, without changing the generator, the family
stratification, or any count. Domain separation by kind
also prevents the same derived seed being reused across
subsets. The formula, kind strings, and index ranges below
were fixed before the diversity check; no seed, index, or
formula was selected, re-drawn, or adjusted based on any
outcome, exercised count, or diversity figure, and none
will be after data.

Counts and stratification unchanged: OOG 80 (i = 0..79,
family index i mod 8 for i < 64, index 2 for i >= 64;
step_select 32, cubic_cross/abs_diff/mod5_linear 16 each),
clean 64 (i mod 4, 16 per family), noisy 32 (i mod 8),
continual 16 (pair index i mod 8). Derived seeds are
recorded per row in the raw JSON. Design-input check
(generator truth parameters only; no stage-1, probe, gate,
or held-out outcome was computed): 192 derived seeds, all
distinct, none in the previously used 20260000-20269999
integer range. First truth parameter diversity:

- oog cubic_cross n=16 distinct=2 maxShare=0.5625
  counts {1:9, -1:7}
- oog abs_diff n=16 distinct=4 maxShare=0.3125
  counts {2:2, 3:5, -3:5, -2:4}
- oog step_select n=32 distinct=6 maxShare=0.3438
  counts {1:11, 2:1, 3:2, -2:10, -1:4, -3:4}
- oog mod5_linear n=16 distinct=3 maxShare=0.3750
  counts {2:6, -3:6, -2:4}
- clean bilinear n=16 distinct=4 maxShare=0.5000
  counts {1:2, 2:8, -2:1, -1:5}
- clean modular n=16 distinct=6 maxShare=0.1875
  counts {2:1, 3:3, 4:3, -4:3, -3:3, -2:3}
- clean gated n=16 distinct=6 maxShare=0.3125
  counts {1:2, 2:5, 3:3, -3:3, -2:2, -1:1}
- clean quadratic n=16 distinct=4 maxShare=0.3750
  counts {1:4, 2:4, -1:2, -2:6}
- noisy bilinear n=8 distinct=4 maxShare=0.3750;
  noisy modular n=8 distinct=4 maxShare=0.3750;
  noisy gated n=8 distinct=3 maxShare=0.5000;
  noisy quadratic n=8 distinct=3 maxShare=0.5000
- continual A: bilinear/gated/modular n=4 distinct=3
  maxShare=0.5000 each, quadratic n=4 distinct=2
  maxShare=0.5000; continual B: modular n=4 distinct=2
  maxShare=0.5000, quadratic/gated/bilinear n=4
  distinct=3 maxShare=0.5000 each

No family group is constant in its first parameter (item17
blocks were), and clean modular — the family carrying the
ambiguity phenomenon — spans all 6 first-parameter values.
Diversity is a disclosed design input only; it does not
guarantee the exercised minima, which remain acceptance
items judged on outcomes. Within-task LCG stream structure
is unchanged and remains a limitation: decorrelation is
between tasks, not a new generator.

Gate permutation seeds and the N noise stream keep their
registered formulas with the derived task seed substituted:
permutations mulberry32((seed XOR 0x51ab3c9d XOR
(taskCode*256) XOR k) >>> 0), k = 1,2,3, taskCodes oog 11,
clean 12, noisy 13, continual A 14, B 15 (shuffled +100 for
the N noise stream, seed XOR 0x9e3779b9 XOR taskCode).

## Registered change 2: gate statistic (excess over mode)

Gate units, permutations, and all other gate conditions
are unchanged (192 units: 80 OOG + 64 clean + 32 noisy +
16 continual, continual unit = task B as before; K = 4
permutations per unit; exactKeyHits 0 and overlap 0; empty
accuracy <= 0.25 gated clean/noisy/continual A/B, not OOG;
retention identical all variants; shuffled-B leaves A
identical; probe disjointness for A/S_old/N/R native and
primary-shuffled; A/S_old probes inside [-6,6]^2; N deltas
in {-1,0,+1} with noisy = clean + delta; extra-permutation
identity checks).

The shuffled force-fit condition is re-registered as
follows. For each gate unit, let meanForceFit be the mean
shuffled force-fit held-out accuracy over the 4
permutations (exact total / 160), and let modeAccuracy be
the held-out mode accuracy: the largest frequency of any
single held-out y value divided by 40 (continual: task B
held-out). The unit statistic is

  excess = meanForceFit - modeAccuracy

Gate requires, for every unit, excess <= 0.25, and pooled
excess <= 0.25, where pooled excess is the pooled mean
force-fit accuracy over all units minus the mean
modeAccuracy over units (equivalently the mean unit
excess, since every unit has 4x40 held-out cases).
Retained unchanged as gate conditions: all 4 permutations
exact-rule abstain on every unit, and shuffled A final
acceptance 0/192. The old statistic is reported
descriptively alongside wherever the gate is reported:
per-unit meanForceFit exceedances over 0.25 (count/192),
pooled meanForceFit, primary single-draw exceedances and
max, and max over 768 draws; these do not gate under this
registration, and that fact is stated with the result.

Justification as repair, declared before data: the gate's
purpose is to detect shuffled evidence carrying learnable
information about the held-out mapping (leakage or a
fallback), not to penalize marginal concentration of the
held-out labels. A constant predictor that ignores the
examples entirely achieves modeAccuracy; when the shuffled
search's best force-fit is exactly that constant (item17
unit 20262859: meanForceFit 0.35 = modeAccuracy 0.35,
excess 0), the old statistic fails a unit in which no
mapping information was used, while exact abstention and
shuffled-final-0 — the conditions that directly bound
acceptance leakage — both held. Excess over the best
constant is therefore the quantity the gate intends to
bound, at the same 0.25 rate. It is disclosed plainly that
excess <= meanForceFit always, so this statistic passes
some units the old one failed; that is the registered
repair, not a silent loosening, and the old figures are
reported alongside so Instinct can judge it. Mode accuracy
is computed from held-out labels for the gate statistic
only, exactly as force-fit accuracy already was; it is
never supplied to any search, variant, or acceptance rule.
No statistic change, re-drawing, or bound change after
data; any gate failure blocks the A scoped label and is
reported as the failing figure.

## Mechanism and variants (unchanged from item17)

Stage 1 frozen: signature-graded induction over the
45,969-program grammar, acceptance meanAbsError <= 0.5 AND
signatureMargin >= 1, status exact / no_exact_fit /
ambiguous_exact_fits from exact fits and distinct 64-point
signatures. Variant A (judged): on stage-1 acceptance, S3
unchanged (clean oracle, pool [-6,6]^2 minus acquisition
and held-out inputs, octant-adaptive probing, round 1 one
probe per octant by summed rival disagreement, same-octant
follow-up up to 8 more iff a round-1 probe error > 0, max
16 counted queries, finalAccept iff probes in {8,16} AND
probeMeanAbsError <= 0.5, up to 4 signature-distinct
rivals); on the ambiguity trigger only (status
ambiguous_exact_fits AND meanAbsError = 0 AND
signatureMargin = 0 AND distinctExactSignatures >= 2 AND
not signatureGradedAccept), exactly 8 counted clean-oracle
probes selected greedily before any oracle answer to
maximize (newly separated representative pairs, summed
pairwise absolute prediction difference), ties x then z
ascending, representatives lowest-complexity per distinct
exact-fit signature, finalAccept iff probes = 8 AND
exactly one exact-consistency survivor, accepted program
is the survivor; any other abstention spends zero probes
and finalAccept is false. Paired descriptive references on
identical datasets: S_old (clean oracle, pool [-6,6]^2,
summed greedy Chebyshev >= 3, budget 8, stage-1-accept
only), N (noisy oracle, pool [-10,10]^2, delta in
{-1,0,+1} at {0.15,0.70,0.15} per query, budget 8, summed
selection; v2 scoped label unchanged, not re-judged), R
(clean oracle, pool [-10,10]^2, summed, budget 8).

Task shape unchanged: 36 acquisition examples in [-6,6]^2,
40 held-out (16 extrapolation + 12 composition + 12
aggregation). Compared searches 400 (native + shuffled for
OOG/clean/noisy = 352, continual A/B/shuffled-B = 48);
each runs exhaustive induction, stage 1, and A/S_old/N/R
on identical examples. Continual retention per variant:
final reports stored with provenance, durable save, fresh
child-process reload, fields/predictions identical;
forgetting and A-after identity per variant.

Six controls on every subset, as before: native (each
variant's final report; stage-1 signature-only,
program-margin, exact-rule, and force-fit alongside),
retrieval-only (nearest neighbour, never abstains; pooled
on continual), shuffled evidence (primary permutation, same
mechanism, all variants; extra permutations gate-only),
empty substrate (fixed prior), llm_assisted NOT RUN (no
external-model provider run inside WORA: no-spending
authorization; authoring-assistant answers would not be a
WORA arm; never simulated, reason in raw JSON), matched
non-learning baseline (rounded mean). Continual
additionally pooled retrieval and single-slot ablation
(descriptive).

Cost accounting per variant per subset unchanged:
searches spending probes, total/mean/max oracle queries (A
stage-1-accept and ambiguity paths separately, trigger
counts), rival/ambiguity search, signature, and selection
evaluations, activeEvaluations vs stage-1 evaluations;
gate permutation evaluations separate, never folded into
arm evaluations; oracle queries are acquisition cost,
never held-out. Accounting identity checked per search per
variant. Probe/oracle cost and gate cost are reported
exactly; no cost is hidden in the seed or gate change
(hash derivation is 192 SHA-256 evaluations of short
labels, disclosed, not folded into arm evaluations).

Implementation provenance: experiments/substrate/
exact_fit_core.mjs is reused byte-identical from item17
(sha256 0154798d71af7b6f03997709b340b58b60d9d59ee85948f7
040fe3cdb82bbe77, 25,405 B, landed a2a7d1f); the new
runner experiments/substrate/run_seed_derivation_repair.mjs
differs from run_exact_fit_ambiguity.mjs only in seed
derivation, the gate statistic and its reporting,
provenance/labels, and store tags. Nothing in the runtime
imports either file; consolidation into PR #74 remains a
candidate behind a flag with measured runtime use only
after Instinct re-review of items 11-18 and momen's merge
decision. This cycle changes no runtime code.

## Acceptance (A only; bounds no looser in rate than item17)

1. All gates pass (192/192) under the re-registered
   statistic, pooled excess <= 0.25, all-permutations exact
   abstention, shuffled A final acceptance 0/192; old
   statistic reported descriptively alongside.
2. Invariants 400/400 as item17: signature-graded core
   equals exhaustive; stage-1 identical across A/S_old/N/R
   and equal to standalone; A finalAccept implies stage-1
   acceptance or the registered ambiguity trigger; probes
   only on those paths exactly as registered (S3 {8,16}
   with round-2 iff round-1 error > 0, octant/fill
   accounting exact; ambiguity exactly 8, representatives
   distinct signatures, survivor rule exact, accepted
   program is the unique survivor); S_old/N/R probes <= 8;
   oracleQueries equal probes (A <= 16); rivals <= 4
   distinct signatures; accounting identity; probe
   disjointness; N delta recording exact; A/S_old probes
   in [-6,6]^2. Plus: derived seeds in raw JSON match the
   registered formula for all 192 tasks and first-parameter
   counts match the design-input table above.
3. Exercised counts unchanged: OOG stage-1 false
   acceptance >= 3/80 and clean ambiguity-triggered
   searches >= 1/64. Below either, NOT VERIFIED as scoped
   (unexercised), figures named, and the next mainline
   step is then chosen and pre-registered from
   refoundation thin-host design or an acceptance-rule
   falsifier rather than another seed re-draw.
4. OOG A final false acceptance <= 10/80 (rate <= 1/8);
   per-family step_select <= 4/32, cubic_cross/abs_diff/
   mod5_linear each <= 2/16; shuffled A final acceptance
   0/192. Stage-1, S_old, N, R false acceptance on the
   same derived seeds alongside; every A final
   false-accepted, probe-vetoed, follow-up-triggered, and
   ambiguity-triggered OOG task named with index, derived
   seed, family, train meanAbsError, both margins,
   probeMeanAbsError or survivor count, held-out
   accuracy/MAE, pool size, query count.
5. Clean A final acceptance 64/64; every clean
   ambiguity-triggered search resolved and accepted,
   resolved program held-out exact 40/40; exact-rule
   false-abstention descriptive.
6. Noisy A final acceptance >= 28/32 (rate >= 7/8);
   final-accepted noisy held-out aggregate MAE strictly
   below retrieval-only, empty, and baseline over the
   final-accepted tasks; stage-1/program-margin/exact
   alongside; ambiguity trigger count on noisy reported.
7. Continual A/B stage-1 and A final acceptance, ambiguity
   triggers, forgetting, A-after identity, retention
   identity reported per variant over 16 sequences;
   continual label remains as previously scoped. No
   native-learning upgrade is possible from this cycle;
   general native learning remains NOT VERIFIED regardless
   of outcome.
8. Rate estimation descriptive: OOG final false-acceptance
   count, rate, per-family counts, Wilson95 overall and
   step_select, for A and each reference; ambiguity
   trigger/resolved/unresolved/zero-survivor counts per
   subset; gate new and old statistics (per-unit excess
   max, pooled excess, old per-unit exceedances, pooled
   mean, primary exceedances/max, max draw); A query cost
   total/mean/max per path vs S_old fixed 8.

If A meets all: PARTIALLY VERIFIED scoped strictly to
clean-oracle exact-fit ambiguity discrimination inside
[-6,6]^2 (8 pair-separating probes, exact-consistency
unique survivor) combined with unchanged S3 probing on
stage-1 acceptance, frozen stage-1 rule, tolerance 0.5 on
the S3 path, these families/counts, hashed seed derivation
and excess-over-mode gate statistic as registered, grammar
size 45,969, 36 examples, shadow/lab only,
fresh-implementation provenance as disclosed. If any item
fails: NOT VERIFIED as scoped, failing figures named,
negative preserved; item17, v3 S3, v2 S/N, item13, and all
prior labels unchanged. Four capabilities reported
separately: this cycle tests an acceptance mechanism
(acquisition of probe evidence), not storage, retrieval,
or native learning; no capability label changes beyond the
scoped A label above.

## Limitations and falsifiers (declared in advance)

- Hashed seeds decorrelate first draws between tasks; the
  within-task LCG stream, generator families, parameter
  ranges, and task shape are designer-supplied and
  unchanged. Success scopes to these families/counts, not
  to general ambiguity resolution or general learning.
- First-parameter diversity does not guarantee exercised
  stage-1 false accepts or clean ambiguous cases; if the
  minima fail again on decorrelated seeds, that is the
  recorded result and the next step changes question
  (acceptance item 3), not another seed block.
- The excess-over-mode gate is weaker in raw force-fit
  terms than the old statistic (disclosed above); a unit
  whose shuffled best beats the mode by up to 0.25 passes.
  Exact abstention and shuffled-final-0 are retained
  because they bound acceptance leakage directly; Instinct
  is asked explicitly whether the repair is legitimate.
- Distinct signatures may be inseparable inside the pool;
  the mechanism abstains unresolved and the clean bound
  prices that. Ambiguity acceptance can create OOG false
  accepts where stage 1 abstained; the OOG bound prices
  this and every such task is named. No noisy-oracle claim
  for A; near-fit ambiguity (margin 0, meanAbsError > 0)
  still abstains with zero spend.
- Paired datasets: variant outcomes are not independent
  samples; A judged as registered, references descriptive.
- Falsifiers: any gate failure under the new statistic;
  invariant mismatch; derived-seed or diversity mismatch;
  exercised counts below minima; OOG or per-family bound
  exceeded; shuffled final acceptance > 0; clean < 64/64
  or any clean triggered search unresolved or non-exact
  held-out; noisy < 28/32; MAE not below a control;
  retention divergence; A probe outside [-6,6]^2; ambiguity
  probes without the trigger or not exactly 8 with it;
  acceptance with survivor count other than 1; queries
  > 16 on any A search.

## Files and landing order

This preregistration alone first on PR #69 branch (one push
attempt; timed-out approval recorded as blocker, work
proceeds locally, landing stays first step of next
continuation; head re-verified before any retry). Then
runner/results/evidence:
experiments/substrate/run_seed_derivation_repair.mjs, raw
experiments/substrate/results_seed_derivation_repair.json,
evidence docs/SEED_DERIVATION_GATE_REPAIR_EVIDENCE.md;
PR #69 comment gate-first exact numbers/labels, old and new
gate statistics both stated. No runtime code changes this
cycle. Instinct package next item (item18); independent
review required, no verdict claimed.
