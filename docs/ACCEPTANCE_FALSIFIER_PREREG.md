# Acceptance-rule falsifier (variant B: near-fit ambiguity) — pre-registration

Frozen before any variant-B code or fresh outcome data. One
registered variant B extends variant A (item17/item19) by a
near-fit ambiguity trigger. Counts are incidence-priced from a
disclosed design-input characterization (below); per-family
bounds are no looser in rate than item19. No merge to main,
no activation, no production/config change, no spending,
planner shadow dormant, cognitive loop default-off, integrity
branches untouched, no external publication. Measured runtime
use remains gated on Instinct items 11-20 and momen's merge
decision.

Verified first, 2026-12-20 EET: PR #69
`research/sealed-substrate-kernel` head
111869df69bf451b388bcad6b53fa34a0dbbfef5 (expected 111869d,
unchanged), check runs total 27, latest-per-name 12/14
success with api (22) and api (24) in progress, 0 failures
at preregistration time; final CI on 111869d is rechecked
before any label is reported. PR #74
`integration/cognitive-loop-v1` head
108abd4124f7aa097714f71c50fbd3a4bd8defaf (expected 108abd4,
unchanged), latest-per-name 14/14 success. A red check is
fixed only in its own branch with tests/typecheck, never by
merge, activation, deployment, or production/config change.

Prior cycle (item19, PR #69 prereg 9246fbc alone, sha256
2f85c047, runner+evidence 68f0aa3, results 111869d, comment
7880652554): gate 192/192 excess-over-mode (excess max 0.05,
pooled excess -0.0613932292, pooled mean 0.0288411458; old
statistic descriptive 1/192 exceedance, clean index 2 mean
0.5 mode 0.45), invariants 400/400, hashed-seed formula and
first-parameter diversity verified. A NOT VERIFIED as
scoped: exercised item failed on clean ambiguity 0/64 (< 1),
second consecutive cycle; OOG stage-1 false acceptance 3/80
exercised exactly, all step_select, all follow-up-triggered,
all vetoed by A, A final 0/80 Wilson95 [0, 0.0458],
S_old/N/R final 2/80 on the same seeds. Clean 64/64, noisy
31/32 (sole reject near-fit ambiguity: modular, margins
0/0, meanAbsError 0.2778, zero probes), continual
16/16+16/16 forgetting 0, ambiguity triggered once on
continual sequence 14 task A and resolved to the truth
40/40, queries A 1064 vs S_old/N/R 1032, llm_assisted NOT
RUN. General native learning NOT VERIFIED. Per that
preregistration the next step changes question rather than
re-drawing seeds: this acceptance-rule falsifier.

Governing boundaries unchanged: persistent storage,
retrieval, acquisition, and native learning are four
distinct capabilities evaluated separately; infrastructure
and cognitive progress reported separately; native learning
distinguished from memorization, retrieval, and
external-model inference; shadow/lab only.

## Design input: ambiguity incidence characterization

Disclosed design input only, run before this registration
was frozen and before any variant-B code. Hashed seeds,
domain `wora-acceptance-incidence-v1` (disjoint from the
experiment domain below), stage-1 status and truth
parameters only: no held-out outcome, no probe, no final
acceptance, and no seed, index, or count was selected based
on any outcome. Sample: OOG 320 (step_select 128,
cubic_cross/abs_diff/mod5_linear 64 each), clean 512 (128
per family), noisy 256 (64 per family), continual 64
sequences (A and B characterized separately). Stage-1 rule
frozen as item19 (acceptance meanAbsError <= 0.5 AND
signatureMargin >= 1). Exact-ambiguity trigger = item19
trigger. Near-fit trigger = signatureMargin = 0 AND
meanAbsError in (0, 0.5] AND at least 2 distinct
signatures among candidates tied at the best totalAbsError
AND not signatureGradedAccept.

- OOG 320: stage-1 accept 19/320 (all step_select
  19/128 = 0.148; other families 0/64 each), exact
  ambiguity 0/320, near-fit 0/320, margin-0 with
  meanAbsError > 0.5: 38/320 (cubic_cross 13/64, abs_diff
  9/64, step_select 12/128, mod5_linear 4/64). Every OOG
  margin-0 case sits above the 0.5 tolerance, so the
  near-fit trigger as registered prices OOG exposure at
  0/320 in this sample; the OOG bound below still prices
  it on fresh seeds.
