# Capability C sealed-run record

This post-run record preserves the frozen result and verifier transcript. It does not modify the candidate, protocol, criteria, generator, or sealed output.

- Protocol: `wora-mission8-reusable-mechanism-discovery-v1`
- Protocol SHA-256: `c452a6a9796f73171b99db3414bac68a8b8c8f4ea30a479406a4a76baca25070`
- Freeze commit: `94553fff8cc6a1e154c483d5935bd59bbf5311c5`
- Separate pre-run receipt: `mechanism-discovery-freeze-receipt.json`; GitHub committer time `2026-12-04T12:02:53Z` (hosted provenance, not a cryptographic timestamp authority)
- One guarded sealed run; no outcome-conditioned code/protocol/threshold changes and no rerun.
- Saved output: `mechanism-discovery-confirmation.json`
- Output SHA-256: `baad7389a4ead949d95b0a9d0f0fc03271fba8a333c8a4320cf12f5c18c06ce2`
- Created: `2026-12-04T12:03:26.864Z`; derived seed: `2330976666`; sealed data fingerprint: `a6b36f5b56b84aec365e5af18a1929c405a8a73bf74ca3f49d3d99e707903b53`
- Result: **ACCEPTED within the bounded finite-grammar synthetic scope**, with one positive-case miss/abstention retained.
- Independent verifier recomputed the saved evidence and accepted the frozen decision.

## Frozen criteria and results

| Criterion | Result | Threshold |
|---|---:|---:|
| Correct evidence-derived `cos(abs(x))` selection | 23/24 | at least 22/24 |
| New-environment applicability on disjoint audit | 23/24 | at least 22/24 |
| Positive systems with test predictions | 23/24 | at least 22/24 |
| Positive systems beating every baseline | 23/24 | at least 22/24 |
| Pooled MAE improvement over best baseline | 97.20% | at least 20% |
| No-shared-mechanism controls abstained | 12/12 | at least 10/12 |
| Drift controls blocked transfer | 12/12 | at least 10/12 |
| Low-evidence controls abstained | 12/12 | at least 10/12 |

Positive candidate MAE was `0.0015727196810969614`; the strongest aggregate baseline was task-specific cubic OLS at `0.056227203208989954`. Other aggregate baseline MAEs: nearest-neighbor memorization `0.061529994808640055`, task-specific linear OLS `0.49327894243766474`, fixed square `0.13120957439325467`, fixed `sin(x²)` `0.4895564687804398`, and fixed `cos(x²)` `0.433507527437156`.

The 24-positive criterion did not clear. One system did not emit the correct bounded shared-form prediction (the saved outcomes contain 23 `cosine-of-absolute` selections and one abstention); it remains a miss, not a reason to relax the threshold or rerun. The three control families each achieved their frozen abstention/blocking threshold. Full case-level data and decisions are retained in the JSON artifact.

## Runner transcript

```text
[PASS] evidence-derived-family-selection: 23/24 selected the held-out cosine(abs(x)) composed form from observations
[PASS] unseen-environment-applicability: 23/24 target environments passed a disjoint audit; 23/24 emitted test predictions
[PASS] baseline-transfer: 23/24 beat every frozen baseline; pooled MAE relative gain 97.20%
[PASS] no-shared-mechanism-abstention: 12/12 incompatible source environments abstained
[PASS] drift-blocking: 12/12 shifted target environments blocked transfer after audit mismatch
[PASS] low-evidence-abstention: 12/12 underidentified trials abstained
MECHANISM DISCOVERY ACCEPTED · finite grammar only; data a6b36f5b56b84aec365e5af18a1929c405a8a73bf74ca3f49d3d99e707903b53
```

## Independent verifier transcript

```text
INDEPENDENT VERIFICATION PASSED · mechanism selection 23/24 · target applicability 23/24 · baseline wins 23/24 · controls abstained/blocked 12/12/12 · accepted=true
```

The verifier independently recomputed the finite-grammar selections, source support/discrimination, target fits/audit gates, saved test predictions, baselines, metrics, deterministic data fingerprint, and frozen acceptance decision. It imports only the frozen data generator for reproducible raw-case regeneration; it does not import the candidate selector or runner. The result is evidence for transfer of a declared, finite-grammar selection procedure to a held-out composed form and target environment. It is **not** open-ended mechanism invention, a physical-science discovery, causal identification, or general intelligence. Mission 8 Capability C remains scoped and synthetic; Capability D remains outstanding.
