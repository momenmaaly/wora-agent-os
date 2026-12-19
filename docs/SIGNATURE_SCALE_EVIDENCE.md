# Signature-margin false-acceptance, scaled replication — evidence

Pre-registration: `docs/SIGNATURE_SCALE_PREREG.md` sha256
99ded0c45ae4a8c3d4c33a1a89e43ee4c551e0fd34b111b1e2dd4dea610fbbb6
(14,989 bytes), frozen before code/data, landed alone as
947ef56 on PR #69 branch `research/sealed-substrate-kernel`
(head verified e24b882 before freezing; CI then no failures,
api (22)/(24) and os (4)/(5) in progress). Raw results:
`experiments/substrate/results_signature_scale.json`. Runner
executed in the authoring mirror under
`node --experimental-strip-types` (node v24.22.1) with import
rewrites only (`./substrate.js` -> `./substrate.ts` etc. in
the mirror copies; learner, generators, and runner otherwise
byte-identical to the staged files). No mechanism code
changed this cycle. Tests: substrate-learning.test.ts 10/10
in the mirror. Typecheck clean under the repo tsconfig
settings (strict + noUncheckedIndexedAccess) for the
substrate os files before pushing results. Full repo suite
not run in the mirror; PR CI is the regression check of
record. At evidence writing, CI check runs on the branch:
16 completed success, 11 in progress, no failures.

## Gate first

Gates 64/64 passed (32 OOG + 8 in-grammar + 16 noisy + 8
continual): exactKeyHits/overlap 0 everywhere; shuffled
exact-rule abstention on every seed; shuffled force-fit
accuracy <= 0.25 everywhere (subset means: OOG 0.0125,
in-grammar 0.0281, noisy 0.0188, continual shuffled-B
0.0281; maxima 0.05 / 0.125 / 0.1 / 0.125); empty accuracy
<= 0.25 on gated subsets; retention report/predictions
identical after durable save and fresh-process reload on
every seed; shuffled-B left A identical in every continual
sequence. The shuffled gate bound was re-registered as-is
and not loosened, at 64 gate units instead of 28.

## Acceptance outcome: PARTIALLY VERIFIED as scoped (scaled sample)

All frozen checks passed. Exactness: signature-graded ==
exhaustive core fields 136/136 compared searches;
program-margin graded == exhaustive 136/136; bucketed
guided == exhaustive 136/136; signatureMargin >= program
margin and signature acceptance a superset of program-margin
acceptance 136/136; margin fields and evaluation accounting
136/136. Signature probe evaluations total 6,412,386
(46,096-51,333 per search) on top of exhaustive evaluations
(aggregate signature 231,478,402 vs exhaustive 225,066,016
counted evaluations; auxiliary 368,264 B/search). No
efficiency claim; mirror wall totals signature 6,092.2 ms
vs exhaustive 6,011.2 ms over the 136 searches.

False acceptance, the quantity this cycle exists to
estimate: OOG signature-graded false-acceptance 4/32 =
0.125, exactly at the frozen <= 4/32 bound (rate <= 1/8),
Wilson 95% interval [0.0497, 0.2807]. The pooled rate hides
complete family concentration: step_select 4/8,
cubic_cross 0/8, abs_diff 0/8, mod5_linear 0/8. Every
false-accepted seed is a step_select truth fitted by a gated
program carrying the truth's own parameters
((x>=z ? a*x : b*z) + c*min(x,z) + d approximated by
max(a*x, b*z) + c*min(x,z) + d): seed 20262007 params
[2,1,1,0], train meanAbsError 0.3333, both margins 26,
held-out accuracy 0.825, MAE 0.925; seed 20262011 [2,3,-1,2],
0.25, margins 30, accuracy 0.95, MAE 0.1; seed 20262019
[2,3,2,-2], train meanAbsError 0 (exact fit on the 36
acquisition examples, also the cycle's only exact-rule false
acceptance, 1/32), margins 36, accuracy 0.9, MAE 0.375;
seed 20262031 [3,2,-2,-1], 0.25, margins 30, accuracy 0.9,
MAE 0.5. The program-margin rule accepts exactly the same
4/32: signature margin neither caused nor prevented any of
these; they are near-identities between an out-of-grammar
family and a grammar family, not margin artifacts. The
other four step_select seeds were rejected with train
meanAbsError 1.8056-4.3056; the minimum train meanAbsError
among non-step_select OOG seeds was 1.5278, well above the
0.5 tolerance. Shuffled signature acceptance 0/64. Clean
in-grammar signature acceptance 8/8 (program-margin also
8/8 this sample), exact-rule false-abstention 0/8.

