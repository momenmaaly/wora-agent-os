# Pre-registration: durable substrate persistence + indexed tag retrieval

Date: 2026-12-19. Branch: `research/sealed-substrate-kernel` (PR #69,
base `main` f3e5c58). This file is committed before any implementation
change or evaluation data for this cycle. Append-only after commit;
changes only as dated amendments.

Governing scientific requirement (momen, 2026-12-19): persistent
knowledge storage, knowledge retrieval, knowledge acquisition, and
native learning are four distinct capabilities, evaluated separately.
Shadow-mode persistence/retrieval is infrastructure, not native
learning. Infrastructure and cognitive capability progress are
reported separately, always. Hit-rate/resource metrics measure
retrieval, not learning. Native learning is labelled NOT VERIFIED
unless held-out transfer/behaviour change beyond retrieval-only
controls is demonstrated. This cycle claims no cognitive progress.

## CI finding that this cycle must fix first

PR #69 head a31f7d6, checked live 2026-12-19: check runs os (0)-(7),
api (22), api (24), client (22), client (24) completed/failure;
docker-runtime and Vercel success; mergeable_state unstable.
Root cause identified in this branch's own change by inspection:
`api-server/src/os/planner.ts` calls `substrateShadowFor(...)` at
three sites but no such function is defined or imported, and the
`setPlannerSubstrateStore()` injection claimed in the ADR/PR body
does not exist. That is a typecheck error (api job) and a runtime
ReferenceError on every planner outcome path. The earlier
prereg-only commit c5dce44 also showed the same jobs failing; that
part is not explained by this defect and is recorded as unresolved
until CI re-runs on the fixed head. Fix, on this same branch:
module-level injected store (default null), exported
`setPlannerSubstrateStore(store | null)`, and
`substrateShadowFor(objective)` returning `emptyShadowReport()` when
no store is injected and `store.shadowQuery(objective)` otherwise.
Shadow mode only: never alters tasks, prompts, provider, execution.

## Increment (one bounded, reversible, shadow mode only)

1. Indexed tag retrieval in `api-server/src/os/substrate.ts`:
   in-memory inverted index, lowercased tag -> set of keys,
   maintained on every `put` (stale tags of a superseded version are
   removed) and rebuilt on `deserialize`. `queryTags` answers from
   the union of posting lists instead of scanning every entry.
   Result semantics unchanged: overlap ranking (desc), key tie-break,
   `revoked` entries excluded, `limit` applied after ranking.
   Accounting, frozen here: `entriesScanned` = number of candidate
   entries examined (posting-list union size);
   `bytesScanned` = sum of canonical serialized bytes of candidate
   entries examined + sum over queried tags of (tag byte length +
   sum of posting-list key byte lengths). The linear-scan baseline
   for comparison is computed in the evaluation as the sum of
   canonical serialized bytes of all entries, per query.
2. Durable persistence in new
   `api-server/src/os/substrate-persistence.ts`:
   `saveSubstrateStore(store, path)` writes a JSON envelope
   `{format: 'wora-substrate-file-v1', savedAt, sha256, payload}`
   where payload is `store.serialize()` and sha256 is over payload.
   Write is atomic: write to a unique temp file in the same
   directory, fsync the temp file, rename over the target, fsync
   the directory best-effort. Parent directories are created.
   `loadSubstrateStore(path)` reads the envelope, verifies the
   sha256 checksum, then `SubstrateStore.deserialize` (which
   verifies the entry hash chain). Missing file: the ENOENT error
   propagates. Corrupt/truncated/checksum-mismatch content: throws.
   A leftover temp file never affects load. No claim beyond this:
   single-process, single-writer; no locking, no WAL, no
   power-loss guarantee beyond fsync best-effort, no behaviour
   change anywhere (nothing in the runtime calls save/load yet).
3. Tests: extend `substrate.test.ts` (index correctness incl.
   tag-change staleness, revoked exclusion, indexed bytesScanned
   below linear baseline) and add `substrate-persistence.test.ts`
   (save/load round-trip exact, overwrite, tamper detected,
   truncated detected, leftover temp ignored, missing file ENOENT).

## Sealed re-evaluation (fresh seed, gate first)

Runner `experiments/substrate/run_sealed_eval.mjs`, extended, seed
supplied at run time, fresh seed not used before (previous: 20261219;
this cycle: 20261220). Same sealed generator, unchanged, separate
from store code: 200 entries, 20 re-inserted as version 2, 100 tag
queries, 100 experience records (80 keys, 20 repeats).

Gate, printed before any capability result, exit nonzero on failure:
shuffledHits = 0, emptyHits = 0, tamperDetected = true,
roundTripOk = true, persistenceReloadOk = true (save to temp file,
load, entries count/headHash/versioned count/integrity all match),
corruptFileDetected = true (one payload byte flipped in the saved
file -> load throws), indexMatchesBruteForce = true (for every tag
query, indexed result key set equals brute-force expected key set).

Then four capabilities separately, exact metrics:
1. Storage: entries, serialized bytes, bytes/entry, versioned keys,
   provenance complete, integrity, plus durable file bytes,
   reload entries/headHash match. Label ceiling PARTIALLY VERIFIED
   (single-file JSON, single writer, not wired into runtime).
2. Retrieval: exact hit-rate and mean bytes scanned; tag precision
   and recall over 100 queries; mean indexed bytes scanned per tag
   query vs mean linear baseline bytes per tag query and ratio;
   mean entries scanned; shadow hit count, behaviourChanged false.
   Measures retrieval, not learning. Label ceiling PARTIALLY
   VERIFIED.
3. Acquisition: records, entries created, versioned repeats,
   candidate status, experience provenance, acquisitions counted.
   Mechanical only. Label ceiling PARTIALLY VERIFIED.
4. Native learning: NOT VERIFIED. No transfer/behaviour-change test
   in this cycle; none claimed.

Raw results saved to `experiments/substrate/results_sealed_eval.json`
(replacing the previous seed's file; previous numbers remain in the
evidence doc history and PR body). ADR and evidence docs updated
with exact numbers, CI state after push, and honest limits.

## Boundaries

Same branch/PR #69, no merge, no other repository, no paid
resources, no external publication, no irreversible deletion.
Stacking only if CI state forces it, with justification recorded.
