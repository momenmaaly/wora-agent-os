# ADR: sealed independent evaluation + persistent substrate kernel v0

Date: 2026-12-19. Status: proposed on branch
`research/sealed-substrate-kernel` (base `main` f3e5c58; pre-registration
committed first, c5dce44). Not merged; merge remains behind an evidence
gate and momen's authorization.

## Context

Stage-1 architecture audit (2026-12-19): two systems in one repo/process,
no per-agent LLM loop, no learned neural representations, lab libraries
relearn per evaluation and never reach the runtime, generator/solver/
evaluator in one module with holdouts readable in source, and
self-improvement subset acceptance labelled `proven_improvement`
(FAILED as labelled). Classification KEEP 9 / UPGRADE 11 / REBUILD 5 /
REPLACE 6 / REMOVE 11; nothing VERIFIED on audit alone.

Governing scientific requirement (momen, 2026-12-19): storage,
retrieval, acquisition, and native learning are four distinct
capabilities, evaluated separately. Shadow-mode persistence/retrieval
of synthetic lab results is infrastructure progress, not evidence of
native learning. Infrastructure and cognitive capability progress are
reported separately, always.

## Decision

Add a narrow, reversible substrate kernel beside the OS core:

- `api-server/src/os/substrate.ts`: versioned entry store (concept,
  relation, fragment, macro, causal, schema, policy) with provenance,
  evidence status (candidate/supported/verified/demoted/revoked),
  per-key version history, SHA-256 hash chain, JSON serialize/
  deserialize with integrity verification, and resource accounting
  (entries, serialized bytes, queries, hits, bytes scanned,
  acquisitions).
- Planner shadow query: `setPlannerSubstrateStore()` injects a store;
  `runModelPlanner` attaches a `substrateShadow` report to every
  outcome. It never alters tasks, prompts, provider choice, or
  execution (`behaviourChanged: false`). Default: no store injected,
  report `queried: false`, existing behaviour unchanged.
- Acquisition interface: `acquire(ExperienceRecord)` mechanically
  creates/version candidate entries with experience provenance. It does
  not interpret or generalise.
- Sealed evaluation: `experiments/substrate/sealed_generator.mjs`
  (seed supplied at run time, separate from solver/store code) and
  `run_sealed_eval.mjs` (gate figures before capability results, full
  four-capability run, no subset acceptance).

Interfaces are designed so future work can support learning concepts/
relationships from experience, reusable internal representations,
discovery beyond stored data, cross-domain transfer, and behaviour
change beyond answer retrieval — entry kinds include concept/relation,
evidence status supports promotion/demotion, experience records are the
acquisition input, and the shadow report is the measurement seam any
future behaviour-change claim must beat against retrieval-only
controls. None of those capabilities is claimed here.

## DinD prerequisite check (inspection)

Audit concern confirmed by inspection: `docker-compose.prod.yml` sets
`WORA_WORKSPACE=/app/data/workspace` on the `os-data` volume for api and
os-worker, while the `runtime-docker` (DinD) service mounts only
`runtime-data:/app/data/runtime`. `api-server/src/runtime/providers.ts`
bind-mounts `${dir}:/workspace:rw` where `dir` is under
`WORA_WORKSPACE`; bind sources resolve in the DinD daemon's filesystem,
so a cloud container would mount an empty DinD-local directory, not the
API workspace. Cloud writes would be invisible to host-side file tools.
Labels: workspace sharing in compose deployment FAILED (by inspection);
live container behaviour NOT VERIFIED (no deployment run here); Docker
container isolation spec PARTIALLY VERIFIED (sound flags inspected, not
executed). No isolation claim beyond this. Fix (mount `os-data` into
DinD at the same path, or move cloud workspaces under `WORA_RUNTIME_ROOT`)
is a separate, separately verified step; not silently bundled here.

## Four-capability evaluation matrix

Evidence: `docs/SUBSTRATE_KERNEL_EVIDENCE.md`, raw
`experiments/substrate/results_sealed_eval.json` (seed 20261219).

| Capability | Label | Basis |
|---|---|---|
| 1. Storage integrity/provenance/versioning | PARTIALLY VERIFIED | Sealed run: 200 entries, 20 versioned with history, provenance 200/200, tamper detected, round-trip exact. In-memory/JSON only; no durable DB wiring or crash recovery yet. |
| 2. Retrieval accuracy + resource cost (shadow) | PARTIALLY VERIFIED | Exact hit-rate 1.0 (200/200), tag precision 1.0 (100 queries), mean bytes scanned 545 exact / 108,925 tag (linear scan), shadow report attached, behaviour unchanged. Measures retrieval, not learning. Tag scan is O(n); indexing is future work. |
| 3. Acquisition from new experience | PARTIALLY VERIFIED (mechanical only) | 100 experience records → 80 entries, 20 repeats versioned, all candidate status with experience provenance, no hand-authored entries. Ingestion only; no concept/relationship learning demonstrated. |
| 4. Native learning | NOT VERIFIED | No held-out transfer or behaviour-change-beyond-retrieval test run or claimed. Retrieval-only ceiling stands as the control to beat. |

Cognitive capability progress this increment: none claimed.
Infrastructure progress: substrate kernel + sealed evaluation seam +
planner shadow report + DinD finding confirmed.

## Migration / rollback

Additive only: two new modules, one test file, experiments, docs, and an
optional planner outcome field plus injection point. No schema change,
no existing behaviour change with no store injected. Rollback = revert
the branch / do not merge; removing the injection restores prior
behaviour exactly. Substrate data lives in its own serialized form, not
the OS SQLite store, so no data migration is needed to abandon v0.

## Regression note

New-code tests pass locally (3/3) and the sealed evaluation gate passes.
The full repo suite/typecheck was not run in the authoring environment;
PR CI is the regression check of record and must be green before any
merge decision.
