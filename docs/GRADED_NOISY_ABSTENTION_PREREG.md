# Graded near-fit + noisy abstention — pre-registration

Frozen before any graded-report code, noise generator code, or
experiment data for this cycle. Previous cycles landed on PR #69
branch `research/sealed-substrate-kernel` before this freezing:
Q1 repair + guided search (prereg b3157cf, results dc9a1e6; Q1
PARTIALLY VERIFIED scoped, guided NOT VERIFIED as scoped, gate
19/20) and guided compute repair (prereg c413da3, implementation
1371561; PARTIALLY VERIFIED scoped, gates 20/20), plus a
behaviour-preserving typecheck repair (49656b0; api CI had been red
on typecheck under `noUncheckedIndexedAccess`, mirror tests 8/8
before and after). Landing order for this cycle: this
preregistration alone first, then implementation/results/evidence,
then a PR #69 comment with gate-first numbers. One attempt per
push; a timed-out write is recorded as a blocker and landing stays
first step of the next continuation, without stacking a further
unpushed cycle silently.

Governing boundaries unchanged: persistent storage, retrieval,
acquisition, and native learning are four distinct capabilities
evaluated separately; infrastructure and cognitive progress
reported separately; native learning distinguished from
memorization/retrieval/external-model inference; shadow/lab only,
nothing in the runtime calls the new report; no merge of PR #69,
no production/config change, no spending, no external
publication. Integrity-remediation branches are untouched;
dependencies noted only.

## Why this cycle

The exact-fit abstention rule is brittle in two directions that
previous cycles exposed but did not test. (1) Under grammar
misspecification the learner abstains and discards the best
program it found, even when that program is a close near-fit
(force-fit scoring was descriptive only); a graded report (best
program + totalAbsError/per-example + margin over the runner-up)
could be issued without claiming exactness, but only if a frozen
acceptance rule keeps false acceptance controlled. (2) Under
small integer noise on in-grammar data, exact fit is destroyed by
construction, so the exact rule must false-abstain; a tolerance
rule could retain acceptance, but only if it does not also accept
out-of-grammar or shuffled evidence. This cycle tests both with
one frozen graded-acceptance rule, fresh seeds, and the shuffled
gate re-registered as-is (force-fit bound 0.25, not loosened).

## Mechanism (fixed in advance)

`induceProgramGraded(examples)` appended to
`api-server/src/os/substrate-learning.ts`; existing functions
unchanged in behaviour. Exhaustive union-grammar search identical
in candidate set, order, selection, exact-fit counting, probe
signatures, status, and abstention to `induceProgram`: every one
of the 45,969 candidates is scored on every example, no early
exit. It additionally tracks, in the same pass:

- `totalAbsError` of the selected best program and
  `meanAbsError = totalAbsError / examplesUsed`;
- `secondBestTotalAbsError`: the lowest totalAbsError among
  candidates whose program (family + params) differs from the
  selected best program;
- `margin = secondBestTotalAbsError - totalAbsError` (>= 0 by
  construction; margin is over distinct programs, not distinct
  prediction signatures — functionally equivalent distinct
  programs can give margin 0, disclosed as a limitation);
- `gradedAccept`: the frozen tolerance rule
  `meanAbsError <= 0.5 AND margin >= 1`.

The exact `status`/`abstain` fields are unchanged: `exact` only
for a unique-signature zero-error fit. A graded-accepted report
with `status = no_exact_fit` is a near-fit report, never an exact
claim; predictions from it are scored separately from exact-rule
predictions. Counted evaluations equal exhaustive induction
(candidates * examples + 64 probe evaluations per exact fit);
no evaluation saving is claimed for the graded pass.

Threshold rationale, fixed without seeing this cycle's data: the
noise model below has E|delta| = 0.3 per example, so a true
in-grammar program has expected meanAbsError 0.3 and the best fit
is at most that in expectation; 0.5 is that expectation plus a
0.2 allowance. Whether out-of-grammar near-fits also fall under
0.5 is exactly what is being tested, not assumed.

## Data, seeds, noise model (fresh seeds)

Clean subsets reuse `experiments/substrate/q1_repair_guided_generator.mjs`
unchanged, including non-collapse exclusions (abs_diff b != c,
step_select a != b): out-of-grammar seeds 20261701-20261708,
in-grammar seeds 20261711-20261714, continual sequences
20261731-20261738. Noisy subset: new generator
`experiments/substrate/graded_noisy_generator.mjs`, seeds
20261721-20261728, true families cycling
bilinear/modular/gated/quadratic twice by seed index, same
parameter ranges and task shape (36 acquisition examples in
[-6,6]^2, 40 held-out: 16 extrapolation + 12 composition + 12
aggregation). Noise: each acquisition outcome independently
perturbed by delta in {-1, 0, +1} with probabilities
{0.15, 0.70, 0.15} from the seeded generator RNG; held-out
outcomes are clean truth values, so noisy-arm held-out scoring
measures recovery of the underlying program, not noise fitting.
Shuffled evidence for every subset is the permuted-outcome
acquisition set from the same generator. The learner receives
examples only; truths and noise draws exist only in the
generators and runner scoring. No seed above was used in any
previous cycle.

Compared searches (64): native + shuffled for OOG (16),
in-grammar (8), and noisy (16); continual A native, B native,
shuffled-B (24). Each compared search runs exhaustive
`induceProgram`, bucketed guided (search comparison, exactness
recheck), and `induceProgramGraded` on identical examples.

