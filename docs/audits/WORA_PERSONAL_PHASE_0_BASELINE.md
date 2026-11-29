# WORA Personal — Phase 0 Baseline and Deployment Blocker Audit

**Date:** 2026-11-28 (UTC)
**Branch:** `wora/personal-autonomous-rnd`
**Baseline commit:** `b99f130808117ca2f7bad4bc02621c6bad3df625`
**Environment:** Node `v24.22.2`, npm `12.2.2`, Linux container, no Docker daemon, no cloud account/domain/credentials, no paid model provider key.

This is the factual Day 1–2 record. Commands below were actually run; counts are copied from the
runner output. The implementation that follows this audit is the Day 3–7 vertical slice requested by
issue #17, not a rewrite.

## 1. Command results

All commands were run from the repository root with `npm --prefix <dir> ...`.

| # | Command | Exit | Duration | Result |
|---|---------|------|----------|--------|
| 1 | `npm --prefix client ci` | 0 | 3 s | dependencies installed |
| 2 | `npm --prefix client test` | 0 | 2 s | 35 tests, 35 pass, 0 fail |
| 3 | `npm --prefix client run typecheck` | 0 | 5 s | clean |
| 4 | `npm --prefix client run build` | 0 | 9 s | production bundle built |
| 5 | `npm --prefix api-server ci` | 0 | 4 s | dependencies installed |
| 6 | `npm --prefix api-server test` | 0 | 2 s | 70 tests, 69 pass, 0 fail, 1 skipped (Mongo integration, opt-in) |
| 7 | `npm --prefix api-server run typecheck` | 0 | 7 s | clean |
| 8 | `npm --prefix api-server run build` | 0 | <1 s | esbuild bundles built |

### Baseline before the blocker fix

`b99f130` was reproduced in a clean detached worktree (`/tmp/wora-base`) with `npm ci` and the full
suite:

```
api-server: tests 58, pass 55, fail 2, skipped 1, exit 1
```

Both failures were reproducible and caused by the same Node 24 change: `scaffold.webapp` and the
`host.exec` QA re-run parse `node --test` stdout with a regular expression that did not understand
the current reporter (`ℹ pass 2`, `# pass 2`, `tests 2 passed`). The generated app's suite was
green, but the parser reported it as not green, so the scaffold task failed and the mission became
`failed` instead of `awaiting_approval`:

- `mission: build a working web application — ... waits for human approval, then completes` → got `failed`
- `mission: a denied high-risk step fails loudly and never executes` → got `failed` instead of `awaiting_approval`

**Fix:** `api-server/src/os/scaffold.ts` `suiteIsGreen()` now accepts old and current Node reporter
formats; an executed-command failure (`ERR_`, `not ok`, `fail 1`, non-zero exit) still fails closed.
A regression assertion was added to the existing scaffold tests. No product behavior was relaxed.

## 2. Architecture map (existing code)

| Area | Location | State |
|------|----------|-------|
| HTTP API | `api-server/src/index.ts`, `wora-server.ts` (prod), `scripts/preview-server.ts` (local) | Existing |
| OS router + RBAC + rate limits | `api-server/src/os/router.ts`, `os/roles.ts` | Existing |
| Orchestrator | `os/orchestrator.ts` — create → execute → review → approve → deliver | Existing, extended |
| Planner | `os/planner.ts` — model plan, Zod validation, deterministic fallback, persistence | **New in this slice** |
| Agent registry | `os/registry.ts` — 18 specializations, user/org agents, version snapshots | Existing |
| Tool registry/sandbox | `os/tools.ts`, `os/scaffold.ts`, `os/ortools.ts` — 17 typed, permissioned tools | Existing |
| Model adapters | `ai/BrainAdapter.ts` (chat) + planner transports (`openai`, `groq`, `anthropic`, `google`, `openai-compatible`) | Existing + new planner path |
| Usage/cost ledger | `os/usage.ts` — token/cost estimates, provider/model aggregation | Existing; planner now records into it |
| Memory/ACL | `os/memory.ts` — scopes, owner/workspace visibility, TTL, versions | Existing |
| Governance | `os/governance.ts` — high-risk approval gate, autonomy policy, device pairing | Existing |
| Persistence | `os/db.ts` — SQLite via `node:sqlite`; `os_missions`, `os_tasks`, `os_runs`, `os_artifacts`, `os_mission_plans` | Existing + plan table/columns |
| Client | `client/src/components/ExecutionCenter.tsx`, `client/src/os/api.ts` | Existing, extended read path |
| Deployment | `docker-compose.prod.yml`, `api-server/Dockerfile`, `nginx/` | Existing; Node 24 + planner env passthrough added |

## 3. Capabilities vs gaps

### Working and verified in this slice

1. Owner mission → **model-backed plan** → validation → deterministic fallback → existing orchestrator.
2. Real scoped execution: each task is assigned to a specialist agent; only that agent's permissions
   and catalog tools can run. `host.exec` remains restricted to `node --test` in the sandbox.
3. Evidence, artifact and truthful report: the report lists planner provenance, assumptions/risks,
   per-task evidence, and an explicit unverified section for incomplete work.
4. Persistent state: mission, task, run, plan, approval and artifact rows survive API restart
   (verified over HTTP against a file-backed SQLite database).
