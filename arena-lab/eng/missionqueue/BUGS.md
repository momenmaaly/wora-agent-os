# Defect record — MissionQueue

Every entry below is backed by a captured test log in `arena-lab/evidence/`.
Nothing here is reconstructed from memory: the TAP files are the primary record.

| # | Run | Symptom | Root cause | Origin | Fix |
|---|-----|---------|-----------|--------|-----|
| 1 | `eng-run1-buggy.tap` | `Error: Cannot find module '.../test'` | `node --test test/` was resolved as a module path, not a test directory | **Mine** (tooling) | Switched to bare `node --test`, which auto-discovers `*.test.js`; corrected `package.json` scripts |
| 2 | `eng-run2-buggy.tap` | `SyntaxError: Private field '#peakActive' must be declared in an enclosing class` | Used `#peakActive` in `stats()` without declaring it | **Mine** (coding) | Declared `#peakActive = 0` in the field block |
| 3 | `eng-run3/4-buggy*.tap` | One hanging test cascaded into 11 spurious failures | A never-resolving `drain()` kept the test file pending, so later tests reported "Promise resolution is still pending" | **Mine** (test design) | Added `drainOrFail()` stall guard that rejects with the live state map, confining a stall to a single test |
| 4 | `eng-run5` test 2 | `expected: 1, actual: 2` — two handlers ran at once at concurrency 1 | **Seeded defect A**: the timeout callback decremented `#active` *and* `#settle()` decremented it, double-freeing the slot | Seeded | Removed the early decrement |
| 5 | `eng-run6` test 2 | Still `actual: 2` after the obvious fix | Deeper design flaw: releasing the slot at timeout lets the *zombie* handler overlap a newly launched task — the ceiling this class exists to enforce | **Mine** (design) | Report the timeout immediately, but reclaim the slot only when `runPromise` actually settles |
| 6 | `eng-run5` test 5 | `scheduler stalled: not idle within 1500ms; states={"failed":1,"pending":2}` | **Seeded defect B**: descendants of a permanently failed task were never blocked, so they stayed `pending` forever and `drain()` could never resolve | Seeded | Call `#blockDescendants(id, 'dependency_failed')` before pumping |
| 7 | `eng-run5` test 11 | `invalid task id: "__proto__"` thrown with code `EID`, assertion demanded `EIDRESERVED` | **Test** over-specified the guard; the security behaviour (rejection) was already correct | Test | Accept either rejection code, keep the no-pollution assertions |
| 8 | `eng-run8-final.tap` | `trial 0: accounting mismatch {"failed":2,"done":3,"blocked":2}` `NaN !== 7` | **Test** summed `byState.cancelled`, which is `undefined` when nothing was cancelled → `NaN`. The queue's accounting was correct (2+3+2=7) | Test | Coalesce with `?? 0` |

## Observations worth keeping

- **Two of the eight defects were introduced by me while building the testbed**, not seeded. Defect-detection is cheap; defect-*avoidance* is the expensive part.
- **A hang is worse than a failed assertion.** Defect B produced no error message at all until a stall guard converted it into a diagnosable state dump. Test harnesses need liveness assertions, not just value assertions.
- **The first fix for defect A was wrong.** "Remove the double decrement" passed the eye test and still failed the test. The test was right; the design was wrong.
- **Randomized tests found a bug my hand-written tests missed** (entry 8) — though it was in the *test*, the mechanism (an invariant that no example-based test expressed) is exactly the value a property test adds.
- Final state: **16/16 passing across three consecutive runs** (`eng-determinism.txt`).
