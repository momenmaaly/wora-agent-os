# WORA Personal Alpha — Capability Matrix

Verified against the Part 2 branch state (base `db7a073`) and the running private stack. The adversarial audit was performed after that live stack was no longer available; items marked "prior run" are not re-measured in the audit environment. "Live" means executed and observed on this host; "partial" means implemented but with a stated limitation; "not implemented" is not claimed as working.

| Capability | Status | Evidence / limitation |
|---|---|---|
| Owner-only private API | Live | API bound to `127.0.0.1:4000`; owner token required; health `ok` in production mode. |
| Local CPU planner | Live (prior run) | `qwen2.5-1.5b-instruct-q4_k_m.gguf` through llama-server; `/planner` reported configured. The audit environment had no llama-server/GGUF, so quality/latency was not re-measured. |
| Real mission execution | Live | Existing orchestrator completed missions; 641 API tests (636 pass, 5 skipped) cover task/lease/checkpoint paths. |
| Multi-source research dossier | Live | Dossier `rdos_d118a3ada4694d1b`: 4 sources, 3 model findings, 0 validation errors, ~57 s. |
| Citation safety / no invented sources | Live | Unknown citation `S9`/`S5` rejected; corrective retry; deterministic fallback labelled. |
| Public source discovery | Partial | Wikipedia/OpenAlex returned results; Crossref, arXiv and DataCite timed out from the container; patents returned HTTP 503. |
| Objective generation | Live | 36 evidence-derived objectives; selected `obj_cf46c562287a410a` with score 0.566. |
| Mission/system evaluation | Live | `mev_50a8077c24d84d51` overall 0.76 verified; `sev_5a00fa12831f48a6` overall 0.7591. |
| Self-inspection | Live | `sin_2c565b05cda74989`; detected tests, green benchmarks, research weakness. |
| Isolated engineering cycle | Live | `imp_5f7fd03080a94b1f`: patch safety, isolated copy, targeted test, secret scan, branch commit, benchmark 3000→4000. |
| Draft PR workflow | Partial | PR #26 opened from the host after in-container GitHub `fetch failed`; no auto-merge. |
| Execution budget / stop conditions | Live | `/execution-budget` and `/settings/execution-budget`; only autonomous missions count, owner work stays available, and two-process concurrency is tested. The budget now includes `maxResearchRuntimeMinutesPerDay` (default 180); a zero cost limit blocks only real estimated spend. |
| Autonomous research readiness | Live | `GET /api/os/operations/readiness` returns verified/configured-unverified/unavailable/disabled items with evidence and owner actions. Required: database, scheduler ticks, worker, owner control, research loop, budget, resources. |
| Owner stop revocation | Live | `stopOperations()` closes the active research cycle, removes workspace/run leases and returns running backlog to `ready`. A gated-kernel test proves a revoked worker cannot commit. |
| Local provider truthfulness | Live | `ollama` is configured by `WORA_OLLAMA_URL` or planner selection, not by an API key. Cloud providers still require credentials; configured is not marked verified until discovery returns a model. |
| Bounded autonomous soak | Live | 120 real cycles in 74,646 ms, 126 persisted runs, 129 cycles, real child-process `SIGKILL` restart, interruption/failure/budget/pause/stop paths, cold backup integrity `ok`, isolated backup boot `ok`. See `docs/WORA_AUTONOMOUS_RESEARCH_READINESS.md`. Not a 24-hour load test or host reboot. |
| Scheduler/resource observability | Live | Persisted `os_scheduler_ticks` records liveness, outcomes and CPU/RSS/disk/DB/research/AI samples; resource pressure pauses autonomous work safely. `GET /api/os/operations/scheduler` and `/resources`. |
| Cost per verified mission | Live | `/usage` returns estimated cost and `costPerVerifiedMissionUsd`; estimate is not billing-grade. |
| Versioned alpha benchmarks | Live | `alpha-1.0.0`: research, planning, coding, debugging; 4/4 passed. |
| Staging canary + rollback | Live | Staging copy, failed-canary automatic removal, explicit rollback; test passes. |
| Live self-overwrite | Not implemented (intentional) | No path merges to `main`, replaces the running process, or deploys a candidate. |
| Restart/recovery | Live | Existing recovery/lease tests pass; API boot recovery is idempotent. Blocked tasks now have an owner review/retry workflow with a non-idempotent side-effect guard. |
| Secret handling | Live | Diff secret scan, redaction, owner token helper; no secret printed in reports. |
| Tenant isolation | Partial | Workspace-scoped queries and tests exist; single-owner Alpha has not been load-tested as multi-tenant SaaS. |
| Financial-action block | Live | Financial commitments require approval; no payment path is enabled. |
| Android-phone operation | Partial | 390×844 mobile browser RTL/LTR test passes; not verified on a physical Android device. |
| Public launch / signups | Not implemented (out of scope) | Private owner-only Alpha. |
| Concurrent autonomous budget | Live | Two processes racing to create the last allowed mission produce exactly one mission; the other receives the budget stop. |
| Redirect-safe citations | Live | A redirected source keeps a valid `[S1]`-style citation; `[S?]` claims are excluded. |
| Binary document rejection | Live | Non-text responses are rejected as unreadable instead of being decoded into claims. |
| Symlink-safe engineering | Live | Candidate repositories containing symlinks are rejected before patch application. |
