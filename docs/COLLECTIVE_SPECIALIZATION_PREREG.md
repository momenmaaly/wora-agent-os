# Collective specialization — pre-registration

Date: 2026-12-17. Status: written and committed before any held-out,
transfer, or replication family in this experiment was generated or run.
Experiment code: `experiments/collective/run_specialized.py` (to be written
after this record). Builds on PR #64
(`docs/COLLECTIVE_EVIDENCE_NOFALLBACK.md`,
`experiments/collective/run_nofallback.py`).

## Choice and reason (stated before held-out results)

Chosen: agent specialization in different candidate spaces.
Not chosen: active selection of the next experiment/query.

Reason, from PR #64 evidence only: communicating exactly equalled the
pooled single agent on all three sets (5/8, 5/8, 4/8), and every unsolved
family in PR #64 was of the form `k*mod+abs` with k in {2,3}. That form is
not representable in PR #64's candidate space
`a*p*q + b*p + c*q + d` with `a` in {-2,-1,1,2} and `b,c,d` in -2..2
(it needs `a = 0` and a coefficient of 3). The binding constraint was
candidate-space expressiveness, not which query to ask next: no query
selection can make an agent return a function outside its space.
Specialization is therefore the direction the PR #64 evidence supports.

## Hypothesis

A collective whose agents specialize in different candidate spaces
(multiplicative vs additive, below) solves more held-out families than
the strongest single-space pooled agent (one space, all data pooled,
space selected on development families only), at equal actual
point-evaluation budget cap per family.

Explicit scope assumption: a "single agent" here is one architecture with
one candidate space. A single agent allowed the union of both spaces is
included as a separate simulation-ceiling control
(`pooled_single_union_twostage`); the specialized collective is predicted
NOT to exceed it. If it does, accounting/order effects must be audited
before any claim. Exceeding the best single-space agent while only
matching the union single agent supports specialization-as-coverage, not
a collective advantage beyond what one union-space agent achieves.

## Candidate spaces (primitives as in PR #64 `system2.prims`)

- MULT: `a*p*q + b*p + c*q + d`, a in {-2,-1,1,2}, b,c,d in -2..2
  (24,500 candidates; identical to PR #64).
- ADD: `b*p + c*q + d`, b,c in -4..4, d in -2..2 (19,845 candidates).
- UNION: MULT + ADD sorted by (description length, description), where
  description length is the sum of absolute coefficients, as in PR #64.
- Within each space, candidates are scanned in (description length,
  description) order. Selection among exact fits: minimum
  (description length, description). No fallback anywhere: an empty
  exact-fit set yields the constant-zero function.

## Arms (8 families per set; budget cap 120,000 actual point-evaluations
per family for every arm; actual spent and wall time reported per arm)

1. `pooled_single_bestspace`: all 10 points (blocks A+B), scans the
   dev-selected space in order until the cap.
2. `pooled_single_union`: all 10 points, scans UNION in order until cap.
3. `pooled_single_union_twostage`: scans UNION on block A with 90% of
   the cap, then verifies exact fits on block B in order until the cap.
   Actual spent may be below cap; that is reported, not padded.
4. `independent_specialized`: 8 specialists (space x block x stride
   shard), each scans its shard on its block with cap/8, no exchange.
   Answer from the predeclared responder: MULT, block B, shard 0.
   Other agents' work is spent and counted, as in PR #64.
5. `communicating_specialized`: same 8 specialists; exact-fit sets are
   intersected across blocks within each space, unioned across spaces,
   minimum (description length, description) selected; empty => zero.
6. `shuffled_specialized`: as (5), but block-A specialists receive the
   next family's rule (false evidence); no fallback.

Specialist layout: for each space, its candidate list is split into 2
stride shards; agents are (MULT,A,0),(MULT,A,1),(MULT,B,0),(MULT,B,1),
(ADD,A,0),(ADD,A,1),(ADD,B,0),(ADD,B,1), each with cap/8 = 15,000
point-evaluations = 3,000 candidates on 5 points.

## Development selection (before held-out)

Dev families: `gen_families(seed=101, shifts=[3,-3,4], mods=[5,7,9])`
(the PR #64 training seed; families already known, disclosed).
`pooled_single_bestspace` space = whichever of MULT/ADD solves more dev
families as a pooled single agent at the same cap; tie => MULT.
Dev point-evaluations spent on selection are reported separately and
charged to that arm's total accounting, not hidden.

## Sets (fixed seeds, not inspected during design)

- heldout: seed 505, shifts [3,-3,4], mods [5,7,9]
- transfer_new_primitives: seed 606, shifts [6,-5,2], mods [4,6,11]
- replication: seed 707, shifts [3,-3,4], mods [5,7,9]
- Out-of-range scoring and family generation exactly as PR #64
  (`system2.score`, `system2.gen_families`): solved = out-accuracy 1.0
  on x in 40,42,...,58.

## Gate (checked before interpreting arm comparisons)

- `shuffled_specialized` solves 0/8 on every set. If not, the
  false-evidence control has failed and no collective claim is made;
  the numbers are reported as they fall, with no re-tuning or re-run
  under changed parameters.
- Actual point-evaluations spent per arm per set are reported and must
  not exceed cap x 8 families = 960,000 per set.

## Metrics and decision rule

Primary: solved/8 per arm per set; combined heldout+transfer solved/16.
Secondary: pooled out-accuracy, actual point-evaluations, wall seconds.
Hypothesis supported only if `communicating_specialized` combined
heldout+transfer solved > `pooled_single_bestspace` combined, gate
passes, and the union-ceiling comparison is reported alongside.
Negative or tied results are reported exactly as they fall. No
collective-intelligence or breakthrough claim beyond these numbers.
Agents are programmatic strategies, not independent models.
Signature computation for exact fits (as in PR #64 `scan`) is not counted
in point-evaluations; fit counts are reported so the omission is visible.
