# PREREG — abs linear-coefficient range expansion (x/z only), 2x2 retention x range

Registered 2026-12-25 (Africa/Cairo), before any code or data for this
experiment. Repo `momenmaaly/wora-agent-os`. Planned branch
`research/abs-coeff-expansion` stacked on `research/discovery-replication`
head `163fd284484de37ee920d688305db7ce773bbe75` (draft PR #85, gate-first
comment 8076714280 posted 2026-12-25 night; itself stacked on discovery
redesign `0b8e547`, PR #84; PR #74 high-risk Instinct-first, momen merge
decision). Draft PR base `research/discovery-replication`, verification
vehicle only, not a merge candidate. No merge to main, no
activation/deployment/production config, no spending, publication, secret
exposure, or irrecoverable deletion. Planner Shadow dormant (null
default), cognitive loop default-off, sequence integrity untouched.
`llm_assisted` NOT RUN (no spending authorisation; never simulated).
This file is append-only after freezing; changes are dated amendments.
If a design decision arises that this preregistration does not
anticipate, stop and ask — do not choose first and disclose afterwards.
Gate figures print before arm accuracy. Labels only VERIFIED /
PARTIALLY VERIFIED / NOT VERIFIED / FAILED, scoped exactly as frozen,
no retroactive upgrade, negatives preserved. Research claim goes to
Instinct item34 (next unclaimed, checked 2026-12-25: items through 33
exist, no item34) for independent review of exact commits.

## 0. Choice of mechanism, and justification vs the alternative

Prior state: discovery diverse maxmin 15/24 vs old 12/24, pooled 45/60,
v1 G3 FAIL preserved; fresh-seed replication diverse_bounded maxmin
17/24 vs old 13/24, abs 13/24 = old 13/24, pooled 53/72, FA 0; both
PARTIALLY VERIFIED scoped; general native learning / autonomous
research NOT VERIFIED. Abs is the family with no diverse advantage.

Design pricing (separate domain `wora-abs-design-v1`, script
`hidden_files/abs-design/design-input.mjs` sha256 acb703de, log
49946d5b; generator/truth/status only, no learner arm run; cross-tabs
from frozen replication results): truth coefficients in learner range
(non-const |c|<=2, const <=5) abs 109/192, analytic (5/7)^2=0.5102;
frozen replication abs diverse=old 10/15 in-range and 3/9 out-of-range,
reuse_canonical 15/15 in-range, 0/9 out. Branching depth-1: base 1,722
candidates; x/z-only coefficient expansion to {+-1,+-2,+-3} gives 1,726
(+0.23%); all-nonconst expansion 2,578 (+49.7%).

Chosen: candidate (a) — expand ONLY the linear terms `x` and `z` to
coefficients {+-1,+-2,+-3}; every other non-constant term keeps
{+-1,+-2}, constant keeps {+-1..+-5}. Justification vs candidate (b)
(retention repair for representable abs misses): (a) is a single,
exactly specified mechanism change with priced near-zero branching
cost and priced exercised incidence (out-of-range stratum ~49% of abs
draws, where the truth is unrepresentable by construction today and
reuse solves 0/9); (b) is not yet a specified mechanism — signature
strata/cap variants would need their own design pricing to avoid
choosing a variant on the frozen misses it targets, and it cannot
address the out-of-range half of abs draws at all. (a) alone cannot
explain in-range 10/15 vs reuse 15/15; that gap is measured here by
stratification and remains the registered motivation for a later (b)
if (a) passes or fails. Truth representable 100% under expanded range
is designer scaffolding (the expansion is chosen knowing c,d in
[-3,3]); the label is scoped accordingly and no general-discovery
claim is made.

Design: 2x2 factorial on abs and maxmin — retention {old L1,
diverse_bounded} x coefficient range {base, expanded-xz} — so the
range effect (expanded vs base within retention) and the retention
effect (diverse vs old within the SAME expanded range) are separately
attributable. The old-beam same-range comparator is mandatory: an
expanded-diverse gain over base-old alone would confound
representability with retention.

## 1. Mechanism, exactly

Identical to frozen replication discovery (429-term library, depth 5,
beam 64, dedup, exact-fit detection, uniqueness probe, caps 20M
counted evaluations / 120s per task-arm, diverse = residual-signature
octant cap 8, exact fits exempt, bounded scan S=2048/depth, signature
charged 36/scanned candidate) except coefficient sets:
- base: constant {+-1,+-2,+-3,+-4,+-5}, all other terms {+-1,+-2}
  (frozen).
