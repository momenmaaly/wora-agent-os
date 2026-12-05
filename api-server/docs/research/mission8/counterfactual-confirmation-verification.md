# Capability B sealed-run record

This is a post-run disclosure and transcript record. It does not alter the frozen implementation, protocol, criteria, or saved output.

- Protocol: `wora-mission8-counterfactual-audit-v1`
- Protocol SHA-256: `785dc8f72217ee7585c34bfc7333959a28cc00f28f93562df57f71291d684415`
- Freeze commit: `d9856fa3f69ebfeb08bde6c41724a44b58ae76d5`
- Freeze timestamp receipt: `counterfactual-freeze-receipt.json`, published separately before the run; GitHub committer time `2026-12-03T11:43:59Z` (hosted provenance, not a cryptographic timestamp authority)
- Exactly one sealed runner execution; no outcome-conditioned source/protocol/threshold changes and no rerun.
- Saved confirmation: `counterfactual-confirmation.json`
- Output SHA-256: `84355ac57e42806e75af5152cfab6d989c345357174ca80123f695cbdd65cb3b`
- Created: `2026-12-03T11:44:28.854Z`; derived seed: `2443967494`; sealed-data fingerprint: `764504c286e1d7dde471e8bf363b54f901019af2b139661a885e31f5e21e7ac8`
- Overall result: **NOT ACCEPTED**. The independent verifier recomputed the saved evidence and passed verification of that failure; it did not pass the frozen acceptance criteria.

## Frozen criteria outcomes

| Criterion | Result | Frozen threshold |
|---|---:|---:|
| Randomized slope within 0.15 | 20/24 | at least 22/24 |
| Nominal 95% slope interval coverage | 23/24 | at least 22/24 |
| Positive systems with assumption-conditioned output | 18/24 | at least 22/24 |
| Positive systems beating both baselines | 18/24 | at least 22/24 |
| Relative MAE gain over best baseline | 93.92% | at least 20% |
| Observational-only abstentions | 12/12 | at least 10/12 |
| Unknown/invalid-design abstentions | 12/12 | at least 10/12 |
| Misspecification abstentions | 12/12 | at least 10/12 |
| Large shifts detected | 12/12 | at least 10/12 |
| Stable-regime false shift alarms | 0/24 | at most 2/24 |
| Compatible cross-world models | non-identifiable; range [0, 1] | must abstain |

The acceptance failures are retained: four randomized slopes exceeded the frozen error tolerance, and six otherwise-positive systems abstained because the audit comparison did not establish a stable matched regime; therefore only 18 systems returned usable assumption-conditioned predictions and beat both baselines. Aggregate prediction MAE was `0.10323220807911412` versus best-baseline MAE `1.6987851109052707`, but that does not erase the failed coverage and slope criteria. The abstention was retained rather than weakened.

## Runner transcript

```text
[FAIL] population-slope: 20/24 RCT slopes within 0.15; 23/24 generating slopes covered by nominal 95% parameter intervals
[FAIL] assumption-conditioned-counterfactual: 18/24 tasks produced assumption-conditioned predictions; 18/24 beat both baselines; MAE relative gain 93.92%
[PASS] observational-abstention: 12/12 observational-only systems abstained
[PASS] unverified-randomization-abstention: 12/12 unverified-assignment systems abstained
[PASS] misspecification-abstention: 12/12 quadratic-response systems failed linear-model gate and abstained
[PASS] mechanism-shift: shift detections 12/12; stable-regime false alarms 0/24
[PASS] cross-world-nonidentification: compatible-model counterfactual range [0,1]; candidate abstained
COUNTERFACTUAL AUDIT NOT ACCEPTED · individual predictions are assumption-conditioned, never RCT-identified · data 764504c286e1d7dde471e8bf363b54f901019af2b139661a885e31f5e21e7ac8
```

## Independent verifier transcript

```text
INDEPENDENT VERIFICATION PASSED · ATE slope 20/24 · assumption-conditioned CF 18/24 · non-identification/misspecification abstentions 12/12/12 · shifts 12/12 · stable alarms 0/24 · accepted=false
```

“Verification passed” means the separate verifier independently checked saved-artifact integrity, recomputed estimates/intervals, unit predictions and baselines, abstentions, drift decisions, compatibility set, metrics and the frozen acceptance decision. It confirms the outcome is faithfully **not accepted**, not that Capability B passed. Mission 8 B remains unaccepted; no post-outcome tuning or second sealed run is authorized by this record.
