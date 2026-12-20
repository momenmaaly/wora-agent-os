# Evidence — Compositional reuse of self-discovered mechanisms

Preregistration PREREG.md sha256
a8680b7ff70724fa0753f2cb2a7d72f8f58864dbfed542c702215f04936ea9c9,
landed alone at 2db03de before implementation/data. Branch
research/compositional-reuse off research/out-of-grammar-discovery
a8a6b5c. Raw results results.json; node test.mjs all assertions
passed; node verify.mjs programs checked=40 mismatches=0.

## Gate first: FAILED

- Phase-A exact 5/8 (>= 5 clause met exactly; maxmin_square missed
  both seeds 20262703/20262707, abs_bilinear missed 20262706).
- Certificates 8/8 (0/45,969 G0 programs match any composition
  truth on [-15,15]^2); overlap 0; supplied abstains 8/8;
  shuffled_reuse abstains 8/8, mean held-out acc 0.003125.
- empty_reuse max held-out 4/40 (seed 20262807) > frozen <= 1/40
  bound: the empty arm predicts 0 and 4 held-out truths are 0.
  Gate clause failed as registered; bound not adjusted post hoc.
  Gate failure alone makes the scoped label NOT VERIFIED.

## Arm results (phase B, exact + held-out 40/40)

- reuse 4/8; fresh (full 429 library) 4/8; reuse minus fresh = 0
  (frozen prediction required >= 6/8 and margin >= 3: both failed).
- wrong_library 0/8 (39 terms vs reuse 18 — cardinality disclosed,
  larger library, still 0); random_library 0/8 (equal cardinality).
- Mean held-out acc: reuse 0.50625, fresh 0.696875, wrong 0.015625,
  random 0.00625, supplied 0.025, retrieval 0.0125,
  memorization 0.0375. False acceptance 0 in all synthesis arms.
- llm_assisted NOT RUN (no-spending; never simulated).

Per-seed structure (the informative part):
- Representable in reuse library 5/8 (all pairs without
  maxmin_square, which phase A never discovered): reuse solved
  4/5 of those; seed 20262808 (abs+quartic, representable) beam
  missed. Unrepresentable 3/8: reuse 0/3, as expected.
- Fresh solved 2/3 maxmin compositions reuse could not represent,
  and missed 2 representable compositions reuse solved
  (20262801, 20262807, both cubic+abs).
- Cost: reuse 481,732-625,522 evaluations/seed vs fresh
  12,154,966-16,096,601 (about 26x fewer). But phase-A acquisition
  cost 109,072,740 evaluations total, amortized 13,634,093 per
  phase-B seed: including acquisition, reuse is NOT cheaper at
  this scale (8 compositions). Break-even needs roughly
  109M / (16.1M - 0.62M) ≈ 7 further composition tasks beyond
  these 8 at similar rates — arithmetic from measured numbers,
  not a measured result.

## Label and interpretation

NOT VERIFIED as scoped: gate failed (empty-arm clause) and the
falsifiable prediction failed (4/8, margin 0). Preserved as a
negative result. What the numbers do show descriptively, without
upgrading any claim: extracted self-discovered terms are causally
load-bearing where present (wrong/random libraries 0/8, reuse
4/5 representable), and reuse solves a different subset than
from-scratch search at ~1/26 the per-task evaluations; the binding
constraint was phase-A discovery coverage (maxmin_square 0/2),
not the reuse mechanism. General compositional learning and
general native learning remain NOT VERIFIED.

External contribution: experiment design/code by Pax/Muse
(scaffolding); no external model in any arm. Native contribution:
phase-A induced programs and extracted terms only.

## Next highest-value experiment (recommendation, not run)

Coverage-first compositional reuse v2: preregister phase A with
enough seeds per family that every family is discovered at least
once with high probability (or a registered continue-until-covered
acquisition rule with counted cost), fix the empty-arm gate clause
to a rate bound justified before data (e.g. empty mean acc <=
0.05), more composition seeds (>= 16), and a hybrid arm
(reuse library + full library fallback) to test whether reuse +
discovery-on-miss dominates either alone. Mainline cycle adopts or
sequences; no competing continuation created here.