- expanded-xz: constant unchanged, terms with render exactly `x` or
  `z` {+-1,+-2,+-3}, all other terms {+-1,+-2}.
No other change. Candidate generation order, sorting (L1 asc, render
asc), and tie-breaks unchanged; coefficient iteration order within a
term is ascending as listed. Old ranking uses the same beam code with
ranking 'old' (equivalence to frozen `nativeDiscovery` at base range
asserted in tests and on maxmin tasks, as in replication).

## 2. Tasks, counts, seeds

Hashed per-task seeds only:
`seed(kind,i) = uint32BE(SHA256("wora-abs-coeff-expansion-v1:" + kind + ":" + i))`.
Fresh domain, distinct from all prior/design domains. Consecutive-seed
blocks banned. Auxiliary streams derive by domain separation.
Within-task RNG mulberry32 from the hashed seed only. No seed
selection on outcomes. Seed-formula re-verification and distinctness
asserted per row; parameter diversity and in/out-of-range stratum
counts reported from truths only (stratum = |c|<=2 and |d|<=2 for the
linear coefficients; defined for every family from params[2],params[3]
except step_select where it is reported descriptively only).

Training 36 examples uniform distinct in [-6,6]^2; held-out 40 (24
extrapolation max|.| in [7,12] + 16 composition), overlap 0 asserted.
Learner arms receive examples only. Truth definitions/ranges unchanged
from frozen generators; degenerate constant truths excluded/redrawn in
stream, counts reported. Clean data only; noisy excluded.

Counts (96 tasks): abs_bilinear 48 (target; expected ~24 in-range /
~24 out-of-range at priced incidence 0.5102), maxmin_square 24 (guard:
retention-advantage family, expansion must not regress it),
step_select 24 (guard: correct abstention, false acceptance bounded).
Cubic/quartic omitted by scope: already 12/12 and 11/12 in replication
and not the binding weakness; omission disclosed, no pooled claim
across omitted families.

## 3. Arms and controls (equal caps, actuals counted)

Abs (48) and maxmin (24), every task:
1. `old_base` — old L1, base range. Frozen comparator.
2. `diverse_base` — diverse_bounded, base range. Frozen claim arm.
3. `old_expanded` — old L1, expanded-xz. Same-range comparator.
4. `diverse_expanded` — diverse_bounded, expanded-xz. Claim arm.
5. `shuffled_diverse_expanded` — claim arm on label-shuffled training
   (hashed `shuffle-disc` stream). Gate arm: must not solve.
6. `empty`, `retrieval`, `supplied` (supplied-grammar G0 exhaustive;
   designer contribution, never blended).
Abs only, descriptive controls (no criterion):
7. `wrong_lib_diverse_expanded` / `random_lib_diverse_expanded` —
   11-term wrong/random library (Day-5 construction, hashed streams),
   claim-arm settings.
8. `reuse_canonical` — frozen old discovery, canonical 11-term
   library, base range, acquisition fixed cost 45,020,896 carried in
   ledger, not re-spent.
Step_select (24): `diverse_expanded`, `shuffled_diverse_expanded`,
`empty`, `retrieval`, `supplied` only (false-acceptance guard scope).
`llm_assisted`: NOT RUN, no-spending, never simulated.

Solved = exact accept, held-out 40/40, grid-equivalent [-15,15]^2
961/961. False acceptance = accepted and not solved. Step success =
solved or correct abstention. Structural recovery reported separately
from grid equivalence. Per-family and per-stratum (abs in/out) rates
with Wilson95; an aggregate at its bound hiding one stratum/family
carrying failures is a failed criterion for that stratum/family.

Budgets: identical caps 20,000,000 counted evaluations and 120,000 ms
per task-arm, oracle queries 0; actual consumption counted from the
code path and reported per arm (candidate/term/signature/selection
evaluations, wall, peak RSS). Run envelope <= 9,000,000,000 counted
evaluations including gate/certificate/control-construction, wall
<= 3 hours. (Priced from replication: 6,311,962,337 evals / 2,913,738 ms
for 96 tasks with more arms; this run has fewer arms per task but abs
count doubled.) Hitting a cap mid-family = that family incomplete,
NOT VERIFIED, not extrapolated. Evaluation counts descriptive; no
efficiency claim registered.

## 4. Gates (printed before arm accuracy)

Hard gates — failure stops before claim arms, nonzero exit, gate and
control numbers only, no claim-arm scores:
- G1 certificates: every task certified 0/45,969 G0 programs matching
  truth on witness grid [-15,15]^2. Certificate evaluations counted.
