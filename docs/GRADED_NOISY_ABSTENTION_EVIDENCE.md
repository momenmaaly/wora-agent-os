# Graded near-fit + noisy abstention — evidence

Pre-registration: `docs/GRADED_NOISY_ABSTENTION_PREREG.md` sha256
fc2e7c990548c179cacee221d697585b535d48446557e5ddfdd73c1dbdac97b0
(11,707 bytes), frozen before code/data, landed alone as 991d4b5
on PR #69 branch `research/sealed-substrate-kernel`. Raw results:
`experiments/substrate/results_graded_noisy.json`. Runner executed
in the authoring mirror under `node --experimental-strip-types`
(node v24.22.1) with import rewrites only (`./substrate.js` ->
`./substrate.ts` in the persistence and learning modules; learner,
generators, and runner byte-identical to the staged files).
Tests: substrate-learning.test.ts 9/9 in the mirror (8 prior +
graded-report). Typecheck clean under the repo tsconfig settings
(strict + noUncheckedIndexedAccess) for the substrate os files
before pushing implementation. Full repo suite not run in the
mirror; PR CI is the regression check of record. At evidence
writing, CI on head 991d4b5 was in progress with no failures
(api 22/24 running past the typecheck step that was red before
49656b0; client/docker/os checks succeeding or queued).

## Gate first

Gates 28/28 passed (8 OOG + 4 in-grammar + 8 noisy + 8
continual): exactKeyHits/overlap 0 everywhere; shuffled exact-rule
abstention on every seed; shuffled force-fit accuracy <= 0.25
everywhere (subset means: OOG 0.0094, in-grammar 0.0375, noisy
0.0375); empty accuracy <= 0.25 on gated subsets; retention
report/predictions identical after durable save and fresh-process
reload on every seed; shuffled-B left A identical in every
continual sequence. The shuffled gate bound was re-registered
as-is and not loosened.

## Acceptance outcome: NOT VERIFIED as scoped

Checks: gates 28/28 pass; graded == exhaustive 64/64 compared
searches (program/status/abstain/totalAbsError/exactFitCount/
distinctExactSignatures/evaluations); bucketed == exhaustive
64/64 recheck; margin fields valid 64/64; OOG graded
false-acceptance 0/8 (bound <= 1/8); shuffled graded acceptance
0/28; clean in-grammar graded acceptance 4/4, exact-rule
false-abstention 0/4. Failing checks: noisy graded acceptance
6/8, below the frozen >= 7/8; the noisy-MAE-below-controls check
is recorded false because its frozen form requires >= 7 accepted
seeds (on the 6 accepted seeds graded held-out MAE is 0, below
retrieval 583.5083, empty 603.0458, baseline 594.4875 aggregate
means — reported, not counted as a pass). Label therefore
NOT VERIFIED as scoped; the negative is preserved and the
threshold was not moved after the fact.

## What the numbers show

Misspecification (OOG, 8 seeds): exact-rule false-acceptance 0/8
and graded false-acceptance 0/8. Best-program train meanAbsError
by family: cubic_cross 26 and 32.3056; abs_diff 1.8056 and
1.9167; step_select 4.1667 and 2.0278; mod5_linear 2.5 and
2.6667 — all far above the 0.5 tolerance, so the rule's
separation on these families is wide, not marginal. Force-fit
held-out accuracy (descriptive) ranged 0.025-0.5; graded
predictions were all abstentions (accuracy 0 by abstention,
vs retrieval mean accuracy 0.0156, empty 0.0156, baseline
0.0125). Calibration: train meanAbsError does not track held-out
force-fit MAE under misspecification (e.g. train 26 vs held-out
30265.575 and train 32.3056 vs 51985.775 on cubic_cross, driven
by composition extrapolation; abs_diff train ~1.9 vs held-out
7.625/3.85). A graded report's train error is not a held-out
error estimate outside the grammar.

Noise (8 seeds, delta +-1 at 30% total rate, held-out clean):
exact-rule acceptance 0/8, as constructed — the exact rule is
fully brittle to this noise. Graded acceptance 6/8. On every
seed the best program was functionally the truth (held-out
force-fit MAE 0, exact accuracy 1.0 when predictions are issued;
train meanAbsError 0.2222-0.3889, all under tolerance). The two
rejections (20261722 modular, 20261726 modular) were margin
failures, not error failures: margin 0 because a distinct
program tied the best totalAbsError (14 and 8). Root cause is
the declared limitation made concrete: modular parameterizations
shifted by the modulus are functionally identical (e.g. seed
20261726 best params [3, 3, -3, 7, -3] vs truth [3, -4, -3, 7,
-3], b differing by exactly m=7), so a margin over distinct
programs zeroes on equivalent programs. The same defect rejected
one clean continual task (20261733 A, modular, margin 0,
gradedAccept false while exact status was exact; a_after
predictions null, accuracy 0, forgetting recorded 0 because
a_before was also null). Controls on noisy seeds (mean exact
accuracy): graded 0.75 (6 accepted at 1.0, 2 abstentions),
retrieval 0.0375, empty 0.0094, baseline 0.0344, shuffled
force-fit 0.0375. `llm_assisted` NOT RUN (no-spending boundary,
not simulated); no external answer entered any native arm.

Continual (8 clean sequences): forgetting 0 on 8/8 as recorded,
retention identical, shuffled-B graded acceptance 0/8; the one
margin rejection above is the only graded-acceptance loss.
Learned vs stored: the graded report (program + error + margin)
is what was stored and reloaded identically; storage/retrieval
labels are unchanged infrastructure, and no cognitive label is
upgraded by this cycle. General native learning remains
NOT VERIFIED.

## Limitations and falsifiers, as they fell

- The margin definition, not the tolerance threshold, is the
  failing component: meanAbsError separated OOG (>= 1.8056) from
  noisy in-grammar (<= 0.3889) and shuffled (minimum shuffled
  train meanAbsError 1.5556) with a wide gap on these seeds,
  while margin >= 1 rejected functionally correct programs.
  This is a post-hoc reading of frozen-rule output, not a new
  rule; any signature-based margin must be pre-registered and
  tested on fresh seeds before it can carry a label.
- Small samples (8 OOG, 8 noisy): one seed is 12.5 points.
  Noise model, threshold, grammar, and OOG families are
  designer-chosen; held-out scoring against clean truth does
  not transfer to unseparated deployment noise.
- Graded search is exhaustive-cost (evaluations equal
  exhaustive, ~1.65M per search at 36 examples); no efficiency
  claim. Retrieval/empty/baseline MAE figures are dominated by
  composition extrapolation magnitude and are weak controls on
  the MAE scale; exact-accuracy controls are the meaningful
  comparison.
- Falsifiers that fired: noisy graded acceptance < 7/8.
  Falsifiers that did not: gate failure, graded/exhaustive
  mismatch, OOG false-acceptance > 1/8, shuffled graded
  acceptance, retention divergence.

## Smallest next change for a scientifically meaningful next test

Pre-register a signature-margin repair: margin computed over
distinct prediction signatures (probe grid) instead of distinct
programs, same tolerance threshold, fresh seeds across OOG /
in-grammar / noisy / continual, shuffled gate re-registered
as-is. Acceptance must again require OOG false-acceptance
<= 1/8 and shuffled 0, so the repair cannot buy noisy acceptance
by weakening misspecification control. Instinct package updated
with this cycle as item10; independent review still required, no
verdict claimed, no merge requested.
