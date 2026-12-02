# WORA Personal — Autonomous Research Discovery Loop

Status: implemented vertical slice for Issue #30, integrated with PR #29 and Issue #31.

This is a research-orchestration system. It is not evidence of AGI or ASI.

## 1. What now runs without manual intervention

When the owner enables autonomy and a workspace has an ASI program, the worker can:

1. derive research questions from unmet workstream criteria, non-supporting experiments and knowledge gaps;
2. rank them by expected information gain, relevance, feasibility and cost tier;
3. atomically claim one candidate;
4. promote it to a schema-validated manifest;
5. execute a bounded local experiment;
6. store metrics, evidence, limitations and a reproducibility digest;
7. record positive, negative or inconclusive knowledge;
8. refresh the ASI roadmap and report;
9. back off after failures and start a later cycle.

No paid API, GPU, subscription or purchase is performed. A paid candidate is rejected unless a manifest carries explicit owner approval and a budget cap.

## 2. Candidate sources

The backlog generator reads stored state, not a fixed experiment list:

- `unmet-criterion` — every non-completed ASI workstream criterion becomes a candidate with provenance `research-program:<id>:workstream:<id>:criterion:<n>`.
- `replication` — every ASI experiment whose result is not `supported` creates a changed-design replication question.
- `discovery` — proposed public-source signals from the existing autonomy discovery ledger become candidates; the source remains a lead, not proof.
- `knowledge-gap` — `failed_approach` and `open-questions:*` knowledge records become candidates.
- `language-gap` — the language workstream contributes prototype-comparison and malformed-input candidates.

Candidates remain `proposed` until a manifest passes validation. They are never facts by existing.

## 3. Deduplication and lifecycle

- A backlog fingerprint is a SHA-256 of title, question, provenance and kind; `UNIQUE(workspace_id, fingerprint)` prevents duplicates.
- A manifest fingerprint is a SHA-256 of backlog fingerprint, kind, development cases, holdout cases and seed.
- A completed manifest cannot be re-run; a repeat call returns the stored run.
- A refuted result marks the backlog item `rejected`; an inconclusive result marks it `completed` with outcome `inconclusive`; neither becomes supporting evidence.
- Failed runs mark the item `failed` and count an attempt. After three attempts it is not selected again.
- A `running` item is recovered only after its explicit lease expiry; recovery increments the attempt count and requires a new workspace fence.
- A cycle left `started` by an interrupted worker is closed as `failed` with reason `worker interrupted / lease expired` when the new worker atomically takes over the expired workspace lease. Its completed runs and evidence are retained.

## 4. Bounded execution and backoff

- At most one candidate is claimed and run per workspace at a time. The active cycle holds a durable workspace lease with a monotonically increasing fence.
- Expired-lease takeover, recovery of the previous started cycle, daily admission, the new lease and the new cycle row share one `BEGIN IMMEDIATE` transaction.
- Default cooldown: 5 minutes (`WORA_RESEARCH_COOLDOWN_MS`).
- Default daily cap: 6 reserved cycles (`WORA_RESEARCH_MAX_CYCLES_PER_DAY`). Admission and reservation are one atomic transaction and persist across process restarts.
- Failure backoff: 60 seconds, doubling per consecutive failure, capped at 1 hour.
- The existing execution budget gate is checked before every cycle. It now includes `maxResearchRuntimeMinutesPerDay` (default 180), measured from completed run intervals plus active cycle/run lease time capped at lease expiry. A zero cost limit blocks only actual estimated spend, not free local kernels. A `beforeCommit` guard refuses a kernel result after the budget has stopped the workspace.
- Autonomy is opt-in; a disabled state is a hard stop.
- Owner stop cancels the active cycle, removes the workspace and run leases, and returns running backlog items to `ready`. A kernel that returns after stop cannot commit.
- `GET /api/os/operations/readiness` reports the loop as `verified`, `configured-but-unverified`, `unavailable` or `disabled` with evidence and owner actions. `docs/WORA_AUTONOMOUS_RESEARCH_READINESS.md` records the measured 120-cycle soak, including a real child-process `SIGKILL` and recovery from the same database.
- `WORA_RESEARCH_SOAK=1` raises the hard daily cycle ceiling to 200 only for the isolated soak harness. Production keeps the 24-cycle ceiling.

## 5. Experiment kernels

All kernels are deterministic, local and CPU-only. Kinds are registered in
`api-server/src/os/research-kernel-registry.ts`; validation and execution both
resolve through that registry. Adding a kernel requires a registered definition,
declared dev/holdout cases and at least two metrics — not an `if` branch.

