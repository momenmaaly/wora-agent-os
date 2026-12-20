# Signature-margin repair — evidence

Pre-registration: `docs/SIGNATURE_MARGIN_PREREG.md` sha256
62b77c8019f2379fccce88d19079b40613b75c7ffae6dc1d5b6b5b422b367534
(15,119 bytes), frozen before code/data, landed alone as
ed8ed28 on PR #69 branch `research/sealed-substrate-kernel`
(head verified 82dc4cc before freezing; CI then 22 success /
5 in progress / no failures, api running past typecheck). Raw
results: `experiments/substrate/results_signature_margin.json`.
Runner executed in the authoring mirror under
`node --experimental-strip-types` (node v24.22.1) with import
rewrites only (`./substrate.js` -> `./substrate.ts` in the
persistence and learning modules; learner, generators, and
runner byte-identical to the staged files). Tests:
substrate-learning.test.ts 10/10 in the mirror (9 prior +
signature-margin, including an equivalent-modular case where
program margin is 0, program-margin acceptance fails on a
clean exact fit, and signature margin >= 1 accepts).
Typecheck clean under the repo tsconfig settings (strict +
noUncheckedIndexedAccess) for the substrate os files before
pushing implementation. Full repo suite not run in the mirror;
PR CI is the regression check of record. At evidence writing,
CI on head ed8ed28: 20 checks completed success, 7 in
progress (api 22/24 x2, os), no failures.

## Gate first

Gates 28/28 passed (8 OOG + 4 in-grammar + 8 noisy + 8
continual): exactKeyHits/overlap 0 everywhere; shuffled
exact-rule abstention on every seed; shuffled force-fit
accuracy <= 0.25 everywhere (subset means: OOG 0.0094,
in-grammar 0.05, noisy 0.0313; continual shuffled-B max 0.25);
empty accuracy <= 0.25 on gated subsets; retention
report/predictions identical after durable save and
fresh-process reload on every seed; shuffled-B left A
identical in every continual sequence. The shuffled gate bound
was re-registered as-is and not loosened.

## Acceptance outcome: PARTIALLY VERIFIED as scoped

All frozen checks pass: gates 28/28; signature-graded ==
exhaustive core fields 64/64 compared searches;
program-margin graded == exhaustive 64/64 and bucketed ==
exhaustive 64/64 rechecks; signatureMargin >= program margin
and signature acceptance a superset of program-margin
acceptance 64/64; margin/evaluations accounting valid 64/64
(evaluations = exhaustive + signatureProbeEvaluations;
signature probe evaluations total 3,018,312 over 64 searches,
46,099-50,602 per search, mean 47,161.125; auxiliary bytes
368,264 per search); OOG signature-graded false-acceptance
1/8 (bound <= 1/8, met exactly, no headroom); shuffled
signature-graded acceptance 0/28; clean in-grammar
signature-graded acceptance 4/4 with exact-rule
false-abstention 0/4; noisy signature-graded acceptance 8/8
(bound >= 7/8) with accepted-seed held-out MAE 0 below
retrieval 634.7687, empty 649.2156, baseline 643.5531
aggregate means. Label therefore PARTIALLY VERIFIED, scoped
strictly to a graded near-fit report whose margin is computed
over distinct probe-grid prediction signatures instead of
distinct programs, with the frozen tolerance rule
(meanAbsError <= 0.5, signatureMargin >= 1) controlling false
acceptance on these out-of-grammar families and retaining
acceptance under this integer-noise model at this grammar
size (45,969 candidates, 36 examples), shadow only. The
previous graded cycle remains NOT VERIFIED as scoped; no
native-learning label is upgraded; general native learning
remains NOT VERIFIED.

## What the numbers show

