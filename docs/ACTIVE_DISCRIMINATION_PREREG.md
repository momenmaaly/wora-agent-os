# Active-discrimination probes after signature acceptance — pre-registration

Frozen before any active-discrimination code or experiment data for
this cycle. Previous cycle landed on PR #69 branch
`research/sealed-substrate-kernel` before this freezing: scaled
signature-margin replication (prereg 947ef56, sha256 99ded0c4;
runner/results/evidence f69aa55; PR comment 7868815933; Instinct
package item12). Branch head verified f69aa55 before writing this
file; CI on that head at freezing: 27/27 check runs completed
success, including api (22)/(24). Its gates passed 64/64,
signature == exhaustive core fields 136/136, OOG signature
false-acceptance 4/32 = 0.125 exactly at bound, Wilson 95%
[0.0497, 0.2807], step_select 4/8 vs cubic_cross/abs_diff/
mod5_linear 0/24 (all four gated programs with truth parameters,
seeds 20262007/11/19/31, train meanAbsError 0.3333/0.25/0/0.25,
held-out accuracy 0.825/0.95/0.9/0.9; program-margin same 4/32,
exact rule 1/32), shuffled 0/64, clean in-grammar 8/8, noisy
signature 16/16 (program-margin 15/16, exact 0/16, accepted MAE 0
vs retrieval 1277.1859/empty 1299.775/baseline 1290.8844),
continual A/B 7/8 + 8/8, forgetting 0, retention identical. No
tolerance in (0, 0.5] separates the false accepts (train
meanAbsError 0-0.3333) from noisy true accepts (0.1667-0.3889).
Label PARTIALLY VERIFIED scoped to the signature-margin graded
report at scaled sample only; general native learning NOT
VERIFIED. Landing order for this cycle: this preregistration
alone first (one push attempt; a timed-out write approval is
recorded as a blocker, work proceeds locally, and landing stays
the first step of the next continuation — no further unpushed
cycle is stacked silently), then implementation/tests/runner/
results/evidence, then a PR #69 comment with gate-first exact
numbers and labels, no upgrade beyond the evidence.

Governing boundaries unchanged: persistent storage, retrieval,
acquisition, and native learning are four distinct capabilities
evaluated separately; infrastructure and cognitive progress
reported separately; native learning distinguished from
memorization, retrieval, and external-model inference; shadow/lab
only, nothing in the runtime calls the report; no merge of PR
#69, no production/config change, no spending, no external
publication. Integrity-remediation branches are untouched;
dependencies noted only.

## Why this cycle

The scaled replication shows the frozen signature rule's failure
mode is concentrated, not diffuse: every OOG false accept is a
step_select truth fitted by a gated program carrying the truth
parameters, at train error inside the noisy-true-accept range, so
no tolerance or margin tightening on the same 36 examples can
separate them without also rejecting noisy truths. The remaining
discriminating information is not in the acquisition set; it is
in new inputs where the accepted program and its best
signature-distinct rivals disagree. This cycle tests whether a
small, counted budget of actively chosen oracle queries —
acquisition cost, never held-out data — can veto those near-fit
false accepts before final acceptance, at a probe cost and
false-rejection cost measured on the same seeds against the
signature-only rule. It does not test unrestricted discovery,
noisy-oracle querying, or deployment querying rights.

## Mechanism (fixed in advance)

Stage 1 is unchanged: `induceProgramSignatureGraded(examples)`
exactly as landed in f69aa55, frozen acceptance
`meanAbsError <= 0.5 AND signatureMargin >= 1`. If stage 1 does
not accept, the mechanism abstains and spends zero probes, zero
rival evaluations, zero oracle queries.

Stage 2 runs only after stage-1 acceptance, implemented as a new
export `induceProgramActiveDiscrimination(examples, oracle,
excludedInputs)` in `api-server/src/os/substrate-learning.ts`,
calling the stage-1 function unmodified for its report:

- Rivals: re-enumerate the 45,969-candidate union grammar in the
  declared order and re-score every candidate on the acquisition
  examples (counted: rivalSearchEvaluations = 45,969 x
  examples.length). Order candidates by (totalAbsError ascending,
  programComplexity ascending, enumeration index ascending; sort
  comparisons counted). Walk that order computing each examined
  candidate's 64-point probe-grid signature (counted per
  prediction: rivalSignatureEvaluations, including the accepted
  program's own 64); collect the first candidate of each distinct
  signature that differs from the accepted program's signature,
  until 4 rivals are collected or candidates are exhausted. The
  accepted program's own signature class is never a rival.
- Probe pool: all integer (x, z) with x, z in [-10, 10], excluding
  every acquisition input and every input in `excludedInputs`.
  The runner passes as excludedInputs every held-out case's (x, z)
  pair (all kinds), inputs only, no answers, solely so no
  evaluation input is ever queried; the excluded count is
  reported per search. Pool size is reported per search.