Six controls, as before, on every subset: native (graded report
is the arm of record; exact-rule predictions reported alongside),
retrieval-only (nearest neighbour, never abstains), shuffled
evidence (permuted y, same graded search), empty substrate
(fixed prior program), `llm_assisted` NOT RUN (no external-model
provider is run inside WORA in this increment: no-spending
authorization; answers from the authoring assistant would not be
a WORA arm; never simulated), matched non-learning baseline
(rounded mean). Continual subset additionally: pooled retrieval
and single-slot ablation (descriptive). Retention: graded report
(program, totalAbsError, meanAbsError, margin, gradedAccept,
status) stored in the substrate with provenance, durable save,
fresh child process reload; reloaded report fields and
graded-accept predictions compared identical to native.
Force-fit scoring of exact-abstained programs remains
descriptive.

## Gate (reported before arm results; bound unchanged)

Per single-task seed (OOG, in-grammar, noisy): exactKeyHits 0 and
overlap 0; shuffled abstains under the exact rule; shuffled
force-fit accuracy <= 0.25; empty accuracy <= 0.25 gated
in-grammar and noisy only (descriptive out-of-grammar);
retention report/predictions identical. Per continual sequence:
exactKeyHits/overlap 0 both tasks; shuffled-B exact-abstains;
shuffled-B force-fit accuracy <= 0.25; empty accuracy <= 0.25
both tasks; retention identical; shuffled-B sequence leaves A
identical. Any gate failure blocks the scoped label below,
however the graded figures come out, and is reported as the
failing figure. Seeds, bounds, noise model, and the tolerance
rule are not changed after the fact.

## Acceptance (all required for the scoped label)

1. All gates pass (28/28: 8 OOG + 4 in-grammar + 8 noisy + 8
   continual).
2. Graded-report exactness: graded best program, status,
   abstain, totalAbsError, exactFitCount, and
   distinctExactSignatures equal exhaustive `induceProgram` on
   64/64 compared searches; bucketed guided also equals
   exhaustive on 64/64 (recheck); margin >= 0 and
   secondBestTotalAbsError >= totalAbsError on 64/64;
   meanAbsError == totalAbsError / 36 exactly as reported.
3. Controlled false acceptance under misspecification: graded
   false-acceptance on OOG native <= 1/8; graded acceptance on
   shuffled evidence 0/28 (8 OOG + 4 in-grammar + 8 noisy + 8
   continual shuffled-B); clean in-grammar graded acceptance
   4/4 with exact-rule false-abstention 0/4.
4. Noisy retention of acceptance: graded acceptance on noisy
   in-grammar >= 7/8, while exact-rule acceptance on the same
   seeds is reported as the brittleness figure (no threshold;
   expected near 0 by construction). Noisy graded held-out
   aggregate mean absolute error strictly below retrieval-only,
   empty, and non-learning-baseline aggregate MAE on the same
   seeds; noisy graded exact held-out accuracy reported per
   seed and in aggregate.
5. Calibration reported, no threshold: per OOG and noisy seed,
   train meanAbsError vs held-out MAE of the graded program;
   aggregate figures in evidence. A graded report whose train
   error does not track held-out error is named as such.
6. Continual figures reported: forgetting, A-after identity,
   retention identity; continual label remains exactly as
   previously scoped. This cycle can at most add a scoped
   graded-report/noise-tolerance label; it cannot upgrade any
   native-learning claim. General native learning remains
   NOT VERIFIED regardless of outcome.

If all pass: label PARTIALLY VERIFIED, scoped strictly to a
graded near-fit report with the frozen tolerance rule
(meanAbsError <= 0.5, margin >= 1) controlling false acceptance
on these out-of-grammar families and retaining acceptance under
this integer-noise model at this grammar size (45,969 candidates,
36 examples), shadow only. If any item fails: NOT VERIFIED as
scoped, failing figures named, negative preserved.

## Limitations and falsifiers (declared in advance)

- Margin is over distinct programs, not distinct functions;
  equivalent parameterizations can zero it, and a margin >= 1
  does not certify functional uniqueness.
- The tolerance threshold 0.5 and noise model (+-1 at 30% total
  rate) are designer-chosen; other noise (larger magnitude,
  biased, heteroscedastic, adversarial) is untested. Held-out
  scoring is against clean truth; deployment data would not
  separate noise from truth this way.
- Grammar, families, OOG families, acquisition distribution, and
  task cue/storage keys remain designer-supplied; acquisition
  examples given, not actively chosen; graded search is
  exhaustive-cost, no efficiency claim.
- Small samples: 8 OOG and 8 noisy seeds; one seed swings
  acceptance rates by 12.5 points. Rates are reported as counts.
- Falsifiers: any gate failure (in particular shuffled force-fit
  > 0.25, re-registered unchanged); graded/exhaustive mismatch
  anywhere; OOG graded false-acceptance > 1/8; any shuffled
  graded acceptance; noisy graded acceptance < 7/8; noisy
  graded MAE not below a control; retention divergence.

## Files

Implementation appends `induceProgramGraded` to
`api-server/src/os/substrate-learning.ts` and a graded-report
test to `api-server/src/os/substrate-learning.test.ts` (graded ==
exhaustive on fixed in-grammar, out-of-grammar, and noisy-style
examples; margin/mean fields; tolerance rule both directions).
Generator `experiments/substrate/graded_noisy_generator.mjs`;
runner `experiments/substrate/run_graded_noisy.mjs`; raw results
`experiments/substrate/results_graded_noisy.json`; evidence
`docs/GRADED_NOISY_ABSTENTION_EVIDENCE.md`. Typecheck under the
repo tsconfig settings and mirror tests are run before pushing
implementation (the api CI typecheck failure repaired in 49656b0
must not recur). Instinct package updated with this cycle as a
new item; independent review still required, no verdict claimed.
Next step chosen after results, from the evidence, under the
continuous-cycle protocol.
