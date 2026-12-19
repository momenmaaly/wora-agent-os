# Square-pool discrimination repair v3 — pre-registration

Frozen before any v3 mechanism code or experiment data.
Verified first, 2026-12-20 early EET: PR #69
`research/sealed-substrate-kernel` head
2d323ad49cfbe030647872fdf81088757f0918dd (expected 2d323ad,
unchanged), latest-per-name checks 13/14 success, api (24) in
progress, 0 failures, combined status success; PR #74
`integration/cognitive-loop-v1` head
108abd4124f7aa097714f71c50fbd3a4bd8defaf (expected 108abd4,
unchanged), latest-per-name checks 14/14 success, combined
status success. Final CI state on both heads is rechecked
before any label is reported; a red check is fixed only in its
own branch with tests/typecheck, never by merge, activation,
deployment, or production/config change. Planner shadow
dormant, integrity branches untouched, no spending, no
external publication.

Prior cycle (item15, PR #69 prereg ae93a14 alone, sha256
4f8909ee, impl/results/evidence 2d323ad, comment 7876161143;
PR #74 refoundation doc 108abd4, comment 7876171127, cognitive
loop default-off): gate 80/80 (per-unit mean over K = 4
permutations <= 0.25, pooled 0.025625, primary single-draw
descriptive 0/80), invariants 176/176. N noisy-oracle
PARTIALLY VERIFIED scoped: OOG 0/40, clean 8/8, noisy 15/16,
shuffled 0/80, continual 15/16+16/16, 472 oracle queries.
S square-pool NOT VERIFIED: step_select final false
acceptance 3/16 > 2/16 bound (seeds 20262307/39/40, square
probeMeanAbsError 0, 8/8 probes exact; paired R pool
[-10,10]^2 vetoes the same three at 1.25/1.25/1.75), OOG
3/40, clean 8/8, noisy 16/16, continual 16/16+16/16.
R reference OOG 0/40, clean 8/8, noisy 16/16. General native
learning NOT VERIFIED. No merge/activation/deployment;
measured runtime use remains gated on Instinct items 11-15
(now 16) and momen's merge decision.

Governing boundaries unchanged: persistent storage, retrieval,
acquisition, and native learning are four distinct capabilities
evaluated separately; infrastructure and cognitive progress
reported separately; native learning distinguished from
memorization, retrieval, and external-model inference;
shadow/lab only for the experiment.

## Why S failed, and that in-square discrimination exists

The three v2 S false accepts are step_select truths whose
stage-1 accepted program is gated with the truth parameters
(e.g. seed 20262307 truth step_select [3,2,-2,2], accepted
gated [3,2,-2,2]). The accepted program is not functionally
the truth inside the acquisition square: at (-5,-6) truth is
-1 and accepted predicts 2 (abs error 3); at (5,6) truth is 4
and accepted predicts 7 (abs error 3). So discriminating
points exist inside [-6,6]^2; S failed by probe selection,
not by pool geometry, and a doomed-variant recording is not
the outcome here.

Rival-disagreement structure on the three seeds: the up-to-4
signature-distinct rivals are parameter perturbations of the
accepted gated program (intercept shifts, whose disagreement
is a constant 1 everywhere, and one coefficient variant).
Summed disagreement therefore concentrates on pool edges
(z = 6 row, x = -6 column, x = 6 column), and Chebyshev >= 3
greedy diversity in coordinates does not ensure region
coverage: on seed 20262307 the 8 S probes occupy only the
x<0,z<0,x<z, x<0,z>=0 and x>=0,z>=0,x<z octants; the
x<0,z<0,x>=z octant containing (-5,-6) is never sampled. On
20262340 all 8 probes lie on the z = 6 or x = 6 edges. The
discrepancy wedges (same-sign diagonal regions) are exactly
the regions summed-score edge concentration misses.