Noisy: signature acceptance 16/16 (bound >= 14/16),
program-margin 15/16 (the one rejection, seed 20262074
modular, is again a margin-0 equivalent parameterization:
program margin 0, signature margin 26), exact rule 0/16.
Accepted held-out aggregate MAE 0, exact accuracy 1.0, vs
retrieval-only MAE 1277.1859, empty 1299.775, baseline
1290.8844 over the 16 accepted seeds (mean exact accuracies
retrieval 0.0422, empty 0.0078, baseline 0.0187; MAE scale
dominated by composition extrapolation, as declared).
Train meanAbsError 0.1667-0.3889 with held-out MAE 0 on all
16: under this noise model the accepted program is
functionally the truth every time.

Continual (reported, label unchanged): signature acceptance
A 7/8, B 8/8 (program-margin A 7/8, B 7/8); forgetting 0 on
all 8 sequences; A-after identical; retention identical.
The one A rejection (seed 20262083, modular) is genuine
non-identifiability, not an equivalent parameterization:
two exact fits with two distinct signatures, both margins
0, status ambiguous_exact_fits — the report correctly
abstains. Pooled retrieval A-after exact 0-5/40; single-slot
ablation forgetting 0.975-1.0 on 7/8 sequences (-0.025 on
the ambiguous-A sequence, where the signature report itself
abstained).

Calibration: train meanAbsError does not track held-out MAE
under misspecification (cubic_cross force-fit held-out MAE
17,108-89,961 at train 36.9-48.3; the four false accepts sit
at train 0-0.3333 with held-out MAE 0.1-0.925). What the
tolerance separates in this sample is family-level: no
non-step_select OOG seed came within 3x of the 0.5
tolerance, while half of step_select draws are within it.

Controls: native signature-graded is the arm of record;
retrieval-only, shuffled, empty, and matched non-learning
baseline as above on every subset; `llm_assisted` NOT RUN
(no external-model provider run inside WORA: no-spending
authorization, authoring-assistant answers would not be a
WORA arm; never simulated, reason in raw results). External
contribution to every native number: none.

## Labels

PARTIALLY VERIFIED, scoped strictly to a graded near-fit
report whose margin is over distinct probe-grid prediction
signatures instead of distinct programs, with the frozen
tolerance rule (meanAbsError <= 0.5, signatureMargin >= 1)
controlling false acceptance at rate <= 1/8 on 32 fresh
seeds from these out-of-grammar families and retaining
acceptance at rate >= 7/8 on 16 fresh seeds under this
integer-noise model at this grammar size (45,969 candidates,
36 examples), shadow only. This widens the scoped sample
behind the previous cycle's label; it does not upgrade
native learning. The pooled 4/32 sits exactly on the bound
and its Wilson interval reaches 0.2807: the honest reading
is that the rule's false-acceptance risk on these families
is concentrated in step_select-like near-identities with
gated programs (4/8 there, 0/24 elsewhere), and a pooled
rate at the bound is not a safety margin. Storage,
retrieval, acquisition labels unchanged; prior graded cycle
stays NOT VERIFIED as scoped; general native learning NOT
VERIFIED. Instinct package item12 added; independent review
still required, no verdict claimed.

## Limitations and next step

Same rule, families, grammar, noise model, and acquisition
distribution as before; other misspecifications, noise
regimes, and grammar sizes untested. Signature equivalence
is probe-grid equivalence. The binding unknown is now
family-conditional: whether a registered discriminator can
separate step_select truths from gated near-fits (e.g.
targeted probe examples where max(a*x,b*z) and the
step-select form diverge, i.e. acquisition design rather
than threshold movement), or whether the grammar should
admit the step-select form explicitly and re-register what
counts as out-of-grammar. Threshold tightening is not
supported by this evidence: false accepts at train
meanAbsError 0-0.3333 overlap the noisy true-accept range
0.1667-0.3889, so no tolerance in (0, 0.5] separates them
without also rejecting noisy truths. Next step chosen from
this evidence under the continuous-cycle protocol (see
cycle-state): a pre-registered active-discrimination test —
after a signature-accepted near-fit, spend a small counted
probe budget on inputs where the accepted program and its
best signature-distinct rivals maximally disagree, and
require consistency before acceptance — with fresh seeds,
the same false-acceptance bounds, and shuffled gate as-is.
