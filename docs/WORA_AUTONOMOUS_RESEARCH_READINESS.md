# WORA Autonomous R&D Readiness — Issue #32

**Branch:** `wora/issue-32-autonomous-rnd-readiness`
**Base:** `b2f9a51f2d84b0777791d84ac6c7bacef6451cae` (merged PR #29 on `wora/personal-autonomous-rnd`)
**Date:** 2026-11-30
**Rule:** only measured behavior is claimed. No paid provider, external marketplace, deployment or production database was contacted.

---

## 1. What was missing

The durable runtime, research loop and worker already existed. Three operational gaps remained:

1. The execution budget counted missions, task runs, tokens and cost, but not autonomous research runtime.
2. `ollama` was reported unconfigured when no API key existed, even though it is a local provider that needs an endpoint, not a key.
3. An owner `stop` cancelled autonomous missions but did not revoke an active research cycle or its leases. A kernel already inside a run could still try to commit.
4. There was no single owner-readable readiness report that distinguished verified, configured-but-unverified, unavailable and disabled capabilities.
5. There was no repeatable, non-destructive soak that exercised restart, interruption, controlled failure, budget stop, pause/resume/stop and backup read-back.

## 2. Implemented changes

### 2.1 Research runtime budget

`ExecutionBudget` now includes `maxResearchRuntimeMinutesPerDay` (default `180`). The snapshot reads persisted `os_research_runs.duration_ms` for the current UTC day and exposes `researchRuntimeMinutesToday`.

The stop evaluation now checks:

1. daily autonomous missions;
2. daily task runs;
3. daily estimated AI tokens;
4. daily research runtime;
5. daily estimated cost;
6. consecutive failures.

A zero cost limit blocks only actual estimated spend. It does not block free deterministic local kernels. This is important because the research kernels use no paid API, GPU or external service.

### 2.2 Truthful model provider availability

`providerConfigured()` now treats local providers as endpoint-based:

- `ollama`: configured when `WORA_OLLAMA_URL` is set or the planner selects `ollama`; no API key is required.
- `local-openai`: configured when `WORA_LOCAL_MODEL_BASE_URL` is set, or the planner selects an OpenAI-compatible endpoint with a base URL.
- Cloud providers still require their credential and are reported as not configured when it is absent.

A configured provider is not marked verified until provider discovery returns a model. No paid completion is made by the readiness report or the registry probe.

### 2.3 Owner stop revokes research ownership

`stopOperations()` now calls `cancelResearchCycle()` before returning. The cancellation runs in one `BEGIN IMMEDIATE` transaction and:

- closes the active `started` cycle as `failed` with the owner reason;
- deletes the workspace lease and fencing token;
- closes running run leases;
- returns `running` backlog items to `ready` for a later explicit resume;
- writes an `operations.research.cancel` audit record.

A worker that is still inside a kernel cannot commit after the lease is removed. The concurrency suite covers this with a gated kernel.

### 2.4 Operational readiness report

`GET /api/os/operations/readiness` returns:

- `overall`: `ready`, `degraded` or `blocked`;
- `control`: `running`, `paused` or `stopped`;
- per-item `verified`, `configured-but-unverified`, `unavailable` or `disabled` status;
- evidence, blockers and owner actions;
- explicit limitations.

Required items are the durable database, scheduler leases, worker heartbeat, owner control, research loop and budget. Cloud runtime, browser runtime, model provider and backup are optional capabilities; their absence is reported but does not by itself block deterministic local research.

The report never includes provider keys. A test sets a fake `GEMINI_API_KEY` and asserts that the serialized report does not contain it.

### 2.5 Non-destructive soak

`api-server/src/scripts/soak.ts` and `scripts/alpha-soak.sh` run against a temporary file-backed SQLite database by default. They exercise:

- real deterministic research kernels;
- a process-like restart (`resetOsDbForTests()` and reopen);
- an interrupted cycle recovered under a new fence;
- a controlled kernel failure and recovery;
- a token budget stop;
- owner pause, resume and stop;
- a cold database copy and `PRAGMA integrity_check` read-back.

The harness refuses to modify an existing database unless `--allow-existing-db` is explicit. `WORA_RESEARCH_SOAK=1` raises the hard daily cycle ceiling to 200 only for this isolated soak. Production keeps the normal 24-cycle ceiling.

## 3. Measured evidence

### 3.1 Sustained soak

Command:

```bash
cd api-server
./node_modules/.bin/tsx src/scripts/soak.ts --cycles 120 --interval-ms 500
```

Result: exit `0`.

| Measurement | Result |
| --- | --- |
| Requested main cycles | 120 |
| Recorded cycles (main + recovery/failure/resume/post-stop) | 124 |
| Wall duration | 70,989 ms |
| Persisted research runs | 125 |
| Persisted research cycles | 127 |
| Restart point | 2026-11-30T11:15:14.390Z |
| Interrupted cycle | `cyc_0982e6bd01824922`, recovered |
| Controlled failure cycle | `rcy_7dc8e22d63ab452b` |
| Budget stop | `daily AI token limit reached (1000/1000)` |
| Pause gate | `autonomous research is paused by the owner` |
| Stop cancellation | `cyc_0552064bf9df4b06`, `cancelled=true` |
| Post-stop run | `rrn_9fe0f62fbb774f9e` |
| Cold backup integrity | `ok` |
| Cold backup counts | runs 125, cycles 127, backlog 152, artifacts 389 |
| Restored latest run | `rrn_9fe0f62fbb774f9e` |

This is a bounded deterministic soak, not a 24-hour production load test. It proves the control paths and persistence under repeated cycles; it does not prove long-term memory, disk or provider stability.

### 3.2 Tests

| Suite | Result |
| --- | --- |
| Full API suite (`npm test`) | 705 tests, 700 pass, 5 skipped, 0 fail |
| `operational-readiness.test.ts` | 2 pass |
| `research-loop-concurrency.test.ts` | 17 pass |
| `execution-budget.test.ts` | 3 pass |
| `operations-api.test.ts` | 1 pass |
| `model-registry.test.ts` + `model-inference.test.ts` | 3 pass |
| Client tests (`client/npm test`) | 71 pass |

### 3.3 Build and type-check

| Check | Result |
| --- | --- |
| API `tsc --noEmit` | exit 0 |
| API `npm run build` | exit 0, including `dist/soak.mjs` |
| Client `tsc --noEmit` | exit 0 |
| Client `npm run build` | exit 0 |
| Backup script syntax (`bash -n`) | exit 0 |
| Synthetic backup verification | exit 0, integrity `ok`, migration version 26 |

## 4. Operator commands

```bash
# Readiness (viewer or above)
curl -s -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:4000/api/os/operations/readiness

# Budget, including research runtime
curl -s -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:4000/api/os/execution-budget

# Set a lower research runtime budget
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"maxResearchRuntimeMinutesPerDay":60}' \
  http://127.0.0.1:4000/api/os/settings/execution-budget

# Bounded soak (temporary DB by default)
scripts/alpha-soak.sh --cycles 120 --interval-ms 500

# Production backup verification
scripts/alpha-verify-backup.sh /path/to/backup
```

## 5. Known limitations

- The 120-cycle soak is about 71 seconds. A 24-hour soak still requires a long-running host and is not claimed.
- Cloud runtime, browser runtime, model provider and backup verification are optional in the readiness report. They remain `unavailable` when their probe fails; the report does not hide that.
- Backup verification requires the full production backup layout (`mongo.archive`, data archives, `env.backup`, `manifest.sha256`). The synthetic test used a minimal valid layout.
- The soak uses `WORA_RESEARCH_SOAK=1` to raise the cycle ceiling. This is an isolated-test override, not a production default.
- No paid model or external marketplace was contacted. Model quality and paid-provider reliability remain unverified here.

## 6. Files changed

- `api-server/src/os/execution-budget.ts`
- `api-server/src/os/execution-budget.test.ts`
- `api-server/src/os/model-registry.ts`
- `api-server/src/os/model-registry.test.ts`
- `api-server/src/os/research-loop.ts`
- `api-server/src/os/research-loop-concurrency.test.ts`
- `api-server/src/os/operations.ts`
- `api-server/src/os/operations-api.test.ts`
- `api-server/src/os/operational-readiness.ts`
- `api-server/src/os/operational-readiness.test.ts`
- `api-server/src/os/router.ts`
- `api-server/src/scripts/soak.ts`
- `api-server/package.json`
- `client/src/os/api.ts`
- `client/src/components/OperationsPanel.tsx`
- `scripts/alpha-soak.sh`
- `scripts/alpha-verify-backup.sh`
- `docs/WORA_AUTONOMOUS_RESEARCH_READINESS.md`
- `docs/WORA_AUTONOMOUS_RESEARCH_LOOP.md`
- `docs/WORA_PERSONAL_ALPHA_OPERATOR_GUIDE.md`
- `docs/WORA_PERSONAL_CAPABILITY_MATRIX.md`
- `docs/WORA_PRODUCTION_READINESS.md`
