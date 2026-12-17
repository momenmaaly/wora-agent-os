# Collective active selection — pre-registration

Date: 2026-12-17. Status: written and committed before any held-out,
transfer, or replication family in this experiment was generated or run.
Experiment code: `experiments/collective/run_active.py` (to be written
after this record). Builds on PR #64
(`docs/COLLECTIVE_EVIDENCE_NOFALLBACK.md`) and PR #65
(`docs/COLLECTIVE_SPECIALIZATION_EVIDENCE.md`, head
`research/collective-specialization@e3e28e2`).

## Choice and reason (stated before held-out results)

Chosen: active selection of the next experiment/query — the remaining
direction named after PR #64, deferred in PR #65 because candidate-space
expressiveness was then the binding constraint.

Reason, from PR #64/#65 evidence only: communicating_specialized tied
the strongest pooled single agent (pooled_single_union 15/16 primary;
union_twostage the same solved with about 10% fewer actual evaluations).
The one primary family no arm solved in PR #65 (`2mod11+abs+6`) is
representable in the ADD space, so its failure is consistent with
spurious exact fits on the fixed 10 training points being selected over
the true rule. Fixed data cannot separate exact fits that agree on all
10 points; choosing the next query where surviving fits disagree can.
Sequential scanning with early stopping additionally tests whether the
fixed full scan of PR #65 wastes evaluations on families identifiable
from a prefix of the candidate order.

Design-tuning disclosure: algorithm parameters below (round size, query
pool, validation points, 10 rounds) were prototyped on the development
seed 101 and the already-reported PR #65 sets (seeds 505/606/707) only.
The held-out/transfer/replication seeds below were not generated or
inspected during design. On those known sets the communicating active
arm solved 8/8 on each at 162,112–443,023 actual point-evaluations per
set vs 864,100–864,155 for union_twostage; this is design evidence, not
a result of this experiment.

## Hypothesis

A communicating collective that (a) scans candidate shards sequentially
in rounds, (b) actively selects the next query point maximising
disagreement (entropy) among surviving exact fits, and (c) stops
scanning once a unique fit survives disambiguation plus validation
queries, exceeds the PR #65 pooled-single union ceiling on the primary
metric: either more solved at no greater actual point-evaluation spend
than pooled_single_union_twostage, or equal solved at materially fewer
actual point-evaluations (predefined: at most 70% of twostage spend),
combined heldout+transfer, at the same per-family cap.

Explicit scope assumption: active arms receive oracle answers at query
points they select (that access is the intervention under test);
non-active arms receive only the fixed blocks A+B, as in PR #64/#65.
A pooled single agent with the same active algorithm
(`pooled_single_union_active_seq`) is included as the simulation-ceiling
control with identical query access. A collective advantage beyond
active selection itself is supported only if the communicating arm also
beats that control on solved, or ties it on solved with fewer actual
evaluations. If the active single matches the collective, the supported
claim is active-selection gain, not collective advantage.

## Candidate spaces and data (as PR #65)

- MULT: `a*p*q + b*p + c*q + d`, a in {-2,-1,1,2}, b,c,d in -2..2.
- ADD: `b*p + c*q + d`, b,c in -4..4, d in -2..2.
- UNION: MULT + ADD sorted by (description length, description).
- Families, blocks A/B (5+5 points), out-of-range scoring (x in
  40,42,...,58; solved = out-accuracy 1.0) exactly as PR #64/#65
  (`system2.gen_families`, `system2.score`). Query pool excludes the
  scoring range.

## Active algorithm (communicating arm)

- 8 specialists as PR #65: (space MULT/ADD) x (block A/B) x (stride
  shard 0/1). Scanning proceeds in up to 10 rounds; each round every
  specialist scans the next 270 candidates of its shard on its 5 block
  points (8 x 270 x 5 = 10,800 point-evaluations per round; maximum
  scan spend 108,000 per family).
