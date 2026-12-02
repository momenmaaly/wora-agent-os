# 5. Evidence — actual results

Source: `npm run proof:causal -- --json docs/causal/causal-proof.json`
(raw artefact: `docs/causal/causal-proof.json`, 13 KB).
12 seeds × 4 holdout families = 48 graph instances per cell. SHD = structural Hamming
distance against the true DAG. Lower is better. Effect-MAE = mean absolute error of
predicted intervention effects (world-model quality).

---

## 5.1 Headline table

| Architecture | Budget | SHD | Effect-MAE | Exact recovery | Orientation accuracy |
|---|---|---|---|---|---|
| majority (empty graph) | 0 | 7.50 | 0.700 | 0/48 | — |
| observational PC | 0 | 3.60 | 0.662 | 0/48 | 0.614 |
| observational exact BIC | 0 | **2.50** | 0.382 | 16/48 | 0.662 |
| random target | 1 | 1.38 | 0.242 | 24/48 | 0.819 |
| random target | 2 | 0.67 | 0.116 | 30/48 | 0.909 |
| random target | 3 | 0.35 | 0.082 | 37/48 | 0.952 |
| **MEC-disagreement target (candidate)** | 1 | **0.62** | **0.104** | 30/48 | 0.924 |
| **MEC-disagreement target (candidate)** | 2 | **0.21** | **0.033** | 41/48 | 0.976 |
| **MEC-disagreement target (candidate)** | 3 | **0.04** | **0.013** | 46/48 | 0.997 |
| active targeting, evidence withheld (`active-blind`) | 1–3 | 2.50 | 0.377 | 16/48 | 0.662 |

**Analytic chance level: 2.63.** This is not a measured baseline but a theorem: without
interventions a graph is identified only up to its Markov equivalence class, and the true
classes here leave 5.25 edges unoriented on average, so any non-intervening learner is
pinned to 5.25/2 on those edges. The exact observational baseline lands at 2.50–2.88
across seed subsets, i.e. at chance, as it must.

## 5.2 Paired contrasts (same graphs, same data stream, same scorer)

| Contrast at budget 1 | Mean SHD gain | W / L / T | Sign test | Paired t |
|---|---|---|---|---|
| candidate vs **exact observational** | **+1.88** (2.50 → 0.62) | 12 / 0 / 0 | p ≈ 0.0005 | t = 6.67, p < 1e-5 |
| candidate vs **active-blind ablation** | **+1.88** | 12 / 0 / 0 | p ≈ 0.0005 | t = 6.67, p < 1e-5 |
| candidate vs **random target** (equal budget) | **+0.75** (1.38 → 0.62) | 8 / 2 / 2 | **p = 0.109** | t = 3.41, p = 0.0006 |

Per seed (active / random): 0.50/0.25, 0.75/2.00, 0.50/2.25, 0.00/2.00, 0.75/0.75,
0.75/1.75, 1.00/1.00, 0.50/1.50, 0.75/1.50, 0.75/2.00, 0.25/0.75, 1.00/0.75.

## 5.3 Per-family breakdown at budget 1

| Family | Ambiguity | Observational | Random | Candidate |
|---|---|---|---|---|
| `chain` | 7 | 4.58 | 1.25 | **0.67** |
| `collider` | 0 | 0.00 | 0.00 | 0.00 |
| `confounder` | 6 | 2.50 | 1.00 | **0.00** |
| `bow` | 8 | 3.25 | 1.58 | **1.50** |

`collider` is the falsification control: it has no unoriented edges, so no method can
legitimately gain there, and none does. A harness that reported a gain on `collider` would
be broken. `bow` is where the candidate nearly fails to separate from random — with eight
ambiguous edges, one intervention cannot resolve much regardless of where it lands.

## 5.4 Mechanism check

The policy's chosen targets carry a mean equivalence-class disagreement of **4.39**, versus
**1.26** for uniformly random targets (same measure, same hypothesis state). The mechanism
is doing what it claims: it selects interventions that actually separate the surviving
hypotheses. This check is reported separately because it holds even where the endpoint
metric saturates.

High-noise regime (σ = 2.5, three times the nominal noise): observational 4.00, random 0.67,
candidate 0.17. Interventional identification does not depend on the noise level, only on
whether the mechanism change is detectable — so this is a robustness result, not a null
control. The null control is the `collider` family above.

## 5.5 Verdict: **NOT ACCEPTED** — 13 of 14 pre-registered checks passed

```
[PASS] seeds: 12 seeds (pre-registered minimum 12)
[PASS] holdout-families-unseen: dev=diamond holdout=chain,collider,confounder,bow
[PASS] candidate-beats-majority: 0.62 vs 7.50
[PASS] candidate-beats-chance-level: 0.62 vs analytic 2.63
[PASS] candidate-beats-observational: paired gain 1.88, 12W/0L/0T, sign p=0.0005
[FAIL] candidate-beats-random-targeting: gain 0.75 (needs >= 0.25) but 8W/2L/2T, sign p=0.109
[PASS] candidate-beats-active-blind: paired gain 1.88
[PASS] targeting-mechanism: disagreement 4.39 vs 1.26
[PASS] effect-prediction-improves: MAE 0.104 vs 0.382
[PASS] no-regression-at-saturation: budget 3, 0.04 vs 0.35
[PASS] high-noise-still-identifiable: 0.17 vs 4.00 observational
[PASS] native: closed-form algebra; no provider, GPU, network or paid call
[PASS] reproducible: seed 11 recomputed from scratch matches
[PASS] falsification-control: collider gain 0.00
```

