# WORA Personal Alpha — Operator Guide

This guide covers the owner-only Alpha currently running from `docker-compose.prod.yml`. It is written for a single operator on a private host. It does not describe a public launch.

## 1. Access and health

The API binds to loopback only:

```bash
curl -s http://127.0.0.1:4000/health
```

Expected shape: `status=ok`, `mode=production`, MongoDB and Redis connected.

The owner token is short-lived and printed by the existing helper:

```bash
TOKEN=$(sudo scripts/alpha-owner-token.sh 480)
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/api/os/planner
```

Do not put the token in shell history, logs, screenshots, or a commit.

### Autonomy control is explicit

A fresh installation starts with autonomy **paused**. Startup never enables it.
After the owner token exists, enable it deliberately:

```bash
sudo scripts/alpha-autonomy-enable.sh
```

The equivalent direct API call is below. The API permits an owner or admin role;
the script above is the strict owner-only path.

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"reason":"owner explicitly enabled autonomy"}' \
  http://127.0.0.1:4000/api/os/operations/resume
```

Pause it deliberately:

```bash
sudo scripts/alpha-autonomy-pause.sh
```

The equivalent direct API call is below. The API permits an owner or admin role;
the script above is the strict owner-only path.

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"reason":"owner paused autonomy"}' \
  http://127.0.0.1:4000/api/os/operations/pause
```

Both decisions are persisted in SQLite. A restart, worker restart or container
restart does not flip the owner's choice. The worker only executes autonomy when
the persisted state is enabled.

### Worker health is progress-based

The worker health check reads the durable heartbeat, not merely PID 1:

```bash
sudo scripts/alpha-worker-health.sh
curl -s -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:4000/api/os/operations/continuous
```

A heartbeat within one worker interval is `healthy`. A heartbeat older than one
interval but no older than three intervals is `delayed` and still accepted.
Older than three intervals is `stale`; it is not reported as healthy or running.
The Compose health check runs the same logic and marks a stale worker
`unhealthy`. Compose does not restart a container merely because it is
unhealthy, so restart it explicitly:

```bash
sudo docker compose -f docker-compose.prod.yml restart os-worker
```

## 2. Start, stop and inspect

```bash
sudo env GITHUB_TOKEN="$GITHUB_TOKEN" \
  docker compose -f docker-compose.prod.yml up -d --build
sudo docker compose -f docker-compose.prod.yml ps
sudo docker logs --tail=100 wora-personal-api-1
sudo docker logs --tail=100 wora-personal-os-worker-1
```

The API and the opt-in worker share the SQLite database at `/app/data/wora-os.db` inside the `os-data` volume. Mission and task leases prevent duplicate execution.

## 3. Local CPU model

The planner is configured for an OpenAI-compatible llama.cpp server:

- provider: `openai-compatible`
- model: `qwen2.5-1.5b-instruct-q4_k_m.gguf`
- endpoint from inside the API container: `http://host.docker.internal:11434`

Check configuration without exposing the key:

```bash
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/api/os/planner
```

On a slow CPU, expect 30–60 seconds for a multi-source research analysis. The API keeps deterministic fallback available; a failed or invalid model response is labelled as deterministic, never presented as model reasoning.

## 4. Research

Create a dossier with real source discovery:

```bash
curl -s -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"objective":"How reliable are autonomous agents?","autoDiscover":true,"analyzeWithModel":true}' \
  http://127.0.0.1:4000/api/os/research/dossiers
```

Then read it with the returned dossier id:

```bash
curl -s -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:4000/api/os/research/dossiers/<dossier-id>
```

Every claim must cite a supplied source label. A fabricated label is rejected, retried once, and then replaced with a labelled deterministic fallback. Redirected sources keep the citation tied to the retrieval task, so a redirect cannot produce an invalid `[S?]` claim. Non-text responses such as PDFs are rejected honestly instead of being decoded into pseudo-evidence.

`web.fetch_read` uses `WORA_WEB_FETCH_MAX_BYTES`, defaulting to `2097152`
(2 MiB). Values above `4194304` (4 MiB) are clamped, not accepted. The
streaming cap, SSRF checks, redirect revalidation, 8-second timeout and readable
content-type check remain in force. A source above the active cap fails honestly
with `RESPONSE_TOO_LARGE` instead of being truncated into false evidence.

## 5. Engineering changes

Inspect, plan and run a bounded cycle:

```bash
curl -s -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"repoPath":"wora-repo"}' \
  http://127.0.0.1:4000/api/os/engineering/inspect
```

A cycle accepts a unified patch, a targeted test path, an optional benchmark and an optional draft-PR request. The cycle copies the repository, applies the patch, runs the targeted test, scans the diff for credentials, commits an isolated branch, and only then reports a verified candidate. It never merges or deploys. Candidate repositories containing symlinks are rejected before patching, so a symlink cannot redirect a patch outside the candidate tree.

If the API container cannot reach GitHub, open the verified branch/PR from the host. That is an environment blocker, not a successful in-container PR.

## 6. Execution budget and stop conditions

Defaults are conservative:

- 24 autonomous missions per day
- 40 task runs per mission
- 2,000,000 estimated AI tokens per day
- 180 autonomous research runtime minutes per day
- $5 estimated cost per day
- 5 consecutive failed missions

A zero cost limit blocks only actual estimated spend; free deterministic research kernels remain available.

Read the live budget and usage:

```bash
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/api/os/execution-budget
```

