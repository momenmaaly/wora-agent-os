# WORA Autonomous R&D Readiness — Issue #32

**Branch:** `wora/issue-32-autonomous-rnd-readiness`
**Base:** `b2f9a51f2d84b0777791d84ac6c7bacef6451cae` (merged PR #29 on `wora/personal-autonomous-rnd`)
**Date:** 2026-11-30
**Rule:** only measured behavior is claimed. No paid provider, external marketplace, deployment or production database was contacted.

---

## 1. What was missing

The durable runtime, research loop and worker already existed. The remaining operational gaps were:

1. The execution budget counted completed research run durations, but not the elapsed time of a currently running cycle or run. A long kernel could therefore evade the daily runtime limit until it finished.
2. `ollama` was reported unconfigured when no API key existed, even though it is a local provider that needs an endpoint, not a key.
3. An owner `stop` cancelled autonomous missions but did not revoke an active research cycle or its leases. A kernel already inside a run could still try to commit.
4. There was no single owner-readable readiness report that distinguished verified, configured-but-unverified, unavailable and disabled capabilities.
5. The soak's `resetOsDbForTests()` check was a database-handle reset, not a real worker process restart.
6. The readiness report marked the scheduler verified merely because lease tables were readable.
7. Backup verification printed counts but did not assert exact restored values.
8. The Vercel commit status failed with a team-invite URL and needed an honest diagnosis.

## 2. Implemented changes

### 2.1 Research runtime budget

`ExecutionBudget` now includes `maxResearchRuntimeMinutesPerDay` (default `180`). The snapshot counts the overlap of each completed run's `[created_at, created_at + duration_ms]` interval with the current UTC day. It also counts active cycle and run lease time from persisted `started_at` / `created_at`, capped at the lease `expires_at`. The snapshot exposes:

- `researchRuntimeMinutesToday` (total);
- `researchRuntimeActiveMinutesToday`;
- `researchRuntimeCompletedMinutesToday`.

A killed or restarted worker keeps the persisted start timestamps, so the active interval is charged until the last lease expiry. An abandoned lease cannot count forever, and a long-running kernel cannot evade the limit by staying uncommitted. `runResearchManifest()` also accepts a `beforeCommit` guard; the research loop uses it to refuse a kernel result after the budget has stopped the workspace. The regression tests cover an active cycle crossing the limit, an older active run start, a database reopen, and a post-kernel budget guard.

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

Required items are the durable database, scheduler ticks, worker heartbeat, owner control, research loop, budget and resource observability. Cloud runtime, browser runtime, model provider and backup are optional capabilities; their absence is reported but does not by itself block deterministic local research.

The scheduler item is no longer verified from readable lease tables or an active lease. Every worker tick persists a start, completion, outcome and resource sample in `os_scheduler_ticks`. The scheduler is `verified` only when the latest completed tick within the stale threshold performed identifiable work. `alive` means a recent tick exists but did no identifiable work; `stale` means the latest tick is older than three worker intervals; `not_started` means no tick exists. The worker heartbeat remains a separate item.

The report never includes provider keys. A test sets a fake `GEMINI_API_KEY` and asserts that the serialized report does not contain it.

### 2.5 Scheduler ticks and resource observability

`os_scheduler_ticks` is an additive migration (version 27). Each worker cycle records:

- scheduler ID, worker boot ID, PID and start/completion timestamps;
- outcome and counts for attempted, completed, failed, skipped, budget-stopped and resource-stopped work;
- autonomy, briefing, experiment, ASI-experiment and research activity;
- CPU user/system time, uptime, RSS, heap, external memory and the runtime memory constraint;
- disk total/free/used, database plus WAL/SHM size, active research cycles/runs and research runtime minutes;
- AI request count, token estimate and estimated cost for the current UTC day;
- an explicit `unavailable` list for measurements the runtime cannot provide.

`GET /api/os/operations/scheduler` exposes liveness, latest tick, longest gap, restart count and recent outcomes. `GET /api/os/operations/resources` exposes the latest worker sample, a 24-hour trend, pressure thresholds and unavailable fields. When no worker tick exists, the source is labeled `api-process-fallback`; it is never presented as worker evidence.

Resource pressure is evaluated before autonomy, research and autonomous mission work. A blocked sample (free disk below `WORA_RESOURCE_MIN_FREE_DISK_MB`, default 256 MB, or RSS above `WORA_RESOURCE_MAX_RSS_MB`/90% of the constrained limit) pauses new autonomous work, records `resourceStopped` and leaves owner recovery available. A regression test blocks the worker with a 1 MB RSS ceiling, proves no research cycle starts and the mission is not corrupted, then clears the pressure and proves the same mission completes.

### 2.6 Non-destructive soak

`api-server/src/scripts/soak.ts` and `scripts/alpha-soak.sh` run against a temporary file-backed SQLite database by default. They exercise:

- real deterministic research kernels;
- a real child-process restart: the harness spawns a separate `--soak-child start` process, waits for the persisted active cycle and run lease, records PIDs and timestamps, kills it with `SIGKILL`, waits for lease expiry, then spawns a separate `--soak-child recover` process against the same database;
- an interrupted cycle recovered under a new fence;
- a controlled kernel failure and recovery;
- a token budget stop;
- owner pause, resume and stop;
- a cold database copy and `PRAGMA integrity_check` read-back.

The child process writes a JSON marker before its kernel blocks. The parent records `startPid`, `recoverPid`, spawn/active/kill/recovery timestamps, the active cycle and run key, the pre-recovery running lease, the recovered cycle/run IDs and the recovery reason. The harness does not claim a host or container reboot; it proves process death and recovery from the same file database.

The harness refuses to modify an existing database unless `--allow-existing-db` is explicit. `WORA_RESEARCH_SOAK=1` raises the hard daily cycle ceiling to 200 only for this isolated soak. Production keeps the normal 24-cycle ceiling.

### 2.7 Backup and restore assertions

`scripts/alpha-backup.sh` now writes `backup-expectations.json` from the live API container before pausing services. It captures the migration version and row count, table counts, latest mission, latest research run (including evidence and metrics), latest research cycle, budget settings, owner control state and worker heartbeat.

`scripts/alpha-verify-backup.sh` extracts the archive into an isolated temporary directory and asserts exact values from that file, not only prints counts. It also boots a separate application process (`api-server/src/scripts/verify-backup-boot.ts`) against the restored database with the real readiness, operations, budget and recovery modules. It validates:

- `PRAGMA integrity_check = ok`;
- `os_schema_migrations` rows match `PRAGMA user_version`;
- research run status, result, duration and JSON evidence/metrics;
- budget limits are finite numbers;
- owner control and worker state match the captured values;
- the isolated boot reports `databaseStatus=verified`, readable operations/budget state and the expected mission count.

A restore mismatch exits `5` and prints the failed assertion. A boot failure exits `7`; a boot result that reports `ok=false` exits `8`. The regression test builds a minimal valid backup, verifies the exact-value and boot path, then tampers with the expected research run ID and asserts a non-zero failure.

### 2.8 Vercel status diagnosis

The GitHub commit statuses for `6308f9eb5105a37970fcdec80d9c7e64efb305e8` contain two Vercel failures created by `vercel[bot]`:

- `Git author openhands-agent must have access to the project on Vercel to create deployments.` (target URL is a Vercel team invite);
- `Deployment was blocked` (target URL is the Vercel project).

This is an integration/authorization issue, not evidence that the WORA build failed. The GitHub Actions `WORA CI` jobs all passed. No deployment, Vercel configuration change or paid resource was used to diagnose it.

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
| Recorded cycles (main + child recovery/failure/resume/post-stop) | 125 |
| Wall duration | 74,646 ms |
| Persisted research runs | 126 |
| Persisted research cycles | 129 |
| Restart point | 2026-11-30T12:43:06.250Z |
| Restart kind | real child process, `SIGKILL`, same file database |
| Start child PID / recovery child PID | 202361 / 202375 |
| Active cycle killed | `rcy_968f373aa3bf4d69` |
| Interrupted run lease before recovery | `running`, attempt 1, expired |
| Recovery cycle / run | `rcy_6bee857f4ccb46a2` / `rrn_cb49866d1a1444e5` |
| Recovery reason | `executed routing_holdout: supported` |
| Interrupted cycle | `cyc_c713b2655cd9450d`, recovered |
| Controlled failure cycle | `rcy_6b6f9816cec24a50` |
| Budget stop | `daily AI token limit reached (1000/1000)` |
| Pause gate | `autonomous research is paused by the owner` |
| Stop cancellation | `cyc_c74799840f07471e`, `cancelled=true` |
| Post-stop run | `rrn_e7970116ea6a4494` |
| Cold backup integrity | `ok` |
| Cold backup counts | runs 126, cycles 129, backlog 153, artifacts 392 |
| Restored latest run | `rrn_e7970116ea6a4494` |

This is a bounded deterministic soak, not a 24-hour production load test. It proves the control paths and persistence under repeated cycles; it does not prove long-term memory, disk or provider stability.

### 3.2 Tests

| Suite | Result |
| --- | --- |
| Full API suite (`npm test`) | 715 tests, 710 pass, 5 skipped, 0 fail |
| `operational-readiness.test.ts` | 2 pass |
| `research-loop-concurrency.test.ts` | 19 pass |
| `execution-budget.test.ts` | 5 pass |
| `execution-budget-restart.test.ts` | 1 pass |
| `backup-verification.test.ts` | 2 pass |
| `scheduler-resources.test.ts` | 3 pass |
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
| Synthetic backup verification | exit 0, integrity `ok`, migration version 27, exact expectations checked, isolated boot `ok` |
| Bundled `dist/soak.mjs` child restart | exit 0, 2 requested cycles, `SIGKILL` start PID 220445, recovery PID 220460 |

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

- The 120-cycle soak is about 75 seconds. A 24-hour soak still requires a persistent long-running host and is not claimed; the runtime inspection and thresholds are in `docs/WORA_SUSTAINED_OPERATION_24H.md`.
- The restart evidence is a real child-process `SIGKILL` and recovery from the same file database, not a host, kernel or container reboot.
- Active research runtime is capped at lease expiry. A process that dies without a heartbeat is charged only until its last lease expiry; it is not charged forever.
- Cloud runtime, browser runtime, model provider and backup verification are optional in the readiness report. They remain `unavailable` when their probe fails; the report does not hide that.
- The scheduler is `configured-but-unverified` until a completed scheduler tick records identifiable work. A lease or heartbeat alone is not scheduler evidence.
- Backup verification requires the full production backup layout and `backup-expectations.json` generated by `scripts/alpha-backup.sh`, plus either `api-server/dist/verify-backup-boot.mjs` or `api-server/node_modules/.bin/tsx` for the isolated boot. The synthetic test used a minimal valid layout.
- The soak uses `WORA_RESEARCH_SOAK=1` to raise the cycle ceiling. This is an isolated-test override, not a production default.
- No paid model, external marketplace or deployment was contacted. Model quality and paid-provider reliability remain unverified here.
- Vercel remains an external authorization failure for the `openhands-agent` Git author. It is not fixed by this PR and no Vercel setting was changed.

## 6. Files changed

- `api-server/src/os/execution-budget.ts`
- `api-server/src/os/autonomy.ts`
- `api-server/src/os/migrations.ts`
- `api-server/src/os/migrations.test.ts`
- `api-server/src/os/execution-budget.test.ts`
- `api-server/src/os/execution-budget-restart.test.ts` *(new)*
- `api-server/src/os/model-registry.ts`
- `api-server/src/os/model-registry.test.ts`
- `api-server/src/os/research-loop.ts`
- `api-server/src/os/research-loop-concurrency.test.ts`
- `api-server/src/os/operations.ts`
- `api-server/src/os/operations-api.test.ts`
- `api-server/src/os/operational-readiness.ts`
- `api-server/src/os/operational-readiness.test.ts`
- `api-server/src/os/backup-verification.test.ts`
- `api-server/src/os/scheduler-resources.test.ts` *(new)*
- `api-server/src/os/scheduler-ticks.ts` *(new)*
- `api-server/src/scripts/verify-backup-boot.ts` *(new)*
- `docs/WORA_SUSTAINED_OPERATION_24H.md` *(new)*
- `docs/WORA_ACI_RESEARCH_ENGINE_DESIGN.md` *(new)*
- `api-server/src/os/router.ts`
- `api-server/src/scripts/soak.ts`
- `api-server/package.json`
- `client/src/os/api.ts`
- `client/src/components/OperationsPanel.tsx`
- `scripts/alpha-soak.sh`
- `scripts/alpha-backup.sh`
- `scripts/alpha-verify-backup.sh`
- `docs/WORA_AUTONOMOUS_RESEARCH_READINESS.md`
- `docs/WORA_AUTONOMOUS_RESEARCH_LOOP.md`
- `docs/WORA_PERSONAL_ALPHA_OPERATOR_GUIDE.md`
- `docs/WORA_PERSONAL_CAPABILITY_MATRIX.md`
- `docs/WORA_PRODUCTION_READINESS.md`
