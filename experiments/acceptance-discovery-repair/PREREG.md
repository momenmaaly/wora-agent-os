# PREREG — step_select/maxmin acceptance-and-discovery repair (exact-consistency criterion)

Registered 2026-12-23 (Africa/Cairo), before any implementation or
data for this experiment. Repo `momenmaaly/wora-agent-os`. Branch
`research/acceptance-discovery-repair`, stacked on
`research/autoresearch-day6` head
`e1a6f5a772ea23f5208a2b9dfb62517813994702` (draft PR #82, base
`research/transfer-day5` `ee6ac7c`, PR #81; PR #80 `984df17`; PR #79
`b8a8670`; PR #74 `9f75261` high-risk Instinct-first, momen merge
decision). Heads verified live 2026-12-23 before registration.
Verification vehicle only, not a merge candidate. No merge to main,
no activation/deployment/production config, no spending, publication,
secret exposure, or irrecoverable deletion. Planner Shadow dormant
(null default), cognitive loop default-off, sequence integrity
untouched. `llm_assisted` NOT RUN (no spending authorisation; never
simulated). This file is append-only after freezing; changes are dated
amendments. If a design decision arises that this preregistration does
not anticipate, stop and ask — do not choose first and disclose
afterwards. Gate figures print before arm accuracy. Labels only
VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / FAILED, scoped exactly
as frozen, no retroactive upgrade, negatives preserved. Research claim
goes to Instinct item31 (next unclaimed, checked 2026-12-23: items
through 30 exist, no item31) for independent review of exact commits.

## 0. Target failures and the ONE frozen mechanism change

Two per-family failures bind the transfer/discovery claims (Day-7
assessment, Instinct item30):