Design-input simulation, disclosed: before this
pre-registration, candidate in-square selection rules were
simulated on already-recorded datasets only (script kept in
the goal workspace, not landed as evidence): the 15
stage-1-accepted OOG searches across the scaled
(20262001-32), active-discrimination (20262101-40),
falsifiers v1 (20262201-40) and v2 (20262301-40) seed sets,
all step_select. Final-accept counts among those 15: v2 S
rule (summed score, budget 8) 7/15; capped-score (cap 2)
8/15; octant coverage budget 8 (below) 4/15; octant +
neighbourhood follow-up 3/15; octant + same-octant follow-up
(below) 2/15. On v2 datasets only, larger budget with the
old rule (summed, 16), max-disagreement (8), per-rival
round-robin (8 and 16), and octant 16 (2 per octant) each
still final-accepted 3/3 of the v2 false accepts — budget
alone dilutes probeMeanAbsError, it does not concentrate it.
On v2 clean/noisy/continual stage-1-accepted searches
(8/16/32), octant round-1 probes were exact (probeMAE 0), so
the follow-up below never triggers there. This simulation is
design input used to choose the single registered change; it
is not evidence for any label, and v3 is judged only on the
fresh seeds below. Tuning on recorded failures is disclosed
as a limitation; fresh seeds mitigate, not eliminate, it.

## The single registered change (S probing only)

Variant S3 replaces S. The only change from v2 S is the
probe-selection protocol inside [-6,6]^2; stage 1, rival
set, disagreement score, pool, oracle, excluded inputs,
tolerance, and every bound are frozen as in v2.

- Stage 1 frozen: `induceProgramSignatureGraded`, acceptance
  meanAbsError <= 0.5 AND signatureMargin >= 1. Rivals: up to
  4 signature-distinct, as before. Score per pool point:
  summed absolute disagreement between accepted program and
  rivals, as before. Pool: integer (x,z) in [-6,6]^2 minus
  acquisition and caller-excluded (held-out) inputs. Clean
  oracle, counted per query. Zero spend when stage 1 does
  not accept.
- Round 1: 8 probes, one per octant, where octant is
  (x >= 0, z >= 0, x >= z). Within each octant the probe is
  the highest summed-score pool point, ties by x then z
  ascending. If an octant has no pool point, the slot is
  filled by the highest summed-score remaining pool point
  (fill recorded). No Chebyshev constraint in S3; octant
  coverage replaces it as the diversity rule.
- Round 2 (adaptive follow-up): if any round-1 probe has
  absError > 0 (clean oracle, so a detected inconsistency
  of the accepted program), spend up to 8 additional counted
  probes: highest summed-score remaining pool points lying
  in the octant(s) containing an erroneous round-1 probe,
  ties by x then z; if that set is exhausted before 8, fill
  by highest summed-score remaining pool points (fill
  recorded). Total probes 16 when triggered, 8 when not.
  If no round-1 error, no round 2.
- finalAccept = signatureGradedAccept AND probes in {8,16}
  AND probeMeanAbsError <= 0.5 over all probes spent.
  Tolerance unchanged. The adaptive mean is a regional
  falsification statistic by design, not an unbiased global
  error estimate; that is stated wherever it is reported.

Implementation: one new option on
`induceProgramActiveDiscrimination`,
`probeSelection: 'octant-adaptive'`; the default
(`'summed'`) preserves the registered mechanism exactly for
the paired references. Result records round-1 probes,
trigger, follow-up probes, and fills. Unit tests cover
default equivalence, octant coverage, trigger/no-trigger,
pool bound, and invalid option rejection. No other mechanism
change is permitted this cycle; if one proves necessary, the
cycle stops and reports instead of improvising.

## Variants (paired, same datasets, same frozen stage 1)

- S3 (judged): as above, clean oracle, pool [-6,6]^2,
  octant-adaptive probing, max 16 queries per spending
  search, all counted.
- S_old (descriptive paired reference, no threshold): v2 S
  exactly — clean oracle, poolBound 6, summed-score greedy
  Chebyshev >= 3, budget 8.
- N (descriptive paired reference, no re-judging; v2 scoped
  label unchanged): noisy oracle, pool [-10,10]^2, delta in
  {-1,0,+1} at {0.15,0.70,0.15} per query, noise stream and
  taskCodes exactly as v2, budget 8, summed selection.
- R (descriptive reference): clean oracle, pool [-10,10]^2,
  mechanism default options, budget 8.

## Data, seeds, counts (fresh, paired across variants)

