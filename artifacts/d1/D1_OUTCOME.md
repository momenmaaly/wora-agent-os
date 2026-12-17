# D1 gate outcome, recorded

Step 2 of the harness spec was run and stopped there. `gate` and `baselines` exist; there is no solver
interface, no `run`, `score` or `void`, and no sixth exit code. D1 is shelved, and this file is the record
of what the gate measured before it was.

## Verdict: all four domains rejected, on G4

| domain | G1 | G2 | G3 | G4 | gate_report.json sha256 |
|---|---|---|---|---|---|
| sparse-L1 | pass | pass | pass | FAIL | b4aade751dc38a931aa77d48d34e93aeb7d7c3c070a670fc5410365922649c05 |
| sparse-L2 | pass | pass | pass | FAIL | b34dcb91e615edc1b62d5a6f0738e2c477e7a151dc0547fdab87098038fa4385 |
| sparse-N1 | pass | pass | pass | FAIL | 1030ef2aebc831be1bf0c9cbd297af04b41440ae706b29beaecb7df7988b536e |
| sparse-L1-shift | pass | pass | pass | FAIL | 883daab8bb9d57e5d3f0d14c3350cbca07b44353df390285e85048dd5e61a673 |

`artifacts/d1/CRITERION.json` sha256 f93dbb23953c02743e3cdc8277742520bb98e42f506b045b91e6e18ad3fb4542.

G4 measured: alive at 25% of the budget is 133 on all four domains (threshold 50, passes). Alive at 50% is
1 on sparse-L1, sparse-L2 and sparse-L1-shift, and 0 on sparse-N1 (threshold 10, fails).

## The mechanism, which is one mechanism and not four

A single positive observation from a random query eliminates every candidate pair that does not predict it.
The first positive arrives at draw 63, 38, 49 and 63 respectively, and the alive set goes from 112 to 1 in
that one draw. On sparse-N1 no pair predicts an unstructured positive, so the set goes to 0. This is a
property of the representation (conjunctions drawn from a 27-property list), not of the predicates chosen,
so changing the predicates would not have saved the domain.

## Corrections kept in the record rather than tidied away

1. The frozen baseline reaches the criterion at budget **145**, not 160. 160 is the first grid point at or
   above 145 in the 20-step sweep in `fixtures/baseline_budget_curve.txt`. So 0.75 times the measured
   number is 109, not 120. `win_budget_L1` stays at 120 in `CRITERION.json` because the spec fixes it there
   and it must not move after a result is seen; with D1 shelved it no longer decides anything.
   The measurement is in `artifacts/d1/baselines/sparse-L1/baselines.json` as `first_criterion` /
   `first_ceiling`, with both derived budgets recorded.
2. The first pseudo-random generator in the harness was mulberry32. Its seeds are additive offsets of one
   state sequence, so the probe draws and the held-out draws overlapped and sparse-N1's G1 read precision
   1.000. Found before any number was reported; replaced with a hashed counter stream, and every number
   here is from the fixed build.
3. An earlier replay of the frozen transcript filtered the 351 pairs for consistency with the transcript and
   scored 0.006. That replay was wrong, not the transcript. Re-executing the frozen policy against the
   oracle reproduces the published transcript byte for byte (L1 e66165b1..., non-law 2a79dab5...) and
   returns the single true survivor at 1.000/1.000.

## Fixtures

All five hashes in the spec's section 6 reproduce from a clean checkout. `fixtures/D1_baseline_nonlaw_queries.txt`
was not among the attached files; the policy port regenerates it to its stated hash 2a79dab5..., and that
regenerated file is what is committed.
