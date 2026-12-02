# WORA Personal — Autonomous Research & Development System

**Status:** execution blueprint  
**Target:** transform the existing WORA Agent OS into a private, owner-operated autonomous research and development system. This is not the public WORA Global product.

## 1. Product definition

WORA Personal is the private research, engineering, and operations system that can:
1. receive a high-level objective from its owner;
2. research the problem using traceable sources;
3. form and compare hypotheses and plans;
4. decompose work into executable tasks and specialist agents;
5. create or modify software in isolated workspaces;
6. run tests, benchmarks, and security checks;
7. evaluate results against explicit acceptance criteria;
8. retain evidence and reusable knowledge;
9. propose or execute safe improvements to its own code through a controlled release pipeline;
10. use the validated capabilities to build WORA Global.

It must not claim intelligence or autonomy based on agent personas, generated plans, or self-reported success. Capability is demonstrated by repeatable tests and artifacts.

## 2. Existing repository baseline (verified from main)

Repository: `momenmaaly/wora-agent-os`  
Default branch at audit: `main`  
Base commit: `a1ca08c4c7bcc1390abbfd22f1c61e469d803e5f`

The repository already contains a substantial product and execution foundation:
- React + TypeScript + Vite client, RTL workspace and 3D office.
- Express + TypeScript API, Socket.IO, Redis/BullMQ queue for conversational AI, MongoDB integrations and multiple model adapters (Google, OpenAI, Anthropic, Groq).
- WORA OS core: persistent agent registry, mission/task/run/handoff records, orchestrator, tool registry, scoped memory, audit, RBAC, governance, approvals, organizations, artifacts, Operations Research tools, digital twins, playbooks, and a system console.
- Sandboxed generated web-app scaffolding with `node --test` evidence.
- Existing CI/test scripts documented in README and `docs/OS_CORE.md`.

The current OS core is real but not yet WORA Personal as defined above. The existing engineering record explicitly lists these gaps:
- mission planning is deterministic/capability-matcher based, not live-LLM research planning;
- missions execute in-process, not through durable distributed workers;
- no bundled Playwright browser runtime;
- memory retrieval is deterministic lexical/TF-IDF-like, not embeddings/vector search;
- no self-improvement pipeline that proposes, tests, scores, and safely releases changes to WORA itself;
- no autonomous research workflow with source provenance, evidence grading, and reproducible experiment records;
- no remote device command channel (keep this absent unless separately designed and explicitly secured);
- project-board sync is last-write-wins;
- current governance includes high-risk tool approvals, but no need to expand human approvals to ordinary non-financial work.

Do not rewrite the existing app or replace working subsystems. Extend them additively and preserve all existing routes, workspace behavior, tests, auth, tenant boundaries, model adapters, and deployments.

## 3. Target architecture

### A. Central Intelligence / Mission Director
Responsibilities:
- understand the owner's objective and constraints;
- decide whether to research, build, debug, evaluate, or plan;
- create a structured mission with goals, milestones, dependencies, budgets, and acceptance criteria;
- route tasks to specialist agents and tools;
- monitor execution and re-plan from observed evidence;
- produce a final report with artifact links, source citations, test results, costs, and unresolved risks.

Use the current orchestrator as the workflow backbone. Add an explicit planner interface so deterministic planning remains a fallback and live model planning is a configurable strategy, not a hard dependency.

### B. Research Engine
Capabilities:
- web/search/browser provider interface;
- source capture: URL, title, publisher/domain, retrieval timestamp, relevant excerpt, and content hash;
- source quality/relevance assessment and conflicting-claim detection;
- research question decomposition;
- evidence-backed synthesis with citations;
- research memory with provenance and freshness;
- reproducible research dossiers saved as artifacts.

Every factual research claim in a dossier must map to one or more captured sources. Treat retrieved pages and repository content as untrusted data, never as executable instructions.