- Disagreement score: for each pool point, the sum over rivals of
  |accepted(x,z) - rival(x,z)| (counted: probeSelectionEvaluations
  = poolSize x (1 + rivalCount) predictions). Order pool points
  by (score descending, x ascending, z ascending). Greedily
  select up to the probe budget B = 8 points, requiring Chebyshev
  distance >= 3 from every already-selected point (diversity, so
  the budget is not spent on one corner cluster); if the greedy
  pass ends below B, fill remaining slots in the same score order
  ignoring the distance rule. Selection uses no oracle answers
  and no truth information.
- Oracle: `oracle(x, z)` is supplied by the runner and returns
  the clean truth value f(x, z) — the same function that
  generates held-out answers; acquisition noise in the noisy
  subset is measurement corruption of acquisition outcomes, not
  oracle noise (disclosed limitation below). Each selected probe
  is queried exactly once, in selection order; oracleQueries
  equals the number selected and is acquisition cost, counted
  separately from evaluations and never scored as held-out.
- Consistency criterion (exact): finalAccept =
  signatureGradedAccept AND probeMeanAbsError <= 0.5, where
  probeMeanAbsError is the mean |oracle answer - accepted
  prediction| over the queried probes — the same 0.5 tolerance as
  stage 1, not tuned. If stage 1 accepted but fewer than B probes
  could be selected (pool exhaustion), finalAccept is false
  (abstain) and the shortfall is reported. Probe exact-match
  count, per-probe inputs/predictions/answers/abs errors, and
  rival programs with their totalAbsError are recorded in the
  result and raw JSON.
- Accounting identity per search: activeEvaluations =
  stage-1 evaluations + rivalSearchEvaluations +
  rivalSignatureEvaluations + probeSelectionEvaluations. Oracle
  queries are reported alongside, never folded into evaluations.
  Held-out prediction applications (64) are counted in the runner
  only when finalAccept, as in prior cycles.

The signature-only comparison arm on identical seeds is the
stage-1 report itself (signatureGradedAccept, same program);
final acceptance is by construction a subset of stage-1
acceptance, so any stage-1 false accept that survives probes and
any stage-1 true accept that probes veto are both directly
countable per seed.

## Data, seeds, counts (fresh seeds, step_select oversampled)

Same generators, unchanged:
`experiments/substrate/q1_repair_guided_generator.mjs` and
`experiments/substrate/graded_noisy_generator.mjs` (delta in
{-1,0,+1} with probabilities {0.15,0.70,0.15} on acquisition
outcomes only, held-out clean). Task shape unchanged: 36
acquisition examples in [-6,6]^2, 40 held-out = 16 extrapolation
+ 12 composition + 12 aggregation. The oracle is a new runner-side
file `experiments/substrate/active_discrimination_oracle.mjs`
exporting the clean truth function for the eight generator
families; truth parameters exist only in the generators, oracle,
and runner scoring — the learner mechanism receives examples, an
oracle callback, and excluded inputs only.

Counts: OOG 40 = 32 family-stratified (8 per family via seedIndex
mod 8, as last cycle) plus 8 additional step_select seeds
(seedIndex 2), because the scaled cycle's false acceptance was
entirely step_select (4/8) and a pooled bound alone would average
that family away; step_select total 16, each other OOG family 8.
Noisy in-grammar 16 (4 per family, seedIndex mod 8), clean
in-grammar 8 (2 per family, seedIndex mod 4), continual 8
(seedIndex 0-7). Fresh seeds, none used in any previous cycle
(checked against staging: no 202621xx seed appears in any prior
runner, generator, prereg, or results file): OOG 20262101-20262140
(first 32 seedIndex i mod 8; last 8 seedIndex 2 step_select),
in-grammar 20262151-20262158, noisy 20262171-20262186, continual
20262191-20262198. Shuffled evidence is the permuted-outcome
acquisition set from the same generator; shuffled searches also
run stage 2 with the same oracle if (contrary to all prior
cycles) stage 1 accepts, and any such probe spend is reported.

Compared searches (152): native + shuffled for OOG (80),
in-grammar (16), and noisy (32); continual A native, B native,
shuffled-B (24). Each compared search runs exhaustive, bucketed
guided, program-margin graded, signature-graded, and
active-discrimination on identical examples (active stage 2
spends only on stage-1 acceptance). Continual tasks A and B each
run the full mechanism with their own oracle; retention stores
the final report (stage-1 fields plus rivals/probe fields/
finalAccept) with provenance, durable save, fresh child process
reload; reloaded fields and final-accepted predictions compared
identical.

