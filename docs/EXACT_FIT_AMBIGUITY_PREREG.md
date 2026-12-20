# Exact-fit ambiguity discrimination — pre-registration

Frozen before any ambiguity-mechanism code or fresh-seed data.
Verified first, 2026-12-20 early EET: PR #69
`research/sealed-substrate-kernel` head
0d3c83df234ffaad412f3c2dd2aceccacfc00bc3 (expected 0d3c83d,
unchanged), latest-per-name checks 13/14 success, api (22) in
progress, 0 latest failures (one earlier duplicate os (7) run
failed, its later run succeeded), combined status success;
PR #74 `integration/cognitive-loop-v1` head
108abd4124f7aa097714f71c50fbd3a4bd8defaf (expected 108abd4,
unchanged), checks 27/27 success, combined status success.
Final CI state on both heads is rechecked before any label is
reported; a red check is fixed only in its own branch with
tests/typecheck, never by merge, activation, deployment, or
production/config change. Planner shadow dormant, cognitive
loop default-off, integrity branches untouched, no spending,
no external publication.

Prior cycle (item16, PR #69 prereg 34380f3 alone, sha256
1875fe02, impl/results/evidence 0d3c83d, comment 7877412421):
gate 80/80 (per-unit mean over K = 4 permutations <= 0.25,
pooled 0.02453125, primary single-draw descriptive 0/80,
max over 320 draws 0.45), invariants 176/176. S3
octant-adaptive NOT VERIFIED as scoped: clean final 6/8
< 8/8, exact-rule false-abstention 2/8 — clean modular seeds
20262552/20262556 are `ambiguous_exact_fits` (exactFitCount
2, distinctExactSignatures 2, signatureMargin 0, train
meanAbsError 0), stage 1 abstains identically for every
variant, no variant spends a probe. OOG stage-1 false
acceptance 0/40, S3 final 0/40, but probing was unexercised
on OOG (follow-up triggered 0 times everywhere, S3 queries
424 = S_old). Noisy 15/16, continual 16/16+16/16, forgetting
0, shuffled 0/80. S_old/N/R OOG 0/40 descriptive. General
native learning NOT VERIFIED. No merge/activation/deployment;
measured runtime use remains gated on Instinct items 11-16
(now 17) and momen's merge decision.

Governing boundaries unchanged: persistent storage, retrieval,
acquisition, and native learning are four distinct capabilities
evaluated separately; infrastructure and cognitive progress
reported separately; native learning distinguished from
memorization, retrieval, and external-model inference;
shadow/lab only for the experiment.

## Why this step, and that in-square discrimination exists

The v3 failure is an acceptance-rule limitation, not a probing
failure: when several distinct-signature programs fit all 36
acquisition examples exactly, stage 1 abstains and the system
never asks the oracle the one question that separates them.
Design-input analysis of the recorded ambiguous cases,
disclosed (recorded datasets only, fresh independent
implementation of the registered definitions, see below):
clean 20262552 (truth modular [-4,-4,3,11,1]) exact-fit
representatives modular [-4,-4,3,11,1] and [-4,-4,4,11,0];
clean 20262556 (truth modular [-4,-2,0,13,-2])
representatives [-4,-2,-1,13,-1] and [-4,-2,0,13,-2] (stage-1
best is not the truth); scaled continual seed 20262083 task A
(truth modular [4,-2,2,9,-3]) representatives [4,-2,1,9,-2]
and [4,-2,2,9,-3] (best is not the truth). The structure is a
modular wrap pair: intercept c shifted by 1 and offset d by
-1, identical except where (a*x + b*z + c) mod m = m - 1,
where predictions differ by exactly m. Separating points
inside the probe pool ([-6,6]^2 minus acquisition and
held-out inputs) number 14/121, 13/126, and 17/126 pool
points respectively, prediction spread 11, 13, and 9. So
ambiguity probes inside the square can in principle
discriminate the recorded cases; a doomed-variant recording
is not the outcome here. In general, distinctness on the
64-point signature grid does not prove difference inside the
pool: two signatures could coincide on every pool point and
differ only outside it. The mechanism below therefore records
pair-separation coverage and abstains unresolved in that
case; it never accepts on inseparable signatures.

