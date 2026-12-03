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
| Last verified commit | `43eb0db` |
| Migration version | 29 |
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
| F — Autonomous operations | Implemented and bounded-verified | Durable master-mission runtime (migration 29), persistent objectives/milestones/backlog, automatic next-task selection, restart reconciliation, budget/resource/model gates and recovery items. A 30-minute real-worker run completed 428 items with 0 duplicate missions and recovered from `SIGKILL`; a 2-minute run completed 45/45 and finished the master mission. 24-hour continuous operation remains blocked on a persistent host. |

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

## Durable mission runtime (implemented and tested)

- Migration 29 adds `os_master_missions`, `os_master_mission_versions`,
  `os_master_mission_objectives`, `os_master_mission_milestones`,
  `os_master_mission_backlog` and `os_master_mission_events`.
- `api-server/src/os/mission-runtime.ts` registers/versions a master mission,
  reconciles linked missions, selects the next unblocked backlog item, creates
  a real mission through the existing orchestrator, and records evidence.
- The durable worker calls the runtime before scanning the mission queue, so a
  newly selected item executes in the same worker cycle.
- Failed non-recovery items create one alternative recovery item. Retryable
  infrastructure/model failures retry up to `max_attempts`. A failed recovery
  item is blocked rather than looped.
- The orchestrator now rejects a result whose task lease expired or was
  reassigned before commit.
- The execution budget now includes a monthly estimated-spend cap (default USD
  30) and counts `mission-runtime` missions as autonomous work.
- API: `GET /api/os/mission-runtime`, `POST /api/os/mission-runtime/register`,
  `POST /api/os/mission-runtime/seed`, `POST /api/os/mission-runtime/tick`,
  backlog add/retry and master status. All mutations require admin/owner.
- The `os-worker` script now holds a ref'ed keep-alive handle. The worker-loop
  sleep timer is unref'ed, so without that handle Node exited between cycles.
- `mission-runtime-process.test.ts` starts the API and worker as real processes
  over one SQLite file, restarts the API, kills the worker during a real
  `web.fetch_read` task, restarts it, and verifies three completed items with no
  duplicate missions.
- Tests: 8 runtime tests, 1 HTTP/RBAC test and the monthly budget test pass;
  migrations, worker and mission end-to-end suites pass.

## Completed this cycle

1. Extensible research-kernel registry with four registered kernels.
2. `extension_manifest_integrity` real experiment with dev/holdout fixtures.
3. Migration 28 removes the hardcoded experiment-kind CHECK.
4. `GET /api/os/research-loop/kernels` catalog.
5. Local model benchmark with `POST /api/os/models/benchmark` and
   `GET /api/os/models/benchmarks`; cloud/paid providers refused.
6. Durable master-mission runtime with persistent objectives, milestones,
   backlog, evidence, automatic continuation and recovery items.
7. Monthly estimated-spend cap and runtime budget accounting.
8. Extensions UI now exposes organization/project policy binding, denied
   permissions and dependency conflicts; docs match the implemented
   task-matched auto-load path.
9. Worker liveness fix so the real worker cannot exit between cycles when its
   sleep timer is unref'ed.
10. Real process-boundary proof and a bounded 30-minute soak with a real
    `SIGKILL`, recovery, scheduler ticks, resource samples and zero duplicate
    missions.

## Evidence and constraints

- Durable runtime suite: 9/9 pass (8 runtime + 1 HTTP/RBAC).
- New process-boundary test: 1/1 pass. Existing process recovery: 1/1 pass.
  Existing process fault matrix: 5/5 pass. Worker unit: 4/4 pass.
  Local-worker process: 2/2 pass.
- Budget suite: 6/6 pass, including the monthly cap.
- Full API suite: 736 tests, 731 pass, 5 skipped, 0 fail, 98.8 s.
- Typecheck exit 0. Production build exit 0.
- 30-minute mission soak: 452 seeded, 428 completed, 429 real missions, 0
  duplicate assignments, 430 scheduler ticks, 0 failed ticks, 2 worker starts,
  real `SIGKILL` recovery in 9,078 ms, 0 USD estimated cost, master still
  durable at the 30-minute bound.
- 2-minute mission completion soak: 45/45 completed, 45 real missions, 0
  duplicate assignments, 47 scheduler ticks, real `SIGKILL` recovery in
  7,042 ms, master mission `completed`.
- Evidence: `docs/OPERATIONAL_PROOF.md` and `docs/evidence/`.
- Prior bounded research soak remains: 120 requested cycles, 125 completed,
  74,646 ms, real `SIGKILL` restart, backup integrity `ok`.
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

1. Read this file, `docs/MISSION_RUNTIME.md` and `docs/WORA_PRIVATE_ALPHA_GAP_ANALYSIS.md`.
2. Check `git status`, branch, PR #33 and CI.
3. Pick the highest-priority unblocked backlog item.
4. Implement, test, verify and update this file.
5. Commit small changes and push to the existing branch/PR.
6. Continue without waiting for another prompt unless a financial approval or a
   genuine external blocker is reached.