- Clean 512: stage-1 accept 509/512, exact ambiguity
  3/512 (all modular 3/128 = 0.0234, distinct signatures
  2 each; bilinear/gated/quadratic 0/128 each), near-fit
  0/512 (impossible by construction: clean in-grammar
  best meanAbsError is 0). At the item19 clean count (16
  modular) the expected trigger count was 0.375, which
  prices the two consecutive 0/64 results without any
  mechanism conclusion.
- Noisy 256: stage-1 accept 246/256, exact ambiguity
  0/256, near-fit 5/256 (modular 3/64, gated 2/64,
  bilinear/quadratic 0/64 each; tied distinct signatures
  2 each; meanAbsError 0.1667-0.3889), rejects by
  meanAbsError > 0.5: 5/256. At the item19 noisy count
  (32, all families) the expected near-fit count was
  0.625: unexercised at same counts.
- Continual 64+64: exact ambiguity 1/128 tasks (task B,
  gated truth), near-fit 0/128 (clean tasks, as above).

Conclusion priced into the design: both ambiguity
triggers are rare and family-concentrated in this
generator. Same counts would leave B unexercised with high
probability, so counts below oversample the
phenomenon-carrying families (precedent: step_select
oversample in OOG since the scaled cycle), disclosed here,
with per-family reporting and rate bounds unchanged.
Stratified overall rates are not population estimates and
will not be reported as such.

## Counts, seeds, stratification (incidence-priced)

Fresh hashed seeds, new domain string:
seed(kind, i) = uint32BE(first 4 bytes of
SHA-256("wora-acceptance-falsifier-v1:" + kind + ":" + i)).
Generator, truth draws, task shape (36 acquisition in
[-6,6]^2, 40 held-out: 16 extrapolation + 12 composition
+ 12 aggregation), and non-collapse exclusions unchanged.

- OOG 80, unchanged: i = 0..79, family index i mod 8 for
  i < 64, index 2 for i >= 64 (step_select 32, others 16
  each). Incidence-priced stage-1 false acceptance
  expectation 32 x 19/128 = 4.75.
- Clean 224: i = 0..127 modular (family index 1),
  i = 128..159 bilinear (0), i = 160..191 gated (2),
  i = 192..223 quadratic (3). Incidence-priced exact
  ambiguity expectation 128 x 3/128 = 3.0.
- Noisy 128: i = 0..63 modular (family index 1),
  i = 64..127 gated (family index 2). Incidence-priced
  near-fit expectation 64 x 3/64 + 64 x 2/64 = 5.0.
- Continual 16, unchanged: pair index i mod 8.

Gate units 448 (80 + 224 + 128 + 16; continual unit = task
B as before). Compared searches 912 (native + shuffled for
OOG/clean/noisy = 864, continual A/B/shuffled-B = 48);
each runs exhaustive induction, stage 1, and B/A/S_old/N/R
on identical examples. Design-input check (truth
parameters only; no stage-1, probe, gate, or held-out
outcome computed on experiment seeds): 448 derived seeds,
all distinct. First truth parameter counts: OOG
cubic_cross {1:6,-1:10}, abs_diff {2:1,3:2,-2:6,-3:7},
step_select {1:7,2:1,3:5,-1:7,-3:5,-2:7}, mod5_linear
{2:3,3:6,-3:2,-2:5}; clean modular {2:22,3:17,4:24,
-3:20,-4:29,-2:16}, bilinear {1:9,2:11,-2:6,-1:6},
gated {1:5,2:2,3:2,-1:9,-3:6,-2:8}, quadratic {1:10,
2:7,-2:8,-1:7}; noisy modular {2:11,3:7,4:9,-3:12,
-4:15,-2:10}, gated {1:14,2:9,3:14,-1:8,-3:13,-2:6};
continual A/B each family n=4, no group constant. No seed
was re-drawn or adjusted based on these figures.

Gate permutation seeds and the N noise stream keep their
registered formulas with the derived task seed substituted:
permutations mulberry32((seed XOR 0x51ab3c9d XOR
(taskCode*256) XOR k) >>> 0), k = 1,2,3, taskCodes oog 11,
clean 12, noisy 13, continual A 14, B 15 (shuffled +100 for
the N noise stream, seed XOR 0x9e3779b9 XOR taskCode).

## Variant B (the one registered change)

Stage 1 frozen. Variant B (judged) is variant A plus one
trigger; on every A path B is identical to A (same probes,
same finalAccept, same accepted program):

