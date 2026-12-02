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

---

## 7. Operational autonomous research proof (measured 2026-11-23)

This phase did not add another scheduler. It made the existing autonomy → discovery → dossier → experiment → follow-up chain prove itself through the real `os-worker` process.

### 7.1 What changed

- Source selection now reserves half of the requested slots for the strongest result per distinct provider, then fills by score with a maximum of two sources per host and two per provider. arXiv `abs/ID` and `abs/IDvN` canonicalize to one HTTPS source.
- Autonomy derives discovery topics from the active or blocked master mission and recent `failed_approach` / open-question knowledge, instead of always using the static defaults.
- A discovery with fewer than two sources triggers one bounded secondary public search before a dossier is created. A failed source remains visible and is never converted into a claim.
- Every dossier experiment now passes an independent verifier (`verifyDossierExperiment`) that recomputes citations, source traceability, baseline choice, coverage metrics, result consistency and the reproducibility digest. A failed check forces `inconclusive`; it never records the proposed result.
- A verified experiment derives a follow-up question from the root objective and persists it as a normal discovery. The durable experiment tick also persists the follow-up, so a transient autonomy failure does not lose it.
- The objective selector tries follow-up discoveries first, then falls back to other discoveries if retrieval fails.
- `buildResearchQualityReport` exposes measured source, claim, experiment, verification, follow-up and engineering counts. `GET /api/os/research/quality` returns it. Missing holdout evidence is reported as not applicable, not as success.
- `npm run proof:research` runs the real three-cycle proof and writes JSON evidence. `npm run proof:engineering` runs the existing isolated engineering cycle on a bounded selection candidate.

### 7.2 Real public-source run

Command:

```bash
cd api-server
npm run proof:research -- --cycles 3 --out ../docs/evidence/research-proof-2026-11-23.json
```

Result: exit `0`, all nine assertions passed.

| Measurement | Result |
| --- | --- |
| Workspace | isolated temporary file-backed SQLite database |
| Worker | real `tsx src/scripts/os-worker.ts` child process |
| Cycles / dossiers / experiments | 3 / 3 / 3 |
| Public sources | 9 total, 3 per dossier |
| Retrieved sources | 8 / 9; one failed source retained honestly |
| Claims with citation and source | 7 / 7 |
| Independent verification | 3 passed, 0 failed |
| Experiments supported / rejected / inconclusive | 0 / 3 / 0 |
| Follow-up discoveries proposed / selected | 2 / 1 |
| Worker restart | PID 8757 killed after the first experiment; PID 8792 resumed on the same database |
| Database integrity | `ok` |
| Quality report | `verified` |
| Wall time | 131,982 ms |
| Paid provider calls | 0 |

The experiments were rejected because the treatment source set did not increase question coverage over the single highest-credibility source. That is a real negative result, not a failure hidden by the harness. The value of the run is the measured process: public discovery, multi-source dossiers, traceable claims, independent verification, durable worker restart and a persisted follow-up.

### 7.3 Engineering candidate

Command:

```bash
cd api-server
npm run proof:engineering
```

Result: `verified-candidate`.

| Check | Result |
| --- | --- |
| Patch safety / isolated copy / symlink safety | passed |
| Patch applied | passed |
| Targeted tests | passed |
| Regression tests | passed |
| Diff secret scan | passed |
| Isolated branch | passed |
| Benchmark baseline | 2.94 selected relevance |
| Benchmark candidate | 4.63 selected relevance |
| Benchmark delta | +1.69 (required +1.00) |

The engineering harness runs JavaScript fixtures, so the candidate is an exact reproduction of the selection rule in an isolated repository. The accepted change was ported to `search-provider.ts` and is covered by the real search-provider tests. No branch was pushed, no PR was opened and nothing was deployed.

### 7.4 Test and build results

