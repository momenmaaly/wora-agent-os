# PREREG — discovery replication (fresh-seed, bounded signature scan, strengthened abs guard)

Registered 2026-12-24 (Africa/Cairo), before any replication code or
data. Repo `momenmaaly/wora-agent-os`. Planned branch
`research/discovery-replication` stacked on the landed head of
`research/discovery-search-redesign` (itself stacked on
`research/acceptance-discovery-repair` `8f31b7f`, PR #83; PR #82
`e1a6f5a`, PR #81 `ee6ac7c`, PR #80 `984df17`, PR #74 high-risk
Instinct-first, momen merge decision). Draft PR base
`research/discovery-search-redesign`, verification vehicle only, not a
merge candidate. No merge to main, no activation/deployment/production
config, no spending, publication, secret exposure, or irrecoverable
deletion. Planner Shadow dormant (null default), cognitive loop
default-off, sequence integrity untouched. `llm_assisted` NOT RUN (no
spending authorisation; never simulated). This file is append-only
after freezing; changes are dated amendments. If a design decision
arises that this preregistration does not anticipate, stop and ask —
do not choose first and disclose afterwards. Gate figures print before
arm accuracy. Labels only VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED
/ FAILED, scoped exactly as frozen, no retroactive upgrade, negatives
preserved. Research claim goes to Instinct item33 (next unclaimed,
checked 2026-12-24: items through 32 exist, no item33) for independent
review of exact commits.

## 0. What is being replicated, and the ONE mechanism change

Prior cycle (discovery-search redesign, Instinct item32, local,
landing blocked at registration time): residual-signature-diverse beam
retention (octant residual signature, per-signature cap 8 =
beamWidth/8, exact fits exempt, second-pass fill, signature
computation counted 36 evaluations per scanned candidate) on fresh v2
seeds solved maxmin_square 15/24 vs old L1 beam 12/24, cubic 12/12,
abs_bilinear 6/12 (exactly at guard floor), quartic 12/12, pooled
45/60 vs old 41/60, FA 0, label PARTIALLY VERIFIED scoped; old already
met the floors on that seed set, so the advantage rested on strict
improvement. V1 hard-gate failure (supplied accepted 1/48 pipeline
step) preserved, NOT VERIFIED as scoped. Two weaknesses motivate this
replication: (a) abs_bilinear sat exactly at its 6/12 floor — the
weakest guard, n=12 resolution; (b) the shuffled gate arm was
`budget_exhausted` on 4/84 tasks from unbounded signature scanning
(scanned up to 125,075 candidates on one task), i.e. auxiliary scan
cost is unbounded relative to the 20M/task cap.

This experiment is a fresh-seed replication of the diverse-retention
discovery claim with exactly ONE mechanism change, frozen here:
**bounded signature scan**. Retention is identical to the prior
mechanism (candidate generation/dedup/coefficients/depth 5/beam 64/
429-term library/exact-fit detection/uniqueness probe/caps identical;
greedy scan in old order L1-asc/render-asc; select iff fewer than 8
selected share the octant signature; exact fits exempt) except:

1. At each depth the greedy scan examines at most S = 2048 candidates
   (= 32 x beamWidth, frozen by that ratio principle, §1) in old
   order. Signature computation is charged 36 evaluations per scanned
   candidate, as before, subject to the same 20M cap.
2. If fewer than 64 are selected after the bounded scan, the fill pass
   selects from the already-scanned, cap-skipped candidates in old
   order (no new signature computation, no second charge — the prior
   second pass rescanned and recharged; charging once for computation
   actually performed is the honest ledger, disclosed here). If the
   scanned set itself has fewer than 64 candidates (pool exhausted),
   the beam is that set. Candidates beyond the scan bound are never
   retained at that depth.
3. Exact-fit candidates have L1 residual 0 and sort first, so they
   are always inside the scan bound when present in the pool;
   ambiguity detection among exact fits is preserved.
4. Scan-bound truncation (scan stopped at S with pool remaining and
   beam not yet full from the greedy pass) is recorded per task/depth
   and reported; it is a cost control, never a success criterion.

The claim arm is `diverse_bounded`. The uncapped prior mechanism runs
as `diverse_uncapped` descriptive only on target+guard families
(72 tasks) so bounded-vs-uncapped divergence is measured, not assumed;
it carries no criterion and cannot rescue a bounded failure. Old L1
`old_beam` (frozen `nativeDiscovery`) is the comparator. No floor or
bound is loosened by the scan bound: every §5 rate is the v2 rate or
stricter.

