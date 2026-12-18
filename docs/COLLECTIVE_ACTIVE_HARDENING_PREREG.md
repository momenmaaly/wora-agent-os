# Collective active selection — hardening pre-registration

Date: 2026-12-18. Status: written and committed before any family in
this experiment was generated or run, and before the experiment code
was written. Stacked on PR #66 (`research/collective-active-selection`,
head `1cf88d8`), whose result this tests: communicating_active_seq
16/16 primary (heldout+transfer, 8 families per set) at 454,325 actual
point-evaluations vs pooled_single_union_twostage 15/16 at 1,728,415
and the identical-algorithm pooled_single_union_active_seq 15/16 at
497,400; shuffled 0/8 on every set. Stated PR #66 limits under test:
one-family primary difference, oracle query access is the intervention,
programmatic agents, exact-fit signature computation uncounted,
parameters tuned on known sets. No parameter is re-tuned here; every
algorithm parameter below is inherited unchanged from PR #66.

## Hypothesis

The PR #66 collective contribution survives hardening: on larger fresh
family sets not used in design, with exact-fit signature computation
counted in the actual resource accounting, the communicating active
collective still (a) beats pooled_single_union_twostage on the primary
metric by the PR #66 rule (more solved at no greater spend, or equal
solved at at most 70% of twostage spend), and (b) shows a collective
contribution beyond active selection itself against the
identical-algorithm active single (more solved, or equal solved at
fewer actual evaluations), combined heldout+transfer.

## What changes vs PR #66 (only these)

1. Larger fresh sets: 24 families per set (was 8), seeds not used in
   any earlier design or reported set (earlier seeds: 101, 202, 303,
   505, 606, 707, 808, 909, 1111).
   - heldout: seed 12018, shifts [3,-3,4], mods [5,7,9], n=24
   - transfer_new_primitives: seed 22018, shifts [6,-5,2],
     mods [4,6,11], n=24
   - replication: seed 32018, shifts [3,-3,4], mods [5,7,9], n=24
   Primary metric: combined heldout+transfer, solved/48.
   Family forms, blocks A/B (5+5), candidate spaces (MULT, ADD,
   UNION), out-of-range scoring (x in 40,42,...,58; solved =
   out-accuracy 1.0), query pool Q = {-15,...,39}, validation points,
   rounds (10), per-round candidate counts, disambiguation rule
   (max prediction entropy, tie smallest x, at most 10 queries per
   phase), purge/resume rules, no-fallback rule, and per-family cap
   (120,000) are exactly as PR #66. Family generation follows the
   same seeded procedure with n=24 unique family names.
2. Signature computation counted: every candidate that exactly fits
   its scanned block incurs a signature computation over
   SIGX = {-20,...,130} (151 point-evaluations), charged to the arm's
   actual spend and to the 120,000 per-family cap, including
   duplicate-signature fits and fits later purged. A candidate is
   started only if spent + block_size + 151 <= cap, so the cap is a
   hard bound on total actual evaluations (point + signature +
   disambiguation + validation + oracle-query charges, each charged
   as in PR #66). Signature evaluations are also reported as their
   own subtotal per arm, so the previously uncounted quantity is
   visible. Wall seconds and fit-record exchanges (communication
   records) are reported per arm; no parallel wall-time claim.
3. Limited/noisy query condition (secondary): two additional arms run
   the identical active algorithm but with oracle access degraded:
   at most 4 oracle queries per family in total (disambiguation and
   validation combined; when the limit is reached no further query is
   made and a unique surviving fit is accepted unvalidated, multiple
   agreeing fits are answered by minimum description as in PR #66),
   and each oracle answer is corrupted with probability 0.10 by
   adding +1 or -1 (equal choice), drawn from a per-family RNG seeded
   900000 + 1000*set_index + family_index, the same seed sequence for
   both limited/noisy arms. Query charges are as in PR #66.

## Arms (cap 120,000 total actual evaluations per family, every arm)

Oracle condition:
1. `communicating_active_seq` — 8 specialists as PR #66.
2. `pooled_single_union_active_seq` — identical-algorithm active
   single, same query access (simulation-ceiling control).
3. `pooled_single_union_twostage` — strongest pooled union baseline,
   PR #65/PR #66 arm unchanged apart from signature charging.
4. `independent_active` — 8 specialists, no exchange, predeclared
   responder (MULT, block B, shard 0), as PR #66.
5. `shuffled_active_seq` — as (1) but block-A specialists receive the
   next family's rule (false evidence); no fallback.

Limited/noisy condition:
6. `communicating_active_limited_noisy` — arm 1 under condition 3.
7. `pooled_single_union_active_limited_noisy` — arm 2 under
   condition 3.

## Gate (checked before interpreting arm comparisons)

- `shuffled_active_seq` solves 0/24 on every set. If not, the
  false-evidence control has failed and no collective claim is made;
  numbers are reported as they fall, with no re-tuning or re-run
  under changed parameters.
- No arm's total actual evaluations (signature included) exceed
  120,000 x 24 = 2,880,000 on any set.

## Metrics and decision rule

Primary: combined heldout+transfer solved/48 and total actual
evaluations (signature included), communicating_active_seq vs
pooled_single_union_twostage (rule (a) above) and vs
pooled_single_union_active_seq (rule (b) above). The hardening
hypothesis is supported only if the gate passes and both rules hold;
each rule's outcome is reported separately either way.
Secondary: solved/24 per set including replication, pooled
out-accuracy, actual evaluations with signature subtotal, oracle
queries, rounds, wall seconds, fit-record exchanges, and the
limited/noisy comparison (communicating vs active single under
degraded oracle access; descriptive, no separate gate).
Negative or tied results are reported exactly as they fall. No
breakthrough or general collective-intelligence claim beyond these
numbers. Agents are programmatic strategies, not independent models.
Family form classes and primitive classes overlap PR #64-#66 by
design; the families themselves, at these seeds and this size, were
not generated or inspected during design.
