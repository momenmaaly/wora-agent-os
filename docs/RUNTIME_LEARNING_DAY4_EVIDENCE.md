# Sprint Day 4 — Bounded runtime-learning integration: evidence

Preregistration `docs/RUNTIME_LEARNING_DAY4_PREREG.md` (sha256
576166ab, 13,219 B) landed alone `f6152c8` on branch
`integration/runtime-learning-day4`, stacked on PR #74 exact head
`9f75261` (CI latest-per-name 14/14 success on that head, verified
before branching). Merge order: PR #74 first (Instinct high-risk
re-review + momen merge decision), this unit only after, with its
own Instinct package. No merge to main, no activation, no
deployment, no production config/live behaviour change, no
spending/publication/secret exposure/irrecoverable deletion.
Planner Shadow dormant by default. Sequence-integrity substrate
untouched. llm_assisted NOT RUN (no-spending, never simulated);
external model calls 0.

## Gates (exact numbers, gate-first)

Authoring mirror (node v24.22.1, type-stripped subset, `.js`→`.ts`
import rewrite; planner test runs in CI only):
`runtime-learning.test.ts` + `cognitive-loop.test.ts` 16/16 pass;
`substrate.test.ts` + `substrate-persistence.test.ts` +
`substrate-sequence-integrity.test.ts` +
`substrate-learning.test.ts` 31/31 pass. Fresh-process check
(two separate node processes, same store file): learn phase
producerIngests 1, producerExamples 15, schemasLearned 1,
storeSaves 1, store file 1,794 B, shadow 12/12; reload phase
storeLoads 1, entries 1, shadow native 12/12 correct 0
abstained, retrieval-only 0/12 (12 abstained), empty-store 0/12
(12 abstained), shuffled-store 0/12 (12 abstained, induction
abstained), every arm exactly 12 queries. Counted evaluations:
native induction 689,599; shuffled control induction 689,535
(separate). CI on the exact final head is reported in the PR
gate-first comment, not claimed here.

- G1 flag-off equivalence PASS: learn/predict/capture/shadow/
  ingest/initialize inert with store+producer paths set and an
  invalid producer file; no store file created; counters move by
  exactly 0; planner shadow empty/unqueried; shared store null.
- G2 persistence PASS: learn → atomic save → fresh instance load
  → 12/12 held-out predictions identical to pre-restart;
  empty-store ablation abstains; restoring loaded store returns
  prediction. Fresh-process numbers above.
- G3 controls PASS: retrieval-only 0/12 <= 1/12, empty-store
  0/12 with 12 abstentions, shuffled-store 0/12 <= 1/12, equal
  12 queries per arm; native 12/12.
- G4 failure paths PASS: corrupt, truncated, and tampered files
  each fail closed (state failed-closed, storeLoadFailures 1,
  hooks inert, file bytes unchanged after learn/capture
  attempts); missing file fresh, first save creates it; leftover
  `.tmp-*` ignored; unwritable save path (parent is a regular
  file) counted in storeSaveFailures with in-memory prediction
  intact; capacity 2: third new-key capture dropped, new-key
  learn dropped, captureDroppedCapacity 2, learned schema
  retained and predicting.
- G5 one store PASS in mirror (shared-store shadow hit,
  behaviourChanged false, bytes <= 65,536, flag-off null);
  planner-path test `runtime-learning-planner.test.ts` in CI.
- G6 demotion PASS: 4/4 contradictions demote exactly once
  (demotions 1), prediction null on all 4 batch inputs after,
  entry version +1 with history retained, sequence commitment
  verifies after save/reload, demoted state survives reload.
- G7 producer discipline PASS: bad key, non-integer example,
  train/held-out overlap, conflicting duplicate each rejected
  (producerFailures 1, nothing learned); re-ingest same
  key+sourceRef after restart skipped and counted, entry version
  unchanged.
- G8 engineering: mirror counts above; typecheck and CI
  latest-per-name on exact head via PR comment (in-progress /
  cancelled are neither red nor green).

## Labels (no upgrade beyond evidence)

Persistence + retrieval + shadow-use wiring PARTIALLY VERIFIED
scoped (operator-fed producer, designer-supplied 4-family
grammar, single-writer, shadow only, flag-gated). Storage,
retrieval, acquisition labels as audited in
`sprint-day1/D-runtime-learning-audit.md`; acquisition here is
operator-fed, not autonomous runtime experience. Native learning
PARTIALLY VERIFIED scoped to the designer grammar; general
native learning NOT VERIFIED. Decision improvement NOT VERIFIED
(shadow accuracy is not better decisions; prediction never
alters a plan). Outdated-detection PARTIALLY VERIFIED scoped to
the one-contradiction demotion wiring. Four capabilities
separate; infrastructure vs cognitive separate; native vs
external separate (external contribution to arms: none;
producer/grammar/test harness are external scaffolding).

## Limitations

Single-writer only, no locking; concurrent writers unsupported.
Initialization sticky per process per path. Producer re-ingest
keyed by key+sourceRef (operator must bump sourceRef to change
examples). Capacity drops new keys, never evicts. Outcome
capture from executed missions still absent; capture remains
mission-creation mechanical acquisition. Setting
`WORA_COGNITIVE_LOOP=1` / store path in production is activation
= momen's explicit approval, separate from any merge.

Rollback: flag off = inert; unset store path = in-memory shadow;
revert this unit = PR #74 head `9f75261`; store file additive.