| Check | Result |
| --- | --- |
| Full API suite (`npm test`) | 739 tests, 734 pass, 5 skipped, 0 fail |
| API `npm run typecheck` | exit 0 |
| API `npm run build` | exit 0 |
| Research proof | exit 0, 9/9 assertions |
| Engineering proof | exit 0, 11/11 checks |

### 7.5 New limitations from this phase

- The proof is three cycles, not a 24-hour soak. It proves the operational chain, not long-duration stability.
- The follow-up selection rate was 1 of 2 in the recorded run. One follow-up remained proposed; the next worker cycle would select it, but this bounded proof stopped after three experiments.
- The citation-coverage ablation is post-hoc over captured evidence and has no holdout split. `quality.experiments.holdout.applicable` is `false`.
- Source credibility and hypothesis specificity are deterministic heuristics, not expert or semantic judgement.
- No model was configured in the proof. Analysis falls back to labelled deterministic extraction; model quality remains unverified.
- The engineering candidate benchmark is a deterministic fixture, not production search traffic.
- Public search providers can rate-limit or fail. The run retained one failed source and still produced traceable claims from the readable sources.

### 7.6 Files added or changed in this phase

- `api-server/src/os/search-provider.ts`
- `api-server/src/os/search-provider.test.ts`
- `api-server/src/os/research-engine.ts`
- `api-server/src/os/experiment.ts`
- `api-server/src/os/experiment.test.ts`
- `api-server/src/os/research-followup.ts` *(new)*
- `api-server/src/os/research-quality.ts` *(new)*
- `api-server/src/os/autonomy.ts`
- `api-server/src/os/autonomy.test.ts`
- `api-server/src/os/objective-selection.ts`
- `api-server/src/os/router.ts`
- `api-server/src/scripts/research-proof.ts` *(new)*
- `api-server/src/scripts/engineering-candidate-proof.ts` *(new)*
- `api-server/package.json`
- `docs/evidence/research-proof-2026-11-23.json` *(new)*
- `docs/evidence/engineering-candidate-2026-11-23.json` *(new)*

## 8. Durable self-improvement and native architecture baseline (measured 2026-12-01)

### 8.1 What changed

- A persisted self-improvement queue now claims one candidate at a time in `BEGIN IMMEDIATE`, evaluates it against live public evidence, independently recomputes the metrics, records accepted/rejected, knowledge and audit events, and selects the next pending candidate.
- Three evaluators are implemented: `query-expansion`, `claim-selection` and `fetch-cache`.
- The worker runs the queue after autonomy/research work without requiring a new owner prompt.
- A native, non-LLM `architecture-lab` baseline runs a bounded program-synthesis learner against hidden holdout tasks.

### 8.2 Real proof

```bash
cd api-server
npm run proof:self-improvement
```

The proof started a real worker child process against a file-backed SQLite database, stopped it after the first cycle, restarted it, and waited for three cycles.

| Candidate | Status | Measured effect |
| --- | --- | --- |
| `query-expansion.v1` | accepted | relevance `9.146` → `10.146`; selected `18` → `18`; providers `3` → `2` (variance allowed) |
| `claim-selection.v1` | accepted | informative `0` → `1`; boilerplate `0` → `0`; pages `2` |
| `fetch-cache.v1` | accepted | second fetch `98 ms` → `0 ms`; total `208 ms` → `99 ms`; identical `2/2` |

All 13 assertions passed, including no duplicate cycles after restart, independent verification for every accepted candidate, native architecture evaluation, database integrity and no credential signatures in evidence.

### 8.3 Native architecture lab

`native-program-synthesis-v1` solved `6/6` development tasks and `4/5` hidden holdout tasks. Identity and nearest-memory baselines solved `0/6` and `0/5`. The one holdout failure is a real generalization error: the learner chose `dedupe` because it fits both training examples, while the unseen input required `uniqueSorted` then `reverse`.

This is a narrow non-LLM capability result, not AGI evidence. See `docs/WORA_AGI_DISCOVERY_PROGRAM.md`.