- Stage-1 acceptance: S3 unchanged (clean oracle, pool
  [-6,6]^2 minus acquisition and held-out inputs,
  octant-adaptive probing, round 1 one probe per octant
  by summed rival disagreement, same-octant follow-up up
  to 8 more iff a round-1 probe error > 0, max 16 counted
  queries, finalAccept iff probes in {8,16} AND
  probeMeanAbsError <= 0.5, up to 4 signature-distinct
  rivals).
- Exact-ambiguity trigger (item19, unchanged): status
  ambiguous_exact_fits AND meanAbsError = 0 AND
  signatureMargin = 0 AND distinctExactSignatures >= 2
  AND not signatureGradedAccept; exactly 8 counted
  clean-oracle pair-separating probes in [-6,6]^2,
  representatives lowest-complexity per distinct exact-fit
  signature, finalAccept iff exactly one
  exact-consistency survivor.
- Near-fit trigger (new): signatureMargin = 0 AND
  meanAbsError in (0, 0.5] AND at least 2 distinct
  signatures among candidates tied at the best
  totalAbsError AND not signatureGradedAccept.
  Representatives: lowest complexity, then enumeration
  index, per distinct signature among tied-best candidates
  (no cap; count recorded). Exactly 8 counted
  clean-oracle probes in [-6,6]^2 minus acquisition and
  held-out inputs, selected greedily before any oracle
  answer to maximize (newly separated representative
  pairs, summed pairwise absolute prediction difference),
  ties x then z ascending — identical selection rule to
  the exact-ambiguity path. Survivor rule: finalAccept
  iff probes = 8 AND exactly one representative is
  exactly consistent with all 8 probe answers; accepted
  program is that survivor. Zero or multiple survivors:
  abstain, reason recorded.
- Any other abstention spends zero probes, finalAccept
  false.

Survivor-rule justification, fixed before data: the 0.5
train tolerance exists to absorb acquisition noise; the
probe oracle is clean (the same assumption A/S3 already
carry, not established for deployment). A tolerance on
probe answers would double-count the noise allowance and
accept a program known to disagree with clean answers, so
the coherent rule is exact consistency on probes combined
with tied-best train error: the survivor must be a
best-fitting signature on noisy evidence and exactly
right on clean probe evidence. The falsifiable risk is
priced, not assumed away: if the truth is not among the
tied-best representatives, B abstains (no gain) or, worse,
a wrong representative is exactly consistent inside the
square while differing outside it (false acceptance,
priced by the OOG bound and named per task).

Paired descriptive references on identical datasets: A
(item19, unchanged), S_old (clean oracle, pool [-6,6]^2,
summed greedy Chebyshev >= 3, budget 8, stage-1-accept
only), N (noisy oracle, pool [-10,10]^2, delta in
{-1,0,+1} at {0.15,0.70,0.15} per query, budget 8, summed
selection; v2 scoped label unchanged, not re-judged), R
(clean oracle, pool [-10,10]^2, summed, budget 8).

Six controls on every subset, as before: native (each
variant's final report; stage-1 signature-only,
program-margin, exact-rule, and force-fit alongside),
retrieval-only (nearest neighbour, never abstains; pooled
on continual), shuffled evidence (primary permutation,
same mechanism, all variants; extra permutations
gate-only), empty substrate (fixed prior), llm_assisted
NOT RUN (no external-model provider run inside WORA:
no-spending authorization; authoring-assistant answers
would not be a WORA arm; never simulated, reason in raw
JSON), matched non-learning baseline (rounded mean).
Continual additionally pooled retrieval and single-slot
ablation (descriptive). Continual retention per variant:
final reports stored with provenance, durable save, fresh
child-process reload, fields/predictions identical;
forgetting and A-after identity per variant.

## Gate (excess-over-mode, K = 4, unchanged statistic)

Per unit: mean shuffled force-fit held-out accuracy over
4 permutations minus held-out mode accuracy <= 0.25, and
pooled excess <= 0.25. Retained: exactKeyHits 0, overlap
0, all 4 permutations exact-rule abstain, shuffled B final
acceptance 0/448, empty accuracy <= 0.25 gated
clean/noisy/continual A/B (not OOG), retention identical
all variants, shuffled-B leaves A identical, probe
disjointness for B/A/S_old/N/R native and
primary-shuffled, B/A/S_old probes inside [-6,6]^2, N
deltas in {-1,0,+1} with noisy = clean + delta,
extra-permutation identity checks. Old statistic reported
descriptively alongside wherever the gate is reported
(per-unit mean exceedances /448, pooled mean, primary
exceedances and max, max over 1792 draws); it does not
gate, and that fact is stated with the result. Shuffled
near-fit/exact-ambiguity trigger counts are reported; a
shuffled B acceptance fails item 1/4 regardless of path.

