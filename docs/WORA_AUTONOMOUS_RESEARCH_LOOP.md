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
- Stale `running` claims older than ten minutes are recovered and counted as an attempt.

## 4. Bounded execution and backoff

- At most one candidate is claimed and run per worker cycle.
- Default cooldown: 5 minutes (`WORA_RESEARCH_COOLDOWN_MS`).
- Default daily cap: 6 started cycles (`WORA_RESEARCH_MAX_CYCLES_PER_DAY`).
- Failure backoff: 60 seconds, doubling per consecutive failure, capped at 1 hour.
- The existing execution budget gate is checked before every cycle.
- Autonomy is opt-in; a disabled state is a hard stop.

## 5. Experiment kernels

All kernels are deterministic, local and CPU-only.

### `routing_holdout`

Runs the existing decision-quality suite with real tool execution and independent verification. It evaluates the declared holdout subset for fixed routing versus contextual adaptive routing, with first-compatible as the ablation. Stored metrics include selection accuracy, constraint preservation and verified execution rate.

### `verification_mutation`

Runs five real tool outputs (assignment, LP, employee scheduling, TSP, VRP), then mutates each into a deterministic invalid output. The baseline trusts the executor; the treatment uses independent verification and result semantics. The declared holdout is employee scheduling, TSP and VRP.

### `language_roundtrip`

Runs the representation benchmark described in `docs/WORA_LANGUAGE_DISCOVERY.md`. It compares JSON-plan baseline, `wora-sx` and `wora-graph` on development and held-out tasks with round-trip, malformed-input and size metrics.

## 6. Persistence

Migration 25 adds:

- `os_research_backlog` — candidate questions, provenance, ranking, status, outcome and attempts.
- `os_research_manifests` — validated experiment contracts, splits, metrics, seed and reproducibility.
- `os_research_runs` — run status, result, metrics, evidence and limitations.
- `os_research_state` — cycle count, failures, backoff and next cycle.
- `os_research_cycles` — append-only cycle history.

All rows are workspace-scoped. Unique constraints prevent duplicate backlog items, manifests and run keys.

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

Viewer roles are denied mutations by the existing RBAC middleware. Another authenticated workspace receives empty/404 results, not another workspace's records.

## 8. Verified results

Focused tests (44 pass, 0 fail across research-loop, API, language, ASI and migration suites) demonstrate:

- backlog generation from stored gaps with provenance;
- a second generation creates no duplicate when the first pass was not capped;
- a language candidate becomes a validated manifest and a real held-out run with `supported` result;
- leakage validation rejects overlapping development and holdout cases;
- unapproved paid compute is rejected and the candidate is blocked;
- failure increments backoff and prevents immediate retry;
- two worker cycles select different manifests;
- concurrent ticks claim different candidates and produce no duplicate run;
- workspace isolation returns no runs for another workspace;
- disabled autonomy is a hard stop.

A direct verification-kernel run produced:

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

## 11. Security and reliability

- Owner/admin-only mutations; viewer reads only.
- Workspace-scoped queries and unique constraints.
- No secret is written to runs, reports or proposals; evidence passes through `redactSecrets`.
- Paid compute is rejected unless explicitly approved.
- No CAPTCHA, authentication, licensing or provider-limit bypass.
- No auto-merge, deployment or production runtime change.
- SQLite `BEGIN IMMEDIATE` claim prevents two workers from executing the same candidate.
- Stale claims are recovered after ten minutes.
- A failed run cannot be silently treated as support.

## 12. Limitations and blockers

- The routing and verification kernels reuse existing small regression suites; they are not production samples.
- The language benchmark is small and hand-authored.
- The system does not read arbitrary public research pages on its own for every candidate; it derives candidates from stored evidence and the existing public-source discovery pipeline.
- No model training, GPU experiment or paid pilot is executed.
- The loop is a research framework and autonomous engineering control plane, not an AGI or ASI agent.
- Engineering proposals require owner review before code changes.
