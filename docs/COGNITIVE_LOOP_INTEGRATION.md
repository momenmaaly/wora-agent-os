# Cognitive loop v1 — mainline integration unit

Branch `integration/cognitive-loop-v1`, based on `main`. Merge is
momen's explicit decision: merging to main affects the next live
block (unpinned checkout) and triggers a Vercel client build. This
unit is flag-gated default-off, so a merge changes no runtime
behaviour until `WORA_COGNITIVE_LOOP=1` is set by an operator.

## Prioritized implementation sequence (mainline dependencies)

1. **This unit:** reconciled substrate (sequence integrity +
   bounded shadow) + native learner + cognitive-loop runtime hooks
   behind default-off flag. Depends only on main planner/orchestrator.
2. Deployment separation decision (block pinning / Vercel
   ignoreCommand) — before any flag activation in production.
3. Durable store wiring (file path config, integrity-verified load
   at boot, still flag-gated) + runtime counters exposed read-only.
4. Replace subset-acceptance self-improvement labelling on main
   with sealed/full-design acceptance; capability ledger v0.
5. Out-of-grammar discovery experiment integrated as evaluation
   service; continual learning into planner behaviour only after
   evidence gates + Instinct review.
6. Boot split / legacy archival, evidence-gated, separate decision.

## What this unit connects

Experience (orchestrator capture hook, flag-on) -> native learning
(`learnFromExperience`, program induction from examples, abstention
on no exact fit) -> representation (candidate schema in
sequence-integrity substrate with provenance) -> reasoning seam
(bounded shadow retrieval in planner path, result discarded) ->
generalization (`predictFromLearned`) -> independent evaluation
(`evaluateHeldOut`) -> continual retention (serialize/deserialize
with sequence commitment; ablation-tested).

Storage, retrieval, acquisition, and generalization are counted
separately in `cognitiveLoopCounters()`; external-model calls in
this module are zero by construction and counted as such.

## Research branch decisions

| Branch/PR | Decision |
|---|---|
| PR #69 substrate/learning/grammar/guided | CONSOLIDATE: substrate+learner reconciled here; experiment runners/evidence stay on PR #69, not main |
| Sequence integrity 9512d23 | INTEGRATE (this unit), limitations explicit |
| Planner shadow 3d6c321 / PR #72 | INTEGRATE dormant seam; activation NOT authorized |
| Ablation/provenance eb0639d / PR #71 | CONSOLIDATE evidence; provenance envelope adoption in runners is follow-up |
| Grammar/continual PR #73 | CONSOLIDATE learner code here; draft PR closes after merge |
| Collective #64-#68, fix #70 | REJECT for mainline runtime (no collective advantage beyond pooled/active controls; #68 gate failed); evidence preserved on branches |
| Guided dc9a1e6 | REJECT as successful result (failed gate preserved); bucketed repair code included via learner |
| Autonomous R&D proposal | DESIGN ONLY; stages A-F remain acceptance criteria, not claims |
| Old stack #9-#33 | No decision in this unit; separate triage |

## Acceptance criteria

- Flag off: hooks inert, counters unchanged, planner/orchestrator
  behaviour identical (tests + CI).
- Flag on (harness): learn from examples, held-out generalization,
  ablation removes prediction, restore returns it, OOG abstains,
  shadow scan bounded, unverified store rejected.
- Sequence integrity: missing/reordered/modified/truncated/
  duplicate/interrupted-write detection tests pass.
- CI green on exact PR head before merge consideration.

## Limitations

Single-writer in-process store; unkeyed commitment is
tamper-evidence, not authenticity; no concurrent-write/power-loss
claim; learner grammar is designer-supplied (general native
learning NOT VERIFIED); planner shadow dormant; device
independence unchanged by this unit (server-side only, no client
requirement added).

## Signature + active-discrimination acceptance stack (2026-12-19)

Ported from PR #69 lineage (append-only section in
`substrate-learning.ts`, incl. `poolBound` option default 10) and
exposed only through `evaluateProgramAcceptance` in
`cognitive-loop.ts`, behind the same default-off
`WORA_COGNITIVE_LOOP=1` flag. Flag off: returns null, oracle never
called, zero evaluations, counters/store unchanged (test-proven
flag-off equivalence). Flag on: shadow report only, counted
(acceptanceRuns/oracleQueries/acceptanceFinalAccepts), nothing
stored as learned, planner/orchestrator unchanged, planner shadow
still dormant. No merge, no activation, no deployment.

Evidence status at integration: item13 clean-oracle [-10,10]^2
active stage PARTIALLY VERIFIED scoped (OOG final 0/40); falsifier
variants N (noisy oracle: clean 7/8, noisy 15/16, OOG final 0/40)
and S (square pool: clean 8/8, noisy 16/16, OOG final 0/40) both
NOT VERIFIED as scoped on gate 71/72 (continual 20262295
shuffled-B force-fit 0.325 > 0.25), PR #69 comment 7875210696,
evidence `docs/ACTIVE_FALSIFIERS_EVIDENCE.md` on that branch.
Measured runtime use / activation remains gated on Instinct
re-review items 11-14 and momen's merge decision. Rollback:
revert this commit; flag-off behaviour is unchanged either way.

## Variant B near-fit trigger consolidation (2026-12-20)

