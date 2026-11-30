# WORA Personal — Private Alpha Master Mission

**Mission:** move WORA Personal from a verified bounded research loop to a
continuously operating, independently researching and safely self-improving
Private Alpha.

**This is not a claim of AGI, ACI or ASI.** Every capability below is labelled
as implemented, tested, independently verified, or still an untested
hypothesis.

## Current state

| Field | Value |
| --- | --- |
| Repository | `momenmaaly/wora-agent-os` |
| Branch | `wora/issue-32-autonomous-rnd-readiness` |
| PR | #33, open, base `wora/personal-autonomous-rnd` |
| Last verified commit | `9186d0f` |
| Migration version | 28 |
| CI | `WORA CI` success on `eb6218e` |
| Working tree | clean at mission start |
| Runtime | ephemeral Kubernetes pod; 4 CPU, 15 GiB RAM, 25 GiB workspace; no Docker daemon, no Kubernetes control path |

## Phase status

| Phase | Status | Evidence |
| --- | --- | --- |
| A — Operational readiness | Implemented and tested | Persisted scheduler ticks, resource observability, pressure gating, readiness/API/UI, isolated backup boot, 120-cycle soak. 24-hour run blocked by infrastructure. |
| B — Persistent private runtime | Blocked on owner infrastructure | Deployment procedure and thresholds documented; no persistent host is authorized. |
| C — Open-weight model ecosystem | Implemented for local benchmarking | Provider-independent registry supports cloud, Ollama and local OpenAI-compatible endpoints, discovery, selection, deterministic fallback and a four-task local completion benchmark. |
| D — Autonomous research engine | Implemented for four kernels; extensible | Registry-backed kernels, fourth real kernel, migration 28, catalog API and tests. |
| E — Self-improvement | Implemented with owner gate | Isolated candidate workspace, patch checks, focused/regression tests, baseline benchmark comparison, staging/canary and draft PR support. No automatic merge or deploy. |
| F — Autonomous operations | Partial | Durable backlog, leases, worker ticks, resource gates and recovery exist. Mission state is now durable in this file. |

## Prioritized backlog

### P0 — unblocked, current

1. **Extensible research-kernel registry** — register kernels by kind, validate
   through the registry, execute through the registry, expose the catalog.
2. **Fourth real kernel** — `extension_manifest_integrity`: measure strict
   manifest validation plus permission sensitivity on declared dev/holdout
   cases. This is a real experiment, not a placeholder.
3. **Migration 28** — remove the hardcoded kind CHECK from
   `os_research_manifests` so registered kernels are not blocked by schema.
4. **Tests** — registry, validation, execution, migration, API catalog.

### P1 — next unblocked

5. **Done:** local model benchmark harness with latency, JSON validity,
   tool-call validity and honest failure states. Cloud/paid providers refused.
6. Persistent-runtime deployment artifacts: health checks, restart policy,
   volume layout, backup/restore, owner-only access. No provisioning.
7. Self-improvement isolation harness already exists (`engineering.ts`,
   `staging.ts`, `self-inspection.ts`); next step is independent regression
   evidence and a long-horizon evaluation.

### P2 — blocked or long-horizon

8. 24-hour sustained operation run — blocked on a persistent isolated host.
9. Independent long-horizon evaluation suite (multi-step tasks, source quality,
   hypothesis quality, reproducibility, recovery, resource efficiency).
10. Paid GPU or paid-provider experiments — require explicit owner approval and
    a written budget cap.

## Completed this cycle

1. Extensible research-kernel registry with four registered kernels.
2. `extension_manifest_integrity` real experiment with dev/holdout fixtures.
3. Migration 28 removes the hardcoded experiment-kind CHECK.
4. `GET /api/os/research-loop/kernels` catalog.
5. Local model benchmark with `POST /api/os/models/benchmark` and
   `GET /api/os/models/benchmarks`; cloud/paid providers refused.
6. Durable mission state and gap analysis.
7. Extensions UI now exposes organization/project policy binding, denied
   permissions and dependency conflicts; docs match the implemented
   task-matched auto-load path.

## Evidence and constraints

- API suite: 725 tests, 720 pass, 5 skipped, 0 fail at the model-benchmark commit.
- Extensions suite: 39 pass.
- Client suite: 71 pass.
- Bounded soak: 120 requested cycles, 125 completed, 74,646 ms, 126 runs, 129
  cycles, real `SIGKILL` restart, backup integrity `ok`.
- No paid infrastructure, paid API, GPU or purchase has been made.
- No merge, production deployment or force-push is allowed without explicit
  owner approval.

## Operating rules

- Prefer extending existing subsystems over creating parallel ones.
- Never weaken tests or owner controls to make readiness pass.
- Record negative and inconclusive results.
- Keep the stable runtime operational while experiments run in isolation.
- Save this file after each meaningful milestone so work can resume after a
  restart.

## Continuation instructions

1. Read this file and `docs/WORA_PRIVATE_ALPHA_GAP_ANALYSIS.md`.
2. Check `git status`, branch, PR #33 and CI.
3. Pick the highest-priority unblocked backlog item.
4. Implement, test, verify and update this file.
5. Commit small changes and push to the existing branch/PR.
6. Continue without waiting for another prompt unless a financial approval or a
   genuine external blocker is reached.
