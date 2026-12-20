# Signature-margin false-acceptance, scaled replication — pre-registration

Frozen before any scaled-replication code or experiment data for
this cycle. Previous cycle landed on PR #69 branch
`research/sealed-substrate-kernel` before this freezing:
signature-margin repair (prereg ed8ed28, sha256 62b77c80;
implementation/results/evidence e24b882; PR comment
7867442356; Instinct package item11). Its gates passed 28/28,
signature == exhaustive core fields 64/64, signatureMargin >=
program margin 64/64, OOG signature false-acceptance 1/8
(bound <= 1/8 met exactly; seed 20261907, step_select near-fit,
train meanAbsError 0.1944, both margins 32, held-out accuracy
0.725, MAE 1.725; the same seed is accepted under the
program-margin rule too), shuffled signature acceptance 0/28,
clean in-grammar signature acceptance 4/4 (program-margin
3/4), noisy signature acceptance 8/8 (program-margin also
8/8, exact rule 0/8), continual A/B signature acceptance
8/8 + 8/8, forgetting 0, retention identical. Label
PARTIALLY VERIFIED scoped strictly to the signature-margin
graded report at that sample size, shadow only; the prior
graded cycle stays NOT VERIFIED as scoped; general native
learning NOT VERIFIED. Branch head verified e24b882 before
writing this file; CI on that head at freezing: no failures,
completed checks success, api (22)/(24) and os (4)/(5) still
in progress. If api turns red, it is diagnosed before
stacking implementation on it. Landing order for this cycle:
this preregistration alone first (one push attempt; a
timed-out write approval is recorded as a blocker, work
proceeds locally, and landing stays the first step of the
next continuation — no further unpushed cycle is stacked
silently), then runner/results/evidence, then a PR #69
comment with gate-first exact numbers and labels, no upgrade
beyond the evidence.

Governing boundaries unchanged: persistent storage, retrieval,
acquisition, and native learning are four distinct
capabilities evaluated separately; infrastructure and
cognitive progress reported separately; native learning
distinguished from memorization, retrieval, and external-model
inference; shadow/lab only, nothing in the runtime calls the
report; no merge of PR #69, no production/config change, no
spending, no external publication. Integrity-remediation
branches are untouched; dependencies noted only.

## Why this cycle

The signature cycle's binding number is an estimate at the
coarsest possible resolution: OOG false-acceptance 1/8 sits
exactly on its bound, and one seed swings the rate by 12.5
points. That cannot distinguish a true rate near 1/8 from one
well below or above it. This cycle replicates the SAME
frozen rule on fresh seeds at four times the OOG sample
(32 OOG seeds; matched noisy 16, clean in-grammar 8,
continual 8) to estimate the false-acceptance rate at finer
resolution (one seed = 3.125 points on OOG). Nothing about
the rule, tolerance, margin minimum, probe grid, generators,
noise model, or task shape changes. A scaled pass at most
widens the scoped sample behind the existing label; it does
not upgrade native learning, does not revise any previous
label, and does not make the rule safe outside these
families.

## Mechanism (unchanged, fixed in advance)

No mechanism code changes. The arm of record is the existing
`induceProgramSignatureGraded(examples)` in
`api-server/src/os/substrate-learning.ts` exactly as landed
in e24b882: exhaustive union-grammar search (45,969
candidates, same enumeration order and selection rule),
signature margin over distinct prediction signatures on the
existing probe grid ([-20,-13,-7,-1,0,3,9,20]^2, 64 points,
px outer / pz inner), frozen acceptance rule
`meanAbsError <= 0.5 AND signatureMargin >= 1`, exact
`status`/`abstain` fields unchanged (a signature-accepted
report with `status = no_exact_fit` is a near-fit report,
never an exact claim). `induceProgram` (exhaustive),
`induceProgramGuidedBucketed`, and `induceProgramGraded`
(program-margin comparison arm) are run on identical
examples for every compared search, as last cycle. Probe
evaluations and auxiliary bytes are counted and reported per
search and in aggregate; no efficiency claim. Signature
equivalence remains equivalence on the 64-point probe grid,
not proven functional identity — same disclosed limitation;
the OOG and shuffled bounds below remain the control on that
risk.

## Data, seeds, noise model (fresh seeds, scaled counts)

