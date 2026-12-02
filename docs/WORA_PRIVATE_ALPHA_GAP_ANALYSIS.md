# WORA Personal — Private Alpha Gap Analysis

Date: 2026-11-30
Baseline: PR #33, commit `eb6218e`, migration 27.

## 1. What is already real

| Capability | Evidence |
| --- | --- |
| Durable mission/task scheduler with leases | Existing scheduler stress and recovery tests; persisted tick evidence. |
| Worker recovery and resource gates | `scheduler-resources.test.ts`, worker tests, readiness API. |
| Backup/restore with isolated boot | `alpha-backup.sh`, `alpha-verify-backup.sh`, `backup-verification.test.ts`. |
| Provider-independent model discovery | `model-registry.ts` supports cloud, Ollama, local OpenAI-compatible, selection and deterministic fallback. |
| Skills/plugins/marketplaces/MCP | `api-server/src/extensions/`, 39 passing tests, `/api/os/extensions`. |
| Bounded research loop | Three real deterministic kernels, leases, manifests, runs, backlog, roadmap. |
| Engineering proposals | Research runs create draft proposal artifacts; nothing is merged or deployed automatically. |

## 2. Material gaps

| Gap | Impact | Priority |
| --- | --- | --- |
| Research kernels are hardcoded in `research-loop.ts` and the manifest table CHECK constraint. | New experiment families require code edits and a migration; the system cannot register a generated experiment type safely. | P0 |
| No registry/catalog surface for experiment kinds. | Agents and operators cannot discover what experiments are available or what each requires. | P0 |
| No real fourth experiment kind to prove extensibility. | The registry would be unverified abstraction. | P0 |
| ~~No measured open-weight model benchmark comparison.~~ | Implemented a four-task local completion benchmark with latency, JSON/tool validity and honest failure states. | Done |
| No persistent runtime is authorized. | 24-hour operation cannot be verified. | P2 / owner |
| Self-improvement already has isolated candidate workspaces, tests, benchmarks, staging/canary and draft PR support. The remaining gap is independent long-horizon regression evidence, not the mechanism. | P2 |
| Long-horizon evaluation is not independent. | Success claims rely on focused tests, not an external evaluation suite. | P2 |
| No experiment generation from discovered gaps beyond keyword mapping. | The loop can generate questions but not new experiment designs. | P1 |

## 3. P0 design decision

Implement a registry with these invariants:

- A kernel declares its kind, label, version, cost tier, split cases, metrics,
  hypothesis template, validation rules and execution function.
- The registry rejects duplicate kinds and unknown kinds.
- Manifest validation uses the registry, not an `if` chain.
- Execution uses the registry, not an `if` chain.
- The database no longer hardcodes the three kinds.
- A real fourth kernel exercises the extension manifest boundary.

The fourth kernel is `extension_manifest_integrity`. It compares:

- baseline: accept every manifest;
- treatment: strict schema, compatibility and permission-sensitivity review;
- ablation: schema validation without permission review.

It measures invalid-manifest rejection, valid-manifest acceptance, high-risk
permission approval and held-out invalid rejection. It uses deterministic
fixtures and does not execute any plugin.

## 4. Non-goals for this slice

- No generated code execution.
- No model training or paid provider call.
- No automatic merge or deployment.
- No claim that a generated hypothesis is a discovery.
- No replacement of the existing research program or extension subsystem.

## 5. Acceptance evidence

- Registry unit tests: duplicate rejection, unknown kind, catalog shape.
- Manifest validation accepts the fourth kind and rejects unknown kinds.
- Fourth kernel runs on declared dev/holdout cases and returns a supported
  result only when all treatment checks pass.
- Migration 28 preserves existing manifests and removes the kind CHECK.
- API catalog returns the registered kernels.
- Full API suite and typecheck pass.
