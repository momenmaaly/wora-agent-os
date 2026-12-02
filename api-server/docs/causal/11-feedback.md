# 11. Fifth mission — causal reasoning under feedback

**Status:** **ACCEPTED** 10/10, independently replicated 10/10 on seeds never used for design (5, 113).
**Artefacts:** `causal-feedback.json`
**Run:** `npm run proof:causal:feedback` (~12 s, CPU only)

---

## 11.1 The gap

Missions 1–4 all rest on one unstated assumption: effects flow one way. An intervention travels
along a path and stops. Every total effect on this branch is computed as a series or a forward
substitution, and both are only defined because the graph has no cycles.

Feedback breaks that at the level of the *definition*, not the estimator. In `X → Y → X`, the value
of `X` is partly a consequence of `Y`. There is no longer a "response of Y to X" to measure; there
is an equilibrium that the two settle into, and the effect of an intervention is a statement about
where that equilibrium moves to. Worse, if the loop gain is large enough there is no equilibrium
at all, and the question has no answer.

So the mission is not "add cycles to the graph". It is: what can be known about a system that
answers back, and what must be refused?

## 11.2 What counts as a feedback system

Operationally, the system is

`X_t = B X_t + A X_{t-1} + ε_t`,  equilibrium `X = (I − B − A)^{-1} ε`

with five distinctions the module makes explicitly, because they behave differently:

| Distinction | How it shows up | Identifiable from observation? |
|---|---|---|
| **Instantaneous** feedback (`B`, same time step) | a cycle in `B` | **No** — see §11.3 |
| **Delayed** feedback (`A`, one step later) | a cycle in the lag structure | **Yes** |
| **Stable** feedback | spectral radius of `(I−B)^{-1}A` below 1 | yes, and cheaply |
| **Unstable** feedback | radius at or above 1 | yes; but then no effect exists to estimate |
| **Feedback + hidden confounder** | correlated `ε` mimicking a loop | no, and it mimics a loop *exactly* |
| **Feedback + regime change** | `B`, `A` move over time | only after the change (mission 4) |

A self-loop is deliberately *not* feedback: a diagonal lag coefficient is persistence, and counting
it would make every AR(1) term a loop.

## 11.3 The identifiability result, which is the whole mission

Observation gives the reduced form and nothing else:

`M = (I − B)^{-1} A`,  `Σ = (I − B)^{-1} Ω (I − B)^{-T}`

For **any** system with instantaneous feedback, the system `(B = 0, A' = M, Ω' = Σ)` produces the
identical `(M, Σ)`. That is not an approximation or a finite-sample effect — it is an algebraic
identity, and the module measures it rather than asserting it:

> a system with 2 instantaneous loop edges and its acyclic twin (0 loops):
> max |reduced form difference| **0.0e+0**, max |noise covariance difference| **0.0e+0**

Two consequences, and everything below follows from them:

1. **No observational method can identify an instantaneous cycle.** Any method that reports one
   from observation alone is reporting a modelling choice as a finding. A hidden common cause and
   an instantaneous loop are not "hard to distinguish"; they are the same distribution.
2. **One intervention per variable is enough.** A soft intervention gives `G = (I−B−A)^{-1}`,
   hence `S = I − G^{-1} = B + A`. With `M` already observed:

   `A = (I − B) M`  and  `B + A = S`  ⇒  `B = (S − M)(I − M)^{-1}`

   Single-node interventions identify the cyclic structure. This is why the honest arm is not
   merely cautious — it is the only arm that can answer at all, and it can only answer when paid
   for in interventions.

Delayed feedback is the middle case: it is identifiable from observation, because a lag cycle
lives in `A` and `A` is visible in `M` — but a cycle in `M` is also exactly what a hidden common
cause produces, which is why the module reports it as an **association**, not a mechanism.

## 11.4 Representations compared

| Representation | Handles | Fails at | Verdict here |
|---|---|---|---|
| **Cyclic SCM / equilibrium form** | instantaneous loops, total effects, stability | nothing structural; needs `(I−B−A)` invertible | **used** — it is the only form where the identification in §11.3 is expressible |
| **Time-unrolled DAG** | delayed feedback, exactly | instantaneous feedback, provably (a DAG in time steps cannot contain a same-step cycle) | baseline |
| **Recursive SVAR (short-run restrictions)** | contemporaneous ordering under an assumption | cycles, by construction (the matrix is triangular) | baseline |
| **State-space / dynamical system** | stability, transient response | the intervention semantics: a step response converges to `(I−M)^{-1}`, the same wrong answer as the lag-only model | reported, not adopted |
| **Granger / transfer-entropy** | predictive lag structure | mechanism attribution: it detects the same lag cycles and calls them causes | not adopted, no novelty claimed |

The finding worth stating plainly: **every method whose model class respects the lag structure
converges on the same answer, and that answer is wrong exactly when instantaneous feedback exists.**
`no-feedback` and `unrolled-var` agree to the last digit in the table below — not because the code
is shared, but because unrolling a cycle into time can only ever express the delayed part. That is
a result, not a bug, and it is reported as one.