Scope: discovery sub-test only. The pipeline ECC attribution is NOT
re-run: it was attribution-only with no new label in the prior cycle,
its prior PARTIALLY VERIFIED scoped criterion-consistent label
(clean-data only) is unchanged by any outcome here, and re-running it
would spend ~0.6B counted evaluations without changing any claim.
Noisy scope excluded entirely, as before.

## 1. Design-input pricing (separate seeds, truth/status only)

Run before this registration, disclosed as design input, seed domain
`wora-discovery-replication-design-v1` (disjoint from §2), script
`hidden_files/discovery-replication-design/design-input.mjs` (sha256
`c44df68a702fcd4e8ce16004c7a29862917432610f11deadeb45bc1860a0c839`,
5,630 B), importing prior staging generator/lib read-only. No learner
arm was run; pricing used generator truth/status only, plus the
already-reported prior v2 raw scanned-candidate distribution
recomputed from its frozen results.json. No test seed/task/outcome is
reused and no parameter was selected on candidate outcomes.

Abs guard sizing (truth only): abs_bilinear n=96 design draws:
distinct params 96/96, excluded degenerate 0, first parameter in
{-2:17,-1:27,1:28,2:24}, constant training 0, mean mode share 0.0981,
truth terms in 429 library 96/96, truth coefficients within learner
ranges only 52/96 (linear |c| or |d| = 3 in 44/96) — the lowest
in-range incidence of any guard family (cubic 27/48, quartic 22/48 at
their design counts; maxmin 40/96), consistent with abs being the
binding guard in v2 (6/12 at floor). At n=12 the floor-rate Wilson95
interval is [0.254,0.746]; at n=24 it is [0.314,0.686]. The abs guard
is therefore strengthened to n=24 with floor 12/24 (same 0.5 rate,
finer resolution, more exercised hard-incidence draws expected:
~11/24 in-range by design incidence). Other families at design counts:
maxmin n=96 distinct 96/96, in-range 40/96, mode share 0.0885; cubic
n=48 distinct 48/48, in-range 27/48; quartic n=48 distinct 48/48,
in-range 22/48; step_select n=96 distinct 95/96, mode share 0.1204;
constant training 0 everywhere.

Signature-scan pricing (prior v2 raw, disclosed): claim diverse
scanned/task min 285, median 532, p90 2,409, max 2,921, total 80,315,
budget_exhausted 0/84, signature evaluations 2,891,340. Shuffled gate
arm scanned/task min 353, median 1,618, p90 60,427, max 125,075,
total 1,277,061, budget_exhausted 4/84, signature evaluations
45,974,196. Candidate generation arithmetic: setup 229,878 + library
vectors 429x36=15,444; per depth at most 64 states x 429 terms x 4
coefficients x 36 = 3,953,664 evaluations, so generation alone over
5 depths approaches the 20M cap and unbounded signature scanning is
the marginal term that exhausted shuffled tasks. Bound arithmetic:
S=2048/depth caps signature evaluations at 2048x5x36 = 368,640/task
(1.84% of cap); S is frozen as 32 candidates scanned per beam slot
per depth, a ratio principle fixed before replication data, not
fitted to v2 outcomes (v2 claim max total scanned 2,921/task shows
the bound is not priced to bind routinely on claim-like tasks, and
the shuffled tail shows why a bound is needed; whether it binds here
is reported, §4 G4/G5).

## 2. Tasks, counts, seeds

Hashed per-task seeds only:
`seed(kind,i) = uint32BE(SHA256("wora-discovery-replication-v1:" + kind + ":" + i))`.
Fresh domain, distinct from v1/v2/design domains.
Consecutive-seed blocks banned. Auxiliary streams (shuffle,
wrong/random library) derive by domain separation, never
seed+constant. Within-task RNG mulberry32 from the hashed seed only.
No seed selection on outcomes. Seed-formula re-verification and
distinctness asserted per row; parameter diversity table per family
reported from truths only.

Training: 36 examples, inputs uniform distinct in [-6,6]^2, every
task. Held-out: 40 per task (24 extrapolation max|.| in [7,12] + 16
composition, Day-6 OOG style). Overlap training/held-out direct
inputs 0 and exact-key hits 0 asserted. Learner arms receive examples
only; truths, seeds, held-out answers exist only in
generator/scoring code. Truth definitions/ranges unchanged from the
frozen generators; degenerate constant-on-witness-grid truths
excluded and redrawn within the same task stream, counts reported.