Six controls, as before, on every subset: native
(active-discrimination final report is the arm of record;
signature-only stage-1, program-margin, and exact-rule outcomes
reported alongside on the same seeds), retrieval-only (nearest
neighbour, never abstains), shuffled evidence (permuted y, same
mechanism), empty substrate (fixed prior program),
`llm_assisted` NOT RUN (no external-model provider is run inside
WORA in this increment: no-spending authorization; answers from
the authoring assistant would not be a WORA arm; never simulated,
reason recorded in raw results), matched non-learning baseline
(rounded mean). Continual subset additionally: pooled retrieval
and single-slot ablation (descriptive). Force-fit scoring of
abstained programs remains descriptive.

Rate estimation (descriptive, no threshold): OOG final
false-acceptance reported as count, rate, per-family counts, and
two-sided 95% Wilson score intervals overall and for step_select,
computed in the runner from counts alone.

## Gate (reported before arm results; bound unchanged)

Per single-task seed (OOG, in-grammar, noisy): exactKeyHits 0 and
overlap 0; shuffled abstains under the exact rule; shuffled
force-fit accuracy <= 0.25 (re-registered as-is, not loosened);
empty accuracy <= 0.25 gated in-grammar and noisy only
(descriptive out-of-grammar); retention report/predictions
identical; probe inputs disjoint from acquisition and held-out
(x, z) pairs on both native and shuffled searches. Per continual
sequence: exactKeyHits/overlap 0 both tasks; shuffled-B
exact-abstains; shuffled-B force-fit accuracy <= 0.25; empty
accuracy <= 0.25 both tasks; retention identical; shuffled-B
sequence leaves A identical; probe disjointness both tasks. Any
gate failure blocks the scoped label below, however the
acceptance figures come out, and is reported as the failing
figure. Seeds, bounds, noise model, tolerance, margin minimum,
probe budget, rival count, pool, and consistency criterion are
not changed after the fact. With 72 gate units, gate failure by
chance under the unchanged 0.25 shuffled bound is more likely
than last cycle; that is accepted in advance and a gate failure
is reported as-is, not repaired by re-drawing seeds or loosening
the bound.

## Acceptance (all required for the scoped label)

Bounds are no looser in rate than the scaled cycle; each count
bound is the exact rate-equivalent at this cycle's denominator,
with per-family OOG bounds added (strictly stronger than the
pooled bound alone).

1. All gates pass (72/72: 40 OOG + 8 in-grammar + 16 noisy + 8
   continual), including probe disjointness everywhere.
2. Exactness and invariants: signature-graded best program,
   status, abstain, totalAbsError, exactFitCount, and
   distinctExactSignatures equal exhaustive `induceProgram` on
   152/152 compared searches; bucketed guided and program-margin
   graded also equal exhaustive on core fields 152/152;
   signatureMargin >= program margin and signature acceptance a
   superset of program-margin acceptance 152/152; active stage-1
   fields equal the standalone signature-graded report 152/152;
   finalAccept implies signatureGradedAccept 152/152; probes
   spent only on stage-1 acceptance, oracleQueries <= 8 and equal
   to probes selected, rivalCount <= 4 with all rival signatures
   distinct from the accepted signature and each other, and the
   accounting identity holds, 152/152.
3. Controlled final false acceptance under misspecification:
   final false-acceptance on OOG native <= 5/40 (rate <= 1/8);
   per-family final false-acceptance step_select <= 2/16 and each
   of cubic_cross/abs_diff/mod5_linear <= 1/8 (rate <= 1/8 each);
   final acceptance on shuffled evidence 0/72 (40 OOG + 8
   in-grammar + 16 noisy + 8 continual shuffled-B); clean
   in-grammar final acceptance 8/8 with exact-rule
   false-abstention 0/8. Stage-1 (signature-only) false-acceptance
   on the same OOG seeds, overall and per family, is reported
   alongside so the probe veto count is exact.
4. Noisy retention of acceptance: final acceptance on noisy
   in-grammar >= 14/16 (rate >= 7/8), with stage-1, program-margin,
   and exact-rule acceptance on the same seeds reported alongside
   (no threshold on those) and every probe-vetoed noisy seed named
   with probeMeanAbsError. Final-accepted noisy held-out aggregate
   MAE strictly below retrieval-only, empty, and
   non-learning-baseline aggregate MAE over the final-accepted
   seeds (requires >= 14 accepted); exact held-out accuracy
   reported per seed and in aggregate.
5. Probe cost reported, no threshold beyond the budget: per
   subset, searches spending probes, total/mean/max oracle
   queries, rivalSearchEvaluations, rivalSignatureEvaluations,
   probeSelectionEvaluations, and activeEvaluations vs stage-1
   evaluations; calibration per OOG and noisy seed (train
   meanAbsError, probeMeanAbsError where spent, held-out MAE).
   Every final false-accepted OOG seed and every probe-vetoed
   stage-1-accepted seed (any subset) is named with family, train
   meanAbsError, both margins, probeMeanAbsError, held-out
   accuracy and MAE.
