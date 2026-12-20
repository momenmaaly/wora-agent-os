# Active-discrimination falsifiers — pre-registration

Frozen before any falsifier code or experiment data for this cycle.
Verified first, 2026-12-19: PR #74 `integration/cognitive-loop-v1`
head 467eddb94149478f3acfd461b3d56a35563a8024, CI 27/27 success;
PR #69 `research/sealed-substrate-kernel` head
db7e25dc3e402b3df965c42aba63ebeef7dd7906, CI 27/27 success. Prior
active-discrimination result (item13): gates 72/72, invariants
152/152, OOG stage-1 false acceptance 3/40 (all step_select 3/16),
final 0/40, Wilson95 [0,0.0876] overall and [0,0.1936] step_select,
shuffled 0/72 with zero probes, clean final 8/8, noisy final 16/16,
continual final A 8/8 B 7/8, forgetting 0, retention identical,
336 oracle queries over 42 spending searches. Label PARTIALLY
VERIFIED scoped to that registered clean-oracle, [-10,10]^2-pool
active stage only; general native learning NOT VERIFIED. Decision
standing: CONSOLIDATE, do not merge PR #69, no isolated-branch
continuation; the signature+active stack is a candidate mainline
(PR #74) component behind a default-off flag, measured runtime use
only after Instinct re-review items 11-13 and momen's merge
decision. This cycle is the mainline-track falsifier gate before
any activation: no merge to main, no activation, no
production/config change, no spending, planner shadow dormant,
integrity branches untouched.

Governing boundaries unchanged: persistent storage, retrieval,
acquisition, and native learning are four distinct capabilities
evaluated separately; infrastructure and cognitive progress
reported separately; native learning distinguished from
memorization, retrieval, and external-model inference; shadow/lab
only for the experiment.

## Why

The item13 label rests on two assumed querying rights, declared
as its limitations: (1) a clean oracle, while acquisition outcomes
in the noisy subset carry integer noise; (2) a probe pool
[-10,10]^2 extending beyond the acquisition square [-6,6]^2 into
the extrapolation region. Each veto also rested on a single probe
(7/8 exact, probeMAE 0.875/1.25/1.25), so oracle noise of the
acquisition magnitude could plausibly veto true programs or spare
false ones, and a square-restricted pool may not contain points
where accepted and rival programs disagree enough. This cycle
falsifies or bounds each assumption separately, paired on identical
fresh-seed datasets, before any mainline activation decision.

## Variants (paired, same datasets, same frozen stage 1)

Stage 1 unchanged: `induceProgramSignatureGraded(examples)`,
frozen acceptance meanAbsError <= 0.5 AND signatureMargin >= 1.
Stage 2 unchanged except the single registered change per variant:
up to 4 signature-distinct rivals, probe budget B = 8, summed
disagreement selection, Chebyshev >= 3 greedy then fill,
finalAccept = signatureGradedAccept AND 8 probes selected AND
probeMeanAbsError <= 0.5. Probes disjoint from acquisition and
held-out inputs (excludedInputs = held-out (x,z) pairs, inputs
only). Zero spend when stage 1 does not accept.

- Variant N (noisy oracle): pool [-10,10]^2 as item13; oracle
  answer = clean truth f(x,z) + delta, delta in {-1,0,+1} with
  probabilities {0.15,0.70,0.15} — exactly the acquisition noise
  model of `graded_noisy_generator.mjs`, applied independently per
  query in selection order. Noise stream: mulberry32 seeded per
  search as (seed XOR 0x9e3779b9 XOR taskCode) where taskCode is
  fixed per subset/task in the runner before data (oog 11,
  in-grammar 12, noisy 13, continual A 14, B 15; shuffled searches
  add 100). Deltas, clean answers, and noisy answers are recorded
  per probe in raw JSON; the mechanism sees only the noisy answer.
  Held-out scoring remains clean.
- Variant S (square pool): clean oracle as item13; probe pool
  restricted to integer (x,z) in [-6,6]^2 (the acquisition
  square), same exclusions. Implemented by an options parameter
  `poolBound` on `induceProgramActiveDiscrimination`, default 10
  preserving item13 behaviour exactly; variant S passes 6. Pool
  size reported per search; pool exhaustion (<8 selectable) means
  finalAccept false, reported.
- Reference arm R (descriptive, no threshold): clean oracle,
  pool [-10,10]^2, i.e. item13 mechanism on these fresh seeds, run
  on the same searches so each variant's delta against the
  registered mechanism is paired and exact. R carries no label
  decision this cycle.

## Data, seeds, counts (fresh, paired across variants)

Generators unchanged: `q1_repair_guided_generator.mjs`,
`graded_noisy_generator.mjs`, oracle
`active_discrimination_oracle.mjs`. Task shape unchanged: 36
acquisition examples in [-6,6]^2, 40 held-out (16 extrapolation +
12 composition + 12 aggregation). Counts identical to item13: OOG
40 (32 family-stratified seedIndex i mod 8 + 8 step_select
seedIndex 2; step_select 16, others 8), clean in-grammar 8
(seedIndex i mod 4), noisy in-grammar 16 (i mod 8), continual 8
(i 0-7). Fresh seeds, none used before (checked: no 202622xx in
staging): OOG 20262201-20262240, in-grammar 20262251-20262258,
noisy 20262271-20262286, continual 20262291-20262298.

Compared searches: native + shuffled for OOG/in-grammar/noisy
(128) and continual A/B/shuffled-B (24) = 152 searches; each runs
exhaustive `induceProgram`, signature-graded stage 1, and active
variants N, S, R on identical examples. Continual retention:
final reports of both variants stored with provenance, durable
save, fresh child-process reload, fields/predictions identical;
forgetting and A-after identity per variant.

Six controls on every subset, as before: native (each variant's
final report is an arm of record; stage-1 signature-only,
program-margin fields, and exact-rule outcomes reported alongside
on the same seeds), retrieval-only (nearest neighbour, never
abstains), shuffled evidence (permuted y, same mechanism, both
variants), empty substrate (fixed prior), `llm_assisted` NOT RUN
(no external-model provider run inside WORA: no-spending
authorization; authoring-assistant answers would not be a WORA
arm; never simulated, reason in raw JSON), matched non-learning
baseline (rounded mean). Continual additionally pooled retrieval
and single-slot ablation (descriptive). Force-fit descriptive.

Cost accounting per variant per subset: searches spending probes,
total/mean/max oracle queries, rivalSearchEvaluations,
rivalSignatureEvaluations, probeSelectionEvaluations,
activeEvaluations vs stage-1 evaluations. Oracle queries are
acquisition cost, never held-out, never folded into evaluations.
Accounting identity activeEvaluations = stage-1 + rivalSearch +
rivalSignature + probeSelection checked per search per variant.

## Gate (reported before arm results; bound unchanged)

72 gate units as item13 (40 OOG + 8 in-grammar + 16 noisy + 8
continual): exactKeyHits 0 and overlap 0; shuffled exact-rule
abstains; shuffled force-fit accuracy <= 0.25 (re-registered
as-is, not loosened); empty accuracy <= 0.25 gated in-grammar and
noisy only; retention identical (both variants); probe inputs
disjoint from acquisition/held-out for N, S, and R on native and
shuffled searches; variant S probes additionally inside [-6,6]^2;
variant N recorded deltas in {-1,0,+1} and noisy = clean + delta.
Any gate failure blocks both scoped labels below and is reported
as the failing figure. Seeds, bounds, noise model, tolerance,
margin, budget, rival count, pools, and criterion are not changed
after the fact; no re-drawing, no loosening.

## Acceptance (per variant; bounds no looser in rate than item13)

Each variant is judged separately; one can pass and the other
fail, and both outcomes are preserved.

1. All gates pass (72/72).
2. Invariants 152/152: signature-graded core fields equal
   exhaustive; stage-1 fields identical across N/S/R and equal to
   standalone signature report; finalAccept implies stage-1
   acceptance; probes only on stage-1 acceptance; oracleQueries
   <= 8 and equal probes selected; rivals <= 4, signatures
   distinct from accepted and each other; accounting identity;
   probe disjointness; finalAccept rule exact. Variant N: delta
   recording exact. Variant S: every probe in [-6,6]^2.
3. OOG final false acceptance <= 5/40 (rate <= 1/8); per-family
   step_select <= 2/16, cubic_cross/abs_diff/mod5_linear each
   <= 1/8; shuffled final acceptance 0/72; clean in-grammar final
   acceptance 8/8, exact-rule false-abstention 0/8. Stage-1 and
   reference-R false acceptance on the same seeds reported
   alongside; every final false-accepted and every probe-vetoed
   stage-1-accepted seed named with family, train meanAbsError,
   both margins, probeMeanAbsError, held-out accuracy/MAE (and
   deltas for N, pool size for S).
4. Noisy final acceptance >= 14/16 (rate >= 7/8); final-accepted
   noisy held-out aggregate MAE strictly below retrieval-only,
   empty, and baseline aggregate MAE over the final-accepted
   seeds; stage-1/program-margin/exact acceptance alongside.
5. Continual A/B stage-1 and final acceptance, forgetting,
   A-after identity, retention identity reported per variant;
   continual label remains as previously scoped. No native-
   learning upgrade is possible from this cycle; general native
   learning remains NOT VERIFIED regardless of outcome.
6. Rate estimation descriptive: OOG final false-acceptance count,
   rate, per-family counts, Wilson95 overall and step_select, per
   variant and reference.

If a variant meets all: PARTIALLY VERIFIED scoped strictly to
that variant's registered conditions (N: oracle noise delta in
{-1,0,+1} at {0.15,0.70,0.15} per query, pool [-10,10]^2; S:
clean oracle, pool [-6,6]^2), frozen stage-1 rule, budget 8,
tolerance 0.5, these families/seeds/counts, grammar size 45,969,
36 examples, shadow only. If any item fails for a variant: NOT
VERIFIED as scoped for that variant, failing figures named,
negative preserved; item13 and other prior labels unchanged.

