# PREREG — abs retention repair: residual-signature cap 8 -> 2

Registered 2026-12-29 (Africa/Cairo), before any code or data for this
experiment. Repo `momenmaaly/wora-agent-os`. Planned branch
`research/abs-retention-cap2` stacked on `research/abs-coeff-expansion`
head `eb95d1f0d17bb48cb25bfd78b91078f8adff8882` (draft PR #86,
CI exact head latest-per-name 14/14 success, gate-first comment
8180111927 posted 2026-12-29; itself stacked on
`research/discovery-replication` 163fd28, PR #85; PR #74 high-risk
Instinct-first, momen merge decision). Draft PR base
`research/abs-coeff-expansion`, verification vehicle only, not a merge
candidate. No merge to main, no activation/deployment/production
config, no spending, publication, secret exposure, or irrecoverable
deletion. Planner Shadow dormant (null default), cognitive loop
default-off, sequence integrity untouched. `llm_assisted` NOT RUN (no
spending authorisation; never simulated). This file is append-only
after freezing; changes are dated amendments. If a design decision
arises that this preregistration does not anticipate, stop and ask —
do not choose first and disclose afterwards. Gate figures print before
arm accuracy. Labels only VERIFIED / PARTIALLY VERIFIED /
NOT VERIFIED / FAILED, scoped exactly as frozen, no retroactive
upgrade, negatives preserved. Research claim goes to Instinct item35
(next unclaimed, checked 2026-12-29: items through 34 exist, no
item35) for independent review of exact commits.

## 0. Choice of mechanism, and justification vs alternatives