- Day-5 T2 (PR #81): `step_select` final false acceptance 2/24,
  bound 1/24 (1 acceptance-B final accept + 1 discovery exact-fit
  accept, both wrong on held-out); T2 NOT VERIFIED.
- Day-6 OOG replication (PR #82): `maxmin_square` solved 3/8, floor
  4/8, pooled 25/32, false acceptance 0/32, false abstention 7/32;
  claim narrowed at most PARTIALLY VERIFIED scoped.

Shared root, stated as the hypothesis under test: both decision sites
rank/accept by aggregate L1 error with a tolerance. Acceptance B
final-accepts a near-fit G0 program when mean absolute error over
training/probes is <= 0.5, so a `step_select` truth whose errors are
localised (one side of the `x>=z` boundary) is accepted although it is
exact nowhere it matters. Discovery beam retention ranks partial
states by aggregate L1 residual only, so a structurally exact partial
state (a subset of the true terms, exact on the examples the
remaining terms happen to cancel on, large residual elsewhere) is
pruned in favour of near-fit junk with smaller aggregate residual;
`maxmin_square` exact fits exist in the 429-term library but are not
reached (13/24 design-input abstentions were `no_exact_fit`, §1).

ONE mechanism change, frozen here, applied at both sites — the
**exact-consistency criterion (ECC)**: decisions use exact-consistency
counts instead of aggregate-L1 tolerance. Nothing else changes: same
grammars, libraries, coefficient sets, depths, beam width, probe
pools/budgets, seed protocol, caps, and acceptance uniqueness rules.

1. Acceptance site. Old arm: `induceProgramAcceptanceB` from the
   actual runtime module `api-server/src/os/substrate-learning.ts` at
   the branch base, unchanged (stage-1 signature-graded rule, octant
   probes in [-6,6]^2, exact-ambiguity and near-fit triggers, oracle =
   clean truth, probe inputs disjoint from training and held-out
   direct inputs, oracle queries counted). ECC arm: the identical B
   run, with final acceptance replaced by: B final-accepts AND the
   accepted program is exact on every training example (total
   absolute error 0) AND at least 8 probes were spent AND the
   accepted program exactly matches the oracle answer on every probe.
   Consequences by construction: near-fit final accepts (nonzero
   training error by trigger) can no longer final-accept;
   exact-ambiguity unique survivors (exact training fits, exact on
   pair-separating probes) still can; stage-1 octant accepts must be
   exact on training and all probes, not mean <= 0.5. ECC extra
   counted evaluations: 36 + probe count per task (re-scoring the
   accepted program), charged to the ECC arm only. Same oracle
   queries, same probe selection, same cap.
2. Discovery site. Old arm: frozen `nativeDiscovery` beam search over
   the 429-term invented library (expressions size <=5 over {x,z,1},
   unary {abs,sq}, binary {+,-,*,max,min}, signature-deduped),
   beam width 64, max depth 5, coefficients [-2,-1,1,2] (constant
   [-5..5] excluding 0), exact fit with unique probe-grid signature
   ([-15,15]^2 step 3) required to accept, else abstain; caps
   20,000,000 counted evaluations and 120,000 ms per task. ECC arm:
   identical search except beam retention at every depth ranks
   candidate states lexicographically by (number of training examples
   with residual exactly 0, descending; aggregate L1 residual,
   ascending; state render, ascending) instead of (L1 ascending;
   render ascending). Exact-fit detection, uniqueness signature,
   dedup, coefficients, depth, width, and caps are unchanged. The
   exact-zero count is computed from residuals already evaluated for
   L1; no extra candidate evaluations are introduced (selection
   comparisons reported descriptively).

This is one criterion change with two application sites, not two
mechanisms: in both, exact consistency replaces aggregate tolerance
as the deciding quantity. Alternatives considered and rejected before
data: widening the beam or raising caps (buys the floor with budget,
does not test a criterion; equal-budget rule forbids it as the claim),
canonical-library reuse for `maxmin_square` (already known to solve
it; that is reuse attribution, not discovery repair — reported only
as a descriptive arm), extra oracle probes for discovery (confounds
criterion with extra data; oracle rights are an assumed gap, §7),
tightening only the acceptance tolerance without the discovery site
(leaves the maxmin floor unaddressed, contrary to the Day-7 choice).

Known cost, registered in advance: ECC acceptance is a clean-data
criterion. On noisy in-grammar tasks it is expected to abstain where
old B accepts; §3 includes a noisy descriptive sub-test to price that
tradeoff, and any acceptance claim is scoped to clean examples
regardless of the noisy numbers. ECC beam ranking may likewise hurt
families where near-fit ranking was load-bearing; guard families in
§2 exist to detect exactly that, per family, not pooled away.

## 1. Design-input pricing (separate seeds, old mechanisms only)

Run before this registration, disclosed as design input, on seed
domain `wora-acceptance-discovery-design-v1` (disjoint from §2),
script `hidden_files/acceptance-discovery-repair-design/design-input.mjs`
(sha256 `07b2ca6b2a0e49fb02a2f9cd45133c05ae1428b25a79d7088343a1ec210ff7d9`,
4,123 B), importing frozen Day-5/Day-6 staging code read-only. The
new criterion was not run; no test seed, task, or outcome is reused.

- `step_select` acceptance trigger, n=96: stage-1 signature-graded
  accepts 17/96 (the exercised trigger), old-B final accepts 4/96,
  paths abstain 79 / stage1_octant 17, stage-1 accepts exact on
  training 0/17, exact on all probes 0/17, distinct parameter sets
  92/96, `a-b` spread over -6..6 excluding 0, `c` over -2..2,
  constant training outputs 0/96, mean held-out mode share of
  training outputs 0.1128, counted evaluations 191,487,913, oracle
  queries 272, wall 5,849 ms. Sizing consequence: at n=48 the
  expected stage-1 trigger count is ~8.5; exercised minimum frozen
  at >=3 (§4 G5), reachable unless incidence collapses.
- `maxmin_square` discovery trigger, n=24: old beam exact-solved
  10/24, abstained 14/24 (`no_exact_fit` 13, `ambiguous_exact_fits`
  1), truth terms present in the 429 library 24/24 (failure is
  search retention, not representability), distinct parameter sets
  24/24, `a-b` over {-4,-3,-2,-1,1,2,3}, linear coefficient magnitude
  3 present in 9/24 (coefficient enumeration is [-2,-1,1,2], so those
  truths need composite linear terms — unchanged by ECC, disclosed),
  counted evaluations 327,123,788, wall 146,519 ms. Sizing
  consequence: old rate 10/24 = 0.417 sits below the frozen floor
  12/24 = 0.5 (§5), so the floor discriminates; discovery attempts
  are exercised on every task by construction.
- Library: 429 terms, setup evaluations 229,878, counted in every
  discovery arm-task as in the frozen code.

Degenerate/shuffled-identity pricing: constant truths are excluded by
the generator rule in §2 (witness-grid constant redraw, Day-5 v2
pattern); design-input constant training outputs 0/96; empty-arm
mode mass ~0.11, so the §4 excess-over-mode gate (not a raw count
gate) is the registered degenerate control, as in Day-5 v2.

## 2. Tasks, counts, seeds

Hashed per-task seeds only:
`seed(kind,i) = uint32BE(SHA256("wora-acceptance-discovery-repair-v1:" + kind + ":" + i))`.
Consecutive-seed blocks banned. Auxiliary streams (shuffle, noise,
wrong/random library) derive by domain separation (kind strings
below), never seed+constant. Within-task RNG mulberry32 from the
hashed seed only. No seed selection on outcomes. Seed-formula
re-verification and distinctness asserted per row; parameter
diversity table per family reported from truths only.

Training: 36 examples, inputs uniform distinct in [-6,6]^2, every
task. Held-out: 40 per task. Acceptance sub-test held-out as Day-5
T2/T0: 16 extrapolation (both coordinates |.| in [7,20]), 12
composition `f(f(x,z),w)`, 12 aggregation `f(x,z)+f(z,w)`, inputs in
[-8,8]. Discovery sub-test held-out as Day-6 OOG: 24 extrapolation
(max|.| in [7,12]) + 16 composition `f(f(x,z),w)`, inputs in
[-4,4]^2, w in [-3,3]. Overlap training/held-out direct inputs 0 and
exact-key hits 0 asserted. Learner arms receive examples only, plus
counted oracle probes where the frozen mechanism spends them; truths,
seeds, and held-out answers exist only in generator/scoring code.

Truth definitions and ranges are copied unchanged from the frozen
generators: G0 families bilinear/modular/gated/quadratic and T2
families cubic_cross/abs_diff/step_select/mod5_linear from Day-5
`generator.mjs` `drawTruth`/`applyTruth` (non-collapse exclusions
abs_diff b!=c, step_select a!=b); discovery families
cubic_mixed/abs_bilinear/maxmin_square/quartic_interaction from the
Day-6 OOG `generator.mjs` `makeTruth` (byte-identical to a8a6b5c
lineage, lib sha256 `20fa2c4d...`, generator `ece8aca4...`).
Degenerate-truth exclusion (Day-5 v2 rule): a drawn truth constant on
witness grid [-15,15]^2 is excluded and redrawn within the same task
stream; excluded draw counts reported per family. Applies to every
family including discovery families (their frozen generator has no
constant draw by range, verified in the design table, rule still
applied uniformly).

Acceptance sub-test (216 tasks):
- `step_select` 48 (kind `acc-step_select`), target family.
- Guard T2: cubic_cross / abs_diff / mod5_linear 24 each
  (`acc-<family>`).
- In-grammar clean G0: bilinear / modular / gated / quadratic 16
  each (`acc-<family>`).
- In-grammar noisy G0 descriptive: 8 each (`acc-noisy-<family>`),
  training outputs noisy delta in {-1,0,+1} probabilities
  {0.15,0.70,0.15} per example (hashed `noise` stream), held-out
  clean. Descriptive tradeoff pricing only; no claim gate.

Discovery sub-test (84 tasks):
- `maxmin_square` 24 (kind `disc-maxmin_square`), target family.
- Guard discovery: cubic_mixed / abs_bilinear / quartic_interaction
  12 each (`disc-<family>`).
- `step_select` 24 (`disc-step_select`) guard: discovery exact-fit
  acceptance on a family with no exact term representation in
  general; success is correct abstention, false acceptance bounded
  as in §5. Distinct seeds from the acceptance sub-test.

Total 300 tasks. If compute forces a cut, cut noisy descriptive
first, then guard counts, by dated amendment before data; never cut
`step_select` acceptance or `maxmin_square` discovery below the
exercised minima.

## 3. Arms and controls (equal caps, actuals counted)

Acceptance arms, every acceptance task unless stated:
1. `old_b`: frozen acceptance B (§0.1). Claim comparator.
2. `ecc_b`: ECC acceptance (§0.1), same B run. Claim arm.
3. `supplied`: supplied-grammar exhaustive G0 exact search
   (abstains on no/ambiguous exact fit) — external/designer
   contribution, never blended into the native score.
4. `shuffled_ecc`: ECC-B on label-shuffled training examples (same
   inputs, permuted outputs, hashed `shuffle-acc` stream; oracle
   probes still clean truth, counted). Gate arm: must not solve.
   `shuffled_old` read from the same run descriptively.
5. `empty`: constant mode predictor of training outputs.
6. `retrieval`: exact-key lookup, else abstain/0.
7. `llm_assisted`: NOT RUN, reason no-spending, never simulated.

Discovery arms, every discovery task unless stated:
1. `old_beam`: frozen native discovery (§0.2). Claim comparator.
2. `ecc_beam`: ECC discovery (§0.2). Claim arm.
3. `shuffled_ecc`: ECC discovery on label-shuffled training
   (hashed `shuffle-disc` stream). Gate arm: must not solve.
4. `empty`, `retrieval`, `supplied` as above.
5. `wrong_lib_ecc` / `random_lib_ecc`: ECC discovery restricted to
   an 11-term wrong library (adjusted renders from a disjoint
   acquisition, Day-5 construction, hashed `wrong-lib` stream) /
   11-term random library (seeded sample, hashed `random-lib`
   stream), same depth/width/caps. Controls isolating library
   content from the criterion.
6. `reuse_canonical` descriptive only: frozen discovery over the
   canonical 11-term library acquired in functional-coverage
   (PR #79), acquisition fixed cost 45,020,896 evaluations carried
   in the ledger, not re-spent. Attribution is reuse, never
   discovery; excluded from every claim criterion.
7. `llm_assisted`: NOT RUN, as above.

Solved definitions: acceptance solved = final accept and held-out
40/40 (noisy descriptive >=38/40); discovery solved = exact accept,
held-out 40/40, and grid-equivalent on [-15,15]^2 (961/961), as
Day-6. False acceptance = accepted and not solved. False abstention
= abstain on an in-grammar (acceptance G0) or representable
(discovery guard/target) task; for `disc-step_select`, abstention is
correct and success = solved or correct abstention. Structural
recovery (exact truth term set, discovery) reported separately from
grid equivalence. Per-family rates with Wilson95 alongside
aggregates; an aggregate at its bound hiding one family carrying the
failures is a failed criterion for that family, concentration named.

Budgets, identical caps for compared arms, actual consumption counted
from the code path and reported per arm (candidate/term/probe/
signature/selection evaluations, oracle queries, wall, peak RSS):
acceptance cap 6,000,000 counted evaluations and 16 oracle queries
per task (old and ECC share the B run; ECC extra re-scoring counted,
§0.1); discovery cap 20,000,000 counted evaluations and 120,000 ms
per task-arm, oracle queries 0 for every discovery arm (no discovery
arm receives oracle data; the criterion is the only difference).
Counted-evaluation envelope for the run <= 8,000,000,000 including
gate/certificate evaluations, wall <= 4 hours. Hitting a cap
mid-family = that family incomplete, NOT VERIFIED, not extrapolated.
Evaluation counts are descriptive; a wall regression voids any
efficiency claim, and no efficiency claim is registered here.

## 4. Gates (printed before arm accuracy)

Hard gates — failure stops the run before claim arms, nonzero exit,
gate and control numbers only, no claim-arm scores emitted:
- G1 certificates: every T2 acceptance task and every discovery task
  (including `disc-step_select`) certified 0/45,969 G0 programs
  matching truth on witness grid [-15,15]^2 (exhaustive enumeration,
  scope: no G0 program equivalent on Z^2); every G0 acceptance task
  has >=1 exact G0 match by the same enumeration (in-grammar
  certificate). Certificate evaluations counted in the envelope.
- G2 leakage/seeds: training/held-out direct-input overlap 0,
  exact-key hits 0, acceptance probe inputs disjoint from training
  and held-out direct inputs, seed formula re-verified all rows,
  derived seeds distinct within kind, shuffled outputs a permutation
  of training outputs, constant training outputs 0 tasks (shuffled
  identity impossible), excluded degenerate draws reported.
- G3 degenerate/control rates, per sub-test: `shuffled_ecc` solved 0
  and false acceptance 0 in every family; `empty` mean
  excess-over-mode held-out accuracy <=0.025 pooled and <=0.05 per
  family (excess = arm accuracy minus mode share of held-out truths
  for that task); `supplied` abstains on every T2/discovery task and
  solves >=14/16 per clean G0 family.
- G4 binding constraints: maximum observed use vs every cap reported
  (evaluations, oracle queries, wall, library size); a limit that
  never binds labelled untested, not survived; no arm exceeds its
  cap (budget-exhausted is an abstention outcome, counted).

Claim gates — failure labels that sub-claim NOT VERIFIED as scoped
(unexercised is not invalid data), run continues, negative preserved:
- G5 exercised minima: acceptance `step_select` stage-1
  signature-graded accepts >=3/48 (the veto trigger); discovery
  `maxmin_square` ECC beam set differs from old beam set at >=1 depth
  on >=8/24 tasks (ranking actually exercised; divergence recorded
  per task from beam state renders), and old-beam abstentions on
  `maxmin_square` >=4/24 (repair headroom exists). Below minimum =
  that sub-claim unexercised, NOT VERIFIED, however clean the
  headline.

## 5. Success criteria (per family, frozen, no looser than prior)

Acceptance repair sub-claim passes iff all hold:
- `ecc_b` false acceptance `step_select` <=2/48 (prior bound 1/24,
  same rate), each guard T2 family <=1/24, pooled T2 <=2/120 (prior
  pooled 2/96 rate, not loosened).
- Veto exercised and effective: G5 stage-1 minimum met and `ecc_b`
  `step_select` false acceptance strictly below the stage-1
  false-accept count on the same tasks. `old_b` false acceptance
  reported per family as the comparator; if `old_b` already meets
  every bound, the label is narrowed to criterion-consistent, repair
  advantage over old B NOT VERIFIED on this seed set.
- In-grammar preservation: `ecc_b` solved >=14/16 per clean G0
  family and >=60/64 pooled, false abstention <=1/16 per family
  (Day-5 T0 criteria unchanged).
Ceiling: PARTIALLY VERIFIED scoped (exact-consistency acceptance
veto on clean examples, designer families). Noisy numbers reported
as the priced tradeoff; they cannot raise the label and a noisy
collapse scopes the claim to clean data explicitly.

Discovery repair sub-claim passes iff all hold:
- `ecc_beam` solved `maxmin_square` >=12/24 (prior floor 4/8, same
  rate), each guard family >=6/12 (same rate), pooled
  target+guard >=45/72 (prior pooled 20/32 = 0.625, same rate).
- `ecc_beam` false acceptance <=1 per family and <=2/72 pooled
  target+guard (prior <=1/32 pooled rate, not loosened);
  `disc-step_select` false acceptance <=1/24 and success (solved or
  correct abstention) >=20/24 (Day-5 T2 criteria unchanged).
- Repair improvement: G5 minima met and `ecc_beam` solved
  `maxmin_square` strictly greater than `old_beam` solved on the
  same tasks. If `old_beam` already meets the floor and ECC does not
  exceed it, label narrowed as above.
Ceiling: PARTIALLY VERIFIED scoped (exact-consistency beam retention
in the designer discovery families). Structural recovery reported,
not gated; grid success is not structural recovery.

Either sub-claim failing: NOT VERIFIED as scoped for that sub-claim,
failure classified learner / generator / protocol / implementation,
negative preserved, the other sub-claim scored independently. No
threshold weakening after results; a redesigned rerun needs a new
preregistration before data. General native learning and general
autonomous research remain NOT VERIFIED regardless of outcome (one
fresh seed set, designer-supplied families/grammar/library; ceiling
per sub-claim above). The Day-5 T2 and Day-6 OOG labels are not
retroactively upgraded by any outcome here.

## 6. Capability separation

Storage, retrieval, acquisition, and native learning are four
distinct capabilities, evaluated separately. This experiment scores
none of storage (no store is written; retrieval arm is a control,
infrastructure only), acquisition only as counted oracle probes in
the acceptance site (evaluator-supplied clean oracle; autonomous
acquisition NOT VERIFIED, oracle rights assumed not established),
and native learning only as the two scoped sub-claims in §5.
Infrastructure vs cognitive progress and native vs external
contribution reported separately: Pax design of ECC, the supplied
grammar/library, canonical reuse arm, and oracle probes are declared
scaffolding/external; `supplied` and `reuse_canonical` numbers are
never blended into native scores. A pass is evidence about the
criterion in these families, not evidence of Native AGI, not a
runtime integration, and not activation authorisation.

## 7. Costs, provenance, landing

Results artifact carries provenance inside itself: this
preregistration sha256 + commit, implementation commit, seed
formula, run id, environment (node/platform/cpus), timestamps,
branch base, per-arm actual costs, gate figures first. Raw results,
runner, evidence land in frozen order after this preregistration
lands alone on `research/acceptance-discovery-repair`: prereg alone,
then code/evidence, then raw results. Draft PR base
`research/autoresearch-day6` as verification vehicle; CI
latest-per-name on exact head + typecheck via CI; gate-first PR
comment with exact numbers; Instinct package item31 with exact
commits and reproduction commands. Integration decision recorded in
advance: CONSOLIDATE evidence branch-local stacked; no merge
candidate until Instinct item31 + separate integration decision
behind a default-off flag. Next step after this cycle is chosen from
its outcome (criterion adoption decision vs redesigned search),
single mainline continuation created by the parent cycle.
