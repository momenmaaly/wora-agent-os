# Sprint Day 4 — Bounded runtime-learning integration: preregistration

Repo `momenmaaly/wora-agent-os`. Frozen before implementation and
before any Day-4 data. Base: PR #74 `integration/cognitive-loop-v1`
exact head `9f752617ed37e1460c457c89e6b8a62f74184d47`, CI
latest-per-name 14/14 success on that head (verified 2026-12-22).
This unit is stacked on that head as branch
`integration/runtime-learning-day4` with a draft PR whose base is
`integration/cognitive-loop-v1` (verification vehicle, not a merge
candidate). Merge order, recorded now: PR #74 first, only after
Instinct re-review (high-risk) and momen's merge decision; this
unit only after that, with its own Instinct package. No merge to
main, no activation, no deployment, no production config or live
behaviour change, no spending, no publication, no secret exposure,
no irrecoverable deletion in this cycle. Planner Shadow stays
dormant by default (null store, flag off). Sequence-integrity
substrate (`9512d23` lineage) is not modified.

Design source: `sprint-day1/D-runtime-learning-audit.md` §2 (bounded
Day-4 design) and §2.2 verification matrix. Runtime today is
capture-only: conversion has zero runtime callers, persistence is
unwired in-memory, retrieval is discarded/dormant, measured use is
NOT VERIFIED, outdated-detection is NOT VERIFIED. This unit wires
the smallest safe slice; it does not upgrade any label beyond
§8 below.

## 1. Research question

Can the actual runtime path — operator-fed examples → native
induction → durable persistence → fresh-process reload → retrieval
→ shadow-measured prediction → contradiction demotion — be wired
end-to-end behind the existing default-off flag, such that flag-off
behaviour is provably unchanged and flag-on shadow prediction beats
retrieval-only, empty-store, and shuffled-store baselines at equal
query count, across a restart?

## 2. Falsifiable hypothesis

With `WORA_COGNITIVE_LOOP=1` and `WORA_COGNITIVE_STORE_PATH` set,
after learning from the §4 producer file and restarting (fresh
store instance loaded from disk), shadow prediction on the frozen
held-out set (§5) is 12/12 correct with 0 abstentions, while
retrieval-only, empty-store, and shuffled-store arms each score
at most 1/12 at the same 12 queries; and every §7 gate passes.
Any gate failure falsifies the hypothesis as scoped; the failing
gate is reported first and the label stays NOT VERIFIED as scoped.
No threshold is loosened after data.

## 3. Scope (exactly this, nothing more)

1. **One store identity.** The cognitive loop and the planner
   shadow share one integrity-verified `SubstrateStore`. The
   planner shadow reads the shared store only when the cognitive
   loop flag is on and a store exists; an explicitly injected
   planner store (existing test/lab seam) takes precedence.
   Default (flag off, nothing injected): planner shadow report is
   the empty unqueried report, exactly as today. The shadow report
   never alters tasks, prompts, provider choice, or execution.
2. **Durable wiring, flag-gated.** Only when
   `WORA_COGNITIVE_LOOP=1` (exact `'1'`) **and**
   `WORA_COGNITIVE_STORE_PATH` is set (non-empty after trim):
   lazy initialization on first flag-on runtime hook (orchestrator
   shadow/capture hooks and the planner shadow path are the
   existing callers; no new orchestrator behaviour).
   - Missing file: fresh empty store; first save creates the file.
   - Existing file: `loadSubstrateStore` (envelope checksum +
     sequence commitment verified). Any load/verify failure:
     **fail closed to shadow-off** — hooks inert, writes refused,
     the corrupt file left byte-identical, `storeLoadFailures`
     counted once per initialization attempt, boot never crashes,
     never silently start empty over a corrupt file.
   - Save after each successful learn / capture / demotion via
     existing atomic `saveSubstrateStore` (temp + fsync + rename).
     Save failure is counted (`storeSaveFailures`), runtime
     continues in-memory, no crash.
   - Capacity bound: `WORA_COGNITIVE_STORE_CAPACITY` positive
     integer, default 10000 entries. At the bound, a *new-key*
     capture/learn is dropped and counted
     (`captureDroppedCapacity`); existing keys may update;
     learned schemas are never evicted silently.
   - Single-writer limitation stated, not papered over: one
     process owns the path; concurrent writers are unsupported
     (existing persistence limitation); no locking claim.
   Flag on without a store path: today's in-memory shadow
   behaviour, plus §3.3–3.5. Flag off: no file is read or created,
   no producer file is read, counters do not move.
