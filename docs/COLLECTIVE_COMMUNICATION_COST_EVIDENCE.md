# Collective active selection — communication cost and dropout evidence

Pre-registration: `docs/COLLECTIVE_COMMUNICATION_COST_PREREG.md`,
committed `fdcd58a` before any family was generated and before the
code was written. Stacked on PR #67
(`research/collective-active-hardening`). Fresh seeds 41018/42018/
43018, 24 families per set; PR #67 parameters frozen. Communication
charged at 32 bytes per transmitted fit record, primary conversion
1 byte = 1 evaluation-equivalent, inside the 120,000/family cap;
bandwidth condition 256 bytes/family; dropout exactly 2 of 8 agents
per family. Code: `experiments/collective/run_communication_cost.py`;
raw results: `experiments/collective/results_communication_cost.json`.

## Gate (reported before arm comparisons, per pre-registration)

**Gate FAILS.** `shuffled_active_charged` solved 2/24 on heldout
(0/24 transfer, 0/24 replication), against the pre-registered
requirement of 0/24 on every set. The two solved heldout families
(`3mod5+abs-3`, `abs-3*mod7`) each used 7 oracle queries: a candidate
fitting the true block B and, coincidentally, the next family's
block A reached the intersection, was uniquely settled, and passed
validation against the true oracle. Per the pre-registration, no
collective claim is made from this experiment; the numbers below are
reported as they fall, with no re-tuning or re-run under changed
parameters. The other gate clauses held: no family or set exceeded
the cap (max set total 2,666,679 of 2,880,000), bandwidth arms stayed
within 256 bytes/family, dropout arms dropped exactly 2 agents per
family.

This is the first shuffled-control leak in the PR #64-#67 line
(0 solved on every earlier set). At 24 families/set with overlapping
primitive classes, a false-evidence candidate coinciding with the
true rule on 5 block-A points is evidently not negligible; future
gates in this line must either use a stricter false-evidence
construction or pre-register a non-zero leak allowance with its
justification before data, not after.

## Arm results (primary = heldout+transfer, solved/48)

| arm | solved | total eval-equiv (incl. comm) | comm bytes | records | oracle queries |
|---|---|---|---|---|---|
| communicating_active_charged | 48/48 | 1,818,226 | 4,608 | 144 | 340 |
| communicating_active_bandwidth | 48/48 | 1,818,226 | 4,608 | 144 | 340 |
| communicating_active_dropout | 24/48 | 2,757,534 | 14,432 | 451 | 175 |
| communicating_active_bandwidth_dropout | 23/48 | 2,783,189 | 7,552 | 236 | 167 |
| pooled_single_union_active_seq | 45/48 | 1,999,417 | 0 | 0 | 316 |
| pooled_single_union_twostage | 48/48 | 5,177,588 | 0 | 0 | 0 |
| independent_active | 24/48 | 5,240,279 | 0 | 0 | 181 |
| shuffled_active_charged | 2/48 | 5,187,300 | 54,496 | 1,703 | 14 |

Per set (solved/24, total): charged 24/24 at 949,124 (heldout),
24/24 at 869,102 (transfer), 24/24 at 953,928 (replication);
bandwidth identical on the primary sets, 24/24 at 953,800 on
replication; dropout 13/24, 11/24, 15/24; bandwidth+dropout 13/24,
10/24, 15/24; active single 22/24, 23/24, 22/24; twostage 24/24 on
every set; independent 10/24, 14/24, 11/24; shuffled 2/24, 0/24,
0/24. Signature subtotals, pooled out-accuracy, wall seconds and
per-family rows are in the raw JSON.

## Reading (descriptive only, because the gate failed)

- Communication charging alone did not erase the numerical margins:
  charged communication is 4,608 bytes on the primary sets, 0.25% of
  the charged arm's total at the conservative 1 byte = 1 evaluation
  rate (at 1/16 and 1/256 rates the primary total is 1,813,906 and
  1,813,636). Rule (a) vs twostage (equal solved, 35.1% of spend)
  and rule (b) vs the identical-algorithm active single (+3 families
  at 90.9% of spend) both hold numerically — but with the gate
  failed, this is not claimed as evidence.
- The 256-byte/family bandwidth limit never bit on the primary sets
  (maximum charged-arm use was 192 bytes on any primary family), so
  the bandwidth arm is identical to the charged arm there; it bit
  only slightly on replication (128 fewer bytes, same solved). A
  bandwidth limit that actually binds in this setup must be below
  ~192 bytes/family; that is a design fact for the next
  pre-registration, not a result about bandwidth robustness.
- Dropout is the real negative: losing 2 of 8 agents for the whole
  family, with no re-sharding, halves primary solved from 48/48 to
  24/48 — far below the active single's 45/48 — while spending more
  (2,757,534), because surviving agents scan to the round limit on
  families whose true candidate sat in a dropped shard. The
  pre-registered dropout-survival criterion (at least the active
  single's solved count) fails by 21 families; combined
  bandwidth+dropout is 23/48. The collective as configured is
  brittle to agent loss: specialization without redundancy or
  takeover is a liability, not robustness.
- Independent (no exchange) solved 24/48 primary, the same count as
  dropout — consistent with dropout destroying exactly the exchange
  advantage on affected families.

## Limits

Programmatic agents, not independent models. The 32-byte wire record
and byte-to-evaluation conversion are stated modelling choices;
sensitivity totals are in the raw JSON. Family form and primitive
classes overlap PR #64-#67 by design. Dropout is whole-family and
known only through absence; no detection, takeover, or redundancy
mechanism was present — that absence is what the dropout arm
measures. No breakthrough or general collective-intelligence claim.
Not merged; merge remains behind an evidence gate.