Same generators, unchanged:
`experiments/substrate/q1_repair_guided_generator.mjs` (clean
subsets, including non-collapse exclusions abs_diff b != c,
step_select a != b) and
`experiments/substrate/graded_noisy_generator.mjs` (delta in
{-1,0,+1} with probabilities {0.15,0.70,0.15} on acquisition
outcomes only, held-out clean). Task shape unchanged: 36
acquisition examples in [-6,6]^2, 40 held-out = 16
extrapolation + 12 composition + 12 aggregation. The
generators select truth family from fixed index arrays
(OOG 8 entries cycling cubic_cross/abs_diff/step_select/
mod5_linear twice; in-grammar 4 entries; noisy 8 entries
cycling bilinear/modular/gated/quadratic twice; continual 8
pairs). For counts beyond those arrays the runner passes
`seedIndex mod arrayLength` (OOG i mod 8, in-grammar i mod 4,
noisy i mod 8, continual i), so family balance is exact:
OOG 8 seeds per family, in-grammar 2 per family, noisy 4 per
family. Generators themselves are not modified. Fresh seeds,
none used in any previous cycle (checked against staging:
no 202620xx seed appears in any prior runner, generator, or
results file): out-of-grammar 20262001-20262032 (32),
in-grammar 20262041-20262048 (8), noisy 20262061-20262076
(16), continual 20262081-20262088 (8). Shuffled evidence is
the permuted-outcome acquisition set from the same
generator. The learner receives examples only; truths and
noise draws exist only in the generators and runner scoring.

Compared searches (136): native + shuffled for OOG (64),
in-grammar (16), and noisy (32); continual A native, B
native, shuffled-B (24). Each compared search runs
exhaustive, bucketed guided, program-margin graded, and
signature-graded on identical examples.

Six controls, as before, on every subset: native
(signature-graded report is the arm of record; exact-rule
and program-margin predictions reported alongside),
retrieval-only (nearest neighbour, never abstains), shuffled
evidence (permuted y, same signature-graded search), empty
substrate (fixed prior program), `llm_assisted` NOT RUN (no
external-model provider is run inside WORA in this
increment: no-spending authorization; answers from the
authoring assistant would not be a WORA arm; never
simulated, reason recorded in raw results), matched
non-learning baseline (rounded mean). Continual subset
additionally: pooled retrieval and single-slot ablation
(descriptive). Retention: signature-graded report (program,
totalAbsError, meanAbsError, program margin, signature
margin, signatureGradedAccept, status) stored in the
substrate with provenance, durable save, fresh child process
reload; reloaded report fields and signature-accepted
predictions compared identical to native. Force-fit scoring
of abstained programs remains descriptive.

Rate estimation (descriptive, no threshold): OOG
false-acceptance is reported as count, rate, per-family
counts (8 seeds each), and a two-sided 95% Wilson score
interval for the rate, computed in the runner from the count
alone. The interval is an estimate summary, not an
acceptance criterion; the frozen count bound below decides
the label.

## Gate (reported before arm results; bound unchanged)

Per single-task seed (OOG, in-grammar, noisy): exactKeyHits 0
and overlap 0; shuffled abstains under the exact rule;
shuffled force-fit accuracy <= 0.25 (re-registered as-is, not
loosened); empty accuracy <= 0.25 gated in-grammar and noisy
only (descriptive out-of-grammar); retention
report/predictions identical. Per continual sequence:
exactKeyHits/overlap 0 both tasks; shuffled-B
exact-abstains; shuffled-B force-fit accuracy <= 0.25; empty
accuracy <= 0.25 both tasks; retention identical; shuffled-B
sequence leaves A identical. Any gate failure blocks the
scoped label below, however the acceptance figures come out,
and is reported as the failing figure. Seeds, bounds, noise
model, tolerance, and margin minimum are not changed after
the fact. With 64 gate units instead of 28, gate failure by
chance under the unchanged 0.25 shuffled bound is more
likely than last cycle; that is accepted in advance and a
gate failure is reported as-is, not repaired by re-drawing
seeds or loosening the bound.

## Acceptance (all required for the scoped label)

Bounds are no looser in rate than the signature cycle; each
count bound is the exact rate-equivalent at the scaled
denominator.

1. All gates pass (64/64: 32 OOG + 8 in-grammar + 16 noisy +
   8 continual).
2. Exactness: signature-graded best program, status,
   abstain, totalAbsError, exactFitCount, and
   distinctExactSignatures equal exhaustive `induceProgram`
   on 136/136 compared searches; bucketed guided and
   program-margin graded also equal exhaustive on core fields
   136/136 (rechecks); signatureMargin >= program margin and
   signatureGradedAccept a superset of gradedAccept on
   136/136; signatureMargin >= 0 and
   secondBestSignatureTotalAbsError >= totalAbsError on
   136/136; meanAbsError == totalAbsError / 36 exactly as
   reported; evaluations == exhaustive evaluations +
   signatureProbeEvaluations on 136/136, with
   signatureProbeEvaluations reported per search.
3. Controlled false acceptance under misspecification:
   signature-graded false-acceptance on OOG native <= 4/32
   (rate <= 1/8, the signature cycle's bound at this
   denominator); signature-graded acceptance on shuffled
   evidence 0/64 (32 OOG + 8 in-grammar + 16 noisy + 8
   continual shuffled-B); clean in-grammar signature-graded
   acceptance 8/8 with exact-rule false-abstention 0/8.