### `routing_holdout`

Runs the existing decision-quality suite with real tool execution and independent verification. It evaluates the declared holdout subset for fixed routing versus contextual adaptive routing, with first-compatible as the ablation. Stored metrics include selection accuracy, constraint preservation and verified execution rate.

### `verification_mutation`

Runs five real tool outputs (assignment, LP, employee scheduling, TSP, VRP), then mutates each into a deterministic invalid output. The baseline trusts the executor; the treatment uses independent verification and result semantics. The declared holdout is employee scheduling, TSP and VRP.

### `language_roundtrip`

Runs the representation benchmark described in `docs/WORA_LANGUAGE_DISCOVERY.md`. It compares JSON-plan baseline, `wora-sx` and `wora-graph` on development and held-out tasks with round-trip, malformed-input and size metrics.

### `extension_manifest_integrity`

Measures the extension manifest boundary on declared fixtures. The baseline
accepts every manifest; the treatment applies strict schema, compatibility and
permission-sensitivity review; the ablation skips permission review. It records
invalid-manifest rejection, valid-manifest acceptance, high-risk permission
approval and held-out invalid rejection. It never installs or executes a
package.

## 6. Persistence

Migration 25 adds the research-loop records. Migration 26 adds the reliability controls. Migration 28 rebuilds `os_research_manifests` without a hardcoded kind CHECK so registered kernels can be added without weakening validation.

- `os_research_backlog` — candidate questions, provenance, ranking, status, outcome and attempts.
- `os_research_manifests` — validated experiment contracts, splits, metrics, seed and reproducibility.
- `os_research_runs` — run status, result, metrics, evidence and limitations.
- `os_research_state` — cycle count, failures, backoff and next cycle.
- `os_research_cycles` — append-only cycle history.
- `os_research_workspace_leases` — one active cycle per workspace with owner token, fence, heartbeat and expiry.
- `os_research_daily_admissions` — persisted per-workspace daily reservations.
- `os_research_run_leases` — manifest run ownership, fencing, attempts, heartbeat and terminal status.

All rows are workspace-scoped. Unique constraints prevent duplicate backlog items, manifests and run keys. A stale worker is rejected before it can write a result if its workspace fence or run fence has been superseded.

## 7. APIs

Read (workspace member):

- `GET /api/os/research-loop`
- `GET /api/os/research-loop/backlog`
- `GET /api/os/research-loop/manifests`
- `GET /api/os/research-loop/runs`
- `GET /api/os/research-loop/cycles`
- `GET /api/os/research-loop/proposals`
- `GET /api/os/language`
- `GET /api/os/language/benchmark`

Owner/admin mutations:

- `POST /api/os/research-loop/backlog`
- `POST /api/os/research-loop/backlog/:id/promote`
- `POST /api/os/research-loop/manifests/:id/run`
- `POST /api/os/research-loop/tick`
- Existing `POST /api/os/asi/program/bootstrap`
- Existing `POST /api/os/autonomy/enable`

Viewer roles are denied mutations by the existing RBAC middleware. Another authenticated workspace receives empty/404 results, not another workspace's records. Lease conflicts return `409` with a stable `code`; they are not reported as experiment failures.

## 8. Verified results

Focused reliability tests (59 pass, 0 fail across research-loop, API, language, ASI, migration and new concurrency suites) demonstrate:

- backlog generation from stored gaps with provenance;
- a second generation creates no duplicate when the first pass was not capped;
- a language candidate becomes a validated manifest and a real held-out run with `supported` result;
- leakage validation rejects overlapping development and holdout cases;
- unapproved paid compute is rejected and the candidate is blocked;
- failure increments backoff and prevents immediate retry;
- two worker cycles select different manifests;
- two simultaneous ticks produce exactly one active cycle and one kernel execution;
- concurrent state updates preserve every cycle/failure increment;
- daily admission cannot exceed the cap at the boundary;
- a renewed long-running lease is not reclaimed across a real kernel longer than the TTL;
- a second worker is blocked while a heartbeat-renewed experiment is still running;
- an expired lease is recovered after worker interruption and its old started cycle is closed;
- a stale tick cannot change failure/backoff counters or modify its cycle after takeover;
- an old worker cannot commit after losing its run or workspace fence;
- two simultaneous requests for one manifest execute its kernel once and retain exactly one run;
- releasing an active lease closes a still-started cycle instead of orphaning it;
- separate workspaces keep independent leases, admissions and counters;
- workspace isolation returns no runs for another workspace;
- owner pause and the execution budget remain hard stops.

