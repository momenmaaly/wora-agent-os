# WORA OS Core — what was built and how it behaves

This document is the engineering record for the OS core added to this branch. It lists what
is **real and verified**, what is **real but awaiting external configuration**, and what is
**not implemented yet**. Nothing here is aspirational.

## What this is

An in-process execution platform behind the product surface:

- **Execution engine** (`api-server/src/os/orchestrator.ts`): objective → plan → assign → execute → review →
  deliver. Every mission/task/run/handoff and the accepted plan are persisted in SQLite. Missions carry a
  deadline and can be cancelled by the owner; incomplete work is reported as unverified, never as success.
- **Model mission planner** (`os/planner.ts`): when a provider is configured (`WORA_PLANNER_PROVIDER`
  + key, or a keyless local `openai-compatible` endpoint), the model proposes a typed plan. The plan is
  Zod-validated against the **real** tool and specialization catalog (tool ownership, input schema, forward
  dependencies, bounded size) before anything runs. Invalid/unsafe plans are rejected and the deterministic
  planner runs instead; the fallback reason and prompt hash are stored with the mission and shown in the UI
  and report. Planner token usage lands in the existing usage ledger. The objective is fenced as untrusted
  data in the prompt and provider keys never leave the server.
- **Persistent agent registry** (`os/registry.ts`): 18 seeded specializations plus user-created and
  organization-created agents. Agents carry identity, role, skills, tools, permissions, model config,
  limits, instructions, status and evaluation criteria. They are executable entities, not profile cards.
- **Unified tool registry** (`os/tools.ts`, `os/scaffold.ts`, `os/ortools.ts`): 17 tools, each with a
  JSON-schema contract, risk tier, required permission, environment and timeout; audited on every call.
- **Operations Research** (`os/ortools.ts`): HiGHS (WASM LP/MIP solver) behind `or.solve_lp` and
  `or.employee_schedule`; Hungarian algorithm behind `or.assignment`; seeded triangular PERT Monte
  Carlo behind `sim.monte_carlo`; `forecast.linear` (least-squares trend with an 80/20 holdout
  backtest reporting R², holdout MAE and residual-stddev projection bands — a labeled baseline, never
  presented as a causal forecast). Solver output is **independently revalidated in code** (demand,
  availability, max-workload) before it is accepted.
- **Memory & knowledge** (`os/memory.ts`): scoped records (user/workspace/project/agent/organization/
  execution/episodic/semantic) with provenance, deterministic TF-IDF-ish retrieval, audited write/delete,
  **ownership/visibility ACL** (`workspace` vs `owner`), **TTL expiry** (`expires_at`), and **version
  snapshots** (`os_memory_versions`) on create/delete — owner-scoped records are invisible to other actors
  in list/search/get and cannot be deleted by them.
- **Virtual organizations** (`os/orgs.ts`): objective → template (commerce-marketplace / software-product /
  general-business) → departments, leadership spine, persistent agents, reporting lines, one project and a
  kickoff mission that starts real work.
- **Workspace roles / RBAC v1** (`os/roles.ts`): ranked roles `viewer < member < admin < owner`. Viewer is
  read-only (mutations return 403); member runs day-to-day OS work; admin adds settings-class mutations
  (autonomy policy, device pair/revoke, agent & playbook deletion, board/twin deletion) and manages
  member/viewer roles; owner manages everything including admin. Bootstrap: a workspace with no role rows
  grants its first actor `owner`; unknown actors in a roled workspace default to `viewer`. Self role changes
  are refused (ask another owner). Enforced in the OS router, not the UI.
- **Agent versioning** (`os/registry.ts`): every `updateAgent` snapshots the previous definition into
  `os_agent_versions` (cap 20) and bumps `os_agents.version`; `GET /agents/:id/versions` lists history.