Prior state: abs coefficient-range expansion (a) completed and landed
(PR #86): gates G1-G5 PASS, abs diverse 28/48 in BOTH base and
expanded-xz ranges, old 26/48 both ranges, range effect exactly 0,
label NOT VERIFIED as scoped, negative preserved. In-range stratum
(|c|<=2 and |d|<=2, truth representable at base range) diverse_base
13/22 vs reuse_canonical 22/22: 9/22 representable abs tasks are
missed by diverse retention while an exact-fit path exists. General
native learning / autonomous research NOT VERIFIED.

Design pricing (separate domain `wora-abs-retention-design-v1`,
2026-12-26, script sha256 772a12ac, log 7460ed7b; generator/truth
only, no learner arm run, no outcome selection; cross-tabs from frozen
abs results e1c18ef0): abs in-range incidence 2,458/4,800 = 0.5121
(analytic (5/7)^2 = 0.5102); abs truth term count 3/4/5 terms
203/1,442/3,155 of 4,800 at max depth 5, so most truths need
near-full-depth paths and a retained-state loss early cannot be
recovered within depth. Candidates priced there: (1) tighten
SIGNATURE_CAP 8 -> 2 (chosen); (2) finer signature — rejected, moves
retention toward old beam (12/22 in-range), wrong direction;
(3) beam width 64 -> 128 — rejected, confounds retention with raw
budget and presses the 20M eval cap (frozen max 16.4M at width 64);
(4) term-class stratified retention and (5) depth-aware reservation —
rejected for now, designer-targeted at abs terms while a generic
mechanism (1) is untested. This registration implements candidate
(1) exactly as priced; no other variant is tested or selected on
these data.

Base coefficient range is used (not expanded-xz): expansion showed
effect exactly 0 with identical solved counts in both ranges, and the
in-range/out-of-range stratum is defined against the base range, so
base range keeps representability attribution clean. The claim is
about retention of representable tasks, not about range.

## 1. Mechanism, exactly

Identical to frozen abs-coeff-expansion discovery at base range
(429-term library, depth 5, beam 64, dedup, exact-fit detection,
uniqueness probe, caps 20M counted evaluations / 120s per task-arm,
diverse = residual-signature octant cap, exact fits exempt, bounded
scan S=2048/depth, signature charged 36/scanned candidate, bounded
fill from scanned skips, coefficient sets constant {+-1..+-5}, all
other terms {+-1,+-2}) except the signature cap becomes a parameter:
- `diverse_cap8`: cap 8 (frozen comparator; default value, must
  reproduce frozen diverse behaviour exactly — asserted in tests).
- `diverse_cap2`: cap 2 (claim arm; at most 2 retained states per
  residual signature in the greedy pass, exact fits exempt, bounded
  fill unchanged).
No other change. Candidate generation order, sorting (L1 asc, render
asc), and tie-breaks unchanged. Old ranking uses the same beam code
with ranking 'old' (equivalence to frozen `nativeDiscovery` asserted
in tests and on maxmin tasks, as before). Priced risk: cap 2 makes
the greedy scan go deeper before filling 64 slots; signature
evaluations are bounded by scan bound 2,048 x 36 = 73,728
evals/depth, 368,640/task worst case, small against the 20M cap.
Scan truncations may appear where cap 8 had none; behaviour is
specified in advance (bounded fill retains scanned skips) and
truncations are reported per arm, not a gate failure by themselves.

## 2. Tasks, counts, seeds

Hashed per-task seeds only:
`seed(kind,i) = uint32BE(SHA256("wora-abs-retention-cap2-v1:" + kind + ":" + i))`.
Fresh domain, distinct from all prior/design domains (including
`wora-abs-retention-design-v1` and `wora-abs-coeff-expansion-v1`).
Consecutive-seed blocks banned. Auxiliary streams derive by domain
separation. Within-task RNG mulberry32 from the hashed seed only. No
seed selection on outcomes. Seed-formula re-verification and
distinctness asserted per row; parameter diversity and
in/out-of-range stratum counts reported from truths only (stratum =
|c|<=2 and |d|<=2 for the linear coefficients params[2],params[3];
defined for every family except step_select where it is reported
descriptively only).

Training 36 examples uniform distinct in [-6,6]^2; held-out 40 (24
extrapolation max|.| in [7,12] + 16 composition), overlap 0 asserted.
Learner arms receive examples only. Truth definitions/ranges unchanged
from frozen generators; degenerate constant truths excluded/redrawn in
stream, counts reported. Clean data only; noisy excluded.

Counts (96 tasks): abs_bilinear 48 (target; expected ~24.5 in-range /
~23.5 out-of-range at priced incidence 0.5121), maxmin_square 24
(guard: retention-advantage family, cap tightening must not regress
it), step_select 24 (guard: correct abstention, false acceptance
bounded). Cubic/quartic omitted by scope as before; omission
disclosed, no pooled claim across omitted families.

## 3. Arms and controls (equal caps, actuals counted)

Abs (48) and maxmin (24), every task:
1. `old_base` — old L1, base range. Frozen comparator.
2. `diverse_cap8` — diverse_bounded cap 8, base range. Frozen
   comparator (the mechanism being repaired).
3. `diverse_cap2` — diverse_bounded cap 2, base range. Claim arm.
4. `shuffled_diverse_cap2` — claim arm on label-shuffled training
   (hashed `shuffle-disc` stream). Gate arm: must not solve.
5. `empty`, `retrieval`, `supplied` (supplied-grammar G0 exhaustive;
   designer contribution, never blended).
Abs only, descriptive controls (no criterion):
6. `wrong_lib_diverse_cap2` / `random_lib_diverse_cap2` — 11-term
   wrong/random library (Day-5 construction, hashed streams),
   claim-arm settings.
7. `reuse_canonical` — frozen old discovery, canonical 11-term
   library, base range, acquisition fixed cost 45,020,896 carried in
   ledger, not re-spent. Representability witness.
Step_select (24): `diverse_cap2`, `shuffled_diverse_cap2`, `empty`,
`retrieval`, `supplied` only (false-acceptance guard scope).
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
evaluations, wall, peak RSS). Equal actual budgets means identical
caps and counted actuals reported per arm; no arm receives a larger
cap. Run envelope <= 9,000,000,000 counted evaluations including
gate/certificate/control-construction, wall <= 3 hours. (Priced from
abs expansion: 6,914,456,532 evals / 2,741,684 ms for 96 tasks with
four main arms; this run has three main arms and cap-2 signature
overhead bounded at 368,640/task.) Hitting a cap mid-family = that
family incomplete, NOT VERIFIED, not extrapolated. Evaluation counts
descriptive; no efficiency claim registered.

## 4. Gates (printed before arm accuracy)

Hard gates — failure stops before claim arms, nonzero exit, gate and
control numbers only, no claim-arm scores:
- G1 certificates: every task certified 0/45,969 G0 programs matching
  truth on witness grid [-15,15]^2. Certificate evaluations counted.
- G2 leakage/seeds: overlap 0, exact-key hits 0, seed formula
  re-verified, derived seeds distinct within kind, shuffled outputs a
  permutation, constant training 0, excluded degenerate reported.
