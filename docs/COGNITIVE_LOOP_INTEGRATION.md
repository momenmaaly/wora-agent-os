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
