# Signature-margin repair for graded abstention — pre-registration

Frozen before any signature-margin code or experiment data for
this cycle. Previous cycle landed on PR #69 branch
`research/sealed-substrate-kernel` before this freezing: graded
near-fit + noisy abstention (prereg 991d4b5, sha256 fc2e7c99;
implementation/results/evidence 82dc4cc; gates 28/28, graded ==
exhaustive 64/64, OOG graded false-acceptance 0/8, shuffled
graded acceptance 0/28, clean in-grammar graded acceptance 4/4,
but noisy graded acceptance 6/8 below the frozen >= 7/8, so
NOT VERIFIED as scoped; PR comments 7866243741, 7866250246,
7867271163; Instinct package item10). Branch head verified
82dc4cc before writing this file; CI on that head at freezing:
22 checks completed success, 5 in progress (api 22/24 x2, os 4),
no failures — api was running past the typecheck step repaired
in 49656b0. If api turns red, it is diagnosed before stacking
implementation on it. Landing order for this cycle: this
preregistration alone first (one push attempt; a timed-out
write approval is recorded as a blocker, work proceeds locally,
and landing stays the first step of the next continuation —
no further unpushed cycle is stacked silently), then
implementation/results/evidence, then a PR #69 comment with
gate-first exact numbers and labels, no upgrade beyond the
evidence.

Governing boundaries unchanged: persistent storage, retrieval,
acquisition, and native learning are four distinct capabilities
evaluated separately; infrastructure and cognitive progress
reported separately; native learning distinguished from
memorization, retrieval, and external-model inference;
shadow/lab only, nothing in the runtime calls the new report;
no merge of PR #69, no production/config change, no spending,
no external publication. Integrity-remediation branches are
untouched; dependencies noted only.

## Why this cycle