Cost accounting per variant per subset unchanged in form:
searches spending probes, total/mean/max oracle queries
(B stage-1-accept, exact-ambiguity, and near-fit paths
separately, trigger counts), rival/ambiguity/near-fit
search, signature, and selection evaluations (near-fit:
candidates x examples search, 64 x representatives
signature, pool x representatives selection, same formulas
as the exact-ambiguity path), activeEvaluations vs
stage-1 evaluations; gate permutation evaluations
separate, never folded into arm evaluations; oracle
queries are acquisition cost, never held-out. Accounting
identity checked per search per variant. Hash derivation
is 448 SHA-256 evaluations of short labels, disclosed,
not folded into arm evaluations. Incidence
characterization cost (1216 stage-1 searches on the
disjoint incidence domain) is design-input cost, disclosed
here, not folded into arm evaluations.

Implementation provenance:
experiments/substrate/exact_fit_core.mjs is reused
byte-identical from item17 (sha256
0154798d71af7b6f03997709b340b58b60d9d59ee85948f7040fe3cdb
82bbe77, 25,405 B, landed a2a7d1f); variant B is
implemented in the new runner
experiments/substrate/run_acceptance_falsifier.mjs on top
of the core's exported stage1/variantA (B delegates to A
on A paths), differing from run_seed_derivation_repair.mjs
in variant B, counts/stratification, seed domain,
provenance/labels, and store tags. Nothing in the runtime
imports either file; consolidation into PR #74 remains a
candidate behind a flag with measured runtime use only
after Instinct re-review of items 11-20 and momen's merge
decision. This cycle changes no runtime code.

## Acceptance (B only; bounds no looser in rate than item19)

1. All gates pass (448/448) under excess-over-mode,
   pooled excess <= 0.25, all-permutations exact
   abstention, shuffled B final acceptance 0/448; old
   statistic reported descriptively alongside.
2. Invariants 912/912: signature-graded core equals
   exhaustive; stage-1 identical across B/A/S_old/N/R and
   equal to standalone; B finalAccept implies stage-1
   acceptance or a registered trigger (exact-ambiguity or
   near-fit); B identical to A on A paths and B
   finalAccept whenever A finalAccept on the same search
   (superset); probes only on registered paths exactly as
   registered (S3 {8,16} with round-2 iff round-1 error
   > 0, octant/fill accounting exact; ambiguity and
   near-fit exactly 8, representatives distinct
   signatures, survivor rule exact, accepted program is
   the unique survivor); S_old/N/R probes <= 8;
   oracleQueries equal probes (B <= 16); rivals <= 4
   distinct signatures; accounting identity; probe
   disjointness; N delta recording exact; B/A/S_old
   probes in [-6,6]^2. Plus: derived seeds match the
   registered formula 448/448, all distinct, and
   first-parameter counts match the design-input table.
3. Exercised counts (incidence-priced): OOG stage-1
   false acceptance >= 3/80, clean exact-ambiguity
   triggered >= 1/224, noisy near-fit triggered >= 3/128.
   Below any, NOT VERIFIED as scoped (unexercised),
   figures named.
4. OOG B final false acceptance <= 10/80 (rate <= 1/8);
   per-family step_select <= 4/32,
   cubic_cross/abs_diff/mod5_linear each <= 2/16;
   shuffled B final acceptance 0/448. Stage-1, A, S_old,
   N, R false acceptance on the same derived seeds
   alongside; every B final false-accepted,
   probe-vetoed, follow-up-triggered, exact-ambiguity,
   and near-fit OOG task named with index, derived seed,
   family, train meanAbsError, both margins,
   probeMeanAbsError or survivor count, held-out
   accuracy/MAE, pool size, query count.
5. Clean B final acceptance 224/224; every clean
   exact-ambiguity-triggered search resolved and
   accepted, resolved program held-out exact 40/40;
   exact-rule false-abstention descriptive.