3. **One honest example producer** (§4): operator-fed example
   file. No LLM-authored examples as native evidence; no examples
   fabricated from mission text. If an external model ever touches
   the pipeline it must be counted and labelled external-assisted;
   in this unit external model calls are 0 by construction.
4. **Shadow use, measured** (§6): `predictFromLearned` in shadow
   only; it never alters a plan. Accuracy vs retrieval-only vs
   empty-store vs shuffled-store at equal query count, across a
   restart.
5. **Minimal demotion wiring** (§6): contradiction on verified
   ground truth → existing `setEvidenceStatus(key, 'demoted')`,
   counted, excluded from prediction, entry and history kept,
   sequence commitment still verifies after save/reload.

Explicitly not in scope: planner behaviour change, prompt
injection of learned content, grammar extension, deployment
separation, subset-labelling replacement, outcome capture from
executed missions, autonomous example generation.

## 4. Example producer: source and schema

Source: an operator-supplied JSON file named by
`WORA_COGNITIVE_EXAMPLES_PATH`, read only when the flag is on,
once per process per path (lazy initialization), or via the
exported ingest entry with an explicit path. This is
operator-fed acquisition, labelled as such; it is not autonomous
runtime experience and supports no such claim. The audit found no
deterministic numeric-relationship tool in the runtime surface to
serve as a truthful producer, so mission text is not converted
into examples.

Schema (validated before any learning; any violation is a counted
producer failure, no partial learn, no throw into the runtime):

```json
{
  "key": "learned:operator:<slug>",
  "sourceRef": "<operator version string, non-empty>",
  "examples": [{ "x": 0, "z": 0, "y": 0 }],
  "heldOut": [{ "x": 0, "z": 0, "y": 0 }]
}
```

- Key discipline: `key` must match
  `^learned:operator:[a-z0-9][a-z0-9_-]{0,63}$`.
- `examples`: 1..256 items; `heldOut`: 0..256 items; every
  `x`, `z`, `y` a finite integer, `|x| <= 100`, `|z| <= 100`.
- No duplicate `(x, z)` input inside `examples` with conflicting
  `y`; no `(x, z)` overlap between `examples` and `heldOut`
  (train/held-out separation enforced by the producer, held-out
  never shown to induction).
- Provenance: stored entry `sourceRef` is the file's `sourceRef`.
  Re-ingesting the same key with the same `sourceRef` after a
  restart is skipped as already-present (counted), so the
  operator must bump `sourceRef` to change examples. A demoted
  entry is not silently re-learned from the same `sourceRef`.

## 5. Frozen evaluation data (integration test, not discovery)

The designer-supplied 4-family grammar and its scoped labels are
unchanged; this test measures wiring, not new learning capability.
Truth for the harness file: `y = 2*x*z + x - z + 3` (bilinear
family; the learner sees examples only).

- Train: `x in {-2,-1,0,1,2}`, `z in {-1,0,1}` — 15 examples.
- Held-out: 12 inputs disjoint from train, including
  extrapolation: (3,2), (4,-3), (-5,4), (6,6), (3,-4), (-3,5),
  (7,1), (-6,-2), (5,5), (-4,-6), (8,-1), (2,7).
- Demotion batch: 4 verified examples from a different truth
  `y = -x*z + 2*x + z - 1` at (3,2), (4,-3), (-5,4), (6,6), each
  contradicting the learned schema's prediction.

## 6. Arms, controls, budgets, demotion threshold

Equal query count: every arm is queried on exactly the 12
held-out inputs.

- **Native shadow**: `predictFromLearned` from the reloaded
  store. Counted: queries, predictions, abstentions, correct.
- **Retrieval-only baseline**: exact `(x, z)` match against the
  15 training examples (memorization); abstains otherwise.
- **Empty-store baseline**: prediction from an empty store;
  abstains on every query by construction, queries still counted.
- **Shuffled-store control**: training `y` values rotated by one
  position (deterministic permutation, inputs unchanged), induced
  with the same `induceProgram`; if it abstains it predicts
  nothing. Its induction evaluations are counted separately.
