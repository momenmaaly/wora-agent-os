# WORA Personal — PR #20 adversarial pre-merge review

**Date:** 2026-11-28
**Reviewed PR:** #20 `Integrate WORA Personal planner and harden research programs`
**Reviewed head:** `c901582150c42ac422a22ba930e46c0fd348df2b`
**Reviewed base:** `release/wora-v1` at `216bc28098fb2bacf2cdbdf3f9908203822a9d47`
**Review branch:** `wora/personal-pr20-fixes` (based on the reviewed head)
**Fix PR:** #22, targeting `wora/personal-integration`
**Verdict:** **Not ready to mark PR #20 non-draft until PR #22 is merged into the integration branch and CI is rerun.** The two confirmed defects below are fixed in PR #22. The remaining risks are documented, not silently accepted.

No merge, deployment, provisioning, account creation, paid API call, or protected-branch modification was performed.

---

## 1. Review method

The review inspected the exact PR head and diff from the audited release base, then traced the new paths through the existing release code:

- planner request construction, provider transport, validation, fallback and provenance;
- `createMission` formalization, task persistence, agent selection, policy/approval checks and verification;
- research-program service transactions, mission linking and HTTP authorization;
- migration 21 against a synthetic genuine v20 database;
- the release deployment contract and the runtime/auth boundaries.

The review deliberately did not repeat the Issue #18 architecture audit. It reviewed the changed behavior and the risks introduced or newly exposed by this PR.

The review container did not provide a Docker daemon, MongoDB or Redis. Compose syntax was validated with placeholder environment values. Real Docker/DinD, MongoDB and Redis integration remain deployment-host checks. Browser and process-runtime tests do run real Chromium in this environment.

---

## 2. Confirmed defects and fixes

### D1 — A provider API key silently opted the planner into paid model calls

**Severity:** High (unexpected spend and external data transmission)
**Status:** Confirmed and fixed in PR #22.

`resolvePlannerConfig` previously called `inferProvider(env)` when `WORA_PLANNER_PROVIDER` was absent. Any existing `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` or `GROQ_API_KEY` therefore made every mission planning request eligible for an external paid call. Those keys are already used by unrelated product features, so the planner was not actually opt-in.

This contradicted the planner's own contract (“model-backed planner is used only when a provider is explicitly configured”) and the requirement that a provider key must not be mandatory or implicitly spend money.

**Reproduction before the fix:**

```text
resolvePlannerConfig({ OPENAI_API_KEY: 'sk-test-not-real' })
=> { provider: "openai", model: "gpt-4.1-mini", baseUrl: "https://api.openai.com/v1", ... }

getPlannerStatus({ OPENAI_API_KEY: 'sk-test-not-real' })
=> { configured: true, provider: "openai", ... }
```

**Fix:** only `WORA_PLANNER_PROVIDER` explicitly opts in. `WORA_PLANNER_BASE_URL` without a provider is treated as an explicit OpenAI-compatible local endpoint. Provider keys alone leave the planner deterministic. `.env.example` documents this contract.

**Regression evidence:**

- `planner: a provider API key alone does not opt into paid model calls`
- `mission: an unrelated provider key cannot trigger a model call`
- The second test asserts the local model server call count does not change and the persisted provenance remains `source: deterministic`, `fallbackReason: provider_not_configured`.

### D2 — Provider error bodies and model assumptions/risks bypassed secret redaction

**Severity:** Medium (secret-like text could be persisted in plan provenance and returned by the API)
**Status:** Confirmed and fixed in PR #22.

Planner fallback `validationErrors` included a sliced provider response body. That value is stored in `os_plan_versions.planner` and returned through mission detail and the planner trace. A provider or local OpenAI-compatible server that echoes an `Authorization: Bearer sk-...` value could therefore place that value into the database and API response. Model-produced `assumptions` and `risks` had the same path.

**Fix:** planner fallback errors, assumptions and risks pass through the existing `redactSecrets` implementation before they can reach provenance or an API response.

**Regression evidence:**

- `planner: provider error bodies cannot smuggle secret-shaped text into provenance`
- The test returns HTTP 401 with `Authorization: Bearer sk-...` and asserts the secret-shaped value is absent from the outcome while the honest `HTTP 401` status remains.

No behavior was changed merely to satisfy a hypothetical concern. Both fixes have a concrete trigger, a test, and a bounded change.

---

## 3. Reviewed areas with no confirmed defect

