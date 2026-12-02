# Durable Master-Mission Operational Proof

This file records the bounded operational evidence for the durable
master-mission runtime on this branch. It separates what was actually run from
what remains blocked on owner infrastructure.

## Environment

- Repository: `momenmaaly/wora-agent-os`
- Branch: `wora/issue-32-autonomous-rnd-readiness`
- Runtime: ephemeral Linux container, Node.js 22, local SQLite (`node:sqlite`)
- External spend: none. No paid API, GPU, host or marketplace was used.
- Date: 2026-11-30 (UTC)

## Commands run

From `api-server/`:

```bash
npm run typecheck
npm run build
npm test
./node_modules/.bin/tsx --test src/os/mission-runtime-process.test.ts
./node_modules/.bin/tsx --test src/os/process-recovery.test.ts
./node_modules/.bin/tsx --test src/os/process-faults.test.ts
npm run soak:mission -- --minutes 30 --interval-ms 4000 --items 452 \
  --evidence ../docs/evidence/mission-runtime-soak-2026-11-30.json
npm run soak:mission -- --minutes 2 --interval-ms 2000 --items 45 \
  --evidence ../docs/evidence/mission-runtime-completion-2026-11-30.json
```

## Results

| Check | Result |
| --- | --- |
| TypeScript typecheck | Exit 0 |
| Production build | Exit 0 |
| Full API test suite | 736 tests, 731 pass, 5 skipped, 0 fail, 98.8 s |
| New process-boundary test | 1/1 pass, 12.4 s |
| Existing process recovery test | 1/1 pass, 8.0 s |
| Existing process fault matrix | 5/5 pass, 18.8 s |
| Worker unit tests | 4/4 pass |
| Local-worker process tests | 2/2 pass |
| Mission-runtime unit/API tests | 9/9 pass |

## Thirty-minute bounded soak

Evidence: `docs/evidence/mission-runtime-soak-2026-11-30.json`.

| Measurement | Result |
| --- | --- |
| Requested / actual duration | 30 min / 1,800,494 ms |
| Worker interval | 4,000 ms |
| Seeded backlog items | 452 |
| Completed backlog items | 428 |
| Still ready / running at the 30-minute bound | 23 / 1 |
| Real missions created | 429 |
| Automatic mission-creation events | 429 |
| Backlog completion events | 428 |
| Duplicate mission assignments | 0 |
| Persisted scheduler ticks | 430 |
| Failed scheduler ticks | 0 |
| Worker starts | 2 |
| Injected crash | `SIGKILL` during a real `web.fetch_read` task |
| Recovery after crash | 9,078 ms |
| Budget stop | None; 429 missions used against a 472/day test limit |
| Estimated cost | USD 0.00 |
| Worker CPU trend | 2.85% of one core |
| Worker RSS trend | 165,355,520 → 204,021,760 bytes (+38.7 MB) |
| Disk growth | +68,972,544 bytes |
| Database growth | +60,835,376 bytes |
| Longest scheduler gap | 8,279 ms |

The run ended because the 30-minute bound elapsed, not because of a budget,
resource, permission or failure stop. The one running item and 23 ready items
remain durably persisted.

## Completion soak

Evidence: `docs/evidence/mission-runtime-completion-2026-11-30.json`.

| Measurement | Result |
| --- | --- |
| Requested / actual duration | 2 min / 104,667 ms |
| Seeded / completed items | 45 / 45 |
| Master mission status | `completed` |
| Real missions created | 45 |
| Duplicate mission assignments | 0 |
| Completion events | 45 |
| Persisted scheduler ticks | 47 |
| Injected crash | `SIGKILL` during a real `web.fetch_read` task |
| Recovery after crash | 7,042 ms |
| Budget stop | None |
| Estimated cost | USD 0.00 |

This run proves finite completion with a real worker process, a real crash and
automatic continuation after restart. It is not a 24-hour run.

## What the evidence proves

- The worker process survives between cycles because it holds a ref'ed handle;
  the worker-loop sleep timer alone is unref'ed.
- Backlog items become real missions without a new user prompt.
- Completed missions are reconciled into backlog evidence and the next item is
  selected automatically.
- A worker `SIGKILL` during a real task is recovered by a new worker process
  through the existing mission/task leases and checkpoints.
- API termination and restart against the same SQLite file does not lose the
  master mission or duplicate completed work.
- Scheduler ticks, mission events and audit rows are persisted.
- No duplicate mission assignment occurred in either run.
- Local deterministic tasks consumed no paid model tokens and cost USD 0.00.

## What is not proven

- A 24-hour uninterrupted run. That still requires an owner-authorized
  persistent isolated host.
- Multi-host consensus or a distributed queue. SQLite serializes writers and
  the design uses leases, not a distributed consensus protocol.
- Paid model routing, paid research or GPU work. None was used.
- Production deployment. No merge, deploy, purchase or force-push was made.