### 8.4 Tests and build

| Check | Result |
| --- | --- |
| Full API suite (`npm test`) | 749 tests, 744 pass, 5 skipped, 0 fail |
| API `npm run typecheck` | exit 0 |
| API `npm run build` | exit 0 |
| Self-improvement proof | exit 0, 13/13 assertions |

### 8.5 New limitations from this phase

- Three cycles are a bounded proof, not a multi-day soak.
- The claim-selection sample is two live pages.
- Provider diversity can fall as keyphrase queries become more specific.
- The architecture lab is a small hand-authored task suite with a fixed DSL.
- The worker's master mission is paused during the proof to isolate unrelated model work; the self-improvement queue still runs through the durable worker process.

### 8.6 Files added or changed in this phase

- `api-server/src/os/self-improvement.ts` *(new)*
- `api-server/src/os/self-improvement.test.ts` *(new)*
- `api-server/src/os/self-improvement-api.test.ts` *(new)*
- `api-server/src/os/architecture-lab.ts` *(new)*
- `api-server/src/os/architecture-lab.test.ts` *(new)*
- `api-server/src/os/tools.ts`
- `api-server/src/os/search-provider.ts`
- `api-server/src/os/search-provider.test.ts`
- `api-server/src/os/research-engine.ts`
- `api-server/src/os/worker.ts`
- `api-server/src/os/scheduler-ticks.ts`
- `api-server/src/os/router.ts`
- `api-server/src/scripts/self-improvement-proof.ts` *(new)*
- `api-server/package.json`
- `docs/evidence/self-improvement-proof-2026-12-01.json` *(new)*
- `docs/WORA_AUTONOMOUS_SELF_IMPROVEMENT.md` *(new)*
- `docs/WORA_AGI_DISCOVERY_PROGRAM.md` *(new)*

## 9. Open-ended architecture research (measured 2026-12-01)

### 9.1 What changed

- A native open-ended research lab now discovers a parameterized macro by anti-unifying solved programs and learns affine operations from demonstrations.
- The lab is an evaluator in the existing self-improvement queue; the durable worker runs it, records failures and links a completed master-mission milestone.
- A follow-up research objective is persisted with a one-hour cooldown instead of a tight loop. The proof separately demonstrates continuation by registering a second immediately available mission after the restart; the restarted worker runs and accepts it.

### 9.2 Measured result

| Metric | Fixed primitives | Discovered macro + learned affine |
| --- | --- | --- |
| Development | 9/11 | 11/11 |
| Hidden holdout | 4/6 | 6/6 |
| Deeper transfer suite | 2/4 | 4/4 |
| Retention | n/a | 11/11 |
| False confident | 0 | 0 |
| Candidate programs | 43,689 | 60,739 |
| External model | none | none |

The discovered macro is `drop(k) > sortAsc`, anti-unified from `drop(2) > sortAsc` and `drop(3) > sortAsc`. Learned affine operations are `3x+2` and `4x-1`. The affine hypothesis class is supplied; its coefficients are discovered. The base operations remain supplied.

### 9.3 Proof

```bash
cd api-server
npm run proof:open-ended
```

The proof starts the real worker over a file-backed database, waits for an accepted combined cycle, restarts the worker with a new PID, waits four seconds to verify the generated follow-up did not run early, then registers a second immediately available `macro-transfer` mission. The restarted worker runs and accepts it. All 26 assertions passed, including the persisted cycles, master evidence, follow-up cooldown and database integrity. Evidence: `docs/evidence/open-ended-architecture-proof-2026-12-01.json`.

### 9.4 Limitations

- Two cycles are a bounded proof, not sustained autonomy.
- The task suites are small and hand-authored.
- The affine schema and base operations are supplied.
- The macro is a parameterized composition, not a new primitive semantics.
- No neural, retrieval-based or meta-learning candidate is implemented yet.
- The follow-up runs only after its cooldown; long-duration behavior is untested.

