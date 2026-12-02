# WORA Sustained Operation — 24-Hour Evidence Plan

**Status:** the 24-hour run has **not** been executed. No 24-hour claim is made.
This document records the runtime inspection, the blocker, the pass/fail
thresholds that must be fixed before a run, and the evidence the run must
produce.

## 1. Runtime inspection (2026-11-30)

The available execution environment was inspected before starting any long
test.

| Check | Measured result | Consequence |
| --- | --- | --- |
| Host | Kubernetes pod `runtime-tyqfizjtcoefdleh-5d9688dc4f-chrml` | Pod, not a dedicated long-lived host. |
| Uptime at inspection | 5 h 8 min | Does not demonstrate a 24-hour lifetime. |
| CPU | 4 cores (`nproc`) | Enough for a small worker, not a guarantee of 24-hour availability. |
| Memory | 15 GiB total, 2.8 GiB free, 12 GiB available | Adequate for a bounded worker. |
| Disk | 25 GiB on `/workspace` (21 GiB free, 3.5 GiB used), 72 GiB overlay | Adequate for a short run; no persistent-volume guarantee. |
| Docker | CLI present, no daemon at `/var/run/docker.sock` | No local container runtime for isolated trial execution. |
| Kubernetes API | No service-account token, no `kubectl` | Cannot inspect or manage a pod lifetime or create a job. |
| Runtime URL | `https://tyqfizjtcoefdleh.prod-runtime.all-hands.dev` | Conversation-scoped runtime host; not an owner-controlled persistent host. |
| Paid providers | Not configured or contacted | No external spend or provider claim. |

**Decision:** no existing authorized runtime can safely host a 24-hour isolated
soak. The environment is an ephemeral conversation sandbox with no container
daemon, no Kubernetes control path and no documented 24-hour lifetime. Starting
a 24-hour process here would produce an unverifiable claim and could be killed
with the conversation.

## 2. What was measured instead

The bounded soak remains the strongest current evidence:

- 120 requested research cycles; 125 completed in 74,646 ms;
- 126 persisted runs and 129 cycles;
- a real child-process `SIGKILL` and recovery from the same file database;
- scheduler tick/resource tests and backup boot verification (see the main
  readiness document).

This is a 75-second deterministic soak, not a 24-hour load test.

## 3. Required 24-hour thresholds

These thresholds must be fixed before the run starts. They are intentionally
conservative and measurable from persisted state.

| Area | Threshold | Failure action |
| --- | --- | --- |
| Duration | Wall clock ≥ 24 h, no early stop except a safety incident | Mark run incomplete. |
| Worker interval | 15 s, with a documented override if changed | Record the override. |
| Scheduler ticks | ≥ 95% of expected ticks (≥ 5,472 of 5,760) | Fail; investigate missed ticks. |
| Scheduler gap | No unplanned gap > 45 s (3 intervals); planned restart downtime ≤ 5 min | Fail if exceeded. |
| Worker heartbeat | Healthy in ≥ 99% of samples; no stale period > 45 s | Fail if exceeded. |
| Research cycles | ≥ 1 completed cycle per hour after warm-up, or a documented no-work reason | Mark degraded, not silently pass. |
| Duplicate execution | Zero duplicate run keys or duplicate task side effects | Fail immediately. |
| Orphan leases | Zero leases older than their TTL after recovery window | Fail; inspect fencing. |
| Memory | RSS < 80% of the runtime memory limit or < 2 GiB, whichever is lower | Pause new autonomous work; recover. |
| Disk | Free space never below 1 GiB | Pause and clean artifacts; fail if not recovered. |
| DB growth | Recorded and bounded; no unexplained growth > 2 GiB/day | Investigate before promotion. |
| Model usage | Tokens and cost stay within the configured budget; no unapproved paid call | Hard stop; owner review. |
| Backup | End-of-run backup verifies exact values and boots an isolated read path | Fail if either check fails. |
| Failure injection | Worker `SIGKILL` recovers within 3 intervals; DB lock and disk-pressure tests recover safely | Fail if state is lost or work duplicates. |
| Audit | Every tick, restart, pause, budget stop and recovery is persisted | Fail if evidence is missing. |

## 4. Evidence the run must produce

- `scheduler-ticks.jsonl`: one record per worker tick with start, completion,
  outcome, work counts, resource sample and worker boot ID.
- `resource-samples.jsonl`: CPU, RSS, heap, disk free/used, DB size, active
  research cycles/runs and AI usage.
- `worker-heartbeats.jsonl`: heartbeat age, health and cycle count.
- `research-runs.jsonl`: run IDs, manifest IDs, status, result and duration.
- `restart-events.jsonl`: planned/unplanned restarts, PIDs, downtime and
  recovery time.
- `incidents.jsonl`: resource pressure, permission denials, failed ticks and
  owner actions.
- `backup-verification.json`: exact-value restore check plus isolated boot.
- `summary.json`: pass/fail per threshold, with the raw numbers.

No secrets, provider keys or personal data may appear in any evidence file.

## 5. Run procedure (after a persistent host is authorized)

1. Provision an isolated host or container with a persistent volume and a
   documented 24-hour lifetime. Do not use the production database.
2. Build the API and worker from the exact commit under test.
3. Create a fresh file-backed SQLite database.
4. Bootstrap the ASI program and enable autonomy with a budget cap.
5. Start the API and the opt-in worker as separate processes.
6. Start the evidence collectors.
7. Run a warm-up, then a 24-hour window.
8. Inject one planned worker restart and one safe failure (for example, a
   `SIGKILL` during a tick).
9. At the end, stop writes, back up, verify exact values, and boot the isolated
   application read path against the restored data.
10. Publish `summary.json` and the evidence files. Do not claim a pass if any
    required threshold is missing or unmeasured.

## 6. Blocker and owner action

The remaining blocker is infrastructure, not code:

- an owner-authorized persistent runtime with a 24-hour lifetime;
- a container runtime or equivalent isolation for experiment trials;
- a persistent volume for the database and artifacts;
- a monitoring/collection path that survives the conversation;
- an explicit budget and provider policy for the run.

Until those exist, the correct statement is: **24-hour operation is not
verified; the bounded soak and scheduler/resource evidence are verified.**
