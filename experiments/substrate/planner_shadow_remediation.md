# Planner shadow remediation (Instinct RETURN item 3, 2026-12-19)

Branch `research/planner-shadow-verification`, continuing from
`257df96788b13538da86cde4391b026b8b88372a`. Implemented in the actual
planner code (`api-server/src/os/planner.ts`,
`api-server/src/os/substrate.ts`), not only in a harness. No merge,
no deploy, no production/config change. PR #69 branch and the
sequence-integrity branch were not touched.

## Dormant status (explicit)

Planner shadow remains DORMANT. The default store is `null`, no
runtime caller injects a store (`setPlannerSubstrateStore` /
`setPlannerSubstrateStoreFromFile` are called only from
`planner-substrate-shadow.test.ts`), and every outcome with no store
injected carries the unqueried empty report. Nothing in this change
activates shadow mode.

## What changed

- (a) Error isolation in the actual planner path:
  `substrateShadowFor` wraps the store query in try/catch. A
  throwing/failing store degrades to
  `{queried: true, error: 'shadow_query_failed', hitCount: 0, ...}`
  and planning proceeds exactly as with no store. It cannot discard
  an accepted model plan, cannot be misrecorded as `provider_error`
  (the query sites are outside the provider try/catch, and the guard
  means no store error reaches it), and cannot break
  `runModelPlanner`'s never-throws contract.
- (b) Bounded scanned work, enforced in code: `shadowQuery` passes
  hard bounds to `queryTags` — at most 32 unique objective tokens,
  128 candidate entries examined, and 65,536 accounted scanned bytes
  (tag bytes + posting-list key bytes + canonical entry bytes) per
  query, whichever bound is reached first. The posting-list walk
  itself stops at the bounds instead of materialising the whole
  list, and entry sizes are cached at put/deserialize so a single
  huge entry is checked against the byte bound before it is examined
  or serialized. `scanTruncated` in the report states when a bound
  stopped the scan, so partial hits are never presented as complete.
  Bounds are shadow-only; direct unbounded `queryTags` callers
  (sealed evaluation) keep their previous behaviour and accounting.
  Untruncated queries report byte-identical accounting to the
  previous implementation (verified per objective).
- (c) Duplicate query removed, with justification: the
  provider-reply base-object query's report was discarded on every
  path (`fallback()` recomputes its own; model success queried
  again), so reported `bytesScanned` undercounted actual scanned
  work (matrix: actual 70,557 B vs reported 51,093 B populated).
  The base query is deleted; exactly one shadow query now runs per
  planner outcome and its report is the one attached, so reported
  bytes are actual bytes.
- (d) Integrity-verified loading at the injection boundary:
  `setPlannerSubstrateStore` accepts only a real `SubstrateStore`
  whose `verifyIntegrity()` passes at injection time; a plain
  object with a `shadowQuery` method, a tampered store, or a
  circular-payload store is rejected with an error and the
  previously injected store (null by default) is left unchanged.
  `setPlannerSubstrateStoreFromFile` loads via `loadSubstrateStore`
  (envelope checksum, then hash-chain verification in
  `deserialize`) and then runs the same injection check; a tampered
  file is rejected and the previous store is unchanged.
  Dependency, stated explicitly: `verifyIntegrity`/`deserialize` on
  this branch are the pre-sequence-integrity checks (each entry hash
  recomputes from its prevHash; head hash matches an entry).
  Duplicate-entry/sequence-commitment checks live on
  `research/substrate-sequence-integrity` and were not merged here;
  the boundary check is implemented against the verify APIs
  available on this branch.
- Report shape: `SubstrateShadowReport` gains `entriesScanned`,
  `scanTruncated`, and optional `error: 'shadow_query_failed'`.
  `SubstrateQueryResult` gains `scanTruncated`.

## Verification (personally executed, staging harness)

Real remediated `planner.ts`/`substrate.ts`/
`substrate-persistence.ts`, stubbed non-substrate planner deps,
injected transport (no network/provider). Baseline: main planner
(`f3e5c58`). Matrix: 6 objectives x 7 provider replies x 3 envs =
126 combos, comparing full outcome minus `substrateShadow`/
`latencyMs`, every prompt, invoke count, deterministic count.

