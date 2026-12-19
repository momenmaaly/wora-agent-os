# Sealed evaluation + persistent substrate kernel — pre-registration

Date: 2026-12-19. Branch base: `main` (f3e5c58), not the PR #64–#68
collective stack: the code touched (planner/runtime) lives on main,
and PR #68's gate failed, so this increment does not inherit that
stack. No merge. This file is committed before any evaluation data is
generated. Amendments, if any, are appended, never rewritten.

Governing scientific requirement (momen, 2026-12-19): persistent
knowledge storage, knowledge retrieval, knowledge acquisition, and
native learning are four distinct capabilities, evaluated separately.
Persisting synthetic lab results and retrieving them in shadow mode is
an infrastructure milestone, not evidence of native learning or
intelligence. Infrastructure progress and cognitive capability
progress are reported separately, always. A substrate hit-rate or
resource-saving metric measures retrieval, not learning, and is named
as such.

## Increment (bounded, reversible)

1. `api-server/src/os/substrate.ts` — versioned substrate store:
   entries with kind (concept, relation, fragment, macro, causal,
   schema, policy), key, tags, payload, provenance (source, source
   reference, created-by), evidence status, version, and a SHA-256
   hash chain over entries; JSON serialize/deserialize with integrity
   verification; resource accounting (entries, serialized bytes,
   queries, hits, bytes scanned per query).
2. Shadow query only: the planner may query the substrate and attach
   the report to its outcome. The report never alters tasks, prompts,
   provider choice, or execution. No behaviour change in this
   increment.
3. Interfaces designed for future learning (experience records,
   acquisition, relation entries, evidence status, demotion) without
   claiming concept learning, representation construction, discovery
   beyond stored data, cross-domain transfer, or behaviour change.
4. Sealed evaluation: holdout/experience generation lives in
   `experiments/substrate/sealed_generator.mjs`, separate from the
   substrate/solver code, which contains no seeds, families, or
   expected answers. The generator seed is supplied to the evaluation
   runner at run time. Full acceptance: all four capability checks
   run; no subset acceptance; no `proven_improvement`-style labelling
   (the labelling the stage-1 audit marked FAILED is not reused).
5. DinD prerequisite check by inspection of
   `docker-compose.prod.yml` and `api-server/src/runtime/providers.ts`,
   labelled VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / FAILED.
   No isolation claim beyond what is inspected.

## Gate (printed before any arm/capability result)

- G1 shuffled control: a store whose keys are permuted relative to
  payloads must score 0 exact-key hits on sealed queries.
- G2 empty-store control: 0 hits.
- G3 tamper control: flipping one payload byte in the serialized
  store must make integrity verification fail.
- G4 round-trip: serialize → deserialize preserves entry count,
  versions, provenance, and hash chain exactly.
If any gate fails, the runner exits nonzero and no capability claim
is made from that run.

## Capability evaluations (separate, full run)

1. Storage integrity/provenance/versioning: insert 200 sealed
   entries; re-insert 20 keys with new payloads (version must
   increment, prior version retained in history); provenance fields
   present on 200/200; serialized bytes and bytes/entry reported.
2. Retrieval accuracy and resource cost (shadow mode): 200 exact-key
   queries (hit-rate), 100 tag queries (precision of returned entries
   against generator ground truth), mean bytes scanned per query,
   wall time. This measures retrieval only.
3. Acquisition from new experience without hand-authoring: feed 100
   sealed experience records through the acquisition interface; count
   entries created automatically, duplicates versioned rather than
   duplicated, provenance pointing at the experience record. This
   measures mechanical ingestion, not concept learning.
4. Native learning: NOT VERIFIED in this increment by design. No
   held-out transfer or behaviour-change-beyond-retrieval test is run
   or claimed. The retrieval-only ceiling is the comparison any future
   learning claim must beat.

## Labels

Every capability is labelled VERIFIED / PARTIALLY VERIFIED /
NOT VERIFIED / FAILED from this evidence only. Negatives are reported
exactly as they fall. No Native AGI or breakthrough claim.