4. Noisy retention of acceptance: signature-graded
   acceptance on noisy in-grammar >= 14/16 (rate >= 7/8),
   while exact-rule and program-margin acceptance on the
   same seeds are reported alongside (no threshold on
   either). Noisy signature-accepted held-out aggregate MAE
   strictly below retrieval-only, empty, and
   non-learning-baseline aggregate MAE over the accepted
   seeds (this check requires >= 14 accepted seeds); noisy
   signature-graded exact held-out accuracy reported per
   seed and in aggregate.
5. Calibration reported, no threshold: per OOG and noisy
   seed, train meanAbsError vs held-out MAE of the
   signature-graded program; aggregate figures and the OOG
   false-acceptance count/rate/per-family counts/Wilson
   interval in evidence. A report whose train error does not
   track held-out error is named as such. Every
   false-accepted OOG seed is named with family, train
   meanAbsError, both margins, held-out accuracy and MAE,
   and whether the program-margin rule also accepts it.
6. Continual figures reported: signature-graded acceptance
   counts for A/B, forgetting, A-after identity, retention
   identity; continual label remains exactly as previously
   scoped. This cycle can at most widen the scoped sample
   behind the signature-margin graded-report label; it
   cannot upgrade any native-learning claim, and all
   previous labels stand as recorded. General native
   learning remains NOT VERIFIED regardless of outcome.

If all pass: label PARTIALLY VERIFIED, scoped strictly to a
graded near-fit report whose margin is computed over
distinct probe-grid prediction signatures instead of distinct
programs, with the frozen tolerance rule (meanAbsError <=
0.5, signatureMargin >= 1) controlling false acceptance at
rate <= 1/8 on 32 fresh seeds from these out-of-grammar
families and retaining acceptance at rate >= 7/8 on 16 fresh
seeds under this integer-noise model at this grammar size
(45,969 candidates, 36 examples), shadow only. If any item
fails: NOT VERIFIED as scoped at this scale, failing figures
named, negative preserved; the previous cycle's scoped label
at its own sample size is not retroactively changed, but the
scaled estimate is reported as the better rate estimate
either way.

## Limitations and falsifiers (declared in advance)

- Same rule, same families, same grammar: this estimates the
  rate for these four OOG families under this acquisition
  distribution only. It says nothing about other
  misspecifications, other noise (larger, biased,
  heteroscedastic, adversarial), larger grammars, or
  deployment data. A rate <= 4/32 is still compatible with a
  true rate materially above 1/8 (the Wilson interval will
  show the width); the label must not be read as a guarantee.
- Signature equivalence is on a 64-point probe grid, not
  proven functional identity; off-grid differences are
  invisible to the margin, which can only inflate it.
- The repair is monotone: signature acceptance is a superset
  of program-margin acceptance by construction, so extra
  acceptance outside the tested subsets remains undetectable
  here. Per-family OOG counts are reported so a family-
  concentrated failure (e.g. step_select near-fits, as in
  seed 20261907) is visible rather than averaged away.
- Tolerance 0.5, margin minimum 1, noise model, task cue and
  storage keys remain designer-chosen. Retrieval/empty/
  baseline MAE figures are dominated by composition
  extrapolation magnitude and are weak controls on the MAE
  scale; exact-accuracy controls are the meaningful
  comparison.
- Falsifiers: any gate failure (in particular shuffled
  force-fit > 0.25, re-registered unchanged);
  signature-graded/exhaustive core mismatch anywhere;
  signatureMargin < program margin anywhere; OOG
  signature-graded false-acceptance > 4/32; any shuffled
  signature-graded acceptance; clean in-grammar acceptance
  < 8/8; noisy signature-graded acceptance < 14/16; noisy
  accepted MAE not below a control; retention divergence.

## Files

No mechanism or test change: the frozen rule is already
implemented and tested (10/10 mirror tests, typecheck clean
under repo settings at e24b882; both re-run before pushing
results). Runner
`experiments/substrate/run_signature_scale.mjs` (adapted
from `run_signature_margin.mjs`: scaled seed sets, index-mod
family cycling, scaled denominators/bounds, per-family OOG
counts, Wilson interval; search, controls, gate, retention,
and scoring logic otherwise identical); raw results
`experiments/substrate/results_signature_scale.json`;
evidence `docs/SIGNATURE_SCALE_EVIDENCE.md`. Generators are
reused unchanged. Instinct package updated with this cycle
as a new item (item12); independent review still required,
no verdict claimed. Next step chosen after results, from the
evidence, under the continuous-cycle protocol: a NEW enabled
continuation job is created and verified via status before
being reported scheduled, started immediately if the
environment allows without duplicating an active cycle, and
cycle-state is updated.
