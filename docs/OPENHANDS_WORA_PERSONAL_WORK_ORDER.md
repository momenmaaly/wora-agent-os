# OpenHands Work Order — WORA Personal Autonomous R&D

You are the implementation agent for WORA Personal. The owner has delegated code execution and verification to you. Follow `docs/WORA_PERSONAL_EXECUTION_PLAN.md` as the source of truth.

## Repository and branch
- Repository: https://github.com/momenmaaly/wora-agent-os
- Work branch: `wora/personal-autonomous-rnd`
- Do not push to `main`.
- Do not merge the PR automatically.

## First assignment: Phase 0 baseline and technical gap audit

1. Checkout the work branch and read:
   - `README.md`
   - `docs/OS_CORE.md`
   - `docs/audits/PHASE_0_REPOSITORY_AUDIT.md`
   - `docs/WORA_PERSONAL_EXECUTION_PLAN.md`
2. Use Node 22+.
3. Run, from repository root:
   - `npm --prefix client ci`
   - `npm --prefix client test`
   - `npm --prefix client run typecheck`
   - `npm --prefix client run build`
   - `npm --prefix api-server ci`
   - `npm --prefix api-server test`
   - `npm --prefix api-server run typecheck`
   - `npm --prefix api-server run build`
4. Record exact exit codes, duration, Node/npm versions, and any required environment variables. Do not invent or summarize a failed command as passed.
5. Inspect the existing implementation and tests for:
   - mission planner and orchestrator;
   - tool registry and sandbox;
   - model adapters and usage/cost ledger;
   - memory and ACLs;
   - governance and approvals;
   - GitHub skill integration;
   - persistence/recovery and BullMQ usage.
6. Produce `docs/audits/WORA_PERSONAL_PHASE_0_BASELINE.md` with:
   - commit SHA and environment;
   - command-by-command results;
   - architecture map;
   - existing capabilities vs missing capabilities;
   - security and tenancy findings;
   - recommended smallest next implementation slice.
7. Do not modify production code in Phase 0 unless required to fix a reproducible blocker in the test/build baseline. If fixing one, isolate it, add a regression test, and document it.

## Second assignment: implement Phase 1 only after Phase 0 report

Implement the Research Engine foundation, not a mock:
- define typed provider interfaces for search/fetch;
- define a normalized source/evidence record with URL, title, domain/publisher, fetched timestamp, excerpt/content hash, and provenance;
- persist research dossiers and source records using the current persistence conventions and workspace/owner ACLs;
- provide an API to create and retrieve dossiers;
- provide a UI view using the existing WORA design system;
- validate every input/output with Zod;
- add tests for provenance, duplicate sources, invalid URLs, missing citations, tenant isolation, and prompt-injection text treated as untrusted data;
- never claim a web search occurred when no provider is configured;
- do not add a paid provider or secret requirement without documenting alternatives and cost.

Do not begin Phases 2–6 until Phase 1 is tested and reported. The owner may explicitly authorize continuation, but do not block ordinary engineering work on approvals for non-financial actions.

## Engineering constraints
- Preserve all current client routes, 3D/SVG office, sessions, auth, RBAC, provider adapters, deployments, and tests.
- Keep changes additive and backwards compatible.
- No arbitrary shell exposed to model agents. Use narrow tools and isolated workspaces.
- No API keys or cloud/GitHub credentials in prompts, logs, client bundles, or artifacts.
- No direct writes to `main`; use commits and a PR.
- Do not create fabricated benchmark scores, sources, user counts, or success claims.
- Ordinary research/coding/testing/refactoring may run autonomously within the branch and sandbox. Explicit owner approval is required only for financial commitments (purchases, paid subscriptions, transfers, borrowing, investment or other spending).
- For self-modification, create candidate branches and use tests/benchmarks/PRs. Never overwrite the live running system or bypass rollback.

## Required handoff report

At completion, provide:
1. branch name and latest commit SHA;
2. PR URL;
3. files changed;
4. commands actually run and exact pass/fail counts;
5. screenshots or logs only where useful;
6. known limitations and next recommended task;
7. explicit statement of anything not executed or not verified.

If environment access, credentials, or network restrictions block a task, report the exact blocker and leave the work in a reproducible state. Do not pretend it is complete.