Change it as owner:

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"maxMissionsPerDay":12,"maxCostUsdPerDay":2}' \
  http://127.0.0.1:4000/api/os/settings/execution-budget
```

The budget stops new autonomous work. Only missions created by the autonomy loop consume the mission and task-run budget; owner-created missions and explicit recovery remain available. Token and cost figures are estimates, not billing.

Mission creation is serialized with the budget check (`BEGIN IMMEDIATE`), so two workers cannot both cross the same limit. A live 25/24 reading was an accounting defect: owner missions were counted against the autonomous budget. It is fixed and covered by sequential and two-process concurrency tests.

Read the consolidated readiness report:

```bash
curl -s -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:4000/api/os/operations/readiness
```

`overall` is `ready`, `degraded` or `blocked`. Required items are the database, scheduler ticks, worker heartbeat, owner control, research loop, budget and resource observability. The scheduler is verified only when a completed worker tick records identifiable work; an active lease or a readable table is not enough. `GET /api/os/operations/scheduler` and `GET /api/os/operations/resources` expose the tick and resource evidence directly. Cloud runtime, browser, model provider and backup are optional and remain explicitly `unavailable` when their probe fails.

Owner stop now revokes an active research cycle and its leases. A kernel that returns after stop cannot commit its result.

Run a bounded, non-destructive soak against a temporary database:

```bash
scripts/alpha-soak.sh --cycles 120 --interval-ms 500
```

The measured 120-cycle run is recorded in `docs/WORA_AUTONOMOUS_RESEARCH_READINESS.md`. It is a 75-second bounded soak with a real child-process `SIGKILL` and recovery from the same file database, not a 24-hour production load test or a host reboot. The 24-hour runtime inspection, thresholds and blocker are in `docs/WORA_SUSTAINED_OPERATION_24H.md`.

## 7. Recovery and restart

Inspect recoverability:

```bash
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/api/os/recovery
```

Run explicit recovery:

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:4000/api/os/recovery
```

On API boot, interrupted missions, browser sessions and runtime sessions are recovered idempotently. The worker can be restarted without creating duplicate task side effects because task and mission leases are persisted.

Restart and verify recovery explicitly:

```bash
sudo docker compose -f docker-compose.prod.yml restart api os-worker
sudo scripts/alpha-worker-health.sh
sudo scripts/alpha-restart-test.sh
```

`alpha-restart-test.sh` runs a smoke mission, restarts the API and worker, and
checks that the same mission and artifact survive. Worker health must be
`healthy` or `delayed`; `stale` means the worker is not making progress. Compose
marks that container unhealthy but does not restart it automatically; restart
the worker explicitly with `docker compose -f docker-compose.prod.yml restart
os-worker`.

Blocked tasks are not retried automatically. Review them first:

```bash
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/api/os/recovery/tasks
```

Retry one explicitly after reviewing the recorded reason and tool risk:

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"confirmSideEffects":true}' \
  http://127.0.0.1:4000/api/os/recovery/tasks/<task-id>/retry
```

A task whose last checkpoint is `started` and whose tool is non-idempotent refuses to retry without `confirmSideEffects=true`, because the external side effect may already have happened.

## 8. Benchmarks

Run the existing algorithm suite and the alpha domain suite:

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/api/os/benchmarks/run
curl -s -X POST -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/api/os/benchmarks/alpha/run
```

The alpha suite has four deterministic fixtures: research citation safety, planning graph comparison, bounded patch application, and failure classification.

## 9. Staging promotion and rollback

Only a verified engineering cycle with a passed benchmark comparison can be copied to a staging slot:

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"cycleId":"<engineering-cycle-id>"}' \
  http://127.0.0.1:4000/api/os/staging/promotions
```

A failed canary removes the staging slot and records `rolled_back` automatically. An explicit rollback is also available:

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"reason":"canary health failed"}' \
  http://127.0.0.1:4000/api/os/staging/promotions/<promotion-id>/rollback
```

This never overwrites the running API process. A staging promotion record is not proof of a live production deployment.

## 10. Backup

The durable state is in Docker volumes `os-data` (SQLite, workspace, runtime) and `mongo-data`. Stop writes, then copy the volumes with the normal Docker volume backup procedure for the compose project. Store backups outside the served workspace and encrypt them. Do not commit a database or a `.env` file. `scripts/alpha-verify-backup.sh` now also boots an isolated application process against the restored data and checks readiness, operations, budget and mission counts; it requires either `api-server/dist/verify-backup-boot.mjs` or `api-server/node_modules/.bin/tsx`.

## 11. Cost and secrets

- Set `WORA_PRICE_JSON` only if the built-in approximate catalog does not match your provider.
- Provider keys belong in the deployment environment, not in source, prompts, artifacts, or PRs.
- `WORA_GITHUB_TOKEN` is passed from the host environment at container start. It is not printed by the API.
- Financial commitments remain blocked without explicit owner approval. No paid provider is required for the local-model path.

## 12. Known gaps

- Container egress to some public providers and GitHub is blocked or unreliable in the current host.
- The 1.5B CPU model is slow and sometimes shallow; the system retries once and then falls back honestly.
- Physical Android-phone operation has not been verified on a device; the 390×844 mobile browser viewport test passes.
- The adversarial audit environment did not contain the llama-server binary or the GGUF model, so model latency and quality could not be re-measured there. The earlier live run is the only model evidence. Starting the model endpoint remains a separate infrastructure task; these readiness fixes do not claim it is operational.
- Staging is a controlled filesystem slot with canary/rollback records, not a blue-green live deployment.