## 11.5 What was built

`api-server/src/os/causal-feedback-lab.ts` (new), plus the tool `causal.feedback_effect`.

- **Representation**: instantaneous `B` + delayed `A` + noise covariance `Ω`, with procedural
  generators for six feedback kinds and a post-condition that *guarantees each kind holds the
  property it is labelled with* (a `hidden-confounder` environment cannot acquire a loop).
- **Identification**: `recoverInstantaneous(M, G)`, refusing when the algebra is singular.
- **Intervention reasoning**: soft-intervention total effects `(I−B−A)^{-1}`, distinguished
  explicitly from hard interventions, which cut the target's incoming mechanisms and are a
  different object (`trueHardEffects`).
- **Effect decomposition**: total = direct + acyclic-indirect + feedback-mediated, with the
  loop-closing edge that was removed named in the output.
- **Stability**: exact eigenvalue computation; a system with radius ≥ 1 is reported and refused,
  because it has no equilibrium to have an effect at.
- **Uncertainty**: with observation only, the instantaneous claim is refused *and the reason is
  given* — the acyclic twin. Consumption of interventions is the price of the answer.

## 11.6 Pre-registered criteria

`FB_CRITERIA`, committed with the implementation. 42 streams = 3 environment families × 7 kinds
× 2 seeds; 3000 observations per window; 5-node systems; one soft intervention per variable.

| Element | Value |
|---|---|
| Families | `standard`, `dense`, `strong-delay` — perturbations that may not destroy the kind's label |
| Arms | `no-feedback`, `unrolled-var`, `svar-recursive`, `feedback-aware` |
| Thresholds | coefficient support 0.15, **fixed on development seeds 11/13/17, never on 41/67** |
| α | none needed for the loop claims; the effect comparison is a median over paired streams |

## 11.7 Results

Per-stream medians over 42 streams. Every arm sees the same data; arms differ in what they may
*claim*, which is the point.

| Arm | effect error (rel.) | loop F1 (mechanism) | exact cycles | false cycle edges | answers with no intervention | error of that answer |
|---|---|---|---|---|---|---|
| `no-feedback` | 0.567 | 0.29 | 0 % | 0 | 100 % | 0.578 |
| `unrolled-var` | 0.567 | 0.29 | 0 % | 0 | 100 % | 0.578 |
| `svar-recursive` | 0.438 | 0.29 | 0 % | 0 | 100 % | 0.467 |
| **`feedback-aware`** | **0.047** | **0.86** | **80 %** | **0** | **0 %** | — |

Per environment kind (relative effect error, feedback-aware vs the best lag-only arm):

| kind | n | instant loops | `feedback-aware` | best lag-only | loop F1 (ours) |
|---|---|---|---|---|---|
| stable-positive | 6 | 6 | **0.05** | 0.69 | 1.00 |
| stable-negative | 6 | 6 | **0.04** | 0.50 | 1.00 |
| delayed | 6 | 0 | 0.06 | 0.03 | 1.00 |
| multi-loop | 6 | 6 | **0.04** | 0.58 | 1.00 |
| hidden-confounder | 6 | 0 | 0.04 | 0.35 | 1.00 |
| unstable | 6 | 6 | — (refused) | — (answered, wrongly) | — |
| equivalent-pair | 6 | 6 | **0.06** | 0.50 | 1.00 |

- On the 30 streams that actually have instantaneous feedback: **0.047 against 0.543**, a factor
  of 11.
- Delayed loops from observation alone: **F1 1.00**. The same lag graph on streams whose loops are
  instantaneous: **0.34** — observation sees only part of the truth, which is why the mechanism
  claim is withheld there.
- Hidden common cause, no loop anywhere: every arm sees **1.83 lag cycles per stream** — the
  signature is indistinguishable — but the identified mechanism claims **0.00 edges per stream**.
  The confounding is seen through only by the intervention.
- Stability: **42/42** classified; every total-effect query on the 6 unstable systems was refused,
  where the baselines answered all of them.
- Regime change under feedback (refit/stale): sudden **1.843 → 0.042**, gradual **0.941 → 0.045**,
  and recurring **0.023 vs 0.799** — after a recurrence the model kept from before is right and the
  one fitted during the excursion is wrong, by a factor of 34.7. Retention is not nostalgia.

**What does not hold up.** The honest arm answers **nothing** without interventions. That is not a
free win: on a delayed-only system the lag-only model is accurate (0.03 vs our 0.06) and costs
nothing, while the feedback-aware arm still demands five interventions and does slightly worse. The
refusal is only worth its price when instantaneous feedback is possible, and the module cannot tell
in advance whether it is — that is precisely what §11.3 says. Two of 42 streams were also
misclassified by the loop claim, and the exact-cycle rate is 80 %, not 100 %.

