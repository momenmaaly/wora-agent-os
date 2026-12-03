# Mission 8 capability research handoff

## Previous evidence: preserve as-is

Starting repository commit for Mission 8 work: `ad3428e2bf85474d0017872b12ce217bd685c6c4` on `arena/f1ae422b-wora-agent-os` (the branch already has PR #36 open). Historical artifact digests at start:

- Mission 6 confirmation JSON: `a03cad6fcc42746a33fff00b81c1aa7e9b722f9ef9e09c0b5f8900115af35e56`; failed independent verifier transcript: `07a859b1092a60af31d97a59f1f049e9a1c929973497dfaf3f3771b5b7f08145`.
- Mission 7 confirmation JSON: `32964d510e9536d2d5de613b49d1c0180b102ea65dd6e4083dc583dc0158f6d7`; passing independent verifier transcript: `6c29befe84788435bef99e5e346e385470e012a89f9087f3809e11b0e18c8f02`.
- Mission 6/7 full handoff: `../../causal/confirmation/continuation-engineering-log.md`; frozen protocols, source manifests, timestamp receipt, raw result artifacts, and independent verification transcripts are in `../../causal/confirmation/`.
- Mission 6 runner said ACCEPTED for 96 rows, but separate verifier failed `replay mismatch`: the saved result has no replay property. It is not independently confirmed.
- Mission 7 runner accepted 48 rows and its independent verifier passed: order-3 gain 8.7500, t(11)=31.4002, p=4.0581e-12, 9.50% held-out MSE gain. Its scope is only the declared synthetic VAR families.
- Prior disclosure remains binding: the targeted test command accidentally recomputed the original Mission 7 fixed-seed evaluation once. No original result artifact was changed. Never run either original fixed-seed evaluator or the targeted test that triggers it.
- The frozen UCI bike-demand real-world study was independently verified but returned NOT ACCEPTED. It is a one-city, one-year prediction result and not a scientific discovery.
- Additional SHA-256 fingerprints recorded at Mission 8 start: `continuation-engineering-log.md` `463eea0ca9d60e6e370a0274a783e8b8fa06aec5f7292f668d49c6433374c9c8`; durability test `8abaf82be1ba7d676c2a74d05ffa637d12fe4b385f43759285d439832cb1fefa`; `self-improvement.ts` `a085e620d3a0af941be2b1045b5fd2ef9876fe064bf44751216ed0e2749d262a`.

Mission 8 has not modified any historical Mission 6/7 artifact. At start, `git diff --quiet` confirmed the original evaluation JSON/CSV files unchanged. The ordinary `api-server` test script now excludes `causal-representation-lab.test.ts` and `causal-lag-order-lab.test.ts`; these legacy evaluator tests are separately named `test:legacy-causal-evaluations`. That explicit legacy command was not run.

## Capability A: invariant-mechanism transfer (in progress)

The preregistration is `invariant-transfer-protocol.json`. It tests a narrow capability: discover a unique linear conserved quantity from few transitions in a four-compartment weighted adjacent-exchange system, then use the same null-space learning procedure on a structurally shifted five-component weighted-reaction system. It also requires abstention when evidence leaves multiple invariants possible. This is not open-ended mechanism discovery: the invariant class and vector representation are supplied, and no physical or biological discovery is claimed.

Implemented native TypeScript code:

- `../../../src/os/invariant-discovery.ts` — rank-aware null-space discovery and hidden-state reconstruction; refuses non-unique invariant spaces.
- `../../../src/os/invariant-transfer-data.ts` — deterministic development/validation and sealed-data generator.
- `../../../src/scripts/develop-m8-invariant-transfer.ts` — development and same-family validation only.
- `../../../src/scripts/run-m8-invariant-transfer.ts` — timestamp/hash/clean-tree guarded sealed runner; must not be executed before receipt.
- `../../../src/scripts/verify-m8-invariant-transfer.ts` — separate verifier using cofactor minors, not the candidate learner.
- `../../../src/os/invariant-discovery.test.ts` — focused fabricated-input tests only; no historical benchmark invocation.

Development/validation outcome (not sealed): learner reconstructed 24/24 development and 12/12 same-family validation cases; persistence reconstructed 12/24 and 4/12; a fixed unit-weight conservation baseline reconstructed 4/24 and 1/12. Thus, the code's rank-aware null-space inference improves on frozen task-agnostic baselines even in the familiar family. The decisive test remains transfer to a five-component composed-reaction family. Development artifact `invariant-transfer-development.json` records the rows (SHA-256 `23cbba4f1c26b12632563db08b6d4294bf260effb6f84830014d3a14f496a43b`).

**Capability A outcome:** after the separately pushed GitHub timestamp receipt, the frozen runner executed once and met every threshold: 24/24 exact predictions on the unseen five-component weighted-reaction family versus 5/24 (20.8%) for the stronger of the two prediction baselines; it abstained on all 12 underidentified controls. The independent saved-artifact verifier passed using a separate cofactor-minor calculation. Exact logs and per-task rows are preserved in this directory.

**What this demonstrates—and does not:** a rank-aware null-space algorithm can infer task-specific linear invariants from three or four transition examples and transfer the procedure from single-edge weighted exchanges to composed five-component reactions. The per-task invariant weights themselves were re-inferred, not transferred. This supports a bounded synthetic algorithmic capability, not autonomous invention of the invariant hypothesis class, general intelligence, causal identification, or an empirical scientific discovery. Inputs were already aligned numeric vectors; noise, nonlinear/open systems, and other representations remain untested. GitHub commit time is a public hosted timestamp, not a cryptographic trusted timestamp authority. No code or criteria were changed after outcome; no confirmation rerun occurred.

## Mission 8-B underway; remaining sequence

The source audit found existing population-level intervention/graph modules but no individualized counterfactual residual-abduction path. Capability B now has a narrow native linear-additive estimator, abstention on observational-only input, regime-shift detection, and focused tests. Binary-treatment development and same-family validation are recorded separately in `counterfactual-research-gap.md` and `counterfactual-development.json`. The continuous-dose/confounded confirmation is not frozen and has not been generated. Next: complete its guarded runner and independent verifier, finalize and hash the protocol, timestamp before sealed execution, then preserve/verify the outcome. After B, continue to reusable mechanism composition (C) and leakage-resistant self-correction (D). Mission 8 is not complete until the criteria in the task are met; do not infer broad intelligence from the synthetic A result.