- G3 degenerate/control: `shuffled_diverse_cap2` solved 0 and false
  acceptance 0 in every family; `empty` mean excess-over-mode
  <=0.025 pooled and <=0.05 per family; `supplied` solved 0 every
  family and accepted <=1 per family (rate no looser than before;
  abs n=48 keeps <=1, stricter).
- G4 binding constraints: maximum observed use vs every cap reported
  (evaluations, wall, scan bound max/depth vs S=2048, truncations per
  arm, budget_exhausted per arm); a limit that never binds labelled
  untested; no arm exceeds cap (budget-exhausted is an abstention
  outcome, counted).

Claim gates — failure labels NOT VERIFIED as scoped, run continues,
negative preserved:
- G5 exercised minima: abs in-range stratum >=16/48 and out-of-range
  >=16/48 (priced expectation ~24.5/23.5); `diverse_cap2` beam set
  differs from `diverse_cap8` at >=1 depth on >=8/48 abs tasks and
  cap-2 signature cap skips >=1 candidate at >=1 depth on >=8/48 abs
  tasks (cap-skip tasks were 48/48 under cap 8; under cap 2 skips
  are at least as frequent by construction); old_base replica
  (ranking 'old', base) matches frozen `nativeDiscovery` on every
  maxmin task (status, program, evaluations). Below minimum =
  unexercised, NOT VERIFIED.

## 5. Success criteria (frozen)

Claim passes iff all hold:
- In-range retention repair (primary): `diverse_cap2` abs in-range
  solved at least 4 more than `diverse_cap8` abs in-range solved on
  the same tasks, and `diverse_cap2` in-range solved rate >= 0.70
  (frozen in-range diverse was 13/22 = 0.591 vs reuse 22/22; the
  claim is material recovery of representable misses, not noise).
- Overall abs: `diverse_cap2` abs solved at least 3 more than
  `diverse_cap8` abs solved (no stratum cherry-picking).
- Out-of-range guard: out-of-range `diverse_cap2` solved no more
  than 2 fewer than out-of-range `diverse_cap8` (tightening does not
  harm unrepresentable-stratum behaviour beyond tolerance; no
  out-of-range gain is claimed or required).
- False acceptance: `diverse_cap2` FA <=1/48 abs, <=1/24 maxmin;
  step_select FA <=1/24 and success >=20/24.
- Guard: `diverse_cap2` maxmin solved >=12/24 (prior floor rate)
  and no more than 2 fewer than `diverse_cap8` maxmin.
- G5 minima met.
Retention attribution reported separately: `old_base` abs solved is
reported alongside; if `old_base` >= `diverse_cap2` on abs in-range,
the diverse-retention advantage on abs is NOT VERIFIED even if the
cap-2-vs-cap-8 criteria pass, and the label narrows accordingly.
Ceiling: PARTIALLY VERIFIED scoped (residual-signature cap 2 within
bounded-scan diverse beam at base coefficient range, designer
abs/maxmin families, clean examples). No upgrade of prior
discovery/replication/abs-expansion labels; abs expansion stays
NOT VERIFIED as scoped. Claim failing: NOT VERIFIED as scoped,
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
separately: Pax design of cap tightening/diverse rule, supplied
grammar/library, canonical reuse are scaffolding/external, never
blended into native scores. A pass is evidence about beam retention
in these families, not Native AGI, not runtime integration, not
activation authorisation. Consolidation of cap-2 retention behind a
default-off flag only after Instinct review.

## 7. Costs, provenance, landing

Results artifact carries provenance inside itself: this preregistration
sha256, seed formula, run id, environment, timestamps, branch/base,
per-arm actual costs, gate figures first. Landing frozen order stacked
on `research/abs-coeff-expansion` head eb95d1f0 (verify head first):
create branch `research/abs-retention-cap2` at that head, this
preregistration alone, then code/evidence, then raw results; draft PR
base `research/abs-coeff-expansion` as verification vehicle; CI
latest-per-name on exact head + typecheck via CI; gate-first PR
comment with exact numbers; Instinct item35 with exact commits and
reproduction commands. Provenance limitation disclosed: commit order
does not prove prereg-before-data; frozen hashes carry it. If a push
or comment is interrupted/times out, verify absence before a single
retry. Integration decision in advance: CONSOLIDATE evidence
branch-local stacked; no merge candidate until Instinct item35 +
separate integration decision behind default-off flag.