- **llm_assisted: NOT RUN** (no-spending boundary), never
  simulated, no number reported for it.

Counted costs: induction evaluations (native and shuffled,
separately), producer example counts, shadow queries per arm,
store file bytes, save/load counts. External model calls: 0.
Wall time is reported descriptively only, never as a gate.

Demotion threshold, frozen: **one or more** contradictions
(prediction non-null and `!= y`) in a verified ground-truth batch
of at most 256 examples demotes the schema. Abstention is not a
contradiction. Demoted (and revoked) schemas return null from
`predictFromLearned`. No automatic re-promotion.

## 7. Gates (all required; reported gate-first, exact numbers)

- **G1 flag-off equivalence**: with flag off (and store path +
  producer path set, producer file deliberately invalid): learn /
  predict / capture / shadow / ingest / initialize are inert,
  no store file is created, counters move by exactly 0, planner
  shadow report is empty/unqueried.
- **G2 persistence**: learn → save → fresh instance load →
  predictions on the 12 held-out inputs identical to pre-restart
  and 12/12 correct; empty-store ablation abstains 12/12;
  restoring the loaded store returns 12/12.
- **G3 controls**: retrieval-only <= 1/12, empty-store 0/12 with
  12 abstentions, shuffled-store <= 1/12, all at 12 queries.
- **G4 failure paths**: corrupt (garbage), truncated, and
  tampered files each fail closed (hooks inert, file bytes
  unchanged after learn/capture attempts, `storeLoadFailures`
  increments, no crash); missing file → fresh store, first save
  creates it; leftover `.tmp-*` file ignored on load; save to an
  unwritable path (parent is a regular file) counted in
  `storeSaveFailures`, in-memory prediction still works, no
  crash; capacity bound (capacity 2): third new-key capture
  dropped and counted, learned schema retained and predicting,
  new-key learn at capacity dropped and counted.
- **G5 one store**: after flag-on capture/learn, the planner
  shadow report (no explicit injection) sees the shared store
  (queried, hit counted, bounds respected,
  `behaviourChanged: false`); flag off it is empty.
- **G6 demotion**: demotion batch (§5) demotes exactly once
  (counter +1), prediction afterwards null on all 4 batch inputs,
  entry and history retained (version increments), sequence
  commitment verifies after save + reload, demoted state survives
  reload.
- **G7 producer discipline**: invalid schema, bad key, train/
  held-out overlap, and conflicting duplicate inputs are each
  rejected as counted producer failures with nothing learned;
  re-ingest of same key+`sourceRef` after restart is skipped and
  counted, entry version unchanged.
- **G8 engineering**: typecheck clean; relevant test files
  (cognitive-loop, runtime-learning, substrate, persistence,
  sequence-integrity, learning, planner-shadow) personally
  executed in the authoring mirror with counts reported; CI
  latest-per-name on the exact final head reported as observed
  (in-progress/cancelled are neither red nor green).

## 8. Claim discipline (labels ceiling)

Four capabilities separate; infrastructure vs cognitive separate;
native vs external separate. A green unit upgrades only
"persistence + retrieval + shadow-use wiring" to PARTIALLY
VERIFIED scoped (operator-fed producer, designer grammar,
single-writer, shadow only). Storage/retrieval/acquisition labels
stay as audited; native learning stays PARTIALLY VERIFIED scoped
to the designer grammar; general native learning NOT VERIFIED;
decision improvement NOT VERIFIED (shadow accuracy is not better
decisions); outdated-detection becomes at most PARTIALLY VERIFIED
scoped to the §6 demotion wiring. Labels:
VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / FAILED, no upgrade
beyond evidence. Negatives are preserved as they fall.

## 9. Rollback

Flag off (default) = inert. Unset `WORA_COGNITIVE_STORE_PATH` =
in-memory shadow as today. Revert this unit's commits = back to
PR #74 head `9f75261`. The store file is additive and separate;
ignoring it loses only shadow evidence, never mission state. No
SQLite schema change.

## 10. Authority

High-risk (architectural + research claim): Instinct package with
exact commits and reproduction steps, next unclaimed item number
checked at packaging. No bypass of the PR #74 Instinct gate;
merge order §0. Setting the flag or store path in production is
activation/production-config = momen's explicit approval,
separate from any merge.