- After each round, exact-fit sets are intersected across blocks within
  each space and unioned across spaces (no fallback: empty intersection
  never yields a guessed answer; scanning continues).
- If the intersection is non-empty, active disambiguation: repeatedly
  evaluate every surviving fit at every query-pool point
  Q = {-15,...,39} (charged: |fits| x |Q| point-evaluations per round),
  select the point maximising the entropy of fit predictions (tie:
  smallest x), query the rule there (charged 1, counted in oracle query
  count), and eliminate inconsistent fits. At most 10 queries per
  disambiguation phase; stop when one fit remains or all remaining fits
  agree on all of Q.
- If exactly one fit remains, validation: query the rule at
  {-13,-7,-1,17,23,31,37} in order (charged 2 per point: candidate
  evaluation + oracle query), stopping at the first mismatch. If the
  fit passes all 7, scanning stops and it is the answer. If it fails,
  it is purged from all specialists' fit sets and scanning resumes.
- If several fits remain after disambiguation (agreeing on Q or query
  budget exhausted), scanning stops and the minimum
  (description length, description) fit is the answer.
- If fits are eliminated to empty by queries, they are purged and
  scanning resumes. If 10 rounds exhaust with a non-empty intersection,
  a final disambiguation phase runs and its minimum fit is the answer;
  empty intersection after 10 rounds yields the constant-zero function.

## Arms (8 families per set; cap 120,000 actual point-evaluations per
family for every arm; actual spent, oracle queries, rounds used and
wall time reported per arm)

1. `pooled_single_union`: all 10 points, scans UNION in order to cap.
2. `pooled_single_union_twostage`: PR #65 arm unchanged (scan UNION on
   block A with 90% of cap, verify exact fits on block B to cap).
3. `pooled_single_union_active_seq`: single agent, same sequential
   active algorithm on UNION: rounds of 1,080 candidates on all 10
   points (10,800 evaluations/round, max scan 108,000), same
   disambiguation, validation, stopping and purge rules, identical
   query access. Simulation-ceiling control.
4. `independent_active`: same 8 specialists scan all 10 rounds with no
   exchange and no coordinated early stop (all work counted); the
   predeclared responder (MULT, block B, shard 0) then runs
   disambiguation + validation on its own fit set within the remaining
   cap; empty responder set yields constant zero.
5. `communicating_active_seq`: the active algorithm above.
6. `shuffled_active_seq`: as (5), but block-A specialists receive the
   next family's rule (false evidence); no fallback.

## Sets (fixed seeds, not inspected during design)

- heldout: seed 808, shifts [3,-3,4], mods [5,7,9]
- transfer_new_primitives: seed 909, shifts [6,-5,2], mods [4,6,11]
- replication: seed 1111, shifts [3,-3,4], mods [5,7,9]

## Gate (checked before interpreting arm comparisons)

- `shuffled_active_seq` solves 0/8 on every set. If not, the
  false-evidence control has failed and no collective claim is made;
  numbers are reported as they fall, with no re-tuning or re-run under
  changed parameters.
- Actual point-evaluations per arm per set must not exceed
  cap x 8 families = 960,000 per set.

## Metrics and decision rule

Primary: combined heldout+transfer solved/16 and actual
point-evaluations, communicating_active_seq vs
pooled_single_union_twostage. Hypothesis supported only if gate passes
and either (a) communicating solved > twostage solved with
communicating spend <= twostage spend, or (b) solved equal and
communicating spend <= 70% of twostage spend.
Secondary: solved/8 per set, pooled out-accuracy, actual evaluations,
oracle queries, rounds, wall seconds, and the comparison against
pooled_single_union_active_seq (collective-beyond-active claim only as
defined in the scope assumption) and independent_active.
Negative or tied results are reported exactly as they fall. No
collective-intelligence or breakthrough claim beyond these numbers.
Agents are programmatic strategies, not independent models.
Signature computation for exact fits (as in PR #64 `scan`) is not counted
in point-evaluations; fit counts are reported so the omission is visible.
