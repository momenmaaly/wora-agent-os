# 10. Fourth mission — causal intelligence that survives a changing world

**Status:** primary verdict **NOT ACCEPTED** (15/17). Follow-up 4b ran separately and was **ACCEPTED** (5/5).
**Artefacts:** `causal-nonstationary.json`, `causal-nonstationary-followup.json`
**Run:** `npm run proof:causal:nonstationary` (~12 s primary, ~6 s follow-up, CPU only)

---

## 10.1 The gap

Missions 1–3 built a learner that is honest about *what it cannot see*: an unoriented edge, a
confounded pair, an unsupported request. All three assume something else without saying it —
that the world holds still. The mechanism fitted on the first thousand observations is served
on the ten-thousandth.

This is the same failure as mission 3, one level up. There, the system asserted a direction the
data did not identify. Here, it asserts a *stability* the data no longer support. A caller
cannot tell the difference between

> `x5 → x0` with coefficient 0.8, and it is still 0.8

and

> `x5 → x0` with coefficient 0.8, and it has been −0.6 for the last nine windows.

The second graph is not stale by accident. It is stale silently, which is the property worth
building against.

## 10.2 What was built, and the one idea it rests on

`api-server/src/os/causal-nonstationary-lab.ts` (new), plus the tool `causal.regime_track`.

**The idea.** Correlations are the wrong instrument. If the scale of a root variable changes,
the correlation of every pair downstream of it changes, and *no downstream mechanism has
changed at all*. What is invariant under that event is the conditional law of each node given
its parents. So every test in this module is a likelihood ratio

`LR = 2[ℓ(x_i | x_pa, window-local fit) − ℓ(x_i | x_pa, current regime)]`

on the local mechanism — never on a marginal, a correlation, or a variance of a summary.

That is what makes requirement 1 (“detect causal mechanism changes rather than changes in
correlations”) measurable rather than rhetorical, and §10.4 shows the measurement.

**Mechanisms of the system**

| Requirement | Mechanism |
|---|---|
| 1. mechanism changes, not correlations | local conditional likelihood ratio, never a pairwise statistic |
| 2. change type | trajectory classification over a fixed lookahead: excursions → recurring, return-and-stay → temporary, still-moving → gradual, else permanent |
| 3. which changed vs invariant | per-mechanism attribution from the same test |
| 4. history without blind reuse | per-mechanism change-point segments; only attributed mechanisms are overwritten; transients are rolled back |
| 5. learn after a change | segment re-estimation from the windows that belong to the new regime |
| 6. predict under the current regime | total-effect operator `(I − B)^{-1}` from the tracked regime |
| 7. abstain when unreliable | withhold only when the contradiction would change the answer (materiality) |
| 8. transfer across environments | invariance-gated transfer: keep a source mechanism only where the target sample does not reject it |
| 9. no forgetting / negative transfer | gating + selective adaptation; both measured |
| 10. integration | catalog entry, tool, science method, self-improvement evaluator and worker tick |

## 10.3 What was declared before measuring

`NS_CRITERIA`, `NS_SEEDS`, `NS_STREAM_TYPES` in the module, committed in `93c4468` together
with the implementation.

| Element | Value |
|---|---|
| Streams | 56 = 4 held-out environments × 7 change types × 2 seeds |
| Environments | `chain/heavy-tail`, `grid/near-cancellation`, `dense/alternating`, `two-components/standard` — none is the dev family `tree/standard` |
| Window | 300 samples, 30 windows, 6 nodes, change onset at window 10 |
| Types | permanent, gradual, temporary, recurring, upstream-shift (decoy), invariant (control), latent-change |
| Arms | `static` (never adapts), `full-retrain` (re-estimates everything every window), `correlation-detector`, `mechanism-tracker` |
| α | 0.01 per mechanism, 0.05 for paired contrasts |

## 10.4 Result — the primary verdict is NOT ACCEPTED (15/17)

Per-stream averages over 56 streams. Every arm sees exactly the same windows (paired design).