## 11.8 Independent replication

Seeds **5 and 113**, never used for design, calibration or the run above: **10/10 accepted**.
Effect error 0.028 vs 0.557; mechanism F1 0.86; exact cycles 80 %; zero false edges; delayed F1
0.91; stability 36/36; regime ratios 0.03 / 0.06 / 6.09. The result is not a seed artifact.

## 11.9 Six defects in my own measurement, found by running it

1. **Power iteration on `M²` was the wrong instrument for exactly this problem.** It is correct only
   when one eigenvalue dominates; a negative-feedback pair has two eigenvalues of *equal* modulus,
   where the iteration rotates and reports nonsense. On a damped loop it returned **0.03 for a true
   0.15** — a number that would have made an unstable system look stable. Replaced by
   Faddeev–LeVerrier + Durand–Kerner, tested against rotation blocks, triangular matrices and
   nilpotent ones.
2. **The generator could destroy the property it was labelling.** The `dense` family added
   instantaneous edges to `hidden-confounder` environments, which then genuinely contained a loop —
   so "a confounder is not a loop" was measuring a generator bug. Post-conditions now make each
   label true by construction, verified across 105 environments.
3. **The regime check used a misspecified estimator on both sides**, so it compared a stale model
   against a wrong one and measured model misspecification instead of staleness: every ratio was
   ~1.0. With the feedback-aware estimator the ratios became 0.02, 0.05 and 34.7.
4. **Self-loops were counted as feedback.** A diagonal lag term is persistence; including it made a
   delayed-loop F1 of 0.46 collapse into a definitional error. Excluded, with a test.
5. **Loop-claim metrics were gated on stability**, which hid the confounder failures behind
   `NaN` and made the check pass for the wrong reason.
6. **The first identification attempt used hard interventions**, whose total effect is a per-target
   matrix, not `(I−B−A)^{-1}`; the clean algebra in §11.3 holds only for soft (policy) shifts. The
   two are now separate functions and the report says which one the identification needs.

A seventh, caught before it reached a number: an unstable system was being scored on its effect
error, giving 1.3 × 10⁶ — arithmetic about a state the system never reaches. It is now refused.

## 11.10 Limitations

- **Synthetic only.** Linear-Gaussian, 5 nodes, piecewise-constant. No production WORA traffic.
- **Soft interventions only.** A hard intervention is a different estimand and is not identified by
  the same algebra.
- **One intervention per variable.** Identification of `B` needs the full set; fewer is a refusal,
  and that is expensive in any real system.
- **Equilibrium effects only.** For a system still in transit, the reported effect is the wrong
  object, and the module cannot tell transit from equilibrium beyond the radius test.
- **Non-linearity is out of scope.** A non-linear loop breaks the linear identification entirely.
- **The result is negative in one direction and cannot be improved by cleverness.** Observation
  cannot separate a loop from a confounder — this is a property of the distribution, not of the
  method, so no future version of this module will do better without interventions.
- **The regime interplay is only partly handled.** A recurrence makes refitting harmful; the module
  measures this but leaves the decision to mission 4's tracker rather than composing them.

## 11.11 Integration

- **Tool** `causal.feedback_effect`: observations, optional one-intervention-per-variable, optional
  query. Returns stability, lag cycles marked as associations, identified mechanisms, the
  total-effect matrix, and a direct/indirect/feedback split — or a refusal with the reason.
  Integration tests prove it refuses without interventions, identifies exactly the loop edges with
  them, and refuses an unstable system rather than analysing it.
- **Catalog** `causal-feedback-effects`, selected when the caller declares `hasFeedbackLoops`, and
  ranked above the regime and latent entries: a loop invalidates the acyclic formula they rest on.
- **Science** method `feedback-causal-effects`, status **`partial`** — validated on synthetic
  systems with soft interventions, which is not the same as validated on WORA's traffic.
- **Self-improvement** evaluator `causal-feedback-architecture` and `seedCausalFeedbackResearch`,
  wired into the worker tick beside the other three seeders.
- **Compatibility**: the module consumes the same window format as mission 4's tracker and the same
  linear algebra as missions 1–3; nothing earlier was modified.

## 11.12 Next gap

Five missions have each removed an assumption: that direction is known (1), that it replicates (2),
that every cause is measured (3), that mechanisms persist (4), that effects flow one way (5).
The assumption no one has touched is **the variables themselves**. Every result on this branch is
conditional on a feature set handed in from outside; the graph is over given columns, so the
system can find structure *within* a representation but cannot find a better one. Two observationally
equivalent parameterisations at different granularities — hourly vs daily, per-user vs per-cohort —
are exactly the ambiguity mission 5 proved is fatal if unaddressed, and it applies to the choice of
variables before it applies to the graph over them.

Mission 6: **causal representation** — when two variable sets are causally equivalent, when a
coarser description preserves the mechanisms that matter, and how to tell that a given feature set
is the wrong one for the question being asked.