### 9.5 Files added or changed in this phase

- `api-server/src/os/open-ended-lab.ts` *(new)*
- `api-server/src/os/open-ended-lab.test.ts` *(new)*
- `api-server/src/os/open-ended-api.test.ts` *(new)*
- `api-server/src/scripts/open-ended-proof.ts` *(new)*
- `api-server/src/os/self-improvement.ts`
- `api-server/src/os/router.ts`
- `api-server/package.json`
- `docs/WORA_OPEN_ENDED_ARCHITECTURE.md` *(new)*
- `docs/WORA_AGI_DISCOVERY_PROGRAM.md`
- `docs/WORA_AUTONOMOUS_SELF_IMPROVEMENT.md`
- `docs/WORA_AUTONOMOUS_RESEARCH_READINESS.md`
- `docs/evidence/open-ended-architecture-proof-2026-12-01.json` *(new)*

### 9.6 Phase 2 generalization and continuation (2026-12-01)

The research queue now includes a `generalization-architecture` evaluator. It uses a procedural generator with five independent seeds and disjoint development/holdout sets. The schema-library candidate scored 40/65 hidden tasks versus 35/65 for fixed search, 11/30 deep compositions versus 8/30, and 16 correct cross-domain reuses from 17 uses. It abstained correctly on all 10 ambiguous or unsupported tasks and retained every previously solved task.

The worker seeds the first candidate from the active master objective, so the proof does not register it by hand. A normal-clock restart did not run the one-hour follow-up early; a restart with `WORA_SELF_IMPROVEMENT_NOW_MS` set two hours ahead ran and accepted it automatically. The master mission stayed active and the milestone and event were persisted.

Evidence: `docs/evidence/generalization-phase2-proof-2026-12-01.json`. Design and limitations: `docs/WORA_GENERALIZATION_AND_SELF_DISCOVERED_INTELLIGENCE.md`.

### 9.7 Phase 3 continual adaptation and revision (2026-12-01)

The research queue now includes a `continual-architecture` evaluator and a `generalization-architecture` route for focus `continual-adaptation`. It runs five sequential stages over five seeds: stable, sudden, gradual, reversal and unseen-family.

The guarded hybrid scored 92/150 shifted hidden tasks versus 85/150 for the strongest global schema baseline and 63/150 for fixed search. Retention drop was 2, negative transfer 2, false confident 0, and correct abstention 10/10. It retained 345 revision records with 154 superseded versions.

The worker seeded the persisted continual mission from the master objective without manual registration. A normal-clock restart did not run the one-hour follow-up early; a restart with an injected future clock ran the next mission automatically. The master objective stayed active and the milestone/event persisted. Evidence: `docs/evidence/continual-adaptation-proof-2026-12-01.json`.

### 9.8 Phase 4 cross-domain structural representations (2026-12-01)

The research queue now includes a `cross-domain-architecture` evaluator. Six domains have different payloads: graph, sequence, grid, logic, planning and mathematics. The candidate trains on three and is evaluated zero-shot and with five adaptation examples on the other three.

The shared relational-transfer candidate solved 124/150 unseen tasks zero-shot and 140/150 adapted, versus episodic retrieval at 123/150 and 128/150. Retention drop was -1, negative transfer 1, adaptation gain +16. Predicate ablations identified `bounded` (drop 12), `ordered` (8), `reachable` (7) and `invertible` (6) as the main contributors.

The worker seeded the persisted cross-domain mission from the master objective without manual registration. A normal-clock restart did not run the one-hour follow-up early; a future-clock restart ran the next mission automatically. The master objective stayed active and the milestone/event persisted.

Known gaps: zero-shot gain over episodic is only one task; false confidence is 60/60 ambiguous novel opportunities; the predicate basis is supplied. Evidence: `docs/evidence/cross-domain-structural-transfer-proof-2026-12-01.json`.