- **Durable Project OS board** (`os/boards.ts` + `client/src/store/boardSync.ts`): the zustand Project OS
  store syncs to `os_boards` (one JSON document per workspace, 512 KB cap, audited). Server wins on boot;
  mutations push debounced (800 ms). Demo seed is labeled `بيانات تجريبية · Demo` in the UI with a
  one-click clear that empties local + server state.
- **Digital twins** (`os/twins.ts`): persistent workspace-scoped operational models (store, warehouse,
  pipeline, service, custom) with PERT three-point drivers, KPI definitions, an append-only event log
  (observations + scenario runs, cap 200) and what-if scenarios that re-run the seeded Monte Carlo
  simulator with adjusted drivers — baseline-vs-scenario p10/p50/p90/mean deltas, always labeled
  `simulated: true`. Intelligence → التوائم الرقمية wires the full flow.
- **Playbook planner preference** (`os/playbooks.ts` + planner): the OR planner checks validated playbooks
  (Jaccard ≥ 0.5 on tokens) before falling back to the bundled SAMPLE roster; reuses are counted
  (`reuse_count`) and surfaced in the Intelligence playbooks tab.
- **Governance** (`os/governance.ts`): human approval gate for high-risk tools (balanced policy by default —
  `host.exec` pauses a mission until a person approves the exact payload; approving auto-resumes the mission),
  per-workspace autonomy policy (`balanced` | explicit `autopilot`) stored in `os_settings`, and revocable
  device connections (one-time hashed pairing codes, single-use redeem, terminal revoke, full audit trail).
- **Artifact generation** (`os/scaffold.ts`): `scaffold.webapp` writes a complete zero-dependency web app
  (kanban UI + Node http JSON API + `node --test` suite) into the sandboxed workspace and **runs the suite**;
  `host.exec` re-runs exactly `node --test` as an allowlisted verification step. The QA gate requires a green
  suite — the app is generated *and* proven, not proposed.
- **System console** (`client/src/components/SystemConsole.tsx`): real `/api/os/state` counts, memory manager,
  audit trail, and an explicit capability matrix (what is live vs. awaiting config vs. not built).

## Screens (new)

| World | Route | Purpose |
| ----- | ----- | ------- |
| مركز التنفيذ / Execution | `#execution` | Launch objectives in natural language; live lifecycle, evidence, handoff contracts, artifact download |
| الوكلاء / Agents & Orgs | `#agents` | Registry: create/pause/delete persistent agents; build a virtual organization from one objective |
| الذكاء التشغيلي / Intelligence | `#intelligence` | Employee-shift MIP (20×5 sample, editable), Monte Carlo, weighted decision matrix with ±25% robustness check, tool registry, playbooks (with reuse counts), digital twins |
| النظام / System | `#system` | Runtime counts, governance (autonomy policy, pending approvals, device pairing/revoke), RBAC roles & members, memory browser with visibility/TTL/version history, capability honesty matrix, audit log |

The **Executive Command bar** at the bottom of every screen now launches a real mission
(`POST /api/os/missions`) and opens مركز التنفيذ — it no longer just routes to the Director composer.

## Architecture decisions (and why)

1. **SQLite via `node:sqlite`** for OS state. The repo already ships a Mongo/Redis production path for
   chat/catalog; the OS core needs relational, transactional durability with zero external services so the
   product *works* offline and in preview. Access is isolated in `os/db.ts`; a PostgreSQL adapter can replace
   it without touching callers. Set `WORA_OS_DB` (default `./data/wora-os.db`; `:memory:` in tests).
2. **HiGHS (WASM)** instead of Google OR-Tools: no Python/runtime sidecar, runs identically in Docker,
   CI and preview; real LP/MIP (presolve, branch-and-bound), not heuristics. Hungarian algorithm for the
   balanced assignment case; PERT Monte Carlo with `mulberry32` seeding for reproducibility.
3. **In-process orchestration, durable via SQLite** instead of Temporal: a single modular monolith with
   persisted mission/task/run state survives restarts (state is re-read from disk; no in-flight promise is
   required). Temporal/NATS would add operational weight with no user-visible benefit at this scale.
