# Substrate sequence integrity — evidence (2026-12-19)

Base: PR #69 branch `research/sealed-substrate-kernel`, substrate files
pinned at commit `0963ab7e9473c93bd98aee5163e49921e24cb86f`
(blob SHAs `substrate.ts` 089561d1f34293fe1f5b6d9e65cd34bc27d015ea,
`substrate-persistence.ts` 2398daa98544af8854a49ff484e926177d9737b9;
identical blobs at branch head 6b84ca7af2a9dcde1a1b50f99ecf47e387bca677
when checked). Isolated branch; not merged. No production/config change.

## Defect reproduced (pre-fix code)

3 entries a,b,c; middle entry deleted, nothing else changed:

```
original entries: a,b,c verifyIntegrity: true
DEFECT deserialize missing-middle: ACCEPTED entries= a,c verifyIntegrity= true
DEFECT load missing-middle (checksum recomputed): ACCEPTED entries= a,c verifyIntegrity= true
DEFECT deserialize reordered: ACCEPTED c,b,a true
```

## Root cause

`verifyIntegrity()` recomputed each entry's hash from that entry's own
stored `prevHash` and never checked that `prevHash` links to the
previous record, that the head equals the last record's hash (only
that it was 64 chars), or any count/order. `deserialize()` only
required `headHash` to match *some* entry. So surviving records are
self-consistent after a middle deletion: per-record hashes establish
that records were not modified, not that the sequence is complete.
The file envelope's SHA-256 is an unkeyed checksum over the payload;
deleting a record and recomputing it passed load. (Naive deletion
without recomputing the checksum was already caught by the envelope.)

## Fix

- `substrate.ts`: ordered write-operation sequence records
  `{seq,key,version,hash,prevHash}` appended on every put (chain is
  over operations, not the current-entries list, so key updates chain
  correctly). `serialize()` (format `wora-substrate-v1`) embeds a
  sequence-level commitment: entry count, operation count, ordered
  chain head, and a commitment hash over the canonical
  {format, counts, chain head, entries in order, records in order}.
  `deserialize()` requires and verifies the commitment, then
  `verifyIntegrity()` checks contiguous seq from genesis, prevHash
  linkage record-to-record, head == last record hash, every entry
  accounted for by its key's records (version + history hashes in
  order), no orphan records, entry order == first-write order, no
  duplicate keys. Pre-fix formats without a commitment are rejected,
  not silently accepted (shadow/lab only; nothing in the runtime
  calls save/load yet, per the module header at base).
- `substrate-persistence.ts`: envelope format `wora-substrate-file-v2`
  duplicates entryCount/operationCount/chainHead/sequenceCommitment;
  load verifies envelope fields, payload checksum, deserialize chain,
  then envelope-vs-payload commitment cross-check. Atomic
  temp/fsync/rename unchanged; leftover temp files are never loaded;
  torn/truncated/empty main files throw, never load partial state.
- Honest limit: the commitment is unkeyed tamper-evidence, not
  authenticity. Deleting a middle record and recomputing the
  commitment is still rejected by the chain linkage (next record's
  prevHash points at the deleted hash), but a full consistent rewrite
  of entries+records+hashes is indistinguishable without a secret or
  external anchor. No such claim is made.
- SINGLE-WRITER ONLY, single-process: no locking/WAL; concurrent
  writers to the same path are unsupported and no concurrent-write
  safety is claimed (stated in both module headers).

## Tests

New `substrate-sequence-integrity.test.ts` (6 tests): valid
save/reload + serialize/deserialize + empty store + continued writes
after reload; missing middle (entry only / entry+record / file with
recomputed checksum); reordered entries and records; modified payload,
history payload, envelope count; truncated (last entry, last record,
mid-JSON text, commitment stripped); interrupted writes (partial temp
beside intact main, temp-only with no main -> ENOENT, torn main,
empty main, torn payload with recomputed checksum). All detected
cases throw; valid cases pass.

Regression: existing `substrate.test.ts` (unchanged, 4 tests) and
`substrate-persistence.test.ts` (2 tests; only the envelope format
string expectation v1->v2 changed) still pass — put/get/tag index/
versioning/acquisition behaviour unchanged.

Authoring environment: `tsx`/`tsc` absent, so tests were run with
Node v24.22.1 `--experimental-strip-types --test` on a mirror copy
differing from the branch files only in import specifiers
(`./substrate.js` -> `./substrate.ts`); no typecheck was run there.
Result: 12/12 pass (6 existing + 6 new). Adversary check (delete
middle entry+record, renumber, fix counts, recompute commitment):
rejected by chain verification. PR CI / a tsx environment is the
typecheck of record.

Labels: storage/retrieval integrity PARTIALLY VERIFIED (as before);
native learning NOT VERIFIED; nothing here is evidence of learning.