## Limitations and falsifiers (declared in advance)

- Variant N noise is iid per query at acquisition magnitude; a
  real environment may have correlated, biased, or larger oracle
  error, or none. One noise stream per search: veto outcomes near
  probeMAE 0.5 are stream-dependent; deltas are recorded so the
  dependence is auditable, and no second stream is drawn to repair
  a failure.
- Variant S pool is the acquisition square minus acquisition and
  excluded held-out inputs; disagreement there is bounded by
  in-square divergence, so S tests querying rights, not a
  redesigned selection rule. Budget, rivals, diversity unchanged.
- Paired datasets mean N and S outcomes are not independent
  samples; per-variant bounds are still judged as registered.
- Rivals remain best signature-distinct in-grammar programs, not
  truth or OOG hypotheses. Tolerance/margin/budget/rival count/
  diversity/noise remain designer-chosen.
- Falsifiers: any gate failure (incl. shuffled force-fit > 0.25
  or any probe collision); invariant mismatch; OOG/per-family
  bound exceeded; shuffled final acceptance > 0; clean < 8/8;
  noisy < 14/16; MAE not below a control; retention divergence;
  S probe outside [-6,6]^2; N delta outside {-1,0,+1}.

## Files and landing order

This preregistration alone first on PR #69 branch (one push
attempt; timed-out approval recorded as blocker, work proceeds
locally, landing stays first step of next continuation). Then
implementation/tests/runner/results/evidence: mechanism options
parameter in `api-server/src/os/substrate-learning.ts` (default
behaviour unchanged) + test in `substrate-learning.test.ts`;
runner `experiments/substrate/run_active_falsifiers.mjs`; raw
`experiments/substrate/results_active_falsifiers.json`; evidence
`docs/ACTIVE_FALSIFIERS_EVIDENCE.md`; PR #69 comment gate-first
exact numbers/labels. Tests/typecheck under repo settings before
the implementation push; mirror disclosure if local tooling
differs. Instinct package next item (item14); independent review
required, no verdict claimed.

## Mainline integration step (after falsifier results)

Integrate the signature+active acceptance stack into PR #74
branch `integration/cognitive-loop-v1` behind the existing
default-off `WORA_COGNITIVE_LOOP` flag ONLY if reversible without
activation or merge: port signature-graded + active-discrimination
(incl. poolBound option) into its `substrate-learning.ts`, add a
flag-gated acceptance entry in `cognitive-loop.ts` that returns
null and spends zero oracle queries/evaluations when the flag is
off, and runtime-path tests proving flag-off equivalence (counters
and store unchanged, oracle never called) and flag-on shadow
behaviour. No orchestrator/planner behaviour change, planner
shadow stays dormant, nothing merged or deployed. If any part
cannot be done reversibly or tests cannot prove flag-off
equivalence, record the exact blocker/dependency instead and do
not force it. Measured runtime use remains gated on Instinct
re-review items 11-13 (now 14) and momen's merge decision.