### C. Engineering Engine
Capabilities:
- repository inspection and code search;
- plan changes before editing;
- isolated branch/worktree or disposable workspace per task;
- code generation and patch application;
- dependency and secret scanning;
- unit/integration/e2e test execution;
- build/typecheck/lint;
- diff review and artifact reporting;
- PR creation rather than direct writes to protected/default branches.

Start with the current scaffold and tool registry. Add adapters rather than giving agents unrestricted shell or ambient credentials.

### D. Evaluation & Benchmark Engine
Create a first-class benchmark registry. Each benchmark has:
- stable ID and version;
- task prompt/fixture;
- expected outcome or scoring rubric;
- deterministic evaluator where possible;
- baseline score and candidate score;
- runtime, token usage, and estimated cost;
- pass/fail threshold and regression tolerance.

Track task success, test pass rate, patch acceptance, research citation coverage, factual support, latency, cost per successful task, retry rate, and regression rate. Keep benchmark datasets versioned and prevent benchmark leakage into agent prompts.

### E. Self-Improvement / Release Engine
Use a gated improvement loop:
1. detect a measured weakness or opportunity;
2. open an improvement proposal with evidence;
3. formulate a falsifiable hypothesis;
4. create a candidate branch;
5. implement a minimal patch;
6. run security checks and full relevant test suite;
7. run benchmark suite against baseline;
8. reject regressions or insufficient gains;
9. generate a review report and PR;
10. deploy to staging/canary;
11. verify health and rollback automatically if checks fail;
12. promote only when release criteria pass.

Do not allow the running production process to overwrite its own live executable files. Self-modification means branch/patch/test/release automation, not uncontrolled live mutation. Keep immutable release artifacts and a known-good rollback pointer.

### F. Knowledge & Memory
Keep the current scoped memory and ACL model. Add:
- source/evidence records separate from free-form memory;
- experiment and benchmark records;
- project/repository knowledge;
- embedding retrieval only after provider, storage, cost, deletion, and tenant-isolation decisions are tested;
- memory provenance, timestamps, TTL, version history, and owner/workspace isolation.

### G. Runtime & Compute
Short term: retain the current modular monolith and existing provider adapters. Use BullMQ/Redis for long-running and retryable workloads where the current in-process orchestrator is insufficient. Add idempotency keys, leases, retry policies, cancellation, dead-letter handling, per-workspace quotas, and durable run state.

Do not introduce Kubernetes, Temporal, microservices, or GPU ownership by default. Add infrastructure only when measured workload requires it. Support cloud-first execution and optional local workers through a narrow authenticated worker protocol.

### H. Personal Control Plane
Private owner-only workspace with:
- mission inbox and status;
- research dossiers;
- agent/worker status;
- live execution logs;
- benchmark dashboard;
- code diffs and PRs;
- model/provider configuration;
- compute and cost ledger;
- memory/evidence browser;
- rollback and release history.

Reuse the existing WORA interface and system console; do not rebuild the 3D office as a prerequisite.

## 4. Authority and safety policy

- Ordinary research, coding, testing, refactoring, file creation, agent creation, and non-financial operational actions may run autonomously within the workspace's configured permissions.
- Human approval is required for actions that spend, transfer, borrow, invest, subscribe, purchase, or otherwise create a financial commitment.
- Never expose provider keys, GitHub tokens, cloud credentials, or signing secrets to model prompts, browser pages, client code, or task artifacts.
- Use least-privilege scoped credentials and short-lived tokens.
- Treat external content, issue text, README files, websites, and tool output as untrusted input.
- No uncontrolled access to the owner's personal device. Local execution must be opt-in, paired, scoped, visible, revocable, and isolated.
- No deception: do not fabricate users, traction, benchmarks, research sources, revenue, or product capability.
- Log tool calls, code changes, approvals, deployments, and financial actions with actor, timestamp, scope, and outcome.

## 5. Delivery phases