Discovery sub-test only (96 tasks):
- `maxmin_square` 24 (`disc-maxmin_square`), target family.
- Guard discovery: cubic_mixed 12, abs_bilinear 24 (strengthened,
  §1), quartic_interaction 12 (`disc-<family>`).
- `step_select` 24 (`disc-step_select`) guard: success is correct
  abstention, false acceptance bounded as in §5.

## 3. Arms and controls (equal caps, actuals counted)

Every discovery task unless stated:
1. `old_beam`: frozen `nativeDiscovery` L1 beam. Comparator.
2. `diverse_bounded`: bounded-scan diverse retention (§0). Claim arm.
3. `diverse_uncapped`: prior uncapped diverse retention, descriptive
   only, target+guard families only (72 tasks). No criterion.
4. `shuffled_diverse`: bounded diverse discovery on label-shuffled
   training (hashed `shuffle-disc` stream). Gate arm: must not solve.
5. `empty` (constant training mode), `retrieval` (exact-key lookup,
   else abstain/0), `supplied` (supplied-grammar G0 exhaustive exact
   search; external/designer contribution, never blended).
6. `wrong_lib_diverse` / `random_lib_diverse`: bounded diverse
   discovery restricted to an 11-term wrong library (Day-5
   construction, hashed `wrong-lib` stream) / 11-term random library
   (hashed `random-lib` stream), same depth/width/caps/signature
   rule/scan bound. Controls isolating library content from retention.
7. `reuse_canonical` descriptive only: frozen old discovery over the
   canonical 11-term library, acquisition fixed cost 45,020,896
   evaluations carried in the ledger, not re-spent. Excluded from
   every claim criterion.
8. `llm_assisted`: NOT RUN, reason no-spending, never simulated.

Solved = exact accept, held-out 40/40, grid-equivalent on
[-15,15]^2 (961/961). False acceptance = accepted and not solved.
For `disc-step_select`, abstention is correct and success = solved or
correct abstention. Structural recovery reported separately from grid
equivalence. Per-family rates with Wilson95 alongside aggregates; an
aggregate at its bound hiding one family carrying the failures is a
failed criterion for that family, concentration named.

Budgets, identical caps for compared arms, actual consumption counted
from the code path and reported per arm (candidate/term/signature/
selection evaluations, wall, peak RSS): discovery cap 20,000,000
counted evaluations and 120,000 ms per task-arm, oracle queries 0 for
every arm. Counted-evaluation envelope for the run <= 7,000,000,000
including gate/certificate/replica/wrong-library-construction
evaluations, wall <= 3 hours. (Priced from v2: discovery diverse+old
pooled ~2.3B/84 tasks; this run 96 tasks plus uncapped descriptive on
72.) Hitting a cap mid-family = that family incomplete, NOT VERIFIED,
not extrapolated. Evaluation counts are descriptive; no efficiency
claim is registered.

## 4. Gates (printed before arm accuracy)

Hard gates — failure stops the run before claim arms, nonzero exit,
gate and control numbers only, no claim-arm scores emitted:
- G1 certificates: every discovery task (including
  `disc-step_select`) certified 0/45,969 G0 programs matching truth
  on witness grid [-15,15]^2 (exhaustive enumeration, scope: no G0
  program equivalent on Z^2). Certificate evaluations counted.
- G2 leakage/seeds: training/held-out direct-input overlap 0,
  exact-key hits 0, seed formula re-verified all rows, derived seeds
  distinct within kind, shuffled outputs a permutation of training
  outputs, constant training outputs 0 tasks, excluded degenerate
  draws reported.
- G3 degenerate/control rates: `shuffled_diverse` solved 0 and false
  acceptance 0 in every family; `empty` mean excess-over-mode
  held-out accuracy <=0.025 pooled and <=0.05 per family; `supplied`
  solved 0 on every family and accepted <=1 per family (the
  incidence-priced bound from PREREG-V2 of the prior cycle, unchanged
  in rate; abs n=24 keeps <=1, stricter in rate).
- G4 binding constraints: maximum observed use vs every cap reported
  (evaluations, wall, library size, signature-scan bound: max scanned
  per depth vs S=2048, truncation task count per arm); a limit that
  never binds labelled untested, not survived; no arm exceeds its cap
  (budget-exhausted is an abstention outcome, counted). Registered
  cost-control expectation, reported not gated: shuffled
  budget_exhausted count vs prior 4/84.

