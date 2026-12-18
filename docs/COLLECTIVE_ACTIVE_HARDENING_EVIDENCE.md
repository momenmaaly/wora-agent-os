# Collective active selection — hardening evidence record

Date: 2026-12-18. Pre-registration:
`docs/COLLECTIVE_ACTIVE_HARDENING_PREREG.md`
(sha256 `b48ce432a68c493f2dba7a6c4f4b5f8b78022be8a119d38091017d9beadb2841`,
6,227 bytes; committed as `49f6026` before any family in this
experiment was generated and before the experiment code was written).
Experiment: `experiments/collective/run_hardening.py` (self-contained),
raw results `experiments/collective/results_hardening.json`.
Stacked on PR #66 (`research/collective-active-selection`).

Setup in brief: PR #66 algorithm and parameters unchanged (8
specialists, sequential rounds, max-entropy oracle query selection,
7-point validation, purge/resume, no fallback, cap 120,000 per
family), with the three pre-registered hardening changes: 24 fresh
families per set at seeds 12018/22018/32018 (heldout / transfer new
primitives / replication); exact-fit signature computation charged at
151 point-evaluations per exact fit found, inside the cap, reported
as its own subtotal; and a limited/noisy oracle condition (at most 4
queries per family, each answer corrupted with probability 0.10 by
+-1, per-family seeded RNG) applied to the communicating and
identical-algorithm active-single arms.

Gate: `shuffled_active_seq` solved 0/24 on every set (pooled
out-accuracy 0.0458 / 0.1125 / 0.0458). Gate passes. No arm exceeded
the 2,880,000 per-set cap; signature evaluations are included in
every spend figure below.

Results (solved/24, pooled out-accuracy, total actual evaluations
with signature subtotal, oracle queries):

| arm | heldout (12018) | transfer (22018) | replication (32018) |
|---|---|---|---|
| communicating_active_seq | 24, 1.0, 902,315 (sig 16,157), 170 | 24, 1.0, 945,062 (sig 15,704), 170 | 24, 1.0, 947,589 (sig 18,120), 171 |
| pooled_single_union_active_seq | 23, 0.9583, 1,010,460 (sig 5,738), 161 | 22, 0.9167, 1,043,370 (sig 6,040), 156 | 23, 0.9583, 1,042,709 (sig 5,587), 161 |
| pooled_single_union_twostage | 24, 1.0, 2,588,995 (sig 32,465), 0 | 24, 1.0, 2,588,742 (sig 26,727), 0 | 24, 1.0, 2,589,356 (sig 48,471), 0 |
| independent_active | 11, 0.4875, 2,626,778 (sig 33,673), 89 | 11, 0.5167, 2,620,588 (sig 27,935), 80 | 11, 0.4792, 2,632,911 (sig 39,864), 87 |
| shuffled_active_seq | 0, 0.0458, 2,627,032 (sig 35,032), 0 | 0, 0.1125, 2,619,633 (sig 27,633), 0 | 0, 0.0458, 2,632,317 (sig 40,317), 0 |
| communicating_active_limited_noisy | 19, 0.8042, 1,263,387 (sig 20,989), 90 | 17, 0.7542, 1,389,661 (sig 17,667), 88 | 19, 0.8125, 1,375,126 (sig 24,613), 93 |
| pooled_single_union_active_limited_noisy | 17, 0.7208, 1,389,667 (sig 7,097), 85 | 14, 0.6292, 1,529,822 (sig 6,644), 80 | 19, 0.8125, 1,476,226 (sig 7,248), 89 |

Wall seconds (serial simulation, no parallel claim) and fit-record
exchanges are in the raw JSON (communicating wall 0.187-0.203 s per
set; 79-93 fit records exchanged per set in the oracle condition).
A rerun reproduced every solved count, evaluation, signature, and
query figure exactly (wall times excluded).

Reading, exactly as the numbers fall: on the pre-registered primary
metric (combined heldout+transfer, 48 families),
communicating_active_seq solved 48/48 spending 1,847,377 total actual
evaluations (signature included). Against
pooled_single_union_twostage (48/48, 5,177,737), solved is equal at
35.7% of twostage spend, so pre-registered rule (a) holds via its
equal-solved-at-at-most-70% clause; the PR #66 solved-count edge over
twostage does not repeat at this size — twostage also solves 48/48
here — and the surviving advantage over twostage is spend, not
solved count. Against the identical-algorithm active single
(45/48, 2,053,830), the communicating collective solved 3 more
primary families at 90.0% of its spend, so rule (b) holds: a
collective contribution beyond active selection itself, within this
accounting, now on a 3-family rather than 1-family primary difference,
with signature computation counted (16k-18k signature evaluations per
set for the communicating arm, against 6k for the active single;
counting them does not close the gap). Replication agrees in
direction (24/24 vs 23/24 active single, 24/24 twostage).
Independent specialists solved 22/48 primary and shuffled 0/48, so
the result is attributable to exchanged evidence, not query access
alone.

Limited/noisy oracle (secondary, descriptive): both active arms
degrade sharply, as expected when validation answers can be wrong
and only 4 queries are allowed. Communicating solved 36/48 primary
(1,263,387 + 1,389,661 = 2,653,048 evaluations) vs the active single
31/48 (2,919,489): the collective ordering survives degraded oracle
access on the primary sets, at fewer evaluations. On replication the
two limited/noisy arms tie at 19/24 (communicating fewer
evaluations). No gate or claim was pre-registered for this condition.

Limits, stated plainly: agents are programmatic strategies, not
independent models; family form and primitive classes overlap
PR #64-#66 by design (families and seeds are fresh, the classes are
not); active arms receive oracle answers non-active arms do not (that
access is the intervention, and the identical-algorithm active single
is the fair comparison for the collective claim); parameters were
tuned on previously reported sets in PR #66 and inherited unchanged,
not re-tuned here; the limited/noisy condition is one specific
degradation (4 queries, 10% +-1 corruption), not a general robustness
claim; wall time is serial-simulation time. No breakthrough or
general collective-intelligence claim is supported beyond these
numbers.

Reproduce: `cd experiments/collective && python3 run_hardening.py`
(wall times will differ; solved counts, evaluations, signature
subtotals and query counts are deterministic).