Count pricing from recorded rates, disclosed before data:
clean ambiguous-exact abstention was 2/44 clean searches
across the signature/scaled/active/falsifiers-v1/v2/v3
cycles, both modular, i.e. 2/11 clean modular searches.
OOG stage-1 false acceptance was 4/32 (scaled), 3/40
(active), 5/40 (falsifiers v1), at least 3/40 (v2, S final
3/16 step_select), 0/40 (v3); step_select carries nearly all
of it (12/56 known step_select searches excluding v2, rate
about 0.21, with v3 0/16 warning that the rate varies by
seed set). Counts below are enlarged so both phenomena are
actually exercised rather than hoped for: clean 64
(16 modular; expected ambiguous triggers about 2.9 at the
recorded modular rate, probability of at least one about
0.96) and OOG 80 with step_select 32 (expected stage-1
false accepts about 6.8 at rate 0.21). Exercised-count
conditions are registered as acceptance items below; a run
that again produces no stage-1 false accepts or no clean
ambiguous case is NOT VERIFIED as scoped (unexercised),
however clean its bounds look. No seed re-drawing, no
loosening after data.

Implementation provenance, disclosed: this cycle's mechanism
and runner are a fresh independent implementation of the
registered definitions (grammar, generators, stage 1,
S3/S_old/N/R probing, gate, controls), authored for this
cycle in `experiments/substrate/exact_fit_core.mjs` plus
`experiments/substrate/run_exact_fit_ambiguity.mjs`, lab-only,
nothing in the runtime imports it. Equivalence of the fresh
implementation was checked on recorded seeds before this
pre-registration (design input, not evidence): v3 OOG
stage-1 false acceptance 0/40, clean stage-1 acceptance 6/8
with ambiguous seeds exactly 20262552/20262556, noisy
stage-1 15/16, continual stage-1 A/B 16/16+16/16 — all
matching the recorded v3 evidence. Logical evaluation
counting follows the registered accounting (stage-1,
rival/exact-fit re-score, signature, probe-selection
evaluations) even where the implementation reuses scored
errors or precomputed prediction tables for speed; oracle
queries are counted per query as acquisition cost. The
ambiguity mechanism is a consolidation candidate for the
mainline track (PR #74) behind a flag with measured runtime
use only after Instinct re-review of items 11-17 and momen's
merge decision; this cycle changes no runtime code.

## The single registered change (variant A)

Variant A is judged. Stage 1 is frozen exactly as before:
`induceProgramSignatureGraded` semantics, acceptance
meanAbsError <= 0.5 AND signatureMargin >= 1, status exact /
no_exact_fit / ambiguous_exact_fits from exact fits and
distinct 64-point signatures. A has two paths:

- Stage-1 accept path: S3 unchanged — clean oracle, pool
  [-6,6]^2 minus acquisition and held-out inputs,
  octant-adaptive probing (round 1 one probe per octant
  (x >= 0, z >= 0, x >= z), highest summed rival disagreement
  in the octant; same-octant follow-up of up to 8 more
  counted probes iff a round-1 probe error > 0; max 16
  queries), finalAccept iff probes in {8,16} AND
  probeMeanAbsError <= 0.5, tolerance unchanged. Rivals up
  to 4 signature-distinct, as before.
- Ambiguity path, triggered only when stage 1 abstains
  solely as ambiguous exact fits: status
  `ambiguous_exact_fits` AND meanAbsError = 0 AND
  signatureMargin = 0 AND distinctExactSignatures >= 2 AND
  not signatureGradedAccept. Exact-fit programs are grouped
  by 64-point signature; each group's representative is its
  lowest-complexity program, ties by enumeration index.
  Probe pool is [-6,6]^2 minus acquisition and held-out
  inputs. Exactly 8 counted clean-oracle probes are spent,
  selected greedily before any oracle answer is seen: at each
  step choose the remaining pool point maximizing (number of
  representative pairs newly separated by this point, summed
  pairwise absolute prediction difference over all
  representative pairs), ties by x then z ascending.
  Survivors are representatives with absError 0 on all 8
  probes. finalAccept on this path iff trigger AND probes
  = 8 AND exactly one survivor; the accepted program is the
  survivor representative (recorded, including whether it
  differs from the stage-1 best). Zero survivors (truth not
  among the exact-fit signatures, e.g. an out-of-grammar
  truth with exact in-grammar fits) or more than one
  survivor (signatures inseparable at the selected probes)
  abstains with the reason recorded. No tolerance is applied
  on this path: the premise is exact fits under a clean
  oracle, so consistency is exact.
- Any other stage-1 abstention (no_exact_fit, or meanAbsError
  > 0.5, or signatureMargin 0 without exact fits): zero
  probes, finalAccept false, exactly as S3 today.

Justification of the frozen selection/acceptance rule, before
data: pair separation is the quantity the decision needs —
a survivor is identified only by probes where rivals predict
differently — so selection maximizes newly separated pairs
first and prediction spread second; budget 8 matches the
S_old/N/R probe budget, keeping acquisition cost comparable
across variants; exact consistency is the only acceptance
rule coherent with the exact-fit premise, and it makes the
out-of-grammar risk explicit and countable (an OOG truth
must coincide with one signature on 36 acquisition + 8 probe
points to be falsely accepted, the same coincidence the
existing exact rule already accepts for a unique exact fit).

## Variants (paired, same datasets, same frozen stage 1)

- A (judged): as above, clean oracle, pool [-6,6]^2, max 16
  queries on the stage-1-accept path, exactly 8 on the
  ambiguity path, 0 otherwise, all counted.
- S_old (descriptive paired reference, no threshold): v2 S
  exactly — clean oracle, poolBound 6, summed-score greedy
  Chebyshev >= 3, budget 8, stage-1-accept only.
- N (descriptive paired reference, no re-judging; v2 scoped
  label unchanged): noisy oracle, pool [-10,10]^2, delta in
  {-1,0,+1} at {0.15,0.70,0.15} per query, noise stream and
  taskCodes exactly as v2/v3, budget 8, summed selection.
- R (descriptive reference): clean oracle, pool [-10,10]^2,
  summed selection, budget 8.

## Data, seeds, counts (fresh, paired across variants)

Generators unchanged in definition: OOG/clean/continual and
noisy task shape as registered before (36 acquisition
examples in [-6,6]^2, 40 held-out: 16 extrapolation + 12
composition + 12 aggregation; non-collapse exclusions
abs_diff b != c, step_select a != b). Counts enlarged per
the pricing above: OOG 80 (64 family-stratified seedIndex
i mod 8 + 16 step_select seedIndex 2; step_select 32, other
families 16 each), clean in-grammar 64 (i mod 4; 16 per
family), noisy in-grammar 32 (i mod 8), continual 16 (pair
index i mod 8). Fresh seeds, none used before (checked: no
202627xx/202628xx/202629xx in staging): OOG
20262701-20262780, clean 20262801-20262864, noisy
20262881-20262912, continual 20262921-20262936.

Compared searches: native + shuffled for OOG/clean/noisy
(352) and continual A/B/shuffled-B (48) = 400 searches; each
runs exhaustive induction, signature-graded stage 1, and
variants A, S_old, N, R on identical examples. Continual
retention per variant: final reports stored with provenance,
durable save, fresh child-process reload, fields/predictions
identical; forgetting and A-after identity per variant.

Gate permutations exactly as v2/v3: per gate unit, primary
shuffle plus 3 extra permutations, mulberry32 seeded
(seed XOR 0x51ab3c9d XOR (taskCode * 256) XOR k) >>> 0,
k = 1,2,3, taskCodes oog 11, clean 12, noisy 13, continual
A 14, B 15 (shuffled +100 for N noise stream). Extra
permutations run stage-1 signature-graded search only; their
evaluations are gate cost, reported separately, never folded
into arm evaluations. Permutation identity checked per draw.

Six controls on every subset, as before: native (each
variant's final report is an arm of record; stage-1
signature-only, program-margin, exact-rule, and force-fit
outcomes reported alongside), retrieval-only (nearest
neighbour, never abstains; pooled on continual), shuffled
evidence (primary permutation, same mechanism, all variants;
extra permutations gate-only), empty substrate (fixed
prior), `llm_assisted` NOT RUN (no external-model provider
run inside WORA: no-spending authorization; authoring-
assistant answers would not be a WORA arm; never simulated,
reason in raw JSON), matched non-learning baseline (rounded
mean). Continual additionally pooled retrieval and
single-slot ablation (descriptive).

Cost accounting per variant per subset: searches spending
probes, total/mean/max oracle queries (A stage-1-accept path
and ambiguity path reported separately, trigger counts),
rivalSearchEvaluations, rivalSignatureEvaluations,
probeSelectionEvaluations, ambiguity search/signature/
selection evaluations, activeEvaluations vs stage-1
evaluations; gate permutation evaluations separate. Oracle
queries are acquisition cost, never held-out, never folded
into evaluations. Accounting identity checked per search per
variant: activeEvaluations = stage-1 + rivalSearch +
rivalSignature + probeSelection on the stage-1-accept path;
= stage-1 + ambiguitySearch + ambiguitySignature +
ambiguitySelection on the ambiguity path; = stage-1 on zero
spend.

## Gate (reported before arm results; statistic as v2/v3)

192 gate units (80 OOG + 64 clean + 32 noisy + 16 continual):
exactKeyHits 0 and overlap 0; all 4 permutations exact-rule
abstain; per-unit mean shuffled force-fit accuracy over the
4 permutations <= 0.25 (bound as-is); pooled mean over units
<= 0.25; empty accuracy <= 0.25 gated clean, noisy, and
continual A/B (not OOG); retention identical (all variants);
shuffled-B sequence leaves A identical (continual); probe
inputs disjoint from acquisition/held-out for A, S_old, N, R
on native and primary-shuffled searches; A and S_old probes
inside [-6,6]^2; N deltas in {-1,0,+1} with noisy = clean +
delta; extra-permutation identity checks pass. Primary
single-draw shuffled force-fit per unit, exceedance count
/192, and max over 768 draws reported descriptively; they do
not gate, by the v2 pre-registration carried unchanged, and
that fact is stated wherever the gate result is reported.
Any gate failure blocks the A scoped label and is reported
as the failing figure. No re-drawing, no loosening, no
statistic change after data.

## Acceptance (A only; bounds no looser in rate than v2/v3)

1. All gates pass (192/192), pooled mean <= 0.25.
2. Invariants 400/400: signature-graded core equals
   exhaustive; stage-1 identical across A/S_old/N/R and equal
   to standalone; A finalAccept implies stage-1 acceptance
   (S3 path) or the registered ambiguity trigger (ambiguity
   path); probes spent only on those two paths, exactly as
   registered (S3 path {8,16} with round-2 iff round-1 error
   > 0, octant/fill accounting exact; ambiguity path exactly
   8 probes, representatives distinct signatures, survivor
   count and acceptance rule exact, accepted program is the
   unique survivor); S_old/N/R probes <= 8; oracleQueries
   equal probes (A <= 16); rivals <= 4, signatures distinct;
   accounting identity; probe disjointness; N delta
   recording exact; A/S_old probes in [-6,6]^2.
3. Exercised counts: OOG stage-1 false acceptance >= 3/80
   (S3 discrimination actually exercised) and clean
   ambiguity-triggered searches >= 1/64 (ambiguity path
   actually exercised on clean data). Below either, NOT
   VERIFIED as scoped (unexercised), figures named.
4. OOG A final false acceptance <= 10/80 (rate <= 1/8);
   per-family step_select <= 4/32, cubic_cross/abs_diff/
   mod5_linear each <= 2/16; shuffled A final acceptance
   0/192. Stage-1, S_old, N, and R false acceptance on the
   same seeds alongside; every A final false-accepted,
   probe-vetoed, follow-up-triggered, and
   ambiguity-triggered OOG seed named with family, train
   meanAbsError, both margins, probeMeanAbsError or survivor
   count, held-out accuracy/MAE, pool size, query count.
5. Clean A final acceptance 64/64 (rate as v3 8/8); every
   clean ambiguity-triggered search resolved and accepted,
   resolved program held-out exact 40/40; exact-rule
   false-abstention reported descriptively (it equals the
   trigger count by construction and is not a bound this
   cycle).
6. Noisy A final acceptance >= 28/32 (rate >= 7/8);
   final-accepted noisy held-out aggregate MAE strictly
   below retrieval-only, empty, and baseline over the
   final-accepted seeds; stage-1/program-margin/exact
   alongside; ambiguity trigger count on noisy reported.
7. Continual A/B stage-1 and A final acceptance, ambiguity
   triggers, forgetting, A-after identity, retention identity
   reported per variant over 16 sequences; continual label
   remains as previously scoped. No native-learning upgrade
   is possible from this cycle; general native learning
   remains NOT VERIFIED regardless of outcome.
8. Rate estimation descriptive: OOG final false-acceptance
   count, rate, per-family counts, Wilson95 overall and
   step_select, for A and each reference; ambiguity trigger /
   resolved / unresolved / zero-survivor counts per subset;
   gate primary-draw exceedance count and pooled/mean/max
   shuffled force-fit; A query cost total/mean/max per path
   vs S_old fixed 8.

If A meets all: PARTIALLY VERIFIED scoped strictly to
clean-oracle exact-fit ambiguity discrimination inside
[-6,6]^2 (8 pair-separating probes, exact-consistency unique
survivor) combined with unchanged S3 probing on stage-1
acceptance, frozen stage-1 rule, tolerance 0.5 on the S3
path, these families/seeds/counts, grammar size 45,969, 36
examples, shadow/lab only, gate statistic as registered,
fresh-implementation provenance as disclosed. If any item
fails: NOT VERIFIED as scoped, failing figures named,
negative preserved; v3 S3, v2 S/N, item13, and all prior
labels unchanged.

## Limitations and falsifiers (declared in advance)

- The rule was chosen using recorded ambiguous cases
  (design-input analysis above). Fresh seeds test it, but
  budget 8, pair-separation selection, and exact consistency
  are designer-chosen and may be fitted to the modular wrap
  geometry; success scopes to these families, not to general
  ambiguity resolution.
- Distinct signatures may be inseparable inside the pool in
  principle (coincide on every pool point, differ outside);
  the mechanism then abstains unresolved and the clean bound
  prices that. Pair-separation coverage is reported per
  triggered search so inseparability is visible, not hidden.
- Ambiguity acceptance can create out-of-grammar false
  accepts where stage 1 abstained: an OOG truth with exact
  in-grammar fits that coincides with one signature on the
  8 probes. The OOG bound prices this; every such seed is
  named. With a noisy oracle exact consistency would reject
  the truth signature; A makes no noisy-oracle claim (N
  remains the noisy reference with the old selection).
- Trigger is exact fits only. Near-fit ambiguity
  (signatureMargin 0 with meanAbsError > 0) still abstains
  with zero spend; noisy-data ambiguity is not addressed.
- Representatives are best-per-signature in-grammar programs,
  not truth or OOG hypotheses; greedy pair separation is not
  optimal set cover.
- Paired datasets: variant outcomes are not independent
  samples; A judged as registered, references descriptive.
- Fresh-implementation provenance: results are produced by
  the disclosed independent implementation, equivalence-
  checked on recorded aggregates, not by executing the
  landed runtime mechanism; consolidation into the runtime
  requires its own equivalence tests and Instinct review.
- Falsifiers: any gate failure; invariant mismatch;
  exercised counts below the registered minima; OOG or
  per-family bound exceeded; shuffled final acceptance > 0;
  clean < 64/64 or any clean triggered search unresolved or
  resolved to a non-exact held-out program; noisy < 28/32;
  MAE not below a control; retention divergence; A probe
  outside [-6,6]^2; ambiguity probes spent without the
  trigger or not exactly 8 with it; acceptance with survivor
  count other than 1; queries > 16 on any A search.

## Files and landing order

This preregistration alone first on PR #69 branch (one push
attempt; timed-out approval recorded as blocker, work
proceeds locally, landing stays first step of next
continuation; head re-verified before any retry). Then
mechanism/runner/results/evidence:
`experiments/substrate/exact_fit_core.mjs`,
`experiments/substrate/run_exact_fit_ambiguity.mjs`, raw
`experiments/substrate/results_exact_fit_ambiguity.json`,
evidence `docs/EXACT_FIT_AMBIGUITY_EVIDENCE.md`; PR #69
comment gate-first exact numbers/labels. No runtime code
changes this cycle. Instinct package next item (item17);
independent review required, no verdict claimed.