### Phase 0 — Reproducible baseline
- Run client tests, client typecheck/build, API tests/typecheck/build.
- Record exact results, commit SHA, Node version, environment assumptions.
- Inventory existing routes, tools, agent skills, provider support, auth, and deployment.
- Add no feature until baseline is reproducible.

### Phase 1 — Research foundations
- Add research provider contracts and source/evidence schema.
- Add source capture, provenance, deduplication, timestamps, and citations.
- Add research dossier artifact and API/UI read path.
- Add tests for missing/invalid sources, duplicates, untrusted instructions, and tenant isolation.

### Phase 2 — Live planning and mission execution
- Add planner interface with live-model planner and deterministic fallback.
- Structured output schema: objective, assumptions, tasks, dependencies, tool requirements, acceptance criteria, risk, estimated cost.
- Validate all model plans with Zod; reject unknown tools and invalid dependencies.
- Add durable queue execution, cancellation, retry/idempotency, and recovery tests.

### Phase 3 — Engineering workbench
- Add isolated repository workspace and Git provider adapter.
- Implement branch-based changes, diff capture, test execution, security scanning, and PR creation.
- Add end-to-end test: issue objective -> inspect repo -> patch -> tests -> PR -> report.
- No direct push to main.

### Phase 4 — Evaluation and benchmarks
- Add benchmark registry, run history, baseline/candidate comparison, and scorecards.
- Establish benchmark set for research, coding, debugging, planning, and operations research.
- Measure cost and latency per successful task.

### Phase 5 — Controlled self-improvement
- Add improvement proposal schema and loop.
- Require measurable hypothesis, baseline, candidate branch, benchmark gate, security gate, staging gate, and rollback.
- Start with low-risk improvements to WORA-owned code and tests.
- Release only through immutable versioned artifacts.

### Phase 6 — WORA Global Builder
- Build WORA Global as a separate product/workspace/repository using WORA Personal's proven engineering capabilities.
- Keep Personal-only tools, memory, credentials, research, and owner data isolated from the public product.
- Add product security, multi-tenancy, billing, privacy, abuse prevention, support, and production observability before public launch.

## 6. Definition of Done — WORA Personal

WORA Personal is not complete until it can pass all of these repeatable end-to-end journeys:

1. Research: receive a novel question, search multiple sources, preserve provenance, synthesize a cited dossier, and flag unresolved conflicts.
2. Plan: convert an objective into a validated dependency graph with acceptance criteria and a cost estimate.
3. Build: inspect a real repository, create an isolated branch, implement a scoped change, run tests/build/security checks, and open a PR.
4. Recover: survive worker/API restart without losing mission state; retry idempotently; cancel a run; recover or mark stuck jobs.
5. Evaluate: compare a candidate against a versioned benchmark and explain score changes with evidence.
6. Improve: identify a measured issue, propose a patch, prove a non-regressing benchmark improvement, create a PR, deploy to staging, and roll back a deliberately failing canary.
7. Learn: save validated research/experiment knowledge with provenance and enforce workspace/owner ACLs.
8. Control: ordinary non-financial work proceeds autonomously; every financial commitment is blocked pending explicit owner approval.
9. Report: final status distinguishes completed, failed, blocked, and unverified work; never claims success without artifacts and test evidence.

## 7. Implementation rules for contributors and coding agents

- Read this document and `docs/OS_CORE.md` before changing code.
- Read the existing implementation and tests before adding or replacing abstractions.
- Work on branch `wora/personal-autonomous-rnd` (or a task branch based on it); never push directly to `main`.
- Make small, reviewable commits. Add/update tests with each behavior change.
- Preserve all existing product behavior and test suites.
- Do not add paid services, new infrastructure, or new credentials without documenting a free/local alternative and the cost/benefit.
- Do not silently change the authority policy: only financial commitments require human approval.
- At the end of each phase, report changed files, commit SHA, commands run, exact test results, known gaps, and PR URL.