Claim gates — failure labels the claim NOT VERIFIED as scoped
(unexercised is not invalid data), run continues, negative preserved:
- G5 exercised minima: maxmin `diverse_bounded` beam set differs from
  old beam set at >=1 depth on >=8/24 tasks and the signature cap
  skips >=1 candidate at >=1 depth on >=8/24 tasks, old-beam
  abstentions on maxmin >=4/24, and the old-ranking replica matches
  frozen `nativeDiscovery` on every maxmin task (status, program,
  evaluations). Below minimum = claim unexercised, NOT VERIFIED,
  however clean the headline.

## 5. Success criteria (per family, frozen, no looser in rate than v2)

Discovery replication claim passes iff all hold:
- `diverse_bounded` solved maxmin_square >=12/24 (v2 rate 0.5),
  cubic_mixed >=6/12, abs_bilinear >=12/24 (strengthened count, same
  rate), quartic_interaction >=6/12, pooled target+guard >=45/72
  (0.625 rate, ceiling of 0.625x72=45 exactly; v2 pooled floor was
  38/60 at the same rate).
- `diverse_bounded` false acceptance <=1 per target/guard family and
  <=2/72 pooled target+guard (v2 <=2/60; stricter in rate);
  `disc-step_select` false acceptance <=1/24 and success >=20/24.
- Repair improvement: G5 minima met and `diverse_bounded` solved
  maxmin strictly greater than `old_beam` solved on the same tasks.
  If old already meets the maxmin floor and bounded does not exceed
  it, the label is narrowed to criterion-consistent, repair advantage
  NOT VERIFIED on this seed set.
Ceiling: PARTIALLY VERIFIED scoped (bounded-scan
residual-signature-diverse beam retention, designer discovery
families, clean examples, fresh-seed replication). No label upgrade
beyond the prior scoped label is available from this experiment;
`diverse_uncapped` results are descriptive and cannot raise the
label. Claim failing: NOT VERIFIED as scoped, failure classified
learner / generator / protocol / implementation, negative preserved.
No threshold weakening after results; a redesigned rerun needs a new
preregistration before data. General native learning and general
autonomous research remain NOT VERIFIED regardless of outcome. Prior
labels (including pipeline ECC attribution, not re-run here) are not
retroactively upgraded or downgraded by any outcome here.

## 6. Capability separation

Storage, retrieval, acquisition, and native learning are four
distinct capabilities, evaluated separately. This experiment scores
none of storage (no store written; retrieval arm is a control,
infrastructure only), none of acquisition (oracle queries 0;
autonomous acquisition NOT VERIFIED), and native learning only as the
scoped discovery replication claim in §5. Infrastructure vs cognitive
progress and native vs external contribution reported separately: Pax
design of the signature rule and scan bound, the supplied
grammar/library, and canonical reuse are declared
scaffolding/external; `supplied` and `reuse_canonical` numbers are
never blended into native scores. A pass is evidence about retention
in these families, not evidence of Native AGI, not a runtime
integration, and not activation authorisation.

## 7. Costs, provenance, landing

Results artifact carries provenance inside itself: this
preregistration sha256, seed formula, run id, environment
(node/platform/cpus), timestamps, branch/base, per-arm actual costs,
gate figures first. Landing order: the prior discovery payloads land
first (preregs alone, code/evidence, raw results on
`research/discovery-search-redesign`); this replication then stacks
on the landed discovery head in the same frozen order — this
preregistration alone, then code/evidence, then raw results — on
`research/discovery-replication`, draft PR base
`research/discovery-search-redesign` as verification vehicle; CI
latest-per-name on exact head + typecheck via CI; gate-first PR
comment with exact numbers; Instinct package item33 with exact
commits and reproduction commands. Provenance limitation disclosed:
prior prereg push attempts were service-restart interrupted and runs
proceeded locally before landing confirmed, so commit ordering alone
does not prove prereg-before-data for either cycle; provenance rests
on the frozen prereg hashes recorded in results provenance, and the
label ceiling reflects that. Integration decision recorded in
advance: CONSOLIDATE evidence branch-local stacked; no merge candidate
until Instinct item33 + separate integration decision behind a
default-off flag. Next step after this cycle is chosen from its
outcome, single mainline continuation created by the parent cycle.
