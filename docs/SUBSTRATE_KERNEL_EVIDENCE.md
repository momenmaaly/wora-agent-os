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

---

# Cycle 2026-12-19: durable persistence + indexed tag retrieval

Pre-registration: `docs/SUBSTRATE_DURABLE_PREREG.md` (committed aab6bcd
before implementation or data). Fresh seed 20261220 (previous cycle
seed 20261219 numbers above stand as history; raw file now holds this
cycle). Runner: `api-server/node_modules/.bin/tsx
experiments/substrate/run_sealed_eval.mjs 20261220` from repo root.
Authoring-environment disclosure: tsx/node_modules were not installed
there, so the identical runner/store code was executed from a /tmp
mirror under `node --experimental-strip-types` with exactly one
change, the `./substrate.js` import in substrate-persistence.ts
rewritten to `./substrate.ts` (diff-verified; runner and substrate.ts
byte-identical). Tests likewise: 6/6 (substrate.test.ts 4,
substrate-persistence.test.ts 2) from the mirror. Full repo
suite/typecheck not run in the authoring environment; PR CI is the
regression check of record.

## CI state found and fixed

PR #69 head a31f7d6 checked live 2026-12-19: os (0)-(7), api (22),
api (24), client (22), client (24) completed/failure; docker-runtime
success; Vercel success; mergeable_state unstable. Root cause in this
branch: planner.ts called undefined `substrateShadowFor(...)` (3
sites) and `setPlannerSubstrateStore()` did not exist despite the
ADR/PR claim. Fixed on this branch (default no store -> unqueried
shadow report). The prereg-only commit c5dce44 showed the same jobs
failing, which this defect does not explain; whether main is
independently red is decided by CI on the new head, recorded on the
PR. No merge.

## Gate (printed before capability results)

`GATE {"shuffledHits":0,"emptyHits":0,"tamperDetected":true,"roundTripOk":true,"persistenceReloadOk":true,"corruptFileDetected":true,"indexMatchesBruteForce":true,"passed":true}`

## Capability 1 — storage (infrastructure)

200 entries; serialized 109,348 bytes (547/entry); 20 versioned;
provenance 200/200; integrity true; durable file 122,661 bytes
(envelope + checksum); reload 200 entries, headHash match, integrity
true; one flipped payload byte in the saved file detected on load.
Label: PARTIALLY VERIFIED (single-file JSON, single writer, atomic
rename + fsync best-effort, not wired into runtime, no locking/WAL).

## Capability 2 — retrieval (infrastructure; measures retrieval, not learning)

Exact hit-rate 1.0 (200/200), mean 545 bytes scanned. Tag precision
1.0 and recall 1.0 over 100 queries; indexed mean 8,664 bytes scanned
per tag query and 15.34 entries scanned, vs linear baseline 109,028
bytes/query (indexed/linear ratio 0.0795, about 12.6x fewer bytes;
previous cycle linear mean was 108,925 at seed 20261219). Index
result sets equal brute-force expected sets on all 100 queries
(gate). Shadow hit count 5, behaviourChanged false. Wall 132 ms for
the retrieval section in the authoring environment.
Label: PARTIALLY VERIFIED.

## Capability 3 — acquisition (infrastructure, mechanical only)

100 experience records -> 80 entries, 20 repeats versioned, 80/80
candidate, 80/80 experience provenance, 100 acquisitions counted.
Label: PARTIALLY VERIFIED (mechanical ingestion only).

## Capability 4 — native learning (cognitive)

NOT VERIFIED. No held-out transfer or behaviour-change-beyond-
retrieval test run or claimed. Cognitive capability progress this
cycle: none claimed. Infrastructure progress only.

---

# Cycle 2026-12-19: native-learning transfer test

Pre-registration `docs/NATIVE_LEARNING_PREREG.md` committed 6b84ca7
before code/data; evidence `docs/NATIVE_LEARNING_EVIDENCE.md`; raw
`experiments/substrate/results_native_learning.json`. Gate passed on
seeds 20261221-20261223 (exactKeyHits 0, shuffled 0, empty <=0.025,
retention identical). Native 40/40 held-out per seed (24 extrapolation
+ 16 composition) vs retrieval-only 0/0/1 of 40, shuffled 0/40,
retention after fresh-process reload 40/40; llm_assisted NOT RUN
(no-spending; not simulated). Capability 4 label updated: native
learning PARTIALLY VERIFIED scoped to integer bilinear induction
within a designer-supplied class; general native learning NOT
VERIFIED. Infrastructure labels unchanged. Instinct review pending;
no merge.

---

# Cycle 2026-12-19: family-selection / program-grammar induction

Pre-registration `docs/FAMILY_SELECTION_PREREG.md` committed 620ba2a
before code/data; evidence `docs/FAMILY_SELECTION_EVIDENCE.md`; raw
`experiments/substrate/results_family_selection.json`. True family
varied per seed (bilinear/modular/gated/quadratic, each twice, learner
given examples only). Gate passed on seeds 20261301-20261308
(exactKeyHits 0, shuffled <= 0.125, empty <= 0.225 vs 0.25 bound,
retention identical). Native selected the correct family 8/8 and
scored 40/40 held-out per seed (16 extrapolation + 12 composition +
12 aggregation) vs retrieval-only 0-6/40, shuffled 0-5/40, empty
0-9/40, baseline 0-7/40; retention after fresh-process reload 40/40;
llm_assisted NOT RUN (no-spending; not simulated). Capability 4 label
extended: form selection among four declared grammar families +
parameter induction PARTIALLY VERIFIED (scoped); grammar still
designer-supplied, general native learning NOT VERIFIED.
Infrastructure labels unchanged. Instinct review pending; no merge.