Append-only port of the registered near-fit ambiguity trigger
only (`induceProgramNearFitAmbiguity` in `substrate-learning.ts`)
into the same `evaluateProgramAcceptance` entry, behind the same
default-off `WORA_COGNITIVE_LOOP=1` flag. Trigger: stage-1
signature rule does not accept, `signatureMargin === 0`,
`meanAbsError` in (0, 0.5], at least two distinct tied-best
signatures; then 8 pair-separating clean-oracle probes in
[-6,6]^2 and final acceptance only for a unique representative
exactly consistent with every probe. All other cases delegate to
the existing active-discrimination entry unchanged; the variant A
exact-ambiguity / octant-adaptive paths are not ported, so this
unit does not re-verify variant B as a whole. Flag off: null,
oracle uncalled, counters/store unchanged (test-proven, incl. on
a recorded near-fit case). Flag on: shadow report counted only
(acceptanceNearFitTriggers/acceptanceNearFitAccepts added),
nothing stored as learned, planner shadow dormant, no
merge/activation/deployment.

Evidence (PR #69 item20, prereg 6eb5136, runner+evidence
90215c5, raw results 4256aaa gzip+base64, comment 7886991724):
gate 448/448 excess-over-mode (excess max 0.20625, pooled excess
-0.0653041295, pooled mean 0.0543945313; old statistic
descriptive 5/448), invariants 912/912; B PARTIALLY VERIFIED
scoped as registered — OOG stage-1 FA 4/80, clean exact
ambiguity 1/224 resolved truth 40/40, noisy near-fit 4/128
resolved 4/4 to truth, OOG B final FA 1/80 Wilson
[0.0022,0.0675] (idx69 S3 path, A identical), clean 224/224,
noisy B 128/128 vs A 124/128, continual 16/16+16/16, queries
B3136 vs A3104. No label upgrade; storage/retrieval/
acquisition/native learning remain separate, general native
learning NOT VERIFIED. Measured use gated on Instinct items
11-20 + momen merge decision. Rollback: revert this commit;
flag-off behaviour unchanged either way.

## Variant A paths ported: integrated entry is B as a whole (2026-12-20)

OOG near-fit incidence on a disjoint domain
(`wora-oog-nearfit-incidence-v1`, 4096/family, 16384 stage-1
searches, stage-1/truth only): trigger 0/16384 Wilson95
[0, 0.000234], per family 0/4096 each; margin-0 minimum
totalAbsError 37 vs trigger threshold 18. Too low to
exercise (about 12,800 OOG tasks to expect 3 triggers at the
upper rate), not a structural-zero proof; no fresh falsifier
run, OOG near-fit stays unexercised. Prereg
`docs/OOG_NEARFIT_INCIDENCE_A_PATH_PORT_PREREG.md` landed
alone 8a43fa8; evidence
`docs/OOG_NEARFIT_INCIDENCE_A_PATH_PORT_EVIDENCE.md`.

Append-only `induceProgramAcceptanceB` (existing entries
unmodified) now backs `evaluateProgramAcceptance` behind the
same default-off flag: S3 octant-adaptive probing on stage-1
acceptance (max 16 queries), exact-ambiguity trigger, and
the near-fit trigger, all pools [-6,6]^2; legacy
`options.poolBound` retained and ignored. Recorded B cases
mirror exactly (clean idx60 ambiguity probes/survivor; OOG
idx69 16 octant probes, probeMeanAbsError 0.4375, the one
known B OOG false acceptance pinned; noisy idx22 near-fit
unchanged). Flag-off equivalence test-proven; flag-on shadow
counted only (ambiguity/octant-followup counters added),
nothing stored as learned, planner shadow dormant, no
merge/activation/deployment. No label upgrade: B PARTIALLY
VERIFIED scoped as registered, general native learning NOT
VERIFIED. Measured use gated on Instinct items 11-21 + momen
merge decision. Rollback: revert the port commit; flag-off
behaviour unchanged either way.

## Day-4 bounded runtime-learning wiring (2026-12-22, stacked)

Branch `integration/runtime-learning-day4` stacked on this PR's
head `9f75261`; prereg `docs/RUNTIME_LEARNING_DAY4_PREREG.md`
landed alone `f6152c8` before implementation/data; evidence
`docs/RUNTIME_LEARNING_DAY4_EVIDENCE.md`. Merge order: this PR
(#74) first after Instinct re-review + momen decision, Day-4 unit
only after with its own Instinct package; draft PR base is this
branch, verification vehicle only.

Wired, flag-gated (`WORA_COGNITIVE_LOOP=1` AND
`WORA_COGNITIVE_STORE_PATH` for durability): one store identity
shared with the planner shadow (dormant by default, explicit
injection takes precedence, report never alters the plan);
durable load/save via substrate-persistence (corrupt load fails
closed to shadow-off, file untouched, counters; atomic save;
capacity bound default 10,000 with counted drops; single-writer
limitation stated); one honest operator-fed example producer
(`WORA_COGNITIVE_EXAMPLES_PATH`, schema/key discipline in prereg
§4, no LLM-authored examples as native evidence); shadow use
measured vs retrieval-only/empty-store/shuffled-store at equal
query count across restart (native 12/12, controls 0/12 each in
the frozen harness); minimal demotion wiring (one contradiction
on verified ground truth → `setEvidenceStatus` demoted, counted,
excluded from prediction, history kept). Flag-off equivalence
test-proven (no file read/created, counters zero).

Labels: persistence+retrieval+shadow-use wiring PARTIALLY
VERIFIED scoped only; native learning PARTIALLY VERIFIED scoped
to designer grammar; general native learning NOT VERIFIED;
decision improvement NOT VERIFIED. No merge/activation/
deployment; production flag/path setting is momen's approval.
Rollback: flag off, unset path, or revert the Day-4 commits.