**What failed, precisely.** The check required *both* a mean gain ≥ 0.25 and a sign test
at p < 0.05 against random targeting. The mean gain is three-fold (0.75 SHD, 1.38 → 0.62)
and the paired t-test is decisive (p = 0.0006), but the sign test is not: two of twelve
seeds show a small reversal (−0.25 each) and two tie. At n = 12, eight wins against two
losses gives p = 0.109. The stricter of the two statistics was pre-registered as a
conjunct, and it did not clear. The verdict therefore stands as **not accepted**, and the
knowledge record is written with kind `failed_approach`.

This is the honest reading, and it is deliberately not adjusted after the fact:

- The claim "targeted selection reduces *expected* structural error by 3× at a one-
  intervention budget" is supported by the mean and by the paired t-test, and contradicted
  as a *sign* statement — it is not uniformly better, it is better on average.
- Under the pre-registered conjunction the claim fails. Extending the seed set after seeing
  this result to flip the verdict would be p-hacking, so the set stayed at twelve.
- A follow-up mission should pre-register the mean-based test (paired t on SHD difference)
  as primary and report the sign test as a robustness check, which is the correct order for
  a magnitude hypothesis (`07-next-mission.md`).

Disclosure of ordering, so the reader can judge it: a pilot at 8 seeds was visible before
the twelve-seed set and the thresholds were frozen (mean gain of ~0.84 with 5/6 informative
pairs). The direction of the effect was therefore known when the thresholds were written;
the thresholds themselves (0.25 SHD, p < 0.05, twelve seeds) were fixed in the source and
were not modified after the headline run. The benchmark-design decisions were taken with
visibility of the benchmark, which is a limitation of any solo-run evaluation and is the
main reason the criteria are asserted in code, in a separate check-list, rather than argued
in prose.

> **Follow-up:** a second mission on twelve fresh seeds with a mean-based primary criterion
> confirmed the targeting claim (`08-confirmation.md`: mean gain 0.563, paired t p = 0.00105,
> sign p = 0.065 as a secondary check). This verdict is **not** retro-edited — mission 1's
> pre-registered conjunction failed, and it stands.

## 5.6 What the numbers support, stated conservatively

1. **A native agent can be given intervention semantics at zero dependency cost.**
   At one intervention per graph, observational → interventional moves SHD from 2.50 to
   0.62 (paired gain 1.88, 12/12 seeds, sign p = 0.0005, paired t p < 1e-5) and effect-MAE
   from 0.382 to 0.104 (means reported; no separate paired test was computed for the MAE
   contrast). WORA's `unsupported('causal inference')` is now backed by a working
   alternative for this regime.
2. **The value is in using the evidence, not in choosing where to point.** `active-blind`
   — active targeting with interventional rows withheld — is indistinguishable from the
   observational baseline on every metric (2.50 flat across budgets 1–3). Targeting alone
   buys nothing.
3. **Targeting matters only while the budget is tight.** At 3 interventions the candidate
   reaches SHD 0.04 (46/48 graphs exactly recovered) but random targeting also reaches
   0.35, so the marginal value of a clever choice collapses. Anyone claiming targeting
   matters at generous budgets should show it; here it does not.
4. **Effect prediction tracks structure.** The world-model metric improves monotonically
   with orientation accuracy, which is the property that makes this a prerequisite for
   `world-models` rather than an unrelated toy.

## 5.7 Limitations

- **Synthetic only.** Linear-Gaussian SCMs with known coefficients, 8 nodes, ≤ 3 parents,
  no latent confounders, no cycles, no selection bias, single-node constant interventions.
  Nothing here is evidence about real WORA task traffic, because no intervention logs exist
  to be evidence about.
- **Scale.** Exact search is used up to 14 nodes; the benchmark runs at 8. Behaviour at
  50–200 variables is untested.
- **The candidate re-implements a known principle.** No algorithmic novelty is claimed; see
  `01-research-gap.md` §1.5.
- **One symbolic family is weak.** `bow` shows candidate 1.50 vs random 1.58 — inside noise.
  A single intervention is simply not enough there, and the report says so rather than
  averaging it away.
- **Developer visibility.** All design decisions were made by one agent that could see the
  benchmark. The mitigations are structural (analytic null, falsification control, withheld
  families, criteria in code, honest NOT ACCEPTED), not procedural independence.
- **No comparison against a different implementation** of interventional discovery (GIES,
  or the `pcalg`/`causallearn` references). The baselines are re-implementations inside this
  module, which is a weaker test than an external oracle would be.

---

*Added later, without editing the sections above.* Mission 3 tested the assumption those
sections rely on and never enforced: causal sufficiency. Over 60 graphs the learner described
here asserts a direction on every confounded edge it meets and is reversed on 1.22 edges per
graph, with 43.1 % of its directional claims correct. See
[`09-latent-confounders.md`](09-latent-confounders.md). The numbers above are unchanged; they
are conditional on a latent-free world that this mission shows it cannot detect.

*Added later again.* Mission 4 tested the other assumption these sections never enforce: that the
mechanisms are constant. Over 56 streams the module in `10-nonstationary.md` localises a
mechanism change with F1 1.00 where a correlation test scores 0.66, and predicts after the change
with error 0.014 against 0.179 for a model that never adapts. Its predictive advantage over naive
re-estimation is nil, and the report says that too.

*Added again.* Mission 5 tested the assumption none of the others touch: that effects flow one way.
In a loop, the acyclic total-effect formula is not merely inaccurate, it is undefined, and an
instantaneous cycle has an acyclic twin that reproduces its reduced form to 0.0e+0 — so the honest
output from observation alone is a refusal, not a number. With one intervention per variable the
effect error falls from 0.543 to 0.047. Details in `11-feedback.md`.