Generators unchanged: `q1_repair_guided_generator.mjs`,
`graded_noisy_generator.mjs`, oracle
`active_discrimination_oracle.mjs`. Task shape unchanged: 36
acquisition examples in [-6,6]^2, 40 held-out (16
extrapolation + 12 composition + 12 aggregation). Counts as
v2: OOG 40 (32 family-stratified seedIndex i mod 8 + 8
step_select seedIndex 2; step_select 16, others 8), clean
in-grammar 8 (i mod 4), noisy in-grammar 16 (i mod 8),
continual 16 (pair index i mod 8). Fresh seeds, none used
before (checked: no 202625xx in staging): OOG
20262501-20262540, in-grammar 20262551-20262558, noisy
20262571-20262586, continual 20262591-20262606.

Compared searches: native + shuffled for OOG/in-grammar/
noisy (128) and continual A/B/shuffled-B (48) = 176
searches; each runs exhaustive `induceProgram`,
signature-graded stage 1, and variants S3, S_old, N, R on
identical examples. Continual retention per variant: final
reports stored with provenance, durable save, fresh
child-process reload, fields/predictions identical;
forgetting and A-after identity per variant.

Gate permutations exactly as v2: per gate unit, primary
shuffle plus 3 extra permutations, mulberry32 seeded
(seed XOR 0x51ab3c9d XOR (taskCode * 256) XOR k) >>> 0,
k = 1,2,3, taskCodes oog 11, in-grammar 12, noisy 13,
continual A 14, B 15 (shuffled +100 for N noise stream).
Extra permutations run stage-1 signature-graded search only;
their evaluations are gate cost, reported separately, never
folded into arm evaluations. Permutation identity checked
per draw.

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
probes, total/mean/max oracle queries (S3 round-1 and
round-2 queries reported separately, trigger count),
rivalSearchEvaluations, rivalSignatureEvaluations,
probeSelectionEvaluations, activeEvaluations vs stage-1
evaluations; gate permutation evaluations separate. Oracle
queries are acquisition cost, never held-out, never folded
into evaluations. Accounting identity activeEvaluations =
stage-1 + rivalSearch + rivalSignature + probeSelection
checked per search per variant. S3 round-2 selection reuses
round-1 pool scores; any additional selection evaluations
are counted if the implementation performs them.

## Gate (reported before arm results; statistic as v2)

80 gate units (40 OOG + 8 in-grammar + 16 noisy + 16
continual): exactKeyHits 0 and overlap 0; all 4 permutations
exact-rule abstain; per-unit mean shuffled force-fit
accuracy over the 4 permutations <= 0.25 (bound as-is);
pooled mean over units <= 0.25; empty accuracy <= 0.25 gated
in-grammar, noisy, and continual A/B (not OOG); retention
identical (all variants); shuffled-B sequence leaves A
identical (continual); probe inputs disjoint from
acquisition/held-out for S3, S_old, N, R on native and
primary-shuffled searches; S3 and S_old probes inside
[-6,6]^2; N deltas in {-1,0,+1} with noisy = clean + delta;
extra-permutation identity checks pass. Primary single-draw
shuffled force-fit per unit, exceedance count /80, and max
over 320 draws reported descriptively; they do not gate, by
the v2 pre-registration carried unchanged, and that fact is
stated wherever the gate result is reported. Any gate
failure blocks the S3 scoped label and is reported as the
failing figure. No re-drawing, no loosening, no statistic
change after data.

## Acceptance (S3 only; bounds no looser in rate than v2)

1. All gates pass (80/80).
2. Invariants 176/176: signature-graded core equals
   exhaustive; stage-1 identical across S3/S_old/N/R and
   equal to standalone; finalAccept implies stage-1
   acceptance; probes only on stage-1 acceptance; S3 probes
   in {8,16} with round-2 present iff a round-1 probe error
   > 0, round-1 octants distinct unless a recorded fill,
   round-2 points in erroneous octant(s) unless a recorded
   fill; S_old/N/R probes <= 8; oracleQueries equal probes
   (S3 <= 16); rivals <= 4, signatures distinct; accounting
   identity; probe disjointness; finalAccept rule exact;
   N delta recording exact; S3/S_old probes in [-6,6]^2.
3. OOG S3 final false acceptance <= 5/40 (rate <= 1/8);
   per-family step_select <= 2/16, cubic_cross/abs_diff/
   mod5_linear each <= 1/8; shuffled S3 final acceptance
   0/80; clean in-grammar S3 final acceptance 8/8,
   exact-rule false-abstention 0/8. Stage-1, S_old, N, and R
   false acceptance on the same seeds alongside; every S3
   final false-accepted, probe-vetoed, and follow-up-
   triggered seed named with family, train meanAbsError,
   both margins, round-1 and overall probeMeanAbsError,
   held-out accuracy/MAE, pool size, query count.