4. **No new microservices.** Everything ships in `api-server` and the existing client.
5. **Permissioned tools, not ambient authority.** Agents only receive tools in their specialization set;
   `runTool` enforces the per-tool permission, zod-validates input, applies a timeout, and writes an audit
   entry. High-risk tools (`host.exec`) are not callable through the REST tool endpoint — only inside the
   orchestrator under agent permissions, and only `node --test` inside the sandboxed workspace.
6. **Approvals gate execution, not just documentation.** `host.exec` (the only high-risk tool) pauses the
   mission at `awaiting_approval` with an approval row carrying the exact tool input; a human approves or
   denies; approving auto-resumes via `executeMission`; denial fails the task loudly. The balanced policy is
   the default for every workspace; `autopilot` must be opted into explicitly and is audited.
7. **Honest scope everywhere.** Diagnostics checks the machine running the API runtime and says so; sample
   rosters are labeled SAMPLE both in API output and UI; generated-app QA relies on `node --test` exit codes,
   never on agent self-report. If a review fails twice, the task fails and dependents block — loudly.

## The five mandate journeys — verified end-to-end on this branch

| Journey | Result |
| ------- | ------ |
| 1. "Inspect my computer and identify potential problems" | Mission completes; real `os.cpus`/memory/load/uptime/disk-path signals attached as evidence; scope of inspection stated. With a configured planner, the plan is model-generated and validated (verified end-to-end against a local OpenAI-compatible provider) |
| 2. "Create a software testing agent" | `Software Testing Agent` (qa_engineer specialization) persisted in the registry, reusable immediately |
| 3. "Build an organization … online marketplace" | 8 departments, 9 agents created, reporting lines to a Managing Director, project persisted, kickoff mission executed to completion |
| 4. "Build a working web application" | 4 tasks: scope → scaffold (6 files, `node --test` green) → security scan (0 criticals) → QA re-run. With default `balanced` autonomy the QA step **pauses for human approval** (`awaiting_approval`); approving resumes and completes the mission (verified over HTTP against the built client, and by the api-server test suite). App runs: `node server.mjs` → `GET /` HTML, `POST /api/tasks` works |
| 5. Employee/shift optimization | HiGHS MIP, total cost 480, demand met per shift, availability respected, independent re-validation printed — via UI (Intelligence) and via mission |

## Security & control

- Workspace scoping mirrors the existing API: production requires a signed session → `wora-{userId}`;
  preview lands in `wora-preview`; admin key bypass available server-side.
- Rate limits: 60/min per workspace on `/api/os` mutations (30/min missions, 10/min org builds).
- All tool executions audited (`os_audit`); memory writes/deletes audited; agent create/update/delete audited.
- No secrets in the client; OS core never sees provider keys. `/api/os/tools/:id/execute` refuses high-risk tools.
- Planner prompts fence the owner objective as untrusted data; model output is schema-checked and tool/specialization-checked before persistence. Provider status exposes only provider/model/base host — never a key.
- Mission deadlines (`WORA_MISSION_TIMEOUT_MS`) and explicit cancellation mark unfinished tasks blocked/unverified and regenerate the report; they do not fabricate completion.
- Sandboxed writes: generated apps and reports live under `WORA_WORKSPACE/<workspaceId>`; path traversal rejected.
- Human approvals: high-risk tool executions require explicit approval in `balanced` mode; approvals carry the exact payload; decisions are audited; denials fail the task.
- Device connections: pairing codes are single-use and stored hashed (SHA-256); revocation is terminal; both are audited. No device is ever marked inspected unless it redeemed a code.

## Test results (this branch)