The graded cycle's failing component was the margin definition,
not the tolerance threshold. Both noisy rejections (seeds
20261722, 20261726, both modular) were margin-0 ties from
functionally equivalent modular parameterizations (parameters
shifted by the modulus), while the best program was
functionally the truth on 8/8 noisy seeds (held-out force-fit
MAE 0) with train meanAbsError 0.2222-0.3889 against an OOG
minimum of 1.8056 and exact-rule noisy acceptance 0/8. One
clean continual task was likewise margin-rejected. The graded
preregistration declared this limitation in advance ("margin is
over distinct programs, not distinct prediction signatures")
and its evidence named the smallest next change: re-register
the margin over distinct prediction signatures and test on
fresh seeds, with misspecification and shuffled control
re-required so the repair cannot buy noisy acceptance by
weakening false-acceptance control. That is this cycle. The
previous cycle's NOT VERIFIED label is not revised by anything
here, whatever the outcome.

## Mechanism (fixed in advance)

`induceProgramSignatureGraded(examples)` appended to
`api-server/src/os/substrate-learning.ts`; existing functions
unchanged in behaviour, including `induceProgramGraded` with
its program margin, which the runner keeps as the comparison
arm. Exhaustive union-grammar search identical in candidate
set (45,969), enumeration order, selection rule (minimum
totalAbsError, then minimum complexity, then family order,
then lexicographic), exact-fit counting, exact probe
signatures, status, and abstention to `induceProgram`: every
candidate is scored on every example, no early exit. Pass 1
additionally records each candidate's totalAbsError in
enumeration order (Float64Array, auxiliary bytes reported) and
tracks the program-margin runner-up exactly as
`induceProgramGraded` does, so both margins are reported from
the same search. Pass 2 computes the selected best program's
prediction signature on the existing probe grid
([-20,-13,-7,-1,0,3,9,20]^2, 64 points, px outer / pz inner,
the same grid as the exact-fit signature count), then compares
every candidate's signature against it point by point in the
same order, stopping at the first differing point (a candidate
is signature-distinct iff some probe point differs; the best
program itself and functionally-on-the-grid equivalents match
on all 64). It tracks:

- `secondBestSignatureTotalAbsError`: the lowest recorded
  totalAbsError among signature-distinct candidates;
- `signatureMargin = secondBestSignatureTotalAbsError
  - totalAbsError` (>= 0; and >= the program margin, since
  signature-distinct candidates are a subset of distinct
  programs — a theorem the runner checks on every search);
- `signatureGradedAccept`: the frozen tolerance rule with only
  the margin redefined,
  `meanAbsError <= 0.5 AND signatureMargin >= 1`
  (same tolerance 0.5 and same margin minimum 1 as the graded
  cycle; neither threshold moves);
- `signatureProbeEvaluations`: actual pass-2 probe evaluations
  performed (64 for the best signature plus, per candidate,
  points compared until first difference or 64), counted, not
  estimated; total `evaluations` = exhaustive evaluations
  (candidate-example + exact-fit probes, as `induceProgram`)
  + `signatureProbeEvaluations`. No evaluation saving is
  claimed; the signature pass is extra counted cost, reported
  per search and in aggregate. Auxiliary storage (the recorded
  error array and the 64-point best signature) is reported in
  bytes; candidate records materialized are counted.

The exact `status`/`abstain` fields are unchanged: `exact` only
for a unique-signature zero-error fit. A signature-accepted
report with `status = no_exact_fit` is a near-fit report, never
an exact claim; its predictions are scored separately from
exact-rule and program-margin predictions. Signature
equivalence is equivalence on the 64-point probe grid, not
proven functional identity everywhere — disclosed as a
limitation; two programs differing only off-grid count as the
same signature, which can only raise the signature margin
relative to a full-function margin, and the OOG/shuffled
acceptance bounds below are the control on that risk.

## Data, seeds, noise model (fresh seeds)

Same generators, unchanged: clean subsets from
`experiments/substrate/q1_repair_guided_generator.mjs`
(including non-collapse exclusions abs_diff b != c,
step_select a != b), noisy subset from
`experiments/substrate/graded_noisy_generator.mjs` (delta in
{-1,0,+1} with probabilities {0.15,0.70,0.15} on acquisition
outcomes only, held-out clean, families cycling
bilinear/modular/gated/quadratic twice). Fresh seeds, none
used in any previous cycle: out-of-grammar 20261901-20261908,
in-grammar 20261911-20261914, noisy 20261921-20261928,
continual 20261931-20261938 (task shape unchanged: 36
acquisition examples in [-6,6]^2, 40 held-out = 16
extrapolation + 12 composition + 12 aggregation). Shuffled
evidence is the permuted-outcome acquisition set from the same
generator. The learner receives examples only; truths and
noise draws exist only in the generators and runner scoring.

Compared searches (64): native + shuffled for OOG (16),
in-grammar (8), and noisy (16); continual A native, B native,
shuffled-B (24). Each compared search runs exhaustive
`induceProgram`, bucketed guided (exactness recheck),
program-margin `induceProgramGraded` (comparison arm), and
`induceProgramSignatureGraded` (arm of record) on identical
examples.

Six controls, as before, on every subset: native
(signature-graded report is the arm of record; exact-rule and
program-margin predictions reported alongside), retrieval-only
(nearest neighbour, never abstains), shuffled evidence
(permuted y, same signature-graded search), empty substrate
(fixed prior program), `llm_assisted` NOT RUN (no
external-model provider is run inside WORA in this increment:
no-spending authorization; answers from the authoring
assistant would not be a WORA arm; never simulated, reason
recorded in raw results), matched non-learning baseline
(rounded mean). Continual subset additionally: pooled
retrieval and single-slot ablation (descriptive). Retention:
signature-graded report (program, totalAbsError, meanAbsError,
program margin, signature margin, signatureGradedAccept,
status) stored in the substrate with provenance, durable save,
fresh child process reload; reloaded report fields and
signature-accepted predictions compared identical to native.
Force-fit scoring of abstained programs remains descriptive.

## Gate (reported before arm results; bound unchanged)

Per single-task seed (OOG, in-grammar, noisy): exactKeyHits 0
and overlap 0; shuffled abstains under the exact rule; shuffled
force-fit accuracy <= 0.25 (re-registered as-is, not loosened);
empty accuracy <= 0.25 gated in-grammar and noisy only
(descriptive out-of-grammar); retention report/predictions
identical. Per continual sequence: exactKeyHits/overlap 0 both
tasks; shuffled-B exact-abstains; shuffled-B force-fit accuracy
<= 0.25; empty accuracy <= 0.25 both tasks; retention
identical; shuffled-B sequence leaves A identical. Any gate
failure blocks the scoped label below, however the acceptance
figures come out, and is reported as the failing figure.
Seeds, bounds, noise model, tolerance, and margin minimum are
not changed after the fact.

## Acceptance (all required for the scoped label)

1. All gates pass (28/28: 8 OOG + 4 in-grammar + 8 noisy + 8
   continual).
2. Exactness of the repair: signature-graded best program,
   status, abstain, totalAbsError, exactFitCount, and
   distinctExactSignatures equal exhaustive `induceProgram`
   on 64/64 compared searches; bucketed guided and
   program-margin graded also equal exhaustive on core fields
   64/64 (rechecks); signatureMargin >= program margin and
   signatureGradedAccept a superset of gradedAccept on 64/64;
   signatureMargin >= 0 and
   secondBestSignatureTotalAbsError >= totalAbsError on 64/64;
   meanAbsError == totalAbsError / 36 exactly as reported;
   evaluations == exhaustive evaluations +
   signatureProbeEvaluations on 64/64, with
   signatureProbeEvaluations reported per search.
3. Controlled false acceptance under misspecification:
   signature-graded false-acceptance on OOG native <= 1/8;
   signature-graded acceptance on shuffled evidence 0/28
   (8 OOG + 4 in-grammar + 8 noisy + 8 continual shuffled-B);
   clean in-grammar signature-graded acceptance 4/4 with
   exact-rule false-abstention 0/4.
4. Noisy retention of acceptance: signature-graded acceptance
   on noisy in-grammar >= 7/8, while exact-rule and
   program-margin acceptance on the same seeds are reported
   alongside (no threshold on either). Noisy
   signature-accepted held-out aggregate MAE strictly below
   retrieval-only, empty, and non-learning-baseline aggregate
   MAE over the accepted seeds (this check requires >= 7
   accepted seeds, as frozen last cycle); noisy
   signature-graded exact held-out accuracy reported per seed
   and in aggregate.
5. Calibration reported, no threshold: per OOG and noisy seed,
   train meanAbsError vs held-out MAE of the signature-graded
   program; aggregate figures in evidence. A report whose
   train error does not track held-out error is named as such.
6. Continual figures reported: signature-graded acceptance
   counts for A/B, forgetting, A-after identity, retention
   identity; continual label remains exactly as previously
   scoped. This cycle can at most add a scoped
   signature-margin graded-report label; it cannot upgrade any
   native-learning claim, and the previous graded cycle stays
   NOT VERIFIED as scoped. General native learning remains
   NOT VERIFIED regardless of outcome.

If all pass: label PARTIALLY VERIFIED, scoped strictly to a
graded near-fit report whose margin is computed over distinct
probe-grid prediction signatures instead of distinct programs,
with the frozen tolerance rule (meanAbsError <= 0.5,
signatureMargin >= 1) controlling false acceptance on these
out-of-grammar families and retaining acceptance under this
integer-noise model at this grammar size (45,969 candidates,
36 examples), shadow only. If any item fails: NOT VERIFIED as
scoped, failing figures named, negative preserved.

## Limitations and falsifiers (declared in advance)

- Signature equivalence is on a 64-point probe grid, not proven
  functional identity; off-grid differences are invisible to
  the margin, which can only inflate it. The OOG <= 1/8 and
  shuffled 0/28 bounds are the registered control; a wider or
  randomized probe grid is a different, untested rule.
- The repair is monotone: signature acceptance is a superset of
  program-margin acceptance by construction, so this cycle
  cannot detect harm that only appears as extra acceptance
  outside the tested subsets.
- Tolerance 0.5, margin minimum 1, noise model (+-1 at 30%
  total rate), grammar, families, OOG families, acquisition
  distribution, and task cue/storage keys remain
  designer-chosen; held-out scoring against clean truth does
  not transfer to unseparated deployment noise. Other noise
  (larger, biased, heteroscedastic, adversarial) is untested.
- Signature search is exhaustive-cost plus a counted probe
  pass; no efficiency claim. Retrieval/empty/baseline MAE
  figures are dominated by composition extrapolation magnitude
  and are weak controls on the MAE scale; exact-accuracy
  controls are the meaningful comparison.
- Small samples: 8 OOG and 8 noisy seeds; one seed swings
  acceptance rates by 12.5 points. Rates are reported as
  counts.
- Falsifiers: any gate failure (in particular shuffled
  force-fit > 0.25, re-registered unchanged);
  signature-graded/exhaustive core mismatch anywhere;
  signatureMargin < program margin anywhere; OOG
  signature-graded false-acceptance > 1/8; any shuffled
  signature-graded acceptance; clean in-grammar acceptance
  < 4/4; noisy signature-graded acceptance < 7/8; noisy
  accepted MAE not below a control; retention divergence.

## Files

Implementation appends `induceProgramSignatureGraded` to
`api-server/src/os/substrate-learning.ts` and a
signature-margin test to
`api-server/src/os/substrate-learning.test.ts` (signature ==
exhaustive core fields on fixed in-grammar, out-of-grammar,
and noisy-style examples; an equivalent-parameterization case
where program margin is 0 and signature margin >= 1;
signatureMargin >= program margin; tolerance rule both
directions). Runner
`experiments/substrate/run_signature_margin.mjs`; raw results
`experiments/substrate/results_signature_margin.json`;
evidence `docs/SIGNATURE_MARGIN_EVIDENCE.md`. Generators are
reused unchanged. Typecheck under the repo tsconfig settings
(strict + noUncheckedIndexedAccess) and mirror tests are run
before pushing implementation. Instinct package updated with
this cycle as a new item (item11); independent review still
required, no verdict claimed. Next step chosen after results,
from the evidence, under the continuous-cycle protocol: a NEW
enabled continuation job is created and verified via status
before being reported scheduled, started immediately if the
environment allows without duplicating an active cycle, and
cycle-state is updated.
