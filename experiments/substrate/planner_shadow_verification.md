# Planner shadow active verification (item 3, 2026-12-19)

Pinned code: `api-server/src/os/planner.ts` sha256
`e0f935ff65e8b1bbb3185f5a1c684df0b59e6b6caef6fe15c609f9bbbfa4321a`
(42,620 B, blob `f07c3b88b4906f5b03724f324e3998954f5ad582`) and
`api-server/src/os/substrate.ts` sha256
`fae28536c027eb5a9df71feee35bf59dfa294b2383db6c35aab9445abb7c6609`
(13,142 B, blob `089561d1f34293fe1f5b6d9e65cd34bc27d015ea`), identical at
0963ab7e9473c93bd98aee5163e49921e24cb86f,
6b84ca7af2a9dcde1a1b50f99ecf47e387bca677 and
0562f694a239d2b5deb327421f78e6236441297b on
`research/sealed-substrate-kernel` (PR #69, base main
f3e5c5883ad4d513ed00c521e8749ca9a238c8e3). Baseline planner (main)
sha256 `3da02892c3f4165b84779b1e42e9bd5fe4fb1181a01d5ddebae7ddddcfbbc57f`.

## Dormant in production wiring

`setPlannerSubstrateStore` (planner.ts:43) has no caller in any of the
19 files changed vs main at 0562f69 (definition + docs only);
`loadSubstrateStore`/`saveSubstrateStore` are called only from tests
and `experiments/substrate/*`. Default store is `null`, so every
outcome carries `{queried:false, hitCount:0, bytesScanned:0,
storeEntries:0, behaviourChanged:false}`. Empty report is dormant
behaviour and is not evidence of active-shadow safety. (Connector
code search over this private repo returned `incomplete_results:true`
with 0 hits even for known symbols, so whole-repo absence beyond the
changed-file set is not claimed from search; unchanged files are
main-identical, where the export did not exist.)

## Active shadow exercised (staging harness)

Real fetched planner.ts/substrate.ts, stubbed non-substrate planner
deps, injected transport (no network/provider). Matrix: 6 objectives
x 7 provider replies x 3 envs = 126 combos vs main baseline, comparing
full outcome minus `substrateShadow`/`latencyMs`, every prompt,
invoke count and deterministic-fallback count.

| Variant | Diffs vs baseline | Threw | Queried | With hits | Shadow queries |
|---|---:|---:|---:|---:|---:|
| disabled (null store) | 0/126 | 0 | 0/126 | 0 | 0 |
| enabled + empty store | 0/126 | 0 | 126/126 | 0 | 174 |
| enabled + populated (2 entries) | 0/126 | 0 | 126/126 | 84/126 | 174 |
| enabled + throwing store | 126/126 | 126/126 | 0 | 0 | 162 attempts |
| guarded proposal + throwing | 0/126 | 0 | 0/126 | 0 | 174 attempts |
| guarded proposal + populated | 0/126 | 0 | 126/126 | 84/126 | 174 |

Query counts per plan: 1 (fallback/generic/provider-error), 2
(invalid output, model success, secondary success), 3 (unsafe plan,
2 tries). The provider-reply base-object query (planner.ts:741) is
discarded on every path, so reported `bytesScanned` undercounts
actual scanned bytes: populated matrix actual 70,557 B vs reported
51,093 B; empty actual 6,815 B vs reported 4,935 B.

## Throwing store: activation blocker (FAILED)

`substrateShadowFor` (planner.ts:47-49) has no try/catch. A throwing
injected store breaks `runModelPlanner`'s "never throws" contract on
126/126 combos: fallback site (668) throws straight out; base (741)
and model-return (775) throws are caught as provider errors
(misrecorded in PLANNER_CHAIN as e.g. `provider_error: store
exploded`, discarding an accepted model plan), then `fallback()`
throws. Prior staged regression suite (9 shadow tests incl.
throwing-degrades) on current code: 12/13 pass with substrate tests,
the throwing test fails. A real `SubstrateStore` can also throw if an
entry reachable by reference (`entries()`/`put()` return live objects)
is mutated (circular payload -> `Maximum call stack size exceeded`,
planner throws). Shadow is synchronous with no timeout: a 25 ms
busy-wait store made a model-success plan take 49.62 ms (2 queries).

Safe activation path: add the guard before any runtime injection
(proposal verified in staging only, not in repo):

```ts
function substrateShadowFor(objective: string): SubstrateShadowReport {
  if (!plannerSubstrateStore) return emptyShadowReport();
  try { return plannerSubstrateStore.shadowQuery(objective); }
  catch { return emptyShadowReport(); }
}
```

With only that change: matrix throwing diffs 0/126, prior suite
13/13. Then inject only a store loaded via `loadSubstrateStore`
(integrity-verified) at a single runtime seam, keep `null` default,
and bound candidate scan (below) before large stores.

## Resource overhead (staging machine, medians; bytes exact)

Objective `Inspect my computer and identify diagnostics problems`
(45 token bytes). `shadowQuery` alone, entries all sharing tag
`diagnostics` (matching) vs none matching:

| Entries | Matching B/query | Entries scanned | Median ms/query | Non-matching B/query | Median ms |
|---:|---:|---:|---:|---:|---:|
| 0 | 45 | 0 | 0.0033 | 45 | — |
| 2 | 581 | 1 | 0.0114 | — | — |
| 200 | 102,875 | 200 | 1.6553 | 45 | 0.0022 |
| 2,000 | 1,034,315 | 2,000 | 16.1428 | 45 | 0.0031 |
| 10,000 | 5,184,715 | 10,000 | 84.3801 | 45 | 0.0023 |

Index makes misses O(tokens); hits scan the whole posting list and
canonical-serialize every candidate (hit limit 5 does not bound the
scan), so a common tag is linear in store size. Per plan call
(median, n=200): fallback (1 query) disabled 0.0039 ms, empty
0.0045 ms, populated-2 0.0116 ms, 2,000-matching 16.1957 ms,
2,000-nonmatching 0.0040 ms; model success (2 queries, instant
injected transport) disabled 0.0489 ms, populated-2 0.0503 ms,
2,000-matching 32.7364 ms (actual scanned 2,068,630 B, reported
1,034,315 B), 2,000-nonmatching 0.0324 ms.

## Labels

- Dormant by default / no runtime caller in changed files: VERIFIED
  (scope above).
- Prompt/decision equivalence disabled vs empty vs populated:
  VERIFIED in staging harness only (stubbed non-substrate deps);
  full runtime NOT VERIFIED.
- Active-shadow safety with throwing/slow store as-is: FAILED.
- Guarded proposal equivalence + throwing degradation: VERIFIED in
  staging harness only; not in repo, not production.
- Native learning: NOT VERIFIED (unchanged; shadow retrieval is
  infrastructure, not learning).
