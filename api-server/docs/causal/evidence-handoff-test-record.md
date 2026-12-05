# Mission 6/7 engineering-result record

This is a transcription of the already-returned tool results, not a substitute raw process log. No Mission 6 or Mission 7 scientific evaluator was rerun for this handoff.

## TypeScript

- Command: `cd api-server && npx tsc --noEmit`
- Captured result in the preceding execution turn: exit code **0**, stdout empty, stderr empty.

## 20 focused tests

Command: `cd api-server && npx tsx --test src/os/causal-lag-order-lab.test.ts src/os/causal-representation-lab.test.ts src/os/self-improvement.test.ts src/os/worker.test.ts`

Result: **20 passed, 0 failed, 0 skipped**. Names as reported:

1. Mission 7 development and evaluation seeds are fixed and disjoint — PASS
2. The candidate searches lagged parents from training observations only and is seed-deterministic — PASS
3. Full frozen benchmark satisfies lag recovery, false-high-order and held-out checks — PASS
4. Lag-labelled SHD distinguishes parent edges at different temporal delays — PASS
5. Custom subsets cannot pass the preregistered evidence gate — PASS
6. Paired-test probability uses Student t degrees of freedom, not a normal approximation — PASS
7. Mission 6 keeps development and evaluation seeds disjoint and criteria fixed — PASS
8. Development calibration is deterministic and all implementation thresholds stay explicit — PASS
9. The observed-basis independence gate is deterministic on a development seed — PASS
10. Identity observations preserve an already-independent observed basis — PASS
11. Dimension is inferred from innovation rank, with duplicate-channel rank loss refused — PASS
12. Development-calibrated extreme-tail guard rejects a nonlinear observation that evades the variance screen — PASS
13. Custom seed/family subsets can never be reported as accepted Mission 6 evidence — PASS
14. Fetch cache returns identical content and avoids a second network request — PASS
15. Self-improvement candidates are durable, idempotent and priority ordered — PASS
16. Mission 7 is registered, queued and accepted with the complete evidence shape — PASS
17. The worker resumes an interrupted mission without re-running completed work — PASS
18. Worker status is honest about single-process durability and exposes runtime HTTP state — PASS
19. The polling worker stops gracefully — PASS
20. Worker task-run budget stops only autonomous missions and leaves owner recovery available — PASS

## Full-suite attempt

- Command: `cd api-server && npm test`
- Tool result: timeout after **1,800,078 ms** (30 minutes); no final TAP summary. The command's stdout was truncated by the tool, and the lingering test-runner process was subsequently terminated. This is **not** a full-suite pass and the truncated capture does not establish whether there were additional earlier failures.
- Explicit failing tests visible in the captured tail were all blocked by `No Chromium executable was found. Set WORA_BROWSER_EXECUTABLE_PATH or install Chromium.`, except the adjacent network-access test which passed:
  - #852 `browser runs in a real Chromium child, navigates, inspects, types, selects and screenshots` — failed, no Chromium.
  - #853 `browser action timeout releases the child and never leaves the session claimed as running` — failed, no Chromium.
  - #854 `browser research writes a Markdown document and records both artifacts` — failed, no Chromium.
  - #855 `agent tool execution cannot enable network access for a cloud computer` — passed.
  - #856 `expired sessions are released and marked expired, not left running` — failed, no Chromium.
  - #857 `mission lifecycle resolves the browser agent, executes real tools and stops sessions` — failed, browser creation failed; expected completed, actual failed.
  - #858 `financial browser actions are blocked until a payload-bound class C approval is consumed` — failed, no Chromium.
  - #859 `runtime ownership rejects another user across computer, browser, files and artifacts` — failed, no Chromium.
  - #860 `runtime API enforces workspace session authorization` — failed, browser session creation returned HTTP 500 instead of 201 because Chromium was missing.

The complete original console stream was not preserved as a workspace file; the list above is limited to the tests visible in the retained truncated tool response.

## Queue durability across a real process boundary

`evidence-handoff-queue-restart.log` records a non-scientific engineering check run for this handoff. Process 1 wrote one completed result and one terminal failure to a temporary SQLite file and exited. A separate Node process reopened the same database and read back the completed payload, failed state, and error string. The temporary database and helper script were deleted. This is actual cross-process SQLite persistence evidence, unlike the existing `:memory:` research-jobs unit tests, which simulate runner recovery but do not survive a database-process restart.

## Research runner integration

- Mission 6: the prior in-memory integration smoke returned job `rsj_42442222f61d430e`, drained one job (`completed=1`, `failed=0`), and left the candidate accepted with 14 checks, 12 seeds, eight families, and all seed rows. This job ID is from the earlier captured tool result; no standalone runner log was saved.
- Mission 7: the focused self-improvement test enqueued and drained the candidate, then asserted accepted status, seven checks, 12 seeds, four families, and 48 rows. That test output did not retain a job ID. Its database was `:memory:`; durable restart is instead evidenced separately by the SQLite cross-process check above.