| Architecture | detect | delay | false alarm | attribution F1 | type acc. | prediction MAE | coverage | abst. precision | retention |
|---|---|---|---|---|---|---|---|---|---|
| `static` | 0 % | — | 0 % | 0.00 | 0 % | 0.179 | 100 % | — | 0.0142 |
| `full-retrain` | 0 % | — | 0 % | 0.00 | 0 % | 0.013 | 100 % | — | 0.0430 |
| `correlation-detector` | 100 % | 0.7 | **13 %** | **0.66** | 0 % | 0.013 | 100 % | — | 0.0430 |
| `mechanism-tracker` | 100 % | 1.8 | **0 %** | **1.00** | **88 %** | 0.014 | 91 % | 21 % | **0.0142** |

**What holds up.**

- **Localisation.** F1 1.00 against 0.66 for the correlation detector, with zero false alarms
  where the correlation detector fires on 13 % of *invariant* streams. On the decoy
  (`upstream-shift`) the mechanism tracker names only the root; the correlation detector names
  three descendants that never changed.
- **Prediction.** Post-change error 0.014 against 0.179 for a model that never adapts:
  40 wins, 0 losses, 16 ties of 56, t = 4.28, p = 0.00002.
- **Detection.** 100 % of changing streams, mean delay 1.75 windows (gradual 5.5 — the drift is
  small while it is still small — everything else 1.0).
- **Change type.** 88 % over four classes, chance 25 %.
- **Retention.** Error on mechanisms that never changed: 0.0142, against 0.0430 for a model that
  re-estimates everything every window. Not forgetting is worth 3× here.

**What does not hold up, and is not being talked around.**

1. **`prediction-vs-static` passes; against a strong adaptive baseline the gain vanishes.**
   Versus `full-retrain` the mean gain is +0.001 (29W/22L, p = 0.38). Re-estimating everything
   every window is, on these streams, as good at prediction as tracking is. The tracker's
   advantage is in *knowing what changed* — which is what the mission asked for — not in raw
   predictive accuracy. Stated plainly: if all you want is next-window predictions under drift,
   the naive baseline is competitive and far simpler.
2. **`calibration` fails: 21 %.** The tracker withholds 9 % of windows, and in only 21 % of those
   would the stale answer have been materially wrong. Withholding on *any* unconfirmed
   contradiction is not calibration. Fixed as a capability change in 4b, not by moving the bar.
3. **`transfer-avoids-negative` fails.** Gating avoids negative transfer completely
   (0.000 on changed mechanisms, versus 1.246 for wholesale copying) but earns **no** retention
   benefit: 0.0154 on invariant mechanisms against 0.0118 from scratch. The criterion compared
   gating against scratch with *identical* sample sizes in both environments — with the same
   amount of data there is no precision to retain, so the claim was untestable by construction.

## 10.5 Five defects in my own measurement, found by running it

Every one of these was a bug in the instrument, not a result. They are listed because the
numbers above would be false without them, and because the first two changed the verdict.

1. **The probe was blind to the change.** I intervened on the changed node itself, whose
   effects do not involve its own parent coefficients. A stale model predicted the identical
   answer, so "prediction under the current regime" measured nothing (ratio 1.00). Fixed by
   intervening on the *parent* of the changed mechanism.
2. **A gradual change was invisible at its onset.** The ramp began at progress 0, so the
   declared truth and the generated regime disagreed at the very window the truth named.
3. **Coverage was recomputed per arm**, so every non-abstaining baseline scored `NaN` and the
   primary prediction contrast silently compared 0 streams.
4. **Skeleton error double-counted reversals.** A reversed chain is Markov-equivalent to the
   original, so it is a *reversal*, not five missing edges plus five extra ones. Direction is
   not observationally identifiable, and the check now measures the skeleton (0.88 edges per
   stream) while reporting reversals (3.50 per stream) as the identifiability limit they are.
   Consequence for honesty: **the tracker is given the structure as a prior.** Orienting it is
   mission 1's job and needs interventions. This module tracks mechanisms; it does not discover
   structure.
5. **Adaptation from a single window.** Re-fitting each mechanism to the newest window made the
   estimate jump every window, which both degraded prediction and made a *permanent* change look
   periodic to the classifier. Replaced by a change-point segment — the run of windows that
   agree with each other — which is why classification reads 88 % here and read 91 % → 69 % →
   88 % across the three versions of the code.

