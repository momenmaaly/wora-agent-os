# PREREG — discovery-search redesign (residual-signature-diverse beam retention)

Registered 2026-12-24 (Africa/Cairo), before any implementation or
data for this experiment. Repo `momenmaaly/wora-agent-os`. Branch
`research/discovery-search-redesign`, stacked on
`research/acceptance-discovery-repair` head
`8f31b7f3f46f50d0cf8b53a173b77de681897544` (draft PR #83, base
`research/autoresearch-day6` `e1a6f5a`, PR #82; PR #81 `ee6ac7c`;
PR #80 `984df17`; PR #79 item26; PR #74 high-risk Instinct-first,
momen merge decision). Heads verified live 2026-12-24 before
registration (PR #83 draft, head `8f31b7f`, base `e1a6f5a`; check
runs on that head read latest-per-name, duplicate in-progress set
from the new branch creation disclosed in EVIDENCE.md).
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
goes to Instinct item32 (next unclaimed, checked 2026-12-24: items
through 31 exist, no item32) for independent review of exact commits.

## 0. Target failure and the ONE frozen mechanism change

Prior cycle (PR #83, Instinct item31): ECC exact-zero beam retention
was falsified for discovery — `maxmin_square` solved 1/24 vs old L1
beam 10/24, pooled target+guard 4/60, label NOT VERIFIED as scoped,
maxmin floor unrepaired. ECC beam ordering must not be reused. The
Day-6 OOG maxmin floor failure (3/8, floor 4/8) therefore remains the
binding discovery gap. ECC acceptance veto (step_select FA 0/48,
clean G0 64/64, noisy 0/32 vs old 32/32) is PARTIALLY VERIFIED scoped
criterion-consistent, clean-data only; it is retained here only as a
clean-data criterion in pipeline attribution (§3), not re-claimed, and
the noisy scope is excluded from this experiment entirely.

ONE mechanism change, frozen here — **residual-signature-diverse beam
retention**: discovery candidate generation, dedup, coefficients,
depth (5), beam width (64), library (429 terms), exact-fit detection,
uniqueness probe signature ([-15,15]^2 step 3), and caps are identical
to the frozen old beam; only retention changes.

1. Candidates at each depth are generated and deduplicated exactly as
   frozen `nativeDiscovery`, then sorted by the old order (aggregate
   L1 residual ascending, state render ascending).
2. Each candidate's residual signature is the 8-tuple of signs
   (-, 0, +) of the residual sums over the eight octant regions of
   the training inputs, region index
   `(x>=0 ? 4 : 0) + (z>=0 ? 2 : 0) + (|x|>=|z| ? 1 : 0)`,
   regions in index order 0..7; an empty region sums to 0.
3. Retention is a greedy scan in old order: select a candidate iff
   fewer than 8 already-selected candidates share its signature
   (cap = beamWidth/8), until 64 are selected or the scan is
   exhausted. Exact-fit candidates (L1 residual 0) are exempt from
   the cap, preserving old ambiguity detection among exact fits.
   If fewer than 64 are selected after the scan, a second pass in
   old order selects unselected candidates regardless of signature
   until 64 or exhaustion. The retained beam is then ordered by
   (L1 ascending, render ascending) as in the old beam.
4. Auxiliary computation is counted: computing one candidate's
   signature costs 36 counted evaluations (one per training example,
   region-sum accumulation), charged to the diverse arm for every
   candidate scanned in either pass, subject to the same evaluation
   cap (exceeding it is `budget_exhausted`). Sorting/selection
   comparisons are counted and reported descriptively for the diverse
   and old-replica arms; wall time is reported actual for every arm.

Hypothesis: old L1 retention fills the beam with near-duplicate
residual shapes (design pricing §1: mean largest octant-signature
share 12.3–28.7 of 64 on maxmin layers), pruning structurally
distinct partial states; capping per-signature share retains distinct
residual shapes at equal candidate generation and equal caps, so
exact completions reachable from diverse partials are found more
often, in particular on `maxmin_square`.

Alternative considered and rejected before data — exact algebraic
subset solving (exhaustive/meet-in-the-middle subset search over the
429-term library with rational coefficient solving): §1 prices it at
118,289,506,335 subsets of size 5 (119,694,306,875 of size <=5)
before coefficient assignments (up to 4^5 per subset) or verification,
and ~851,036,508 triple partial sums for a 2+3 meet-in-the-middle
split, against an equal counted budget of 20,000,000 evaluations per
task. Any exact variant that fits the equal budget must prune by a
heuristic screen, at which point it is no longer exact subset solving
but another retention heuristic with a larger auxiliary-computation
ledger and no equal-budget advantage. It is therefore not the frozen
mechanism; a future cycle may register it only with its screening
rule and full auxiliary counting frozen in advance. Also rejected:
widening the beam / raising caps (buys the floor with budget),
canonical-library reuse as the claim (reuse attribution, descriptive
arm only), ECC beam ordering (falsified, PR #83), extra oracle probes
for discovery (confounds retention with extra data; discovery oracle
queries stay 0).

## 1. Design-input pricing (separate seeds, old mechanisms/truth only)

Run before this registration, disclosed as design input, on seed
domain `wora-discovery-search-design-v1` (disjoint from §2), script
`hidden_files/discovery-search-redesign-design/design-input.mjs`
(sha256 `4b4fc4aadf04f25d7fad400b053750d14976bf0c700b9c9754cf5fa557027e77`,
12,527 B), importing frozen PR #83 staging code read-only. The
candidate diverse mechanism was NOT run; pricing used the old L1 beam
(instrumented replica), old acceptance B, generator/truth status, and
analytic counts only. No test seed, task, or outcome is reused, and
no parameter was selected on candidate outcomes: the octant signature
and cap 8 (= beamWidth/8) are frozen by the concentration principle
below, not by solved counts.

Discovery, old beam (exact fit present in retained beam at some
depth; this is not the solved criterion, which also needs unique
probe signature and grid equivalence):

- `maxmin_square` n=24: old exact-in-beam 12/24, distinct params
  24/24, first parameter a in {-2:4, -1:5, 1:7, 2:8}, truth terms in
  429 library 24/24, truth coefficients within learner ranges only
  10/24 (linear |c| or |d| = 3 in 14/24, so most truths need an
  alternative representation, not the structural term set), constant
  training outputs 0/24, mean training mode share 0.0764, mean
  distinct training outputs 28.79.
- Guards: `cubic_mixed` exact-in-beam 10/12, distinct params 12/12,
  a in {-2:5,-1:3,1:1,2:3}, coefficients in range 8/12, mode share
  0.0903; `abs_bilinear` 7/12, 12/12, a in {-2:5,-1:5,1:1,2:1},
  in range 7/12, mode share 0.0903; `quartic_interaction` 12/12,
  12/12, a in {-2:4,-1:3,1:3,2:2}, in range 5/12, mode share 0.0602.
  Pooled exact-in-beam 41/60, so exact completions exist in the old
  search neighbourhood at above the §5 pooled floor rate (38/60);
  the floor is reachable in principle and discriminates (prior fresh
  seeds: old solved maxmin 10/24, pooled 35/60, both below floor).
- `step_select` discovery guard n=24: old exact-in-beam 0/24,
  distinct params 23/24, constant training 0, mode share 0.1204.
- Beam concentration (maxmin, octant signature, old top-64): depth 1
  mean distinct signatures 13.8, mean largest share 28.7, cap-8
  binds 24/24 tasks; depth 2: 21.4 / 15.5, binds 19/24; depth 3:
  23.5 / 12.3, binds 18/24; depth 4: 17.6 / 19.3, binds 20/23;
  depth 5: 15.4 / 23.2, binds 14/16. Distinct octant signatures in
  old top-512 reach means 57.7 (depth 2) and 75.4 (depth 3), so
  diverse replacements exist inside the already-generated candidate
  pool; the cap will be exercised on essentially every task (gate
  G5 minimum >=8/24 diverged is priced reachable).
- Truth-partial rank in the old candidate pool (best subset of truth
  terms, maxmin): depth 1 rank <=64 on 22/24 (median 17); depth 2
  <=64 on 11/24, 65–512 on 4/24, >512 on 7/24, absent 2/24 (median
  71); depth 3 <=64 on 3/24, absent 13/24 (median 800 where present).
  Retention loss compounds by depth exactly where concentration is
  priced; this is the headroom the mechanism targets. (Diagnostic
  only: solved programs need not be truth subsets, §1 coefficient
  pricing above.)
- Degenerate/shuffled pricing: constant training outputs 0 in every
  family above; shuffled outputs exactly identical to training on
  0 tasks in every family (identity positions maxmin 30/864);
  empty-arm mode share 0.0602–0.1204 by family, so the §4
  excess-over-mode gate (not a raw count) is the degenerate control,
  as in prior cycles. Shuffled solved/FA gates are registered at 0
  per family; a shuffled exact fit would be a hard-gate failure, not
  a bound to loosen after data.

Pipeline attribution pricing (old B only): `step_select` n=48,
stage-1 signature-graded accepts 4/48, old final accepts 0/48,
distinct params 48/48, first parameter in {-3:9,-2:11,-1:7,1:4,2:10,
3:7}, constant training 0, mode share 0.1285, oracle queries 64,
counted evaluations 88,284,612. Exercised minimum for attribution
frozen at stage-1 >=3/48 (§4 G5); below it the pipeline attribution
is unexercised on this seed set, however clean the numbers.

Exact algebraic pricing (analytic): library 429 terms, setup
229,878 evaluations, 1,722 coefficient-bearing singletons,
C(429,5) = 118,289,506,335, subsets size <=5 = 119,694,306,875,
pair partial sums ~1,482,642, triple partial sums ~851,036,508,
equal cap 20,000,000 evaluations/task. See §0 rejection.

## 2. Tasks, counts, seeds

Hashed per-task seeds only:
`seed(kind,i) = uint32BE(SHA256("wora-discovery-search-redesign-v1:" + kind + ":" + i))`.
Consecutive-seed blocks banned. Auxiliary streams (shuffle,
wrong/random library) derive by domain separation (kind strings
below), never seed+constant. Within-task RNG mulberry32 from the
hashed seed only. No seed selection on outcomes. Seed-formula
re-verification and distinctness asserted per row; parameter
diversity table per family (distinct parameter sets and
first-parameter distribution) reported from truths only.

Training: 36 examples, inputs uniform distinct in [-6,6]^2, every
task. Held-out: 40 per task. Discovery held-out as Day-6 OOG:
24 extrapolation (max|.| in [7,12]) + 16 composition `f(f(x,z),w)`,
inputs in [-4,4]^2, w in [-3,3]. Pipeline held-out as Day-5
acceptance: 16 extrapolation (both coordinates |.| in [7,20]),
12 composition, 12 aggregation, inputs in [-8,8]. Overlap
training/held-out direct inputs 0 and exact-key hits 0 asserted.
Learner arms receive examples only, plus counted oracle probes where
the frozen pipeline mechanism spends them; truths, seeds, and
held-out answers exist only in generator/scoring code.

Truth definitions and ranges are copied unchanged from the frozen
generators: discovery families cubic_mixed/abs_bilinear/
maxmin_square/quartic_interaction and step_select from the PR #83
generator (Day-6 OOG / Day-5 lineages); pipeline G0 families
bilinear/modular/gated/quadratic likewise. Degenerate-truth exclusion
(Day-5 v2 rule): a drawn truth constant on witness grid [-15,15]^2 is
excluded and redrawn within the same task stream; excluded draw
counts reported per family, applied uniformly to every family.

Discovery sub-test (84 tasks):
- `maxmin_square` 24 (kind `disc-maxmin_square`), target family.
- Guard discovery: cubic_mixed / abs_bilinear / quartic_interaction
  12 each (`disc-<family>`).
- `step_select` 24 (`disc-step_select`) guard: success is correct
  abstention, false acceptance bounded as in §5.

Pipeline attribution sub-test (112 tasks, clean data only, no noisy
tasks in this experiment):
- `step_select` 48 (kind `pipe-step_select`).
- In-grammar clean G0: bilinear / modular / gated / quadratic 16
  each (`pipe-<family>`).

Total 196 tasks. If compute forces a cut, cut pipeline G0 counts
first by dated amendment before data; never cut `maxmin_square`
discovery or guard families below the §5 denominators.

## 3. Arms and controls (equal caps, actuals counted)

Discovery arms, every discovery task unless stated:
1. `old_beam`: frozen `nativeDiscovery` L1 beam (§0). Comparator.
2. `diverse_beam`: residual-signature-diverse retention (§0). Claim arm.
3. `shuffled_diverse`: diverse discovery on label-shuffled training
   (hashed `shuffle-disc` stream). Gate arm: must not solve.
4. `empty` (constant training mode), `retrieval` (exact-key lookup,
   else abstain/0), `supplied` (supplied-grammar G0 exhaustive exact
   search; external/designer contribution, never blended).
5. `wrong_lib_diverse` / `random_lib_diverse`: diverse discovery
   restricted to an 11-term wrong library (adjusted renders from a
   disjoint shuffled acquisition, Day-5 construction, hashed
   `wrong-lib` stream) / 11-term random library (seeded sample,
   hashed `random-lib` stream), same depth/width/caps/signature rule.
   Controls isolating library content from retention.
6. `reuse_canonical` descriptive only: frozen old discovery over the
   canonical 11-term library (PR #79), acquisition fixed cost
   45,020,896 evaluations carried in the ledger, not re-spent.
   Attribution is reuse, never discovery; excluded from every claim
   criterion.
7. `llm_assisted`: NOT RUN, reason no-spending, never simulated.

Pipeline arms, every pipeline task (attribution only, no new claim):
1. `old_b`: frozen acceptance B from the actual runtime module
   `api-server/src/os/substrate-learning.ts` at the branch base.
2. `ecc_b`: identical B run with ECC final acceptance retained as the
   clean-data criterion (B final-accepts AND training-exact AND
   >=8 probes AND exact on every probe; extra re-scoring evaluations
   36 + probe count charged to `ecc_b`). Same oracle queries/cap.
3. `shuffled_ecc`: ECC-B on label-shuffled training (hashed
   `shuffle-pipe` stream; oracle probes still clean truth, counted).
   Gate arm: must not solve. `shuffled_old` read descriptively.
4. `empty`, `retrieval`, `supplied` as above. `llm_assisted` NOT RUN.

Solved definitions: discovery solved = exact accept, held-out 40/40,
and grid-equivalent on [-15,15]^2 (961/961); pipeline solved = final
accept and held-out 40/40 (clean only). False acceptance = accepted
and not solved. False abstention = abstain on a representable
discovery target/guard task or clean G0 pipeline task; for
`disc-step_select`, abstention is correct and success = solved or
correct abstention. Structural recovery (exact truth term set,
discovery) reported separately from grid equivalence. Per-family
rates with Wilson95 alongside aggregates; an aggregate at its bound
hiding one family carrying the failures is a failed criterion for
that family, concentration named.

Budgets, identical caps for compared arms, actual consumption counted
from the code path and reported per arm (candidate/term/probe/
signature/selection evaluations, oracle queries, wall, peak RSS):
discovery cap 20,000,000 counted evaluations and 120,000 ms per
task-arm, oracle queries 0 for every discovery arm; pipeline cap
6,000,000 counted evaluations and 16 oracle queries per task (old and
ECC share the B run; ECC extra re-scoring counted). Counted-evaluation
envelope for the run <= 8,000,000,000 including gate/certificate/
replica evaluations, wall <= 4 hours. Hitting a cap mid-family = that
family incomplete, NOT VERIFIED, not extrapolated. Evaluation counts
are descriptive; a wall regression voids any efficiency claim, and no
efficiency claim is registered here.

## 4. Gates (printed before arm accuracy)

Hard gates — failure stops the run before claim arms, nonzero exit,
gate and control numbers only, no claim-arm scores emitted:
- G1 certificates: every discovery task (including
  `disc-step_select`) and every pipeline `step_select` task certified
  0/45,969 G0 programs matching truth on witness grid [-15,15]^2
  (exhaustive enumeration, scope: no G0 program equivalent on Z^2);
  every pipeline G0 task has >=1 exact G0 match by the same
  enumeration. Certificate evaluations counted in the envelope.
- G2 leakage/seeds: training/held-out direct-input overlap 0,
  exact-key hits 0, pipeline probe inputs disjoint from training and
  held-out direct inputs, seed formula re-verified all rows, derived
  seeds distinct within kind, shuffled outputs a permutation of
  training outputs, constant training outputs 0 tasks (shuffled
  identity impossible), excluded degenerate draws reported.
- G3 degenerate/control rates, per sub-test: shuffled gate arm
  (`shuffled_diverse` discovery, `shuffled_ecc` pipeline) solved 0
  and false acceptance 0 in every family; `empty` mean
  excess-over-mode held-out accuracy <=0.025 pooled and <=0.05 per
  family (excess = arm accuracy minus mode share of held-out truths
  for that task); `supplied` abstains on every discovery/pipeline-
  step task and solves >=14/16 per clean G0 family.
- G4 binding constraints: maximum observed use vs every cap reported
  (evaluations, oracle queries, wall, library size); a limit that
  never binds labelled untested, not survived; no arm exceeds its
  cap (budget-exhausted is an abstention outcome, counted).

Claim gates — failure labels that (sub-)claim NOT VERIFIED as scoped
(unexercised is not invalid data), run continues, negative preserved:
- G5 exercised minima: discovery `maxmin_square` diverse beam set
  differs from old beam set at >=1 depth on >=8/24 tasks and the
  signature cap skips >=1 candidate at >=1 depth on >=8/24 tasks
  (retention actually exercised; divergence and skips recorded per
  task), old-beam abstentions on `maxmin_square` >=4/24 (repair
  headroom exists), and the old-ranking replica matches frozen
  `nativeDiscovery` on every maxmin task (status, program,
  evaluations); pipeline `step_select` stage-1 accepts >=3/48
  (attribution trigger). Below minimum = that claim/attribution
  unexercised, NOT VERIFIED, however clean the headline.

## 5. Success criteria (per family, frozen, no looser than prior)

Arithmetic correction, explicit: the prior preregistration wrote the
pooled discovery floor as ">=45/72" although target+guard n was
24+36=60, and its runner applied >=45/60 (rate 0.75, stricter than
the intended prior pooled rate 20/32 = 0.625). Here every denominator
matches the actual n in §2, and the pooled floor is the 0.625 rate
applied to n=60: >=38/60 (0.625*60 = 37.5, ceiling 38). Per-family
floors/bounds are the prior rates unchanged, not loosened.

Discovery claim passes iff all hold:
- `diverse_beam` solved `maxmin_square` >=12/24 (prior floor 4/8,
  same rate), each guard family >=6/12 (same rate), pooled
  target+guard >=38/60 (corrected denominator, rate above).
- `diverse_beam` false acceptance <=1 per target/guard family and
  <=2/60 pooled target+guard (prior <=1/32 pooled rate, not
  loosened); `disc-step_select` false acceptance <=1/24 and success
  (solved or correct abstention) >=20/24 (prior criteria unchanged).
- Repair improvement: G5 discovery minima met and `diverse_beam`
  solved `maxmin_square` strictly greater than `old_beam` solved on
  the same tasks. If `old_beam` already meets the maxmin floor and
  diverse does not exceed it, the label is narrowed to
  criterion-consistent, repair advantage over old beam NOT VERIFIED
  on this seed set.
Ceiling: PARTIALLY VERIFIED scoped (residual-signature-diverse beam
retention in the designer discovery families, clean examples).

Pipeline attribution (no new label, prior ECC label unchanged):
reported against the prior clean-data bounds — `ecc_b` false
acceptance `step_select` <=2/48, clean G0 solved >=14/16 per family
and >=60/64 pooled, stage-1 exercised >=3/48 — as attribution
consistency on this seed set only. Meeting them does not re-claim or
upgrade the ECC veto; missing them is reported exactly and scopes
any pipeline reading to this seed set. Noisy scope excluded: no
noisy tasks, no noisy claim either way in this experiment.

Claim failing: NOT VERIFIED as scoped, failure classified learner /
generator / protocol / implementation, negative preserved. No
threshold weakening after results; a redesigned rerun needs a new
preregistration before data. General native learning and general
autonomous research remain NOT VERIFIED regardless of outcome (one
fresh seed set, designer-supplied families/grammar/library; ceiling
above). Prior labels (Day-5 T2, Day-6 OOG, PR #83 acceptance veto and
discovery falsification) are not retroactively upgraded or downgraded
by any outcome here.

## 6. Capability separation

Storage, retrieval, acquisition, and native learning are four
distinct capabilities, evaluated separately. This experiment scores
none of storage (no store is written; retrieval arm is a control,
infrastructure only), acquisition only as counted oracle probes in
the pipeline site (evaluator-supplied clean oracle; autonomous
acquisition NOT VERIFIED, oracle rights assumed not established),
and native learning only as the scoped discovery claim in §5.
Infrastructure vs cognitive progress and native vs external
contribution reported separately: Pax design of the signature rule,
the supplied grammar/library, canonical reuse arm, and oracle probes
are declared scaffolding/external; `supplied` and `reuse_canonical`
numbers are never blended into native scores. A pass is evidence
about retention in these families, not evidence of Native AGI, not a
runtime integration, and not activation authorisation.

## 7. Costs, provenance, landing

Results artifact carries provenance inside itself: this
preregistration sha256 + commit, implementation commit, seed
formula, run id, environment (node/platform/cpus), timestamps,
branch base, per-arm actual costs, gate figures first. Raw results,
runner, evidence land in frozen order after this preregistration
lands alone on `research/discovery-search-redesign`: prereg alone,
then code/evidence, then raw results. Draft PR base
`research/acceptance-discovery-repair` as verification vehicle; CI
latest-per-name on exact head + typecheck via CI; gate-first PR
comment with exact numbers; Instinct package item32 with exact
commits and reproduction commands. Integration decision recorded in
advance: CONSOLIDATE evidence branch-local stacked; no merge
candidate until Instinct item32 + separate integration decision
behind a default-off flag. Next step after this cycle is chosen from
its outcome, single mainline continuation created by the parent cycle.