4. Noisy S3 final acceptance >= 14/16 (rate >= 7/8);
   final-accepted noisy held-out aggregate MAE strictly
   below retrieval-only, empty, and baseline over the
   final-accepted seeds; stage-1/program-margin/exact
   alongside; follow-up trigger count on noisy reported
   (a trigger there means the accepted program was not
   functionally exact on the square).
5. Continual A/B stage-1 and S3 final acceptance,
   forgetting, A-after identity, retention identity reported
   per variant over 16 sequences; continual label remains as
   previously scoped. No native-learning upgrade is possible
   from this cycle; general native learning remains NOT
   VERIFIED regardless of outcome.
6. Rate estimation descriptive: OOG final false-acceptance
   count, rate, per-family counts, Wilson95 overall and
   step_select, for S3 and each reference; gate primary-draw
   exceedance count and pooled/mean/max shuffled force-fit;
   S3 query cost total/mean/max and trigger rate per subset
   vs S_old fixed 8.

If S3 meets all: PARTIALLY VERIFIED scoped strictly to
clean-oracle octant-adaptive probing inside [-6,6]^2
(round-1 octant coverage, same-octant follow-up on any
round-1 error, max 16 counted queries), frozen stage-1 rule,
tolerance 0.5, these families/seeds/counts, grammar size
45,969, 36 examples, shadow only, gate statistic as
registered. If any item fails: NOT VERIFIED as scoped,
failing figures named, negative preserved; v2 S, N, item13,
and all prior labels unchanged.

## Limitations and falsifiers (declared in advance)

- The rule was chosen using recorded failures (design-input
  simulation above). Fresh seeds test it, but the octant
  partition and follow-up trigger are designer-chosen and
  may be fitted to the step_select/gated wedge geometry;
  success scopes to these families, not to general
  out-of-grammar discrimination.
- Round-2 concentration makes probeMeanAbsError a regional
  falsification statistic: a program with a small erroneous
  region and exact elsewhere can be vetoed where a global
  mean would accept. That strictness is the registered
  design; clean/noisy acceptance bounds price it.
- Trigger is any round-1 absError > 0 under a clean oracle.
  With a noisy oracle this trigger would fire on noise; S3
  makes no noisy-oracle claim (N remains the noisy reference
  with the old selection).
- If round-1 octant probes are all exact while the accepted
  program errs elsewhere in the square, S3 false-accepts
  exactly as S_old would; coverage is 8 points, not the
  pool. Design pool: 2/15 stage-1-accepted cases still
  final-accepted under this rule.
- Rivals are best signature-distinct in-grammar programs,
  not truth or OOG hypotheses; summed score within an octant
  is still edge-concentrated within that octant.
- Paired datasets: variant outcomes are not independent
  samples; S3 judged as registered, references descriptive.
- Falsifiers: any gate failure; invariant mismatch; OOG or
  per-family bound exceeded; shuffled final acceptance > 0;
  clean < 8/8; noisy < 14/16; MAE not below a control;
  retention divergence; S3 probe outside [-6,6]^2; round-2
  without a round-1 error or absent despite one; queries
  > 16 on any S3 search.

## Files and landing order

This preregistration alone first on PR #69 branch (one push
attempt; timed-out approval recorded as blocker, work
proceeds locally, landing stays first step of next
continuation; head re-verified before any retry). Then
mechanism/tests/runner/results/evidence: option in
`api-server/src/os/substrate-learning.ts`, tests in
`api-server/src/os/substrate-learning.test.ts`, runner
`experiments/substrate/run_square_pool_repair_v3.mjs`
(adapted from the v2 runner), raw
`experiments/substrate/results_square_pool_repair_v3.json`,
evidence `docs/SQUARE_POOL_REPAIR_V3_EVIDENCE.md`; PR #69
comment gate-first exact numbers/labels. Tests/typecheck run
locally in the authoring mirror and from CI on exact heads,
disclosure if tooling differs. Instinct package next item
(item16); independent review required, no verdict claimed.