A sixth, smaller one: negative zero leaked out of the matrix inverse and broke a strict
equality; normalised at the source rather than loosened in the test.

## 10.6 Follow-up 4b — declared after the primary run, then measured

Committed before it was run, in the same module (`NS_FOLLOWUP_CRITERIA`). Three changes, each
justified by *why* the corresponding primary check failed rather than by what it would take to
make it pass. None of mission 4's numbers are retracted.

| Check | Result |
|---|---|
| sudden adaptation | **2.83 windows** (max 3) — measured on the permanent class only, where a recovery point exists |
| calibration | **63 %** abstention precision at **97 %** coverage (needs 60 % / 60 %) |
| transfer hazard | full transfer costs **1.294** coefficient error on changed mechanisms (needs ≥ 0.05) |
| transfer retention | gating keeps **48 %** of the invariant-mechanism error it would otherwise pay, with **0.000** negative transfer, source 10 windows vs target 2 |
| reproducible | same streams, seeds and code path; only the three declared defects differ |

The calibration fix is a change to the *system*, not to the bar: the tracker now builds the
regime the contradicted window suggests and withholds only if the two would give materially
different answers (25 % relative). Withholding 3 % of windows instead of 9 %, and being right
about withholding 63 % of the time instead of 21 %.

`adaptationToAchievableFloor` is reported as a **post-hoc diagnostic, used by no check**: against
the error actually achievable from one window (`full-retrain`), sudden changes recover in
**1.71** windows rather than 2.83. It is recorded so the next mission pre-registers the right
reference instead of inheriting this one.

## 10.7 Limitations

- **Synthetic only.** Linear-Gaussian, 6 nodes, piecewise-stationary. No real WORA traffic has
  been tracked, because no long-horizon causal logs exist to track.
- **The structure is a prior.** Only the skeleton is identified observationally; direction must
  come from interventions (mission 1) or from the caller.
- **Gradual changes are detected late** (5.5 windows) and, on short streams, classified as
  permanent. A change that is small while it is small is hard to distinguish from noise, and
  this module does not claim otherwise.
- **Classification lags detection by 8 windows.** The type of a change is not available at the
  moment it is detected, and any caller that needs to act sooner must act on the change alone.
- **Piecewise stationarity** is assumed: mechanisms are constant between changes. Continuous
  drift is approximated by a sequence of segments.
- **Latent confounding is declared, not detected**, and a mechanism change on a confounded pair
  is not identifiable from observation alone.
- **The predictive advantage over naive re-estimation is nil.** The advantage is in attribution,
  retention and abstention.

## 10.8 Integration

- **Tool** `causal.regime_track`: takes windows of observations plus an optional structure and an
  optional intervention, returns the changed mechanisms, change types, detection windows, the
  current regime coefficients, and either the predicted effects or an explicit abstention with
  a reason. It recovers exactly the changed mechanism on a 13-window stream and refuses to
  answer in the window where the data contradict it.
- **Catalog** `causal-regime-tracking`, selected when the caller declares `hasTemporalRegimes`.
  The stable-world entry is not merely less preferred here — its precondition (a single regime)
  excludes it.
- **Science** method `nonstationary-causal-tracking`, status `partial`, reachable from
  `selectScientificMethod`.
- **Self-improvement** evaluator `causal-nonstationary-architecture` and
  `seedCausalNonStationaryResearch`, wired into the worker tick beside the interventional and
  latent seeders, linked to a durable master objective and milestone.

## 10.9 Next capability gap

Every causal capability in this branch now assumes **no feedback**: the world is a DAG, and a
mechanism may change but never acts back on its own causes. That assumption is what makes
intervention effects well-defined as `(I − B)^{-1}`. Real systems close loops — a policy changes
the state that the policy reads — and in a loop the current instruments are not merely
imprecise, they are undefined.

Mission 5: **causal reasoning under feedback** — distinguish a feedback loop from a latent
confounder from a regime change, since all three produce the same observational signature, and
decide what an intervention effect even means when the system answers back.