| Area | Result | Evidence / reasoning |
| --- | --- | --- |
| Workspace and tenant isolation | No confirmed defect | Research programs are created/read/updated by the authenticated workspace from `resolveWorkspace`; artifacts are filtered by `workspace_id`; mission links verify the mission belongs to the workspace. HTTP cross-workspace tests pass. |
| Agent authorization for model tasks | No confirmed bypass | `validateModelPlan` checks the tool exists in the workspace catalog, the tool is in the specialization allow-list, the input matches the real tool schema, and at least one active specialized agent can be authorized. Execution independently resolves an eligible agent and rechecks capabilities and policy. |
| Release-native formalization | No bypass | An accepted model plan is passed as the plan input to the existing `createMission`; formal comparison, problem/reasoning records, task persistence, dependencies, selection, policy/approval and verification remain on the release path. The planner does not write a second plan store. |
| Tool scope and policy | No bypass found | High-risk tools still require the existing approval path at execution. Model output cannot add a tool outside the specialization catalog or workspace authorization. |
| Planner fallback | No false model provenance | Every provider/config/validation failure returns `source: deterministic`, `modelPlanAccepted: false` and a concrete reason; tests cover unconfigured, HTTP error and invalid output. |
| Provider key handling (after D1) | No key reaches logs, prompts, DB or client | The key is used only in provider headers. Status returns provider/model/host and never the key. Prompt hash is a hash. |
| Migration 21 | No compatibility defect found | Fresh databases record version 21; a genuine v20 table shape upgrades and preserves plan-version rows; repeated migration is idempotent; the change is additive. Backup/restore remains an operator procedure, not tested against a real production volume. |
| Research lifecycle | No confirmed defect | Versioned append-only writes reject stale versions; completion requires linked completed missions; terminal states cannot reopen; workstream transitions are bounded. Domain and HTTP lifecycle tests pass. |
| Cancellation, leases, checkpoints | No regression found | PR #20 does not modify the lease/checkpoint/cancellation implementation. Security and scheduler adversarial suites pass. |
| Browser/cloud runtime | Retained, not newly weakened | PR #20 does not change runtime providers or security checks. Real browser-proxy/process-runtime tests pass. Docker-provider tests remain deployment-host checks. |
| UI polling | No false completion | The research panel no longer calls execution twice. It links the already-started mission, then polls status and reports the real terminal state. It does not mark a workstream complete automatically. |

---

## 4. Residual risks and limitations

These are not “fixed” because they are either pre-existing, deliberately conservative, or not reproducible in this review. They should not be represented as solved.

1. **Explicit model planning is a paid, externally visible action.** PR #22 stops accidental opt-in, but an owner who sets `WORA_PLANNER_PROVIDER` still authorizes provider calls. There is no per-mission hard budget cap in the planner; usage is recorded in the existing AI usage ledger. The UI should be treated as “configured”, not “healthy” or “free”.
2. **Planner planning latency is on the mission-create request.** A configured provider can delay `POST /missions` up to `WORA_PLANNER_TIMEOUT_MS` (default 30s, max 120s). `plannerMode: deterministic` avoids the call. Existing nginx timeouts cover the default, but the owner should keep the timeout bounded.
3. **Raw task objectives and tool inputs remain in SQLite.** This is the existing release limitation documented in the production-readiness audit. Planner `toolInput` is validated, but it is not a new at-rest encryption boundary.
4. **Research completion has a small cross-process race.** The mission-status evidence check runs before `persist` opens `BEGIN IMMEDIATE`. In a single Node process this block is synchronous, so no interleaving is possible; a separately running `os-worker` sharing the SQLite file could change mission state between the check and insert. No reproduction was achieved. A future write-lock recheck in `persist` would close it.
5. **Research UI polling is bounded to 30 seconds.** A mission that runs longer remains linked and visible in Execution Center; the panel reports that it is still running rather than claiming completion.
6. **`getTool(task.tool)` in the existing orchestrator execution path does not pass the workspace ID.** This is pre-existing release behavior; PR #20 does not widen the model planner to plugin tools because model validation requires the static specialization allow-list. This should be addressed separately if plugin tools are ever exposed to model planning.
7. **Migration rollback is additive only.** Backup/restore of `os-data`, the keyring and `runtime-data` remains required; the review tested schema upgrade on a disposable database, not a production-volume restore.
8. **No Docker, MongoDB or Redis integration was run in this review container.** Their CI jobs pass, but a live Alpha still requires host checks of `/health`, `/ready`, privileged DinD, Docker TLS and Chromium sandbox.

---

## 5. Test and build evidence

### After the fixes in PR #22

```text
api-server typecheck                         exit 0
api-server build                             exit 0
client typecheck                             exit 0
client build                                 exit 0
api-server test                              578 tests, 574 pass, 0 fail, 4 skip
client test                                  71 tests, 71 pass, 0 fail
planner.test.ts                              15 tests, 15 pass, 0 fail
security-adversarial + scheduler-stress +
  task-queue                                 26 tests, 26 pass, 0 fail
planning + migrations + planner +
  research-program + research-program-http   43 tests, 43 pass, 0 fail
runtime + browser-proxy                      24 tests, 24 pass, 0 fail
mission-e2e + planning-evaluation +
  migrations                                 21 tests, 21 pass, 0 fail
compose config with placeholder env          exit 0
```

The compose config emits the existing warning:

```text
service api 'restart' (unless-stopped) and 'deploy.restart_policy'
(condition: on-failure, max_attempts: 3) disagree; deploy.restart_policy
takes precedence
```

This warning is present in the release contract and was not changed by PR #20 or #22.