The same suites also cover the real kernels. A direct verification-kernel run produced:

- invalid output rejection: `0 → 1.0`
- valid output acceptance: `1.0 → 1.0`
- holdout invalid rejection: `0 → 1.0`
- result: `supported`

These are deterministic mutation tests, not adversarial examples discovered by an attacker.

## 9. Engineering handoff

A supported run writes:

- a `research-engineering-proposal` artifact with expected benefit, regression tests, rollback plan and evidence;
- an `engineering_decision` knowledge record.

The system does not create a branch, commit, PR, merge or deployment automatically. The owner reviews the proposal and decides whether to implement it.

## 10. Enabling the loop

```bash
# 1. Set the session secret and database.
export AUTH_SECRET='...'
export WORA_OS_DB=/path/to/wora-os.db

# 2. Bootstrap the ASI program (owner/admin).
curl -X POST "$HOST/api/os/asi/program/bootstrap" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"runExperiments":false}'

# 3. Enable autonomy (owner/admin).
curl -X POST "$HOST/api/os/autonomy/enable" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"maxDaily":3,"cooldownMs":900000,"maxActive":1}'

# 4. Run the durable worker.
cd api-server
npm run worker:os
```

Optional controls:

- `WORA_RESEARCH_COOLDOWN_MS` — cycle cooldown.
- `WORA_RESEARCH_MAX_CYCLES_PER_DAY` — daily started-cycle cap.
- `POST /api/os/research-loop/tick` with `{"force":true}` for an owner-triggered cycle. Force bypasses the cooldown, not the budget or paid-resource gate.

Measured operational proof:

```bash
cd api-server
npm run proof:research -- --cycles 3 --out ../docs/evidence/research-proof-2026-11-23.json
npm run proof:engineering
curl -s -H "Authorization: Bearer $TOKEN" "$HOST/api/os/research/quality"
```

`proof:research` runs the real worker against a temporary file database, kills and restarts the worker after the first experiment, and records public sources, claims, independent verification, follow-ups and database integrity. `GET /api/os/research/quality` returns the same measured quality fields without URLs or secrets.

## 11. Security and reliability

- Owner/admin-only mutations; viewer reads only.
- Workspace-scoped queries and unique constraints.
- No secret is written to runs, reports or proposals; evidence passes through `redactSecrets`.
- Paid compute is rejected unless explicitly approved.
- No CAPTCHA, authentication, licensing or provider-limit bypass.
- No auto-merge, deployment or production runtime change.
- Workspace lease takeover, interrupted-cycle recovery, daily admission and cycle creation share one `BEGIN IMMEDIATE` transaction.
- A renewable workspace heartbeat keeps a legitimate long-running experiment owned; only an expired lease is recoverable.
- Expired takeover closes any still-started cycle owned by the previous fence and preserves its completed runs.
- Cycle completion also verifies the current workspace owner, fence and unexpired lease; an old worker cannot rewrite cycle state.
- A stale worker that loses ownership does not increment cycle/failure counters or change backoff. Lease conflicts are separated from experiment failures.
- The manifest run lease is claimed before the kernel starts and fenced on every retry.
- A stale owner cannot commit a result after losing either its workspace fence or its run fence.
- Releasing an active lease closes a still-started cycle rather than leaving it orphaned.
- A failed run cannot be silently treated as support.

## 12. Known reliability limits

- Lease heartbeats run on the Node event loop. A CPU-bound kernel that blocks the event loop for longer than the lease TTL can still lose its lease; in that case the new owner closes the old cycle as interrupted. Current kernels are short and bounded; the default lease is 60 seconds.
- Recovery closes an interrupted cycle as `failed` even if it had already committed a run; the run and its evidence remain, but the cycle does not claim completion.
- Daily admission uses the UTC calendar day from the ISO timestamp; it is not per-workspace timezone.
- The kernels are small deterministic suites, not production capacity samples.
- Run leases are recovered by executing the same bounded kernel again after an interrupted run. Existing completed evidence is never overwritten.
- No distributed multi-database lock is implemented; SQLite is the durability boundary for one process group/volume.

## 13. Limitations and blockers

- The routing and verification kernels reuse existing small regression suites; they are not production samples.
- The language benchmark is small and hand-authored.
- The system does not read arbitrary public research pages on its own for every candidate; it derives candidates from stored evidence and the existing public-source discovery pipeline.
- No model training, GPU experiment or paid pilot is executed.
- The loop is a research framework and autonomous engineering control plane, not an AGI or ASI agent.
- Engineering proposals require owner review before code changes.