Where the repair actually bit: clean in-grammar seed
20261912 (modular truth [3,4,1,7,-3], selected equivalent
[3,-3,1,7,-3]) had program margin 0 and program-margin
acceptance false on a clean exact fit, while signature margin
was 36 and signature acceptance true — clean acceptance
3/4 program-margin vs 4/4 signature. Continual seed 20261935
task B (modular) likewise: program margin 0, signature margin
35, continual B acceptance 7/8 program-margin vs 8/8
signature; continual A 8/8 both; forgetting 0 on 8/8,
retention identical, a_after/b_after accuracy 1.0 throughout.
On the noisy subset the repair was not needed this seed set:
program-margin acceptance was also 8/8 (the two modular noisy
truths had no in-grammar equivalent tie at the best error),
exact-rule acceptance 0/8 as constructed, signature
acceptance 8/8, best program functionally the truth on 8/8
(held-out MAE 0, exact accuracy 1.0), train meanAbsError
0.1667-0.4722. So this cycle demonstrates the mechanism where
equivalent-program ties occur (clean, continual, unit test)
and retains noisy acceptance, but does not by itself show the
repair rescuing a noisy rejection; that was last cycle's
failure mode, on different seeds.

Misspecification (OOG, 8 seeds): exact-rule false-acceptance
0/8; signature-graded and program-margin false-acceptance
both 1/8 — the same seed, so the signature redefinition
added no false acceptance here. Seed 20261907 (step_select
truth [2,1,-2,4]) is a genuinely close near-fit: selected
gated [2,1,-2,4], train meanAbsError 0.1944, both margins 32,
held-out accuracy 0.725, held-out MAE 1.725. The tolerance
rule itself accepts this out-of-grammar program; the bound
was met with zero headroom and one more such seed would have
failed it. Other OOG train meanAbsError: cubic_cross 36.2778
and 37.8333, abs_diff 5.5278 and 1.6111, step_select 2.8333,
mod5_linear 3.9167 and 4 — all rejected on tolerance.
Shuffled train meanAbsError minimum across subsets was 1.5
(in-grammar 20261912), shuffled signature acceptance 0/28.
Calibration: train meanAbsError still does not track held-out
force-fit MAE under misspecification (cubic_cross train
36.2778/37.8333 vs held-out 13746.75/10349.475; the accepted
step_select train 0.1944 vs held-out 1.725). A graded report's
train error is not a held-out error estimate outside the
grammar. Controls (mean exact accuracy): noisy signature
1.0, retrieval 0.0281, empty 0.0125, baseline 0.0281,
shuffled 0 (all abstentions); OOG signature 0.0906 (one
accepted seed at 0.725, seven abstentions), retrieval
0.0156, empty 0.0063, baseline 0.0219. `llm_assisted` NOT RUN
(no-spending boundary, not simulated); no external answer
entered any native arm. Learned vs stored: the
signature-graded report (program + errors + both margins) is
what was stored and reloaded identically; storage/retrieval
labels are unchanged infrastructure, reported separately
from this cognitive-arm result. Wall time in the mirror over
64 compared searches: signature 3056.457 ms vs program-margin
2800.802, exhaustive 2987.379, bucketed 1520.113 — the probe
pass is a small counted extra cost at this grammar size, no
efficiency claim.

## Limitations and falsifiers, as they fell

- False-acceptance control has no headroom at this sample
  size: 1/8 against a <= 1/8 bound, from a step_select truth
  close to a gated program. The rate estimate is one seed
  wide; nothing here bounds false acceptance on nearer
  out-of-grammar families.
- Signature equivalence is probe-grid equivalence (64
  points), not proven functional identity; off-grid
  differences are invisible and can only inflate the margin.
  No seed here isolated that risk.
- The repair is monotone by construction (superset
  acceptance, verified 64/64), so harm would appear only as
  extra acceptance outside the tested subsets.
- Noise model, tolerance, grammar, and OOG families are
  designer-chosen; held-out scoring against clean truth does
  not transfer to unseparated deployment noise. Small
  samples: 8 OOG and 8 noisy seeds.
- Falsifiers that fired: none. Falsifiers that came within
  one seed: OOG false-acceptance bound.

## Smallest next change for a scientifically meaningful next test

The binding unknown is now the false-acceptance rate, not
acceptance retention: pre-register a scaled fresh-seed
replication of the same frozen rule with a larger OOG sample
(and matched noisy/in-grammar/shuffled counts) so the
false-acceptance rate is estimated at finer resolution than
one seed in eight, keeping the shuffled gate and tolerance
unchanged; a nearer-boundary OOG variant (step_select-style
truths closer to gated) is the alternative if sample size
alone cannot separate the rule from chance acceptance.
Instinct package updated with this cycle as item11;
independent review still required, no verdict claimed, no
merge requested.
