# Durable Master-Mission Runtime

WORA Personal can keep one owner-registered master mission alive across worker
ticks and process restarts. The runtime is a controller over the existing
mission, task, lease, checkpoint and worker subsystems. It does not create a
second scheduler or a second task queue.

## What is durable

| Record | Table | Purpose |
| --- | --- | --- |
| Master mission | `os_master_missions` | Objective, status, phase, version, monthly budget. |
| Version history | `os_master_mission_versions` | Objective and milestone snapshot per registered version. |
| Objectives | `os_master_mission_objectives` | Long-lived outcomes with priority and status. |
| Milestones | `os_master_mission_milestones` | Acceptance criteria and evidence for each objective. |
| Backlog | `os_master_mission_backlog` | Ordered work items, dependencies, attempts, recovery links and evidence. |
| Events | `os_master_mission_events` | Registration, selection, execution, budget/resource/model blockers and completion. |

A backlog item becomes a normal `os_mission`. The existing orchestrator owns
task decomposition, agent selection, tool authorization, approvals,
verification and artifacts. Mission and task leases prevent duplicate
execution across workers.

## Continuation loop

1. Reconcile linked missions: completed, failed, cancelled, paused or missing.
2. Complete backlog items from real mission evidence.
3. Recompute dependency state. A failed dependency blocks only its dependents.
4. Select the highest-priority unblocked item.
5. Enforce execution budget, resource pressure and model requirements.
6. Atomically claim the item, create a real mission and record the link.
7. Execute through the existing orchestrator.
8. Persist evidence, mark milestones, update objectives and complete the master
   mission when every objective is complete.

The `os-worker` script holds a ref'ed keep-alive handle because the worker-loop
sleep timer is unref'ed. Without that handle Node exits between cycles. Process
tests kill the detached worker by process group so a test failure cannot leave
an orphan writing to the test database.

A failed non-recovery item produces one alternative recovery item. A retryable
infrastructure or model failure is retried up to `max_attempts`. A failed
recovery item is blocked, not looped forever. Dependency-blocked items return
to ready when their dependency later completes. Model-blocked items return to
pending when a verified local model becomes available.

## API

All routes are under `/api/os`.

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/mission-runtime` | Snapshot of the active master mission, objectives, milestones, backlog, events, budget, model readiness and resource state. |
| `GET` | `/mission-runtime/:id` | Snapshot for one master mission. |
| `GET` | `/mission-runtime/:id/backlog` | Backlog for one master mission. |
| `POST` | `/mission-runtime/register` | Register or version a master mission. Admin/owner. |
| `POST` | `/mission-runtime/seed` | Seed the built-in WORA Personal Private Alpha master mission. Admin/owner. |
| `POST` | `/mission-runtime/tick` | Reconcile, select and optionally execute one step. Admin/owner. |
| `POST` | `/mission-runtime/backlog` | Add an operator-approved backlog item. Admin/owner. |
| `POST` | `/mission-runtime/backlog/:id/retry` | Return a failed or blocked item to ready. Admin/owner. |
| `POST` | `/mission-runtime/:id/status` | Pause, resume, block or cancel the master mission. Pause/resume also pauses or resumes linked missions. Admin/owner. |

The existing `POST /operations/pause`, `/operations/resume` and `/operations/stop`
controls also pause or resume the active master mission, so stopping operations
cannot leave a runtime loop creating new missions.

`tick` accepts `{ "masterId": "...", "execute": false }`. The durable worker
calls it with `execute: false` before scanning the mission queue, so a newly
selected item executes in the same worker cycle through the existing worker
path. Manual/API calls may set `execute: true`.

## Budget, model and resource controls

- The default estimated-spend guardrail is USD 5/day and USD 30/month. These are
  estimates, not billing-grade accounting.
- Missions created by the runtime use `requested_by = 'mission-runtime'` and
  consume the same autonomous budget as `autonomy` missions. Owner-created
  missions remain available when the autonomous budget stops.
- Budget-stopped and resource-stopped items stay persisted and ready.
- An item marked `requires_model` is blocked with `model_unavailable` until a
  verified local model exists. Unrelated CPU-compatible work continues.
- A stale task lease cannot commit a result: the orchestrator rejects a result
  whose lease expired or was reassigned before commit.

## Default mission

`POST /mission-runtime/seed` registers
`wora-personal-private-alpha` with three objectives:

1. Verify durable autonomous continuation.
2. Connect research and engineering findings.
3. Private Alpha operations.

The third objective is deliberately blocked on an owner-authorized persistent
host. The runtime does not provision infrastructure.

## Operational proof

`docs/OPERATIONAL_PROOF.md` records the bounded evidence:

- A 30-minute real-worker run completed 428 of 452 seeded items, created 429
  real missions with 0 duplicate assignments, recorded 430 scheduler ticks and
  recovered from a `SIGKILL` during a real `web.fetch_read` task in 9.1 s.
  The bounded run ended because the 30-minute limit elapsed; its remaining items
  stayed durable.
- A 2-minute completion run completed 45 of 45 items, recovered from the same
  crash class in 7.0 s, and finished the master mission with 0 duplicates.
- A separate process test restarted the API and a worker over one SQLite file,
  then verified automatic continuation and recovery across three items.
- Full suite: 736 tests, 731 pass, 5 skipped, 0 fail. Typecheck and build pass.

Commands are in the proof file. The evidence JSON files are under
`docs/evidence/`.

## Limits

- SQLite WAL serializes writers. This is a durable single-database controller,
  not a distributed consensus scheduler.
- A 24-hour uninterrupted claim still requires a persistent host and an actual
  24-hour run. The bounded 30-minute and 2-minute runs do not claim that result.
- The runtime never merges, deploys, purchases or bypasses approvals.
- Model routing remains provider-independent and separate from package or
  mission installation.