### PR #20 CI at the reviewed head

All PR #20 checks were green (`api (22)`, `api (24)`, `client (22)`, `client (24)`, `docker-runtime`, Vercel). Green CI did not cover D1 or D2; the regression tests in PR #22 were added specifically because the existing suite did not exercise implicit provider opt-in or provider-error redaction.

### PR #22 CI

All checks pass on the code head `c587a72` and the report-only head `80db0e4`: `api (22)`, `api (24)`, `client (22)`, `client (24)`, `docker-runtime`, Vercel, and Vercel Preview Comments.

One first push run on Node 22 hit the pre-existing timing-sensitive test `sqlite: an expired owner cannot renew after another process takes over` (it waits 450 ms for a separate probe's lease to expire). The failed job was rerun and passed, as did the parallel Node 24 and pull-request runs. This is a CI timing flake in release test infrastructure, not a planner change; it is recorded here rather than hidden.

---

## 6. Alpha deployment comparison

### Full declared stack

The repository's deployment contract (`docs/releases/WORA-V1-DEPLOYMENT.md` and `docker-compose.prod.yml`) requires:

- a Linux host with Docker Engine and permission to run a privileged Docker-in-Docker container;
- a dedicated runtime Docker endpoint with TLS;
- MongoDB (external URI) and Redis 7+;
- a public DNS name and TLS certificate for nginx;
- a host that can run Chromium's sandbox helper;
- Git on the API/worker host;
- one API process and one worker sharing the SQLite `os-data` volume, plus the keyring and `runtime-data` volumes.

This is the only currently verified path that keeps production auth, runtime isolation and browser/cloud capabilities intact. The cheapest realistic version is an **owner-controlled Linux machine that already exists** (zero marginal hosting cost), with the full Compose stack and local MongoDB/Redis containers. If no such machine exists, a small single-tenant VPS is the next option; that is a real cost and not a free-tier claim.

No paid provider is required for Alpha: deterministic planning is the default. Browser/cloud functionality is available only after the runtime host checks pass.

### Core-only owner Alpha

The current code does **not** safely support a production core-only profile without a code change:

- `NODE_ENV=production` requires `AUTH_SECRET`, `MONGO_URI`, `REDIS_URL`, Docker runtime and isolated browser readiness. It fails closed if they are absent.
- `NODE_ENV=development` skips those production checks and, for an invalid/missing bearer in the OS router, falls back to the shared `wora-preview` workspace. That is appropriate for local demonstration, not a safe owner Alpha.
- `npm run dev:preview` is an in-memory preview with simulated replies and no production auth. It is not an Alpha deployment.

A safe core-only mode would need an explicit runtime profile that keeps signed auth, MongoDB/Redis and SQLite, disables cloud/browser capabilities at boot, and reports runtime/browser `unavailable` in `/ready` rather than pretending they are ready. That is a follow-up feature, not something this review should fake by weakening checks.

### Free-tier assessment

No suitable free managed option was verified.

- **Oracle Cloud Always Free** currently documents 2 OCPU / 12 GB total Ampere A1 capacity and 200 GB block storage (official Oracle Always Free resources page, fetched 2026-11-28). This is plausible hardware for the full stack, but it requires an account, home-region capacity, ARM support for the browser image, privileged DinD and a working Chromium sandbox. None of those were provisioned or verified. It must not be presented as a verified free Alpha.
- **Render free web services** are explicitly unsuitable: Render's official free-tier documentation states that free services spin down after 15 minutes of inactivity, have an ephemeral filesystem, cannot attach persistent disks, and are not for production. That would lose the SQLite OS store and cannot host the durable worker contract.
- Other free tiers were not verified against the privileged-DinD, Chromium-sandbox, persistent-volume and long-running-worker requirements. No free option is recommended until it is actually exercised with `/health`, `/ready`, a real browser session and a database backup/restore.

### Recommended path

1. Use an owner-controlled Linux host with Docker and the full Compose contract.
2. Put MongoDB and Redis on the same host or an equivalent private boundary; keep exactly one API and one worker on the SQLite volume.
3. Use a local/private TLS certificate for the single owner; do not expose the stack publicly until `/ready` reports the Docker runtime and isolated browser as operational.
4. Keep the planner deterministic unless the owner explicitly sets `WORA_PLANNER_PROVIDER`.
5. After PR #22 is merged into integration, rerun PR #20 CI. Only then consider marking PR #20 non-draft.
6. If a core-only Alpha is required before the full runtime is ready, implement and test an explicit core profile with honest `/ready` reporting; do not use development preview auth as a workaround.

---

## 7. Recommendation

- **PR #20:** wait. Merge PR #22 into `wora/personal-integration`, rerun the full suite and CI, then reassess. Do not mark it non-draft yet.
- **PR #22:** ready for review as a narrow safety follow-up; it fixes only the two confirmed defects and adds regression proof.
- **Alpha:** the cheapest safe route is the full declared stack on owner-controlled Linux hardware. A free managed deployment was not verified. A core-only production profile is not safely supported by the current code.
