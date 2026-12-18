# Substrate kernel — sealed evaluation evidence

Pre-registration: `docs/SUBSTRATE_KERNEL_PREREG.md` (committed c5dce44
before any evaluation data was generated). Runner:
`node --experimental-strip-types experiments/substrate/run_sealed_eval.mjs 20261219`.
Raw output: `experiments/substrate/results_sealed_eval.json`.
Generator: `experiments/substrate/sealed_generator.mjs`, separate from
the substrate/solver code; seed supplied at run time.

## Gate (printed before capability results)

`GATE {"shuffledHits":0,"emptyHits":0,"tamperDetected":true,"roundTripOk":true,"passed":true}`

Shuffled-key control 0 exact hits, empty-store control 0 hits, tamper
detected, round-trip exact. Gate passed; capability results follow.

## Capability 1 — storage integrity/provenance/versioning

200 entries; serialized 109,245 bytes (546 bytes/entry); 20 keys
re-inserted → version 2 with prior version in history; provenance
complete 200/200; integrity verification true.
Label: PARTIALLY VERIFIED (JSON/in-memory only, no durable DB wiring).

## Capability 2 — retrieval accuracy and resource cost (shadow mode)

Exact-key hit-rate 1.0 (200/200), mean 545 bytes scanned per exact
query. Tag precision 1.0 over 100 queries, mean 108,925 bytes scanned
per tag query (linear scan over all entries — counted, not hidden).
Shadow query hit count 5, `behaviourChanged: false`. Wall time for the
retrieval section ≈0.3 s in the authoring environment.
This measures retrieval only, not learning.
Label: PARTIALLY VERIFIED.

## Capability 3 — acquisition from new experience

100 sealed experience records → 80 entries created automatically, 20
repeats versioned rather than duplicated, 80/80 candidate evidence
status, 80/80 provenance source `experience`, 100 acquisitions counted.
No hand-authored entries. Mechanical ingestion only; no concept or
relationship learning demonstrated.
Label: PARTIALLY VERIFIED (mechanical acquisition only).

## Capability 4 — native learning

NOT VERIFIED. No held-out transfer or behaviour-change-beyond-retrieval
test was run or is claimed. Any future learning claim must beat the
retrieval-only ceiling measured above, under sealed held-out families.

## Tests

`api-server/src/os/substrate.test.ts`: 3/3 pass in the authoring
environment (storage/versioning/tamper, retrieval/shadow, acquisition).
Full repo suite/typecheck not run in the authoring environment; PR CI
is the regression check of record.

## DinD prerequisite

Workspace sharing in the compose deployment: FAILED by inspection
(DinD mounts `runtime-data` only; cloud bind source is under
`WORA_WORKSPACE` on `os-data`). Live container behaviour NOT VERIFIED.
See `docs/ADR_SUBSTRATE_KERNEL.md`.
