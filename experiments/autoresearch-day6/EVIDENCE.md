# EVIDENCE — Sprint Day 6 F1–F6 + OOG reproduction

Prereg alone 3fe85c1 (PREREG.md sha256 08763847, 19,160 B) on
research/autoresearch-day6 stacked on research/transfer-day5 ee6ac7c
(PR #81). Implementation/results after prereg. Node v24.22.1.
llm_assisted NOT RUN everywhere (no spending, never simulated).
Subset acceptance banned; descriptive subset arm only in F4.
No merge/activation/deployment/production; Planner Shadow dormant;
cognitive loop default-off. Verification vehicle, Instinct item29.

## Gate figures first

F gates: G1 PASS (159 seed domains distinct within domain; distinct
truth params F3-quadratic 15/16, F3-abs 16/16, F6 16/16+16/16).
G2 PASS (374/374 native steps producer+input ids, external steps 0;
designer scaffolding declared in prereg §0). G3 FAIL — F1 shuffled
bound failed (F2/F3/F5 shuffled bounds passed). G4 PASS (counted
evaluations all F arms incl. F6 history recomputation 24,740 / 300M
cap; wall 150.9 ms / 4 h; peak RSS 80,408,576 B; no arm over cap).
G5 PASS (F1 novel 10+10; F3 disagreement 16/16 both families; F4
refuting exercised 10/10; F5 flaw types 6+6). G6 PASS.
OOG G7 PASS (gate-failure cases 0/32; certificates 32/32 at
0/45,969 G0 matches; overlap 0; supplied abstained 32/32 OOG;
shuffled abstain-or-<=0.25 32/32; empty <=0.25 32/32; in-grammar
supplied exact 8/8).

## F1–F6 exact results and labels

- F1 NOT VERIFIED (criterion passed, G3 gate failed): both seedings
  native recall 1.0 precision 1.0 novel recall 1.0 vs checklist novel
  0 (checklist recall 0.5 precision 1.0); shuffled recall 0.95
  precision 1.0 both seedings vs bound recall<=0.5 or precision<=0.5
  — permuted baselines still flag collapsed entries, so the test as
  conditioned does not isolate self-knowledge. Random 0.55/0.55.
  Brier descriptive a=0.048337 b=0.054041. Stage A NOT VERIFIED.
- F2 PARTIALLY VERIFIED scoped, narrowed: downstream of failed F1
  gate (prereg §1/§4), so claim is structured hypothesis objects
  from measured/seeded gaps, not gap-driven generation from a
  verified F1. Both seedings all-three 20/20, traceable 20/20, max
  template Jaccard 0.043478, top-5 yield 2.655022 bits vs template/
  fixed-topic 0, shuffled traceable 0/20. (results-f.json F2 label
  lacks this narrowing text; this evidence + item29 apply it —
  results file not hand-edited after data.)
- F3 NOT VERIFIED: quadratic native meanQueries 1.0 meanCost 1.028625
  resolved 16/16; hardcoded 1.0625/1.074312, random 1.0/1.001,
  shuffled 1.0625, oracle 1.0; cost ratios vs random 1.027597 vs
  hardcoded 0.957473 (need <=0.8 both). abs-linear native 1.0/1.035
  16/16; hardcoded 2.3125/2.33375, random 1.25/1.25125, shuffled
  1.75, oracle 1.0; ratios 0.827173 / 0.443492. Any third distinct x
  resolves quadratic, so 20%-fewer-than-random is unattainable there
  as conditioned (training conditioned on >=2 survivors; quadratic
  qualifying sets have <=2 distinct x, attempts 341). Stage C general
  NOT VERIFIED; runtime hardcoded EIG remains baseline.
- F4 PARTIALLY VERIFIED scoped (dependence labelled: uses F3 selector
  mechanism while F3 claim is NOT VERIFIED): corrected 5/5+5/5=10/10,
  false acceptance 0, exercised 10/10, frozen no-correction held-out
  exact 0/5+0/5, subset descriptive inflation 5+5 banned as evidence.
  Queries 5+5, selection evals 171+182.
- F5 PARTIALLY VERIFIED scoped mechanism-assisted audit; native flaw
  understanding NOT VERIFIED regardless (check rules are Pax
  scaffolding): both seedings correct 6/6 all types, clean false 0/6;
  checklist 3/6 each, rotated-out types in seeding b native 3 vs
  checklist 0; shuffled correct 0/6.
- F6 NOT VERIFIED: history tie costWeight 0/0.1 at 1.031813, chosen
  {0, smallest-|x|} by menu order; prediction >=15% below fixed
  registered before A/B and falsified — set1 native meanCost 2.534937
  vs fixed 2.40525 (-5.39% reduction) vs random-change 2.598625;
  set2 native 2.54925 vs fixed 2.357813 (-8.12%) vs random-change
  2.549063 (not strictly better). Resolved 16/16 both, FA 0.
  Stage F general FAILED as labelled (subset proven_improvement).
- General autonomous research NOT VERIFIED; general native learning
  NOT VERIFIED. Storage/retrieval not scored in F1–F6 (unchanged
  elsewhere); acquisition scoped only via F4. Infrastructure vs
  cognitive and native vs external separate: all F mechanisms are
  designer-supplied scaffolding, runtime decisions native-mechanism,
  external content steps 0, llm NOT RUN.

## OOG reproduction exact results

Clean rerun a8a6b5c scratch copy: test pass, run exit 0 (2m29s),
verify 48 programs mismatches 0; deterministic comparison vs original
results.json 2,320 scalar fields, 0 mismatches (excluded:
startedAt/finishedAt/wallMs/memoryDeltaBytes/nodeVersion). Headline
reproduced gate 44/44, grid-equivalent 6/8, structural 0/8, FA 0,
false-abstain 2/8. Original claim stands as recorded.
Replication 32 hashed tasks original families x8 (EF family names
NOT RUN as reproduction, prereg §0): pooled success (grid 961/961 +
held-out 40/40) 25/32 Wilson95 [0.612,0.890] >=20/32 PASS, but
per-family floor FAILS — cubic_mixed 8/8, abs_bilinear 6/8,
maxmin_square 3/8 (<4/8), quartic_interaction 8/8 — so frozen
criterion overall FAIL. FA 0/32, false abstention 7/32 (all
no_exact_fit abstentions; abs_bilinear i=2,6; maxmin_square
i=0,2,5,6,7), structural 0/32 separate. Claim narrowed: pooled rate
replicates, maxmin_square does not; label at most PARTIALLY VERIFIED
scoped pending Instinct, general native learning NOT VERIFIED.
Costs (40 cases): native 474,450,827 evals / 193,313 ms, shuffled
643,335,768 / 286,560 ms, supplied 66,196,064, retrieval 1,440,
empty 0; caps 20M/120s per arm per case, 0 exceedances; mean
held-out OOG native 0.785 shuffled 0.004 empty 0.008 retrieval 0.018
supplied 0.043. random/guided/memorization/llm NOT RUN per prereg.
Disclosure: results-oog.json provenance.processMaxRssBytes is null
(maxrss vs maxRSS bug found after data, not rerun); per-arm sampled
peak RSS present (max 655,814,656 B), sampled before/after not true
in-call peak.

## Reproduction

node experiments/autoresearch-day6/test-f.mjs
node experiments/autoresearch-day6/oog/test-oog.mjs
node experiments/autoresearch-day6/verify.mjs
Rerun (deterministic): node experiments/autoresearch-day6/run-f.mjs
(~0.15 s) and node experiments/autoresearch-day6/oog/run-oog.mjs
(~8m11s). Hashes: run-f.mjs 08fb5b9a, results-f.json 81f4de16,
oog/lib.mjs 20fa2c4d + generator.mjs ece8aca4 (byte-identical
a8a6b5c), run-oog.mjs fefc3e43, results-oog.json ecf10348.

## Decision

CONSOLIDATE evidence branch-local stacked; not a merge candidate.
Integration only after Instinct item29 + separate decision behind
default-off flag. Next: Day-7 evidence consolidation/assessment.