- `api-server`: 69 pass / 1 skipped (Mongo integration, opt-in) — `npm test`. This includes the OS suite
  (solvers, tools, memory ACL/TTL/versions, registry versions, journeys 1–5, failures, approvals,
  governance, devices, RBAC, board, twins, playbooks) plus 11 planner/mission tests: local
  OpenAI-compatible HTTP round-trip, unsafe-plan rejection, provider 429 fallback, accepted-plan
  persistence and execution, deadline enforcement, and cancellation with report regeneration.
- `client`: 35/35 pass — `npm test`; typecheck + production build green.
- End-to-end over HTTP (built preview server + local mock OpenAI-compatible provider): model plan accepted,
  mission completed with real diagnostics evidence, plan survived an API restart, deterministic fallback
  selected explicitly, cancellation denied the pending approval and rewrote the report as cancelled.
- Production bundle builds: client `npm run build` (lazy chunks per world), api-server `npm run build`.

## Six worlds — mapping (honest)

| World | Surface | Status |
| ----- | ------- | ------ |
| Company | `#campus` (the HQ floor, live Three.js world with agents at desks) + `#director` (Director's Office) | Visual/operating world; OS orchestration runs behind it via مركز التنفيذ |
| Projects | `#projects` (KANBAN-style board with custom columns and persistence) | Real — localStorage for offline speed + server sync via `os_boards` (cross-device durable, demo data labeled and clearable); OS org builder records land in `os_projects` |
| Agents | `#agents` | Real — registry, create/pause/archive/delete, specializations, org builder |
| Execution | `#execution` | Real — mission lifecycle, evidence, handoffs, approvals, resume |
| Intelligence | `#intelligence` | Real — HiGHS MIP, Monte Carlo, decision matrix, tool registry |
| System | `#system` | Real — state, governance, memory, audit, device pairing UI, live capability honesty matrix |

The persistent **Executive Command** bar (bottom of every screen) launches `POST /api/os/missions` and opens مركز التنفيذ.

## What is NOT implemented (explicitly)

- **Local Device Agent** (interact with *your* computer): foundation ships and is verified end-to-end —
  one-time hashed pairing codes, single-use redeem, fingerprint-scoped heartbeats, terminal revoke, full
  audit trail, and a working zero-dependency reference agent (`device-agent/wora-device-agent.mjs`): it
  redeems, collects **local-only** diagnostics (never uploaded), heartbeats, and exits permanently on revoke.
  There is intentionally **no remote command channel** yet — nothing can run anything on your machine.
  `system.diagnostics` inside missions always reports the machine running the API runtime, never your device.
- **Playwright browser automation**: tool contract and permission slot exist; no browser runtime is bundled.
- **pgvector / semantic retrieval**: memory uses deterministic TF-IDF scoring; vector retrieval is a drop-in
  replacement inside `os/memory.ts` when a Postgres deployment is provisioned.
- **Approvals beyond high-risk tools**: medium-risk tools (e.g. `agents.create`, `org.build`) execute
  autonomously by design (they are the product's core actions); there is no per-action approval matrix.
- **Temporal, BullMQ-backed mission execution**: missions execute in-process; queue-based execution is the
  documented scale-out path, not a current claim.
- **Multi-step model replanning**: a single model plan is produced and validated up front; the orchestrator
  does not ask the model to revise a plan mid-mission. Retries re-execute the stored task objective, and the
  deterministic planner remains the offline fallback. No provider is required for the product to work.
- **Multi-tenant production authZ beyond the four roles**: signed-session workspace isolation exists and
  RBAC v1 enforces owner/admin/member/viewer, but custom role definitions and per-tool permission matrices
  per workspace are not implemented.
- **Project board conflict resolution**: the board sync is last-write-wins at document granularity
  (`os_boards`), not CRDT/field-level merging. Concurrent edits on two devices race; the last PUT wins and
  both clients converge on next boot/save. Field-level merge is future work.
- **Custom per-workspace permission catalogs**: RBAC v1 ships four ranked roles; arbitrary permission
  matrices per workspace are not implemented.