| Variant | Diffs vs baseline | Threw | Queried | With hits | Shadow queries | Actual B | Reported B |
|---|---:|---:|---:|---:|---:|---:|---:|
| disabled (null) | 0/126 | 0 | 0/126 | 0 | 0 | 0 | 0 |
| empty store | 0/126 | 0 | 126/126 | 0 | 126 (1/outcome) | 4,935 | 4,935 |
| populated (2 entries) | 0/126 | 0 | 126/126 | 84/126 | 126 (1/outcome) | 52,101 | 52,101 |
| throwing store | 0/126 | 0 | 126/126 | 0 | 126 attempts | 0 | 0 |

Throwing variant: `shadow_query_failed` on 126/126,
provider-error misrecords 0/126 (store error in neither
`providerChain` nor `validationErrors`). Before this change the
throwing store broke 126/126 combos. Injection boundary: plain
object rejected, tampered store rejected, circular-payload store
rejected, previous (null) store unchanged after each rejection.

Committed tests: `planner-substrate-shadow.test.ts` 14/14 +
`substrate.test.ts` 4/4 = 18/18 in the harness (throwing-store
isolation across fallback/invalid/unsafe/provider-throw/model-
success, mutated-store isolation, injection rejection, verified
file loading + tampered-file rejection, 12,000-entry bounded scan,
oversized-entry byte cap, token cap, one-query accounting,
equivalence). Harness typecheck (`tsc`, repo compiler options,
remediated tree): clean, exit 0.

## Resource overhead (staging machine, medians of n=200; bytes exact)

Objective `Inspect my computer and identify diagnostics problems`
(45 token bytes). `shadowQuery` alone, all entries sharing tag
`diagnostics` (matching) vs none matching:

| Entries | Matching B/query | Entries scanned | Truncated | Median ms/query | Non-matching B/query | Median ms |
|---:|---:|---:|---|---:|---:|---:|
| 0 | 45 | 0 | no | 0.0037 | 45 | — |
| 2 | 593 | 1 | no | 0.0049 | — | — |
| 200 | 65,181 | 124 | yes | 0.1056 | 45 | 0.0037 |
| 2,000 | 65,181 | 124 | yes | 0.0632 | 45 | 0.0035 |
| 10,000 | 65,181 | 124 | yes | 0.0616 | 45 | 0.0104 |
| 50,000 | 65,181 | 124 | yes | 0.0647 | — | — |

The byte cap (65,536) bites before the entry cap (128) at this
entry size (~518 B/entry): scanned work is constant from 200 to
50,000 matching entries. Before this change a 10,000-entry matching
store scanned 5,184,715 B/query at 84.38 ms median. Per plan call
(median, n=200): fallback disabled 0.0029 ms, empty 0.0048 ms,
populated-2 0.0070 ms, 10,000-matching 0.0550 ms,
10,000-nonmatching 0.0066 ms, throwing 0.0104 ms; model success
(instant injected transport, one query) disabled 0.0402 ms,
populated-2 0.0385 ms, 10,000-matching 0.0838 ms,
10,000-nonmatching 0.0309 ms, throwing 0.0342 ms.
One-time injection cost: `verifyIntegrity` at 10,000 entries
79–118 ms (50,000 entries: 387 ms), paid once at injection, never
per query.

## Limitations

- Synchronous query, no timeout: error isolation is not time
  isolation. A store subclass that blocks inside `shadowQuery`
  (25 ms busy-wait measured: plan wall 25.05 ms, exactly 1 query,
  model plan still accepted) can still block the planner. The real
  `SubstrateStore` query is hard-bounded instead; no timeout is
  claimed.
- Integrity is verified once at injection, not per query (per-query
  re-verification would be O(store) and defeat the scan bounds).
  Post-injection mutation is contained by the error guard and the
  cached entry sizes, not re-checked; a mutated-but-processable
  store can still return hits based on its mutated tags.
- Truncated scans examine candidates in posting-list insertion
  order and rank only those; hits under truncation are partial by
  design and flagged, not a complete top-5.
- Sequence-integrity dependency as stated in (d): duplicate-entry
  and sequence-commitment rejection are not on this branch.
- Equivalence is verified in the staging harness with stubbed
  non-substrate deps; full runtime behaviour with a store injected
  remains NOT VERIFIED, and shadow remains dormant in production
  wiring. Native learning: NOT VERIFIED (unchanged; shadow
  retrieval is infrastructure, not learning).
- No verdict is claimed. Instinct re-review is required before any
  merge or activation consideration.