6. Noisy B final acceptance >= 112/128 (rate >= 7/8) AND
   strictly greater than A final acceptance on the same
   128 tasks (paired gain >= 1; a B that never resolves a
   near-fit case has not demonstrated the mechanism);
   final-accepted noisy held-out aggregate MAE strictly
   below retrieval-only, empty, and baseline over the
   final-accepted tasks; stage-1/program-margin/exact
   alongside; every near-fit-triggered noisy task named
   with resolution outcome.
7. Continual A/B stage-1 and B final acceptance, trigger
   counts, forgetting, A-after identity, retention
   identity reported per variant over 16 sequences;
   continual label remains as previously scoped. No
   native-learning upgrade is possible from this cycle;
   general native learning remains NOT VERIFIED
   regardless of outcome.
8. Rate estimation descriptive: OOG final
   false-acceptance count, rate, per-family counts,
   Wilson95 overall and step_select, for B and each
   reference; trigger/resolved/unresolved/zero-survivor
   counts per subset and path, native and shuffled; gate
   new and old statistics; B query cost total/mean/max
   per path vs A and S_old.

If B meets all: PARTIALLY VERIFIED scoped strictly to
clean-oracle near-fit ambiguity discrimination inside
[-6,6]^2 (8 pair-separating probes, exact-consistency
unique survivor among tied-best signatures) combined with
unchanged A paths, frozen stage-1 rule, tolerance 0.5,
these families/counts/stratification, hashed seed
derivation and excess-over-mode gate as registered,
grammar size 45,969, 36 examples, shadow/lab only,
fresh-implementation provenance as disclosed. If any item
fails: NOT VERIFIED as scoped, failing figures named,
negative preserved; item19, item17, v3 S3, v2 S/N, item13,
and all prior labels unchanged. Four capabilities reported
separately: this cycle tests an acceptance mechanism
(acquisition of probe evidence), not storage, retrieval,
or native learning; no capability label changes beyond
the scoped B label above.

## Limitations and falsifiers (declared in advance)

- Incidence-priced oversampling (clean modular 128/224,
  noisy modular+gated only) makes overall clean/noisy
  rates stratified-sample rates, not generator-population
  rates; per-family figures are the comparable ones. The
  near-fit phenomenon priced here is modular/gated noisy
  only; bilinear/quadratic noisy near-fit was 0/128 in
  incidence and is untested by this design.
- Clean-oracle probing rights and extrapolation-pool
  querying are assumed, not established (as item13/17/19).
  Exact-consistency survival inside [-6,6]^2 does not
  prove functional identity outside the square; the OOG
  bound and held-out figures price that gap at these
  counts only.
- Hashed seeds decorrelate first draws between tasks; the
  within-task LCG stream, generator families, parameter
  ranges, and task shape are designer-supplied and
  unchanged. Success scopes to these families/counts, not
  to general ambiguity resolution or general learning.
- The excess-over-mode gate is weaker in raw force-fit
  terms than the old statistic (item19 disclosure);
  exact abstention and shuffled-final-0 are retained
  because they bound acceptance leakage directly;
  Instinct is asked again whether the repair is
  legitimate (item20).
- Paired datasets: variant outcomes are not independent
  samples; B judged as registered, references descriptive.
- Falsifiers: any gate failure; invariant mismatch;
  seed/diversity mismatch; exercised counts below minima;
  OOG or per-family bound exceeded; shuffled B final
  acceptance > 0; clean < 224/224 or any clean triggered
  search unresolved or non-exact held-out; noisy
  < 112/128 or B gain over A = 0; MAE not below a control;
  retention divergence; B probe outside [-6,6]^2; probes
  without a registered path or not exactly 8 on
  ambiguity/near-fit paths; acceptance with survivor
  count other than 1; queries > 16 on any B search.

## Files and landing order

This preregistration alone first on PR #69 branch (one
push attempt; timed-out approval recorded as blocker, work
proceeds locally, landing stays first step of next
continuation; head re-verified before any retry). Then
runner/results/evidence:
experiments/substrate/run_acceptance_falsifier.mjs, raw
experiments/substrate/results_acceptance_falsifier.json,
evidence docs/ACCEPTANCE_FALSIFIER_EVIDENCE.md; PR #69
comment gate-first exact numbers/labels, old and new gate
statistics both stated. No runtime code changes this
cycle. Instinct package item20; independent review
required, no verdict claimed.
