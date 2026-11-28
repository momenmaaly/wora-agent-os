# WORA Personal — Integration Audit

- **Audit date:** 2026-11-28
- **Issue:** [#18](https://github.com/momenmaaly/wora-agent-os/issues/18)
- **Audit branch:** `wora/personal-integration-audit`, cut from `release/wora-v1` at `216bc28098fb2bacf2cdbdf3f9908203822a9d47`
- **Constraint:** no PR was merged, no branch was deleted, and `main` was not modified.

## 1. Verdict

`release/wora-v1` is the safest canonical integration base, not `main`.

Reasons:

1. `release/wora-v1` contains `main` plus 85 commits of runtime, security, research, planning, scientific and UI work.
2. It is the only branch whose GitHub workflow runs the full API/client matrix on Node 22 and 24, plus a real Docker runtime job.
3. PR #15 is based on `release/wora-v1^` and merges into its current head without conflicts. The merged tree passes all local gates.
4. PR #16 is based on `main`, not on the release branch. A direct merge conflicts in 11 files, and its specialization catalog would remove browser/cloud tools that the release branch depends on.
5. PR #16's migration changes bypass the release branch's versioned migration registry. They are not safe to merge as-is.

Recommended path: **use PR #15 as-is (after two small follow-ups), port the planner from PR #16 as a selective code and test port, keep PR #16 unmerged, and deploy the release stack with one API replica and one worker.**

## 2. Exact refs and PR state

Fetched with `git fetch origin --prune` and `gh pr view` on 2026-11-28.

| Ref | Head SHA | Relationship to `release/wora-v1` | Assessment |
|---|---|---|---|
| `main` | `a1ca08c` | Ancestor, 0 ahead / 85 behind | Not a suitable integration base. No `.github/workflows/ci.yml`. |
| `release/wora-v1` | `216bc28` | Base | Canonical base. Contains `main` plus all old feature branches. |
| `feat/wora-complete-integration` | `f2e44e0` | Ancestor | Contained in release; no separate merge needed. |
| `feat/wora-cloud-computer-browser` | `750717a` | Ancestor | Contained in release; cloud/browser work already present. |
| `feat/wora-experience-redesign` | `1a0f8b8` | Ancestor | Contained in release; experience work already present. |
| `feat/wora-production-workspace` | `fb425b6` | Ancestor | Contained in release; workspace work already present. |
| `fix/phase-1-security-remediation` | `f76d14d` | Ancestor | Security remediation already present. No current `security` ref exists. |
| `feat/wora-personal-rnd-core` | `a80b1e6` | 13 ahead / 1 behind; merge base `a97ab36` | PR #15. Merges cleanly. Include. |
| `wora/personal-autonomous-rnd` | `6f8e812` | 4 ahead of `main` / 85 behind release; merge base `a1ca08c` | PR #16. Do not merge. Use as planner reference only. |

### Pull requests

| PR | Base → head | Head SHA | State | Mergeability | Checks / reviews |
|---|---|---|---|---|---|
| [#14](https://github.com/momenmaaly/wora-agent-os/pull/14) | `main` → `release/wora-v1` | `216bc28` | Open, draft | CLEAN / MERGEABLE | Two WORA CI runs green; API/client Node 22 and 24 green; `docker-runtime` green; Vercel green. No reviews. |
| [#15](https://github.com/momenmaaly/wora-agent-os/pull/15) | `release/wora-v1` → `feat/wora-personal-rnd-core` | `a80b1e6` | Open, draft | CLEAN / MERGEABLE | WORA CI runs `46096860856` and `46096857213` green; `docker-runtime` green; Vercel green. No reviews. |
| [#16](https://github.com/momenmaaly/wora-agent-os/pull/16) | `main` → `wora/personal-autonomous-rnd` | `6f8e812` | Open, draft | CLEAN / MERGEABLE against `main` | Vercel only. No GitHub CI, because `main` has no workflow. No reviews. |

PR #14 body is stale: it names `ebd81f9` and reports 443 API tests / 70 client tests. The current head is `216bc28`, and this audit measured 551 API tests / 71 client tests. PR #15 understates its own evidence by saying no local test run is claimed; this audit ran it successfully.

## 3. Commands and reproducible evidence

All commands ran on Node `v24.22.2`, npm `12.2.2`, on 2026-11-28. No Docker daemon is available in this environment.

### 3.1 Release head

```text
npm --prefix api-server ci
npm --prefix client ci
npm --prefix api-server test
npm --prefix client test
npm --prefix api-server run typecheck
npm --prefix client run typecheck
npm --prefix api-server run build
npm --prefix client run build
```

| Gate | Result | Exit |
|---|---|---|
| API tests | **551 tests, 547 pass, 0 fail, 4 skipped** | 0 |
| Client tests | **71 tests, 71 pass, 0 fail** | 0 |
| API typecheck | pass | 0 |
| Client typecheck | pass | 0 |
| API build | pass | 0 |
| Client build | pass | 0 |
| Compose config | `docker compose -f docker-compose.prod.yml config --quiet` pass | 0 |

The four local skips are the real Docker cloud computer test, the real Docker browser test, the secure Chromium sandbox test and the MongoDB persistence test. They require a Docker daemon, a Chromium sandbox or MongoDB, none of which is available here.

`docker compose config` emitted a non-fatal warning: `services.api` defines both `restart: unless-stopped` and `deploy.restart_policy: on-failure:3`; Compose gives precedence to `deploy.restart_policy`. This is a cleanup item, not a boot blocker.

Remote evidence from PR #14's `docker-runtime` job `141002135178`: **3 tests, 3 pass, 0 fail, 0 skipped**, including real Docker cloud computer and real Docker browser journeys. This is the strongest available evidence that the cloud/browser path works when Docker is present.

### 3.2 PR #15 head

| Gate | Result | Exit |
|---|---|---|
| API tests | **532 tests, 528 pass, 0 fail, 4 skipped** | 0 |
| Client tests | **70 tests, 70 pass, 0 fail** | 0 |
| Typecheck and build, API and client | pass | 0 |

The six research-program tests pass, including stale-write rejection, workstream dependency validation, terminal lifecycle and mission linking.

### 3.3 PR #16 head

| Gate | Result | Exit |
|---|---|---|
| API tests | **70 tests, 69 pass, 0 fail, 1 skipped** | 0 |
| Client tests | **35 tests, 35 pass, 0 fail** | 0 |
| Typecheck and build, API and client | pass | 0 |

The 11 planner tests pass. They cover unconfigured status, local OpenAI-compatible configuration, catalog/specialization validation, prompt fencing, invalid plan rejection, provider HTTP failure fallback, model-plan persistence, deadline enforcement and cancellation. The model path used a local OpenAI-compatible HTTP server; no paid provider was called.

### 3.4 Combined release + PR #15 tree

A temporary merge was constructed without changing the audit branch:

- release tree: `216bc28`
- PR #15 tree: `a80b1e6`
- `git merge-tree --write-tree` result: tree `1ae44efe32e485e189360cec3b9366ea3cc2b010`
- temporary audit merge commit: `9edb629` (two parents; not pushed)

| Gate | Result | Exit |
|---|---|---|
| API tests | **557 tests, 553 pass, 0 fail, 4 skipped** | 0 |
| Client tests | **71 tests, 71 pass, 0 fail** | 0 |
| Typecheck and build, API and client | pass | 0 |
| Compose config | pass | 0 |

This is the only combined tree in the audit that merges without conflicts and passes all gates.

### 3.5 Live HTTP smoke on the combined tree

Started the merged preview server on a temporary SQLite database, then called the real HTTP routes:

| Step | Result |
|---|---|
| `POST /api/os/research-programs` | 201, draft, version 1 |
| `PATCH /api/os/research-programs/:id` to `active` | 200, version 2 |
| `POST /api/os/research-programs/:id/workstreams` | 201, version 3, workstream `planned` |
| `POST /api/os/missions` with `execute:false` | 202, mission `planning` |
| `POST /api/os/research-programs/:id/workstreams/:workstreamId/missions` | 200, version 4, workstream `active`, mission linked |

Tenant isolation was exercised with two signed sessions:

| Check | Result |
|---|---|
| Alice creates a program | workspace `wora-alice` |
| Bob reads Alice's program by ID | 404 `Research program not found` |
| Bob lists programs | 0 |
| Alice lists programs | 1 |

This closes the HTTP-level gap that PR #15's tests did not cover.

### 3.6 Merge-conflict evidence

| Merge | Result |
|---|---|
| `release/wora-v1` + `feat/wora-personal-rnd-core` | Clean, exit 0 |
| `release/wora-v1` + `wora/personal-autonomous-rnd` | 11 file conflicts, exit 1 |

PR #16 conflicts:

```text
.env.example
api-server/src/os/db.ts
api-server/src/os/orchestrator.ts
api-server/src/os/router.ts
api-server/src/os/scaffold.ts
api-server/src/os/specializations.ts
client/src/components/ExecutionCenter.tsx
client/src/os/api.ts
client/src/styles/os.css
docker-compose.prod.yml
docs/OS_CORE.md
```

The planner source files themselves (`api-server/src/os/planner.ts` and `planner.test.ts`) apply cleanly as new files. The surrounding integration does not.

## 4. Capability matrix

Status meanings: **verified** = real code and passing tests; **configured** = implemented but requires external infrastructure not exercised locally; **partial** = a working foundation with an explicit missing part; **absent** = no real implementation; **contradictory** = two implementations or claims conflict.

| Capability | Status | Evidence and limits |
|---|---|---|
| Owner auth, workspace isolation and RBAC | **Verified** | Signed HMAC sessions, workspace resolution, viewer/member/admin checks in [`os/router.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/router.ts#L88-L121) and [`#L185-L219`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/router.ts#L185-L219); live two-session HTTP isolation passed. |
| Mission orchestration, task graph, scoped execution, verification, evidence and report | **Verified** | Release `createMission` and `executeMission` in [`orchestrator.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/orchestrator.ts#L763-L1032); 551 API tests. This is substantially richer than PR #16's base implementation. |
| Model-backed mission planning | **Partial / PR #16 only** | 493-line planner and 11 passing tests in [`planner.ts`](https://github.com/momenmaaly/wora-agent-os/blob/6f8e812cb9f4c58e8a299c226c50ac3facc74320/api-server/src/os/planner.ts) and [`planner.test.ts`](https://github.com/momenmaaly/wora-agent-os/blob/6f8e812cb9f4c58e8a299c226c50ac3facc74320/api-server/src/os/planner.test.ts). Not integrated with release planning/verification. |
| Deterministic fallback and truthful plan provenance | **Verified on PR #16; missing on release** | PR #16 tests cover invalid model output, provider errors and deterministic fallback. Release has deterministic planning but no planner provenance. |
| Research planning, source provenance, conflict recording | **Partial** | [`research.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/research.ts) produces questions, sources, findings, digests, conflicts and synthesis; state is stored inside versioned reasoning JSON ([`reasoning-types.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/reasoning-types.ts#L177)). No general search provider, no publication-date/freshness fields and no queryable research/evaluation index. |
| Research programs, workstreams, mission linking and R&D UI | **Implemented and mergeable; partial lifecycle** | PR #15 [`research-program.ts`](https://github.com/momenmaaly/wora-agent-os/blob/a80b1e6cbdaf16e176b68712abe23711edd6fc8f/api-server/src/os/research-program.ts), routes at [`router.ts`](https://github.com/momenmaaly/wora-agent-os/blob/a80b1e6cbdaf16e176b68712abe23711edd6fc8f/api-server/src/os/router.ts#L1569-L1646) and UI [`ResearchProgramsPanel.tsx`](https://github.com/momenmaaly/wora-agent-os/blob/a80b1e6cbdaf16e176b68712abe23711edd6fc8f/client/src/components/ResearchProgramsPanel.tsx). Specialization is free text, workstreams never reach `completed`/`blocked`, and program completion does not require completed workstreams. |
| Cloud computer and real browser runtime | **Configured; verified in CI** | [`runtime/tools.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/runtime/tools.ts) exposes real cloud and browser tools; Docker CI job passed 3/3. Local Docker/Chromium tests skipped because no daemon/sandbox is available. |
| Engineering agent and GitHub execution | **Partial** | [`code-repair.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/code-repair.ts) copies a repository, requires a failing test, applies a bounded diff and runs tests. It deliberately does not edit the source repository and has no checkout/branch/push/PR workflow. GitHub support in [`skills/github.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/skills/github.ts) only imports public skill metadata. |
| Durable execution, leases, checkpoints and worker | **Partial by design** | [`worker.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/worker.ts) and [`os-worker.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/scripts/os-worker.ts) provide an opt-in SQLite worker with mission/task leases and checkpoints. No distributed queue or cross-host consensus. |
| Queue infrastructure | **Contradictory if read as OS durability** | BullMQ exists in the legacy AI chat path, not for OS missions. OS missions use the SQLite worker above. |
| Versioned migrations | **Verified on release; broken by PR #16 as-is** | Release has migrations 1–20, a registry and upgrade tests. PR #16 adds `os_mission_plans` and `deadline_at` directly in `db.ts` without a migration version. |
| UI and experience | **Verified** | Client suite 71/71; experience and workspace work is already in release. PR #15 adds the R&D tab. PR #16 adds a planner badge only in its older UI base. No browser E2E covers the new R&D tab or planner. |
| Self-improvement, experiment registry and model lab | **Absent / partial foundation** | Lessons, method evidence and benchmark/decision-quality modules exist. There is no experiment registry with datasets/seeds/metrics, no model training/evaluation registry, and no code/model promotion/rollback loop. |
| Private production deployment | **Not verified live** | Compose config is valid, but no Docker daemon, MongoDB, Redis, TLS host or live owner session exists here. The production gate also requires Docker cloud/browser readiness. |

## 5. Duplicate, conflict and migration analysis

### 5.1 Shared history and superseded branches

`release/wora-v1` already contains:

- `feat/wora-complete-integration`
- `feat/wora-cloud-computer-browser`
- `feat/wora-experience-redesign`
- `feat/wora-production-workspace`
- `fix/phase-1-security-remediation`

Those branches are ancestors of the release head. Merging any of them again would add nothing. The only independent work is PR #15 and PR #16.

### 5.2 PR #16 would regress release capabilities

PR #16's [`specializations.ts`](https://github.com/momenmaaly/wora-agent-os/blob/6f8e812cb9f4c58e8a299c226c50ac3facc74320/api-server/src/os/specializations.ts) is based on `main`. It removes agents' browser/cloud tools and removes `memory.search`/`memory.write` from some presets. The release catalog deliberately includes `browser.*`, `cloud.*`, `host.exec` and more tools. Applying PR #16's file would make the planner and mission execution blind to working browser/cloud capabilities.

The same applies to the Dockerfile (`node:24` vs release `node:22`), `docs/OS_CORE.md`, and the compose file. None of those should be cherry-picked.

### 5.3 Two plan stores

PR #16 adds `os_mission_plans` (one row per mission, planner provenance) and `missions.deadline_at` directly in the baseline schema and `migrate()`:

- [`db.ts` PR #16 lines 48–70](https://github.com/momenmaaly/wora-agent-os/blob/6f8e812cb9f4c58e8a299c226c50ac3facc74320/api-server/src/os/db.ts#L48-L70)
- [`db.ts` PR #16 line 313](https://github.com/momenmaaly/wora-agent-os/blob/6f8e812cb9f4c58e8a299c226c50ac3facc74320/api-server/src/os/db.ts#L313)

Release already has `os_plan_versions` with plan, comparison, reason, actor and version history:

- [`db.ts` release lines 361–374](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/db.ts#L361-L374)
- [`planning.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/planning.ts)

The unified design should add planner provenance to the existing plan-version record, not create a second plan source of truth. If normalized columns are needed, add them to `os_plan_versions`.

### 5.4 Migration numbers

There is **no numeric collision today**:

- release: migrations 1–20;
- PR #15: no migration;
- PR #16: no migration version.

The problem is structural, not numeric: PR #16 mutates schema outside the registry. Release's tests assert `PRAGMA user_version = 20` and the exact applied list, for example [`migrations.test.ts` line 233](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/migrations.test.ts#L230-L235). Any migration 21 must update those assertions and add an upgrade fixture from a genuine version-20 database. Do not add a table or column in `SCHEMA`/`migrate()` without a versioned migration.

### 5.5 Planner/provider duplication

PR #16 implements provider HTTP transports directly in `planner.ts` for OpenAI, Groq, Anthropic, Google and OpenAI-compatible endpoints. Release already has a provider layer, `BrainAdapterFactory`, with key resolution, usage recording and redaction. The planner should either:

- reuse `BrainAdapterFactory` and add structured JSON plus an `openai-compatible` provider; or
- keep its small transport as an explicitly isolated planner adapter, but route usage through the existing ledger and reuse key/alias rules.

Do not let two independent provider stacks diverge.

### 5.6 Planner tool catalog integration

PR #16 calls `getTool(toolId)` and `listTools()` without a workspace. Release's signatures support an optional workspace and plugin tools. On release, that would hide workspace plugin tools from the model. The port must pass `workspaceId`, validate against the workspace's actual authorized tools, and respect `authorizeTool`/agent scopes. Validation should also account for per-agent tool overrides, not only the static specialization preset.

### 5.7 PR #15 follow-ups

Small, real issues found by inspection:

1. `specialization` is accepted as free text in [`addResearchWorkstream`](https://github.com/momenmaaly/wora-agent-os/blob/a80b1e6cbdaf16e176b68712abe23711edd6fc8f/api-server/src/os/research-program.ts#L150-L170) and the route schema. It is not checked against `SPECIALIZATION_BY_ID`. A bad value is persisted and then embedded in mission text.
2. Workstream status is set to `active` on mission link, but there is no API/UI transition to `completed` or `blocked`. Program status can become `completed` while workstreams remain active.
3. The UI calls `launchMission(...)` (which executes asynchronously by default), then immediately calls `executeMission(...)` again in [`ResearchProgramsPanel.tsx`](https://github.com/momenmaaly/wora-agent-os/blob/a80b1e6cbdaf16e176b68712abe23711edd6fc8f/client/src/components/ResearchProgramsPanel.tsx#L78-L91). The mission lease prevents duplicate side effects, but the second call is unnecessary and the UI message can show a stale status. Use `execute:false` then one explicit execute, or rely on the default execution and poll.
4. The HTTP routes are not covered by automated HTTP tests; this audit's live smoke closes that gap manually.

These are small fixes, not reasons to reject the program core.

### 5.8 PR claims vs evidence

| Claim | Evidence |
|---|---|
| PR #14 is the consolidated V1 release candidate | True in ancestry and files; current head is `216bc28`, not the body's `ebd81f9`. |
| PR #14 has 443 API / 70 client tests | Stale. Current head measured 551 / 71. |
| PR #15 is verified | Body says no local run; this audit measured 532/528/4 API and 70/70 client, plus clean combined 557/553/4 and 71/71. |
| PR #16 preserves deterministic fallback and rejects invalid plans | True in the 11 planner tests. |
| PR #16 is migration-safe | False as written: schema changes are outside the versioned registry. |
| PR #16 model path uses a real provider | False for the recorded test: it used a local OpenAI-compatible HTTP server, not a paid provider. The transport is real; the provider is simulated locally. |
| PR #16 has CI | False: only Vercel runs. `main` has no workflow. |

## 6. Canonical integration plan

No step below was executed except the audit branch and temporary test trees.

### Step 0 — Freeze

Keep PR #16 open and unmerged as a reference. Do not merge PR #14 or any PR into `main`.

### Step 1 — Cut the integration branch

```bash
git fetch origin
git switch -c wora/personal-integration origin/release/wora-v1
```

Do not base on `main`.

### Step 2 — Merge PR #15

Merge `origin/feat/wora-personal-rnd-core` (`a80b1e6`) into the integration branch. This is a clean merge (13 commits, 7 files, +673/−1). Run the full gates. Expected: **557 API tests, 553 pass, 4 skipped; 71 client tests pass**.

Apply the four PR #15 follow-ups from §5.7 before or immediately after the merge:

- validate specialization against the real catalog;
- expose workstream completion/blocked transitions and enforce program completion semantics;
- remove the duplicate execute call;
- add HTTP tests for the five research-program routes.

### Step 3 — Port PR #16's planner, not its branch

```bash
git show 6f8e812:api-server/src/os/planner.ts > api-server/src/os/planner.ts
git show 6f8e812:api-server/src/os/planner.test.ts > api-server/src/os/planner.test.ts
```

Then adapt manually:

- Add `plannerMode` to the release `createMissionSchema`, preserving `clarifications`, `memoryScopes`, `memoryScopeIds` and `track`.
- Add a planning seam inside the release `createMission` path. The model returns `PlanTask[]`; release then runs its existing formalization, `comparePlans`, solution-strategy comparison, problem model, reasoning model, plan-version save and decision records.
- Do not use PR #16's `orchestrator.ts`, `specializations.ts`, `ExecutionCenter.tsx`, `os.css`, `Dockerfile`, `compose` or `docs/OS_CORE.md`.
- Pass the real workspace to `getTool`/`listTools` and validate against the agent's authorized tools and permissions.
- Keep deterministic planning as the default and the fallback. A model is never required.
- Keep the planner status endpoint (`GET /api/os/planner`) free of key material.
- Reuse release `recordAiUsage` or `BrainAdapter` so planner usage is in the existing ledger.

### Step 4 — Add migration 21, not direct schema changes

Add one additive migration:

- `os_missions.deadline_at TEXT`;
- planner provenance on `os_plan_versions` (for example `source`, `provider`, `model`, `fallback_reason`, `prompt_hash`, `validation_errors`) or a separate planner-provenance table if the plan-version table becomes too wide.

Requirements:

- update the migration registry and `PRAGMA user_version`;
- update [`migrations.test.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/migrations.test.ts#L230-L235) expectations from 20 to 21;
- add a genuine version-20 upgrade fixture that preserves missions, plan versions and agent customizations;
- keep rollback documented as restore-the-backup; do not destructively drop columns.

### Step 5 — Port the planner UI carefully

Add the planner badge and provenance panel to the release `ExecutionCenter` and `os/api.ts` surface, preserving the release experience modes and workspace UI. Do not replace the release component with PR #16's older version.

### Step 6 — Verify

Required gates before opening a PR:

```bash
npm --prefix api-server test
npm --prefix client test
npm --prefix api-server run typecheck
npm --prefix client run typecheck
npm --prefix api-server run build
npm --prefix client run build
docker compose -f docker-compose.prod.yml config --quiet
```

Add targeted tests for:

- model plan accepted → release formalization → execution → evidence/report;
- invalid plan/provider failure → deterministic fallback with recorded reason;
- deadline and cancellation;
- migration 20 → 21;
- HTTP research-program lifecycle and tenant isolation;
- planner UI/end-to-end path.

### Step 7 — Open one PR to `release/wora-v1`

Open the integration PR against `release/wora-v1`, not `main`. After it is green and reviewed, update PR #14's release head by merging the integration branch into `release/wora-v1`. Only after the release branch is verified should a separate controlled operation bring `release/wora-v1` to `main`; `main` remains untouched during this audit.

## 7. Private deployment readiness checklist

The release stack is a single-host, owner-operated deployment. It is not a horizontally scaled service.

### 7.1 Topology

- exactly **one API replica** while `os-data` is SQLite;
- exactly **one `os-worker`** against the same database unless serialized writes are accepted;
- one dedicated Docker runtime (`runtime-docker`) with TLS, never the host socket;
- nginx TLS termination;
- external MongoDB (the compose file requires `MONGO_URI` but does not start MongoDB);
- Redis (compose starts it; password required);
- persistent `os-data`, `runtime-data`, keyring and runtime Docker data volumes.

The SQLite writer lease in [`db.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/db.ts#L754-L785) makes a second API process fail fast. It does not make SQLite multi-writer.

### 7.2 Required configuration

From `docker-compose.prod.yml` and the deployment contract:

- `AUTH_SECRET` — 32+ random bytes;
- `ADMIN_API_KEY` — separate strong value, optional unless admin endpoints are used;
- `MONGO_URI` — external MongoDB;
- `REDIS_PASSWORD`;
- `ALLOWED_ORIGINS` — exact HTTPS origin;
- `WORA_OS_WORKSPACE_ID` — owner workspace;
- `WORA_API_IMAGE`;
- `WORA_CLOUD_PROVIDER=docker`, `WORA_BROWSER_PROVIDER=docker`;
- `DOCKER_HOST=tcp://runtime-docker:2376`, `DOCKER_TLS_VERIFY=1`, `DOCKER_CERT_PATH`;
- `WORA_RUNTIME_ROOT` — absolute writable path;
- `WORA_SECRET_KEY_FILE` or key material;
- provider keys only in the runtime environment.

### 7.3 Boot order and checks

1. Redis healthy.
2. `keyring-init` completes and creates the keyring once.
3. `runtime-docker` healthy.
4. `runtime-certs-init` copies client certificates with restrictive permissions.
5. `runtime-bootstrap` pulls the cloud image and builds the browser image.
6. API and `os-worker` start.

Verify:

```bash
curl -fsS https://<host>/health
curl -fsS https://<host>/ready
```

`/ready` requires MongoDB, Redis, `AUTH_SECRET`, seeded agents, operational Docker runtime and an available isolated Chromium. If cloud/browser is intentionally disabled for a core-only owner Alpha, `/ready` must say so honestly; do not make a green readiness claim while disabling checks.

### 7.4 Auth and owner access

- Issue a signed owner session with `dist/issue-session.mjs` and the same `AUTH_SECRET`; use a stable owner ID that maps to one workspace.
- Do not expose public registration or a shared preview workspace in production.
- Keep `ADMIN_API_KEY` separate from `AUTH_SECRET`.
- Verify a second user/workspace cannot read owner missions, programs, artifacts or runtime sessions. The live audit covered research programs; the release tests cover broader workspace scoping.

### 7.5 Secrets and backups

- Back up `os-data` (SQLite database, workspace, keyring), `runtime-data` (session workspaces and artifacts) and the keyring separately.
- Stop the API and worker before copying SQLite, or use SQLite `.backup`.
- Never restore a live database while a writer runs.
- Restore order: `os-data` + keyring + `runtime-data`, then Redis, then start API and worker.
- Do not commit provider keys, TLS keys, MongoDB credentials or the keyring.

### 7.6 Recovery and rollback

- Release has `recoverWorkspace`, `recoverRuntimeSessions`/`recoverBrowserSessions`, interrupted-mission marking and a durable worker.
- Additive migrations roll back by restoring the pre-migration database backup; `rollbackLastMigration` explicitly refuses to drop additive data.
- Deploy the previous image with the same volumes and keyring for rollback; re-run `/health` and `/ready`.
- Keep one API and one worker; do not scale replicas during recovery.

### 7.7 Deployment blockers in this environment

| Blocker | Impact |
|---|---|
| No Docker daemon (`/var/run/docker.sock` absent) | Cannot build images or run the Docker runtime locally. CI's Docker job is the only proven runtime evidence. |
| No MongoDB | Production boot and `/ready` fail; the compose file requires an external URI. |
| No Redis service here | Production boot requires it; compose includes it. |
| No TLS host/domain | Cannot verify nginx, cookies/sessions and HTTPS. |
| Production runtime gate requires Docker + Chromium | A minimal owner-only core deployment will not boot in production mode without provisioning them. |
| No provider key | The model planner path has not been exercised against a paid provider. |

**Smallest online path:** merge release + PR #15 first. That gets a working owner mission/R&D program system online with deterministic planning. Then port the planner behind `plannerMode=auto` with deterministic fallback and deploy it. This avoids blocking owner access on a risky orchestrator rewrite.

If MongoDB/Docker cannot be provisioned without a paid resource, the owner must choose between:

- provisioning the declared stack (local Mongo container plus the dedicated Docker runtime), or
- approving an explicit core-only mode that requires auth and SQLite but disables cloud/browser and does not claim production readiness for those features.

## 8. Next executable tasks, ordered by impact

### P0 — Get the verified core online

1. Cut `wora/personal-integration` from `release/wora-v1` and merge PR #15.
2. Fix the four PR #15 follow-ups and add HTTP tests.
3. Port the planner with a minimal, release-native seam; add migration 21; keep fallback.
4. Run the full gates and the Docker CI job.
5. Deploy one API + one worker with external Mongo, Redis, Docker runtime, TLS, keyring and verified owner session.

### P1 — Research engine

6. Add a provider-neutral search adapter with explicit permissions and audit.
7. Persist search results/source records with retrieval time, publication/updated date, content digest, publisher/domain and freshness signals.
8. Add a dossier/evaluation index and UI; keep reasoning-history links.
9. Add follow-up research planning for conflicts and unresolved questions.
10. Add citations and unsupported-claim checks.

### P2 — Engineering agent

11. Add isolated repository checkout/preparation with a real branch.
12. Add bounded edit, test, scan, diff review, commit and PR workflow.
13. Require protected-branch protection and owner approval for merges/spend.
14. Record PR evidence and rollback instructions.

### P3 — Durable execution and cost

15. Harden the opt-in worker with one worker per database, mission/task leases, checkpoints, retry/idempotency and dead-letter/recovery reporting.
16. Add real cost budgets and provider quotas using the existing usage ledger.
17. Add backup/restore drills and migration upgrade tests.

### P4 — Experiment, model and self-improvement

18. Add an experiment registry with datasets, code/config versions, seeds, metrics and immutable artifacts.
19. Add a model registry/evaluation suite and only then training/fine-tuning adapters where justified.
20. Add candidate isolation, benchmark comparison, promotion and rollback; never promote an unbenchmarked change.

## 9. Decisions requiring the owner

1. **Deployment host and infrastructure:** approve the dedicated Docker runtime, MongoDB and Redis. Paid services require explicit owner approval.
2. **Core-only mode:** if the full runtime cannot be provisioned, approve an explicit degraded mode rather than weakening the production gate silently.
3. **Provider:** choose the first real model provider and supply the key only in the deployment environment.
4. **Merge authority:** no PR was merged. The owner decides when to merge the integration branch into `release/wora-v1`, and separately when to bring release to `main`.

## Appendix — evidence locations

Release `216bc28`:

- [`api-server/src/os/db.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/db.ts)
- [`api-server/src/os/migrations.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/migrations.ts)
- [`api-server/src/os/migrations.test.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/migrations.test.ts)
- [`api-server/src/os/orchestrator.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/orchestrator.ts)
- [`api-server/src/os/planning.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/planning.ts)
- [`api-server/src/os/research.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/research.ts)
- [`api-server/src/os/router.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/router.ts)
- [`api-server/src/os/worker.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/worker.ts)
- [`api-server/src/os/code-repair.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/os/code-repair.ts)
- [`api-server/src/runtime/tools.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/runtime/tools.ts)
- [`api-server/src/runtime/readiness.ts`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/api-server/src/runtime/readiness.ts)
- [`docker-compose.prod.yml`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/docker-compose.prod.yml)
- [`docs/releases/WORA-V1-DEPLOYMENT.md`](https://github.com/momenmaaly/wora-agent-os/blob/216bc28098fb2bacf2cdbdf3f9908203822a9d47/docs/releases/WORA-V1-DEPLOYMENT.md)

PR #15 `a80b1e6`:

- [`research-program.ts`](https://github.com/momenmaaly/wora-agent-os/blob/a80b1e6cbdaf16e176b68712abe23711edd6fc8f/api-server/src/os/research-program.ts)
- [`research-program.test.ts`](https://github.com/momenmaaly/wora-agent-os/blob/a80b1e6cbdaf16e176b68712abe23711edd6fc8f/api-server/src/os/research-program.test.ts)
- [`ResearchProgramsPanel.tsx`](https://github.com/momenmaaly/wora-agent-os/blob/a80b1e6cbdaf16e176b68712abe23711edd6fc8f/client/src/components/ResearchProgramsPanel.tsx)

PR #16 `6f8e812`:

- [`planner.ts`](https://github.com/momenmaaly/wora-agent-os/blob/6f8e812cb9f4c58e8a299c226c50ac3facc74320/api-server/src/os/planner.ts)
- [`planner.test.ts`](https://github.com/momenmaaly/wora-agent-os/blob/6f8e812cb9f4c58e8a299c226c50ac3facc74320/api-server/src/os/planner.test.ts)
- [`db.ts`](https://github.com/momenmaaly/wora-agent-os/blob/6f8e812cb9f4c58e8a299c226c50ac3facc74320/api-server/src/os/db.ts)
