# WORA Contextual Method Intelligence

**Status:** implemented and tested in the working tree.
**Scope:** `api-server/src/os/method-evidence.ts`, `adaptive-intelligence.ts`, `decision-quality.ts`, orchestrator integration, migration 20, API routes and the advanced approach preview.

## 1. Why a contextual ledger exists

A global "method X failed once" counter is not evidence that method X is unsuitable. A failure may come from malformed input, a runtime timeout, a missing permission, an infeasible model or a genuine solver defect. The contextual ledger records **what was attempted, on which problem structure, with which inputs, how it was verified, and which failure class applies**.

The policy reads only active, trusted, method-relevant evidence. Runtime, timeout and authorization failures are operational and never make a method unsuitable. Model infeasibility is neutral evidence about the method. Invalid results and input incompatibilities are trusted negative evidence when independent checks exist.

## 2. Evidence model

Migration 20 creates `os_method_evidence`. Each row stores:

- workspace, mission, task and run identifiers;
- tool and algorithm identifiers;
- a redacted context digest and a JSON context containing problem structure, input traits, numeric scale and counts — never the raw objective, matrix, prompt or secrets;
- outcome (`verified_optimal`, `verified_feasible`, `verified_approximate`, `invalid_result`, `input_incompatibility`, `model_infeasible`, `runtime_failure`, `runtime_timeout`, `authorization_denied`, `untrusted_failure`, `untrusted_success`);
- trust, lesson eligibility, method relevance and operational flags;
- verification strength, quality, confidence, duration, provenance and lifecycle status (`active`, `superseded`, `revoked`).

`recordMethodEvidence` classifies the outcome, redacts the context with the existing secret redactor, writes the row and appends an audit entry. `revokeMethodEvidence` and `supersedeMethodEvidence` are admin-only through the router's existing admin-mutation policy and are audited.

## 3. Relevance and scoring

`contextualHistoryFor` computes:

- exact context match (`contextDigest`), structure match, problem-type match or global fallback relevance;
- a Beta(1,1)-smoothed success estimate with evidence confidence;
- separate counts for trusted, untrusted, operational and exact-context outcomes;
- a failure breakdown and a human-readable explanation.

The adaptive candidate score is a deterministic policy score, not a learned probability:

```
0.20 structureFit + 0.15 inputFit + 0.10 dataQuality + 0.07 verificationFit
+ 0.05 textFit + 0.35 historyFit + 0.03 costFit + 0.05 deterministic
```

`historyFit` starts at 0.5 when there is no trusted evidence, so absence of history is neutral. A single trusted failure lowers confidence but does not eliminate a suitable method.

Eligibility is stricter than scoring. A candidate is executable only when its tool and catalog entry exist, its formulation has the required inputs, no unsupported requirement is present, and the native tool contract accepts either the direct model or a `{ model }` wrapper. A schema-incompatible candidate remains visible with `eligible=false` and an explicit rejection reason; it cannot be selected because of history. Equivalent translations (for example assignment to MIP) are scored with `exactTranslation` structure fit.

Selection confidence (`score × (0.55 + 0.45 × inputFit)`) and evidence confidence are exposed separately so a high score is not confused with strong historical evidence.

## 4. Orchestrator integration

When a task executes a tool, the orchestrator records the outcome in `os_method_evidence` with the mission, task, run, tool, structured input, review result, independent checks and failure category. The existing `method-outcome` decision record remains for compatibility; the ledger is authoritative when it has rows for a tool, so an outcome is never counted twice. Older workspaces fall back to legacy decision records until the ledger has entries.

A running task keeps its resolved plan and capability snapshot. Revocation affects subsequent method selection immediately; evidence already used by an in-flight task is not rewritten, which preserves auditability.

## 5. API