5. Mission deadline (`WORA_MISSION_TIMEOUT_MS`) and owner cancellation. Both mark unfinished tasks
   failed/blocked, never completed, and regenerate the report.
6. Usage ledger records planner completions with provider/model/token estimates.
7. Deterministic mode works with no provider at all (`plannerMode: "deterministic"`); model mode
   falls back with a recorded reason instead of pretending.

### Not implemented / not verified

- **Private cloud deployment**: not executed. Exact blockers: no cloud host/account/domain/credentials
  in this environment, and the Docker daemon is absent (`/var/run/docker.sock` not found), so the image
  was not built here. `docker compose config --quiet` passes with dummy required env values (exit 0); it
  warns that the pre-existing `restart` and `deploy.restart_policy` settings disagree. That warning is not
  introduced by this slice but should be resolved before production.
- **Paid provider**: no key was used and no money was spent. The model path was verified against a local
  OpenAI-compatible mock endpoint over real HTTP, including request shape and response parsing.
- **Research engine** (search/fetch provenance dossiers): not started; scheduled Day 8–12.
- **Engineering agent** (branch/PR/self-modification): not started; scheduled Day 13–27.
- **BullMQ-backed durable execution**: missions still execute in-process; SQLite state survives restart,
  but an interrupted run is marked interrupted and must be resumed. No queue/lease/dead-letter yet.
- **Multi-replica correctness**: OS core uses process-local SQLite. The compose file runs two API
  replicas for chat/Socket.IO; both would share the mounted `os-data` volume, which is not a safe
  multi-writer SQLite design. The Alpha should run **one** API replica until OS storage moves to
  PostgreSQL, or the OS routes must be pinned to a single worker. This is a real blocker for scaling.

## 4. Security and tenancy findings

- Auth/session logic already exists; production refuses weak/missing `AUTH_SECRET`, requires Mongo/Redis
  and explicit `ALLOWED_ORIGINS`. Owner access is issued with `node dist/issue-session.mjs <workspace> <hours>`.
- The preview server is for local evaluation only, binds `127.0.0.1` by default, and must not be exposed
  publicly. It is not the owner-only production Alpha.
- OS workspace scoping is `wora-{userId}` in production and `wora-preview` in preview. RBAC v1 is
  enforced in the router (viewer read-only, admin/owner gates).
- Planner keys are server-only: never sent to the client, never returned by `/api/os/planner` (only
  provider/model/base host), never placed in prompts. The owner objective is fenced as untrusted data.
- Model plan output is untrusted: bounded size, Zod schema, tool existence, tool ownership by the chosen
  specialization, tool input schema and dependency ordering are checked before persistence. Rejection
  falls back deterministically and records the errors.
- Tool execution is permissioned and audited. `host.exec` is high-risk, approval-gated, and restricted to
  `node --test`. No arbitrary model shell.
- Residual risk: SQLite multi-replica as noted above; planner/network providers are trusted endpoints;
  model output quality varies but cannot expand the tool catalog.

## 5. Deployment checklist (minimum for a private owner Alpha)

1. **Host**: one long-lived container host with HTTPS termination and WebSocket support. Do not use a
   static/Vercel-only deployment for the API.
2. **Secrets** (host environment only): `AUTH_SECRET` (≥32 random bytes), `MONGO_URI`, `REDIS_PASSWORD`
   (and therefore `REDIS_URL`), `ALLOWED_ORIGINS` set to the exact frontend origin, optional
   `ADMIN_API_KEY`, `GITHUB_SKILLS_TOKEN`.
3. **Planner** (one of): `WORA_PLANNER_PROVIDER=openai|groq|anthropic|google` plus the matching key, or
   an `openai-compatible` base URL (local Ollama/LM Studio/vLLM) with optional `WORA_PLANNER_API_KEY`.
   Leave unset to run deterministic. Set `WORA_PLANNER_MODEL` only for an override.
4. **Persistence**: mount the `os-data` volume at `/app/data`; keep `WORA_OS_DB=/app/data/wora-os.db`
   and `WORA_WORKSPACE=/app/data/workspace`. Back up that volume together with Mongo/Redis.
5. **Owner-only access**: run `docker compose -f docker-compose.prod.yml exec api node dist/issue-session.mjs <owner-workspace> <hours>`
   and hand the signed session to the owner over a private channel. There is no public signup path for
   this Alpha. Set `NODE_ENV=production`.
6. **Replicas**: start with **one** API replica (see SQLite blocker). Scale chat/Socket.IO separately only
   after OS storage is moved to a multi-writer database.
7. **Health**: `GET /health`; verify `/api/os/planner` reports the expected provider/model without a key.
8. **Rollback**: keep the previous image tag and the `os-data` snapshot; deploy the previous tag to roll
   back. Never reseed an existing catalog as part of a rollback.

## 6. Smallest next implementation slice

The Day 3–7 slice is implemented on this branch: owner mission → validated model plan → specialist
execution → real tool evidence → artifact → truthful report, with deadlines, cancellation and restart
persistence. The next slice should be **Day 8–12 research provenance** (search/fetch interfaces, source
records with URL/domain/timestamp/hash, cited dossier, prompt-injection tests), then deployment on a
single-replica private host once credentials and a Docker host are available.