- G2 leakage/seeds: overlap 0, exact-key hits 0, seed formula
  re-verified, derived seeds distinct within kind, shuffled outputs a
  permutation, constant training 0, excluded degenerate reported.
- G3 degenerate/control: `shuffled_diverse_expanded` solved 0 and
  false acceptance 0 in every family; `empty` mean excess-over-mode
  <=0.025 pooled and <=0.05 per family; `supplied` solved 0 every
  family and accepted <=1 per family (rate no looser than replication;
  abs n=48 keeps <=1, stricter).
- G4 binding constraints: maximum observed use vs every cap reported
  (evaluations, wall, scan bound max/depth vs S=2048, truncations per
  arm, budget_exhausted per arm); a limit that never binds labelled
  untested; no arm exceeds cap (budget-exhausted is an abstention
  outcome, counted).

Claim gates — failure labels NOT VERIFIED as scoped, run continues,
negative preserved:
- G5 exercised minima: abs out-of-range stratum >=16/48 and in-range
  >=16/48 (priced expectation ~24/24); diverse_expanded beam set
  differs from old_expanded at >=1 depth on >=8/48 abs tasks and
  signature cap skips >=1 candidate at >=1 depth on >=8/48 abs tasks;
  old_base replica (ranking 'old', base) matches frozen
  `nativeDiscovery` on every maxmin task (status, program,
  evaluations). Below minimum = unexercised, NOT VERIFIED.

## 5. Success criteria (frozen)

Claim passes iff all hold:
- Range effect: `diverse_expanded` abs solved >=28/48 and at least
  4 more than `diverse_base` abs solved on the same tasks.
- Stratum attribution: out-of-range `diverse_expanded` solved at
  least 3 more than out-of-range `diverse_base`; in-range
  `diverse_expanded` solved no more than 2 fewer than in-range
  `diverse_base` (expansion does not harm representable tasks).
- False acceptance: `diverse_expanded` FA <=1/48 abs, <=1/24 maxmin;
  step_select FA <=1/24 and success >=20/24.
- Guard: `diverse_expanded` maxmin solved >=12/24 (replication floor
  rate) and no more than 2 fewer than `diverse_base` maxmin.
- G5 minima met.
Retention attribution reported separately, not a pass condition for
the range claim: if `old_expanded` abs solved >= `diverse_expanded`
abs solved, the retention advantage on abs under expanded range is
NOT VERIFIED and the label narrows to range effect only; if
`diverse_expanded` > `old_expanded`, retention advantage on abs is
reported as scoped descriptive improvement within this design.
Ceiling: PARTIALLY VERIFIED scoped (x/z linear-coefficient range
expansion {+-1,+-2,+-3} within bounded-scan diverse beam, designer
abs/maxmin families, clean examples; truth representability under
expanded range is designer scaffolding). No upgrade of prior
discovery/replication labels. Claim failing: NOT VERIFIED as scoped,
failure classified learner/generator/protocol/implementation,
negative preserved. No threshold weakening after results; redesign
needs new preregistration. General native learning and general
autonomous research remain NOT VERIFIED regardless.

## 6. Capability separation

Storage, retrieval, acquisition, native learning evaluated separately.
This experiment scores none of storage (no store written; retrieval
is a control), none of acquisition (oracle 0; autonomous acquisition
NOT VERIFIED), native learning only as the scoped claim in section 5.
Infrastructure vs cognitive and native vs external reported
separately: Pax design of expansion/diverse rule, supplied grammar/
library, canonical reuse are scaffolding/external, never blended into
native scores. A pass is evidence about coefficient-range
representability in these families, not Native AGI, not runtime
integration, not activation authorisation. Consolidation of diverse
retention behind a default-off flag only after Instinct review.

## 7. Costs, provenance, landing

Results artifact carries provenance inside itself: this preregistration
sha256, seed formula, run id, environment, timestamps, branch/base,
per-arm actual costs, gate figures first. Landing frozen order stacked
on `research/discovery-replication` head 163fd28 (verify head first):
this preregistration alone, then code/evidence, then raw results, on
`research/abs-coeff-expansion`; draft PR base
`research/discovery-replication` as verification vehicle; CI
latest-per-name on exact head + typecheck via CI; gate-first PR
comment with exact numbers; Instinct item34 with exact commits and
reproduction commands. Provenance limitation disclosed: commit order
does not prove prereg-before-data; frozen hashes carry it. If a push
or comment is interrupted/times out, verify absence before a single
retry. Integration decision in advance: CONSOLIDATE evidence
branch-local stacked; no merge candidate until Instinct item34 +
separate integration decision behind default-off flag.