| Method | Route | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/os/method-evidence` | workspace read | List active, superseded, revoked or all evidence; filter by `toolId` and `limit`. |
| `GET` | `/api/os/method-evidence/:id` | workspace read | Inspect one evidence row. |
| `POST` | `/api/os/method-evidence/:id/revoke` | admin | Revoke evidence with a reason; audited. |
| `POST` | `/api/os/method-evidence/:id/supersede` | admin | Supersede active evidence with another active row for the same tool; audited. |
| `POST` | `/api/os/benchmarks/decision-quality` | workspace member | Run the fixed decision-quality suite. |

All routes enforce workspace isolation and the existing RBAC middleware server-side. Responses never contain the raw objective, input matrix, secrets or credentials.

## 6. Advanced UI

The advanced approach preview shows, for the selected method and candidates:

- selection confidence and evidence confidence separately;
- the decision policy version;
- input compatibility when below 100%;
- exact-context match counts;
- a collapsible "Contextual learning evidence" block with the explanation and failure breakdown.

The simple and guided modes are unchanged. No generic analytics dashboard was added.

## 7. Decision-quality benchmark

`api-server/src/os/decision-quality.ts` defines 12 fixed cases: side-constrained assignment, clean assignment, LP, employee scheduling, TSP, VRP, Bayesian update, missing max-flow data, time windows, nonlinear, ordinary report and misleading optimization words. It runs three policies over the same catalog:

- **fixed** — a static kind-to-tool map;
- **first-compatible** — the first eligible candidate;
- **adaptive** — the contextual policy.

Each executed case runs the real tool and the real independent verifier. The suite reports selection accuracy, constraint preservation, candidate coverage, execution attempts, execution success, verified rate, average quality, Brier score and measured duration.

Measured on the development container (2026-11-27, in-memory SQLite):

| Policy | Selection | Constraints | Executions | Execution success | Verified | Quality | Brier |
| --- | --- | --- | --- | --- | --- | --- | --- |
| fixed | 0.917 | 0.917 | 7 | 0.857 | 0.857 | 0.843 | 0.068 |
| first-compatible | 1.000 | 1.000 | 7 | 1.000 | 1.000 | 0.986 | 0.038 |
| adaptive | 1.000 | 1.000 | 7 | 1.000 | 1.000 | 0.986 | 0.038 |

Adaptive improves over the fixed baseline by +0.083 selection accuracy, +0.083 constraint preservation, +0.143 execution success and −0.030 Brier score. It ties the first-compatible baseline on this small suite; the suite does not claim a win where none was measured. The first-compatible policy is a strong baseline because the catalog is deliberately ordered with translations before native methods.

## 8. Concurrency measurements

`api-server/src/os/runtime-concurrency.test.ts` measures the real durable queue, not a model of it:

- four 180 ms tasks at concurrency 2: wall time 473 ms, execution times 187/192/183/182 ms, two tasks queued, first pair overlapped, no lease left behind, one checkpoint per task;
- three independent two-task missions executed concurrently: wall time 319 ms, zero `busy` audit entries;
- an expired 1 s lease was recovered to `blocked`, removed, and the task was reclaimable;
- a failing task recorded attempt 1 as `retrying` and attempt 2 as `failed`.

These are test-environment measurements. They are not production throughput, model latency or cost guarantees.

## 9. Security and privacy

- Contexts store digests and derived traits, not raw objectives, matrices, prompts or credentials.
- The existing `redactSecrets` is applied before persistence and on read.
- Revocation and supersession require admin role; every action is audited.
- Evidence is workspace-scoped and queried with `workspace_id = ?`.
- Operational failures cannot poison method suitability.
- The API test asserts that serialized evidence does not contain `costMatrix`, `Test data`, API keys, passwords or secrets.

## 10. Rollback strategy

Migration 20 is additive: it creates `os_method_evidence` and its indexes without altering or deleting existing rows. The repository's rollback contract is to restore the pre-migration backup. A downgrade may safely leave the table in place because no older code reads it; dropping it is only appropriate after a backup and after confirming that the evidence is no longer needed.

## 11. Known limitations

- The benchmark has 12 fixed cases and is a regression suite, not a production capacity benchmark.
- Evidence is recorded at tool level, not per internal algorithm branch.
- Active evidence does not expire automatically; administrators can revoke or supersede it.
- The legacy decision-record fallback is used only while a tool has no ledger rows.
- Execution metrics do not include model cost, LLM latency or multi-tenant throughput.
- In-memory SQLite measurements are not a substitute for production PostgreSQL/SQLite load testing.

## 12. Manual configuration

No new environment variables or external services are required. Migration 20 runs through the existing migration runner. Existing admin keys and workspace roles control revocation and supersession. The benchmark endpoint is available to workspace members and is rate-limited; no paid service is required.