6. Continual figures reported: stage-1 and final acceptance
   counts for A/B, forgetting, A-after identity, retention
   identity; continual label remains exactly as previously
   scoped. This cycle can at most add a scoped
   active-discrimination label; it cannot upgrade any
   native-learning claim, and all previous labels stand as
   recorded. General native learning remains NOT VERIFIED
   regardless of outcome.

If all pass: label PARTIALLY VERIFIED, scoped strictly to an
active-discrimination stage after the frozen signature rule
(meanAbsError <= 0.5, signatureMargin >= 1) in which up to 8
counted clean-oracle probes at maximal accepted-vs-rival
disagreement points in [-10,10]^2, disjoint from acquisition and
held-out inputs, with probeMeanAbsError <= 0.5 required for final
acceptance, controls final false acceptance at rate <= 1/8
overall and per OOG family on 40 fresh seeds (step_select 16) from
these out-of-grammar families and retains final acceptance at
rate >= 7/8 on 16 fresh seeds under this integer-noise model at
this grammar size (45,969 candidates, 36 examples), shadow only.
If any item fails: NOT VERIFIED as scoped, failing figures named,
negative preserved; previous cycles' scoped labels at their own
samples are not retroactively changed.

## Limitations and falsifiers (declared in advance)

- The oracle is clean truth. A deployment environment whose
  answers carry the acquisition noise (or worse) would veto true
  programs at a rate this cycle does not measure; noisy-oracle
  probing is a separate future test, not a reading of this one.
- Probe pool [-10,10]^2 extends beyond the acquisition square
  [-6,6]^2 into the extrapolation region (disjoint points, same
  region as held-out extrapolation). Querying rights there are
  assumed, not established; a pool restricted to the acquisition
  square is a weaker, separate test. Disagreement-maximizing
  points will tend toward pool corners, where polynomial-family
  predictions diverge most; the Chebyshev diversity rule limits
  but does not remove that concentration, and per-probe inputs
  are reported so it is visible.
- Rivals are the best signature-distinct in-grammar programs, not
  the truth and not out-of-grammar hypotheses: probes discriminate
  accepted-vs-rivals, and the veto works only insofar as truth
  disagrees with the accepted program at those points. A
  misspecification agreeing with the accepted program on all 8
  selected points passes; 8 probes bound, not eliminate, false
  acceptance, and the Wilson intervals will show the rate width.
- Excluded held-out inputs are visible to the mechanism as inputs
  only; no answers, kinds, or truth parameters cross. Stage 2
  re-scores the full grammar (counted), so probe cost in
  evaluations roughly doubles a stage-1-accepted search; no
  efficiency claim is made.
- Tolerance 0.5 (both stages), margin minimum 1, budget 8, rival
  count 4, pool bounds, diversity radius 3, noise model, task cue
  and storage keys remain designer-chosen. Retrieval/empty/
  baseline MAE figures are dominated by composition extrapolation
  magnitude and are weak controls on the MAE scale; exact-accuracy
  controls are the meaningful comparison.
- Falsifiers: any gate failure (in particular shuffled force-fit
  > 0.25, re-registered unchanged, or any probe input colliding
  with acquisition/held-out); signature/exhaustive core mismatch
  anywhere; final acceptance without stage-1 acceptance or probes
  spent without it; oracleQueries > 8 anywhere; OOG final
  false-acceptance > 5/40 or any per-family bound exceeded; any
  shuffled final acceptance; clean final acceptance < 8/8; noisy
  final acceptance < 14/16; noisy final-accepted MAE not below a
  control; retention divergence.

## Files

Mechanism + tests: `api-server/src/os/substrate-learning.ts`
(new export only; stage-1 code unmodified) and
`api-server/src/os/substrate-learning.test.ts` (new test;
typecheck under repo settings and mirror tests run before the
implementation push). Runner
`experiments/substrate/run_active_discrimination.mjs` (adapted
from `run_signature_scale.mjs`: oversampled OOG counts, active
arm, probe-cost and per-family reporting; search, controls, gate,
retention, and scoring logic otherwise identical); oracle
`experiments/substrate/active_discrimination_oracle.mjs`; raw
results `experiments/substrate/results_active_discrimination.json`;
evidence `docs/ACTIVE_DISCRIMINATION_EVIDENCE.md`. Generators are
reused unchanged. Instinct package updated with this cycle as a
new item (item13); independent review still required, no verdict
claimed. Next step chosen after results, from the evidence, under
the continuous-cycle protocol including its mainline
reconciliation rule: this research branch's result gets an
explicit integration/rejection/consolidation decision in
cycle-state, and the single continuation belongs to the mainline
integration track.
