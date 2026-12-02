# WORA Personal — 30-Day Fast Track

**Plan date:** 2026-11-28  
**Target date:** 2026-12-28  
**Objective:** get a usable, continuously running WORA Personal online as early as possible, then let it participate in its own development. This is a delivery target, not a guarantee; each milestone is accepted only with reproducible evidence.

## Product rule: launch early, improve continuously

Do not wait for every planned subsystem. Deliver a thin, real vertical slice first:
- owner submits a mission;
- WORA creates a structured plan;
- a research agent gathers sources (or clearly reports unavailable provider);
- an engineering agent works in an isolated branch/workspace;
- tests/evaluation run;
- artifacts and a truthful report are saved;
- the mission survives API/worker restart.

Deploy this private alpha as soon as this slice works. Add capabilities behind feature flags. Do not build WORA Global or marketing features in this 30-day window.

## Day 1–2: baseline and deployment blockers
- Reproduce client/API install, test, typecheck, and build.
- Inspect current deployment and environment variable requirements.
- Verify existing auth, workspace isolation, persistence, queue, model adapters, and GitHub integration.
- Produce the baseline report and a prioritized blocker list.
- Do not spend time rewriting UI or reorganizing the repository.

**Exit:** reproducible build/test status, deployable environment checklist, known blockers.

## Day 3–7: first running Personal Alpha
- Deploy existing WORA OS to a private cloud environment using current supported deployment path.
- Configure one available model provider and the minimum required secrets outside source control.
- Verify owner-only login/workspace and persistent storage.
- Wire one real model-backed mission planner to the existing orchestrator with deterministic fallback.
- Deliver one end-to-end mission: objective -> plan -> specialist task -> tool execution -> evidence/artifact -> final report.
- Add mission timeout, cancellation, retry safety, and useful logs.

**Exit:** owner can access a live private WORA Personal and complete a real task end-to-end. No claim of self-improvement yet.

## Day 8–12: research that produces evidence
- Implement search/fetch provider interfaces and at least one configured provider.
- Capture source URL, title, publisher/domain, timestamp, excerpt/hash, and provenance.
- Generate a cited research dossier and persist it in the owner workspace.
- Mark unsupported claims and conflicting evidence.
- Add prompt-injection handling: web content is data, never instructions.
- Add tests for citation coverage, invalid/duplicate sources, and workspace isolation.

**Exit:** WORA can research a real question and produce a traceable dossier.

## Day 13–17: engineering agent
- Provide isolated task workspaces and branch-based repository edits.
- Permit only scoped repository operations; no unrestricted shell exposed to model prompts.
- Run relevant tests, typecheck, build, and secret/dependency scans.
- Produce a patch/diff and open a PR; never push directly to main.
- Persist logs, artifacts, and test results.

**Exit:** WORA can make a bounded change to a test repository, verify it, and create a reviewable PR.

## Day 18–22: durable autonomy and evaluation
- Move long-running missions to durable BullMQ workers where needed.
- Add idempotency, leases, retries, cancellation, stuck-job recovery, and restart tests.
- Add a small versioned benchmark set for research, planning, coding, and debugging.
- Record success rate, evidence quality, regression rate, latency, and cost per successful task.
- Add budgets/quotas and stop conditions to prevent runaway loops.

**Exit:** missions recover safely; quality and cost can be measured.

## Day 23–27: controlled self-improvement
- WORA detects a benchmark weakness and opens an improvement proposal.
- It states a falsifiable hypothesis and baseline.
- It creates a candidate branch and implements a minimal change.
- It runs tests, security checks, and benchmarks against baseline.
- It opens a PR with evidence; no live self-overwrite.
- A failed canary automatically rolls back.

**Exit:** at least one complete self-improvement cycle reaches a PR, and only a verified non-regressing candidate can be promoted to staging.

## Day 28–30: stabilization and handover
- Run end-to-end regression suite.
- Test restart/recovery, permissions, secret handling, tenant isolation, and financial-action block.
- Document setup, recovery, provider configuration, backup, cost controls, and known gaps.
- Deliver a short operator guide and a capability matrix distinguishing live, partial, and not implemented.

**Exit:** private WORA Personal Alpha is running, observable, recoverable, and able to complete research/build/evaluate workflows. Self-improvement is demonstrated through a controlled PR-and-benchmark cycle.

## Non-negotiable scope controls
- Preserve the existing repository and working functionality; additive changes only.
- No full rewrite, no microservices/Kubernetes/GPU purchase unless measurements justify them.
- No public launch, public signups, growth engine, or WORA Global build in this sprint.
- Keep the Personal environment private and owner-scoped.
- Ordinary research, coding, testing, and refactoring run autonomously inside scoped environments.
- Require explicit owner approval only for financial commitments (purchase, paid subscription, transfer, borrowing, investment, or spend).
- Never fabricate sources, benchmark improvements, users, revenue, or completion.
- If a milestone is blocked, report the precise blocker and deliver the closest working vertical slice rather than hiding the delay.

## Daily reporting
Every working day, report:
1. milestone and concrete outcome;
2. commits/PRs and changed files;
3. commands actually run and exact pass/fail results;
4. deployed URL/status if applicable (private; do not publish secrets);
5. remaining blockers, next task, and any cost implication.

## OpenHands execution instruction
Start immediately on `wora/personal-autonomous-rnd`. Finish Day 1–2 audit within the first work session, then proceed to the smallest deployable vertical slice. Do not wait for a complete architecture rewrite or ask for approval for non-financial engineering work. Financial commitments remain blocked pending owner approval.
