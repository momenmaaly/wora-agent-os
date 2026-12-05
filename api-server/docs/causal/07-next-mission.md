# 7. Recommendation for the next autonomous research mission

## 7.1 The recommendation in one line

**Run a second causal mission that fixes the one methodological error this one made —
pre-register the mean-based test — and extends the setting to latent confounders and
continuous budget allocation; do *not* start the neural world-model programme yet.**

## 7.2 Why that is the next mission and not something else

The evidence in `05-evidence.md` leaves three specific open edges, in priority order:

**(a) The statistical criterion was mis-specified for the hypothesis.** The claim is about
*expected* error, but the pre-registered check demanded a *sign* result. Mean gain 0.75 with
t = 3.41 (p = 0.0006) was reported as not-accepted because 8W/2L/2T gives sign p = 0.109.
The correct next step is not more seeds bolted onto a finished analysis — it is a fresh
mission with the right primary test fixed *before* the run:

```
primary   : paired t-test on per-seed SHD difference, alpha = 0.05, 12 seeds
secondary : sign test (reported, not decisive)
tertiary  : per-family breakdown, including at least one family where no gain is possible
falsifier : the zero-ambiguity family must show |gain| <= 0.25
```

**(b) Every graph so far is causally sufficient.** Real systems have unobserved common
causes, and the current learner will silently orient a confounded edge as if it were
directed. The honest extension is FCI/RFCI-style reasoning — a PAG rather than a CPDAG,
with circle marks that mean "not identified" — plus a benchmark whose null control is a
graph with an explicit latent confounder, where a sound method must *refuse* to orient.

**(c) The budget is discrete and the policy is greedy one-step.** `03-prototype.md` §3.2
picks the single most-disagreeing node and repeats. Real agents allocate a continuous
resource. A next mission should compare one-step greedy against a two-step lookahead and
against a budget-proportional allocation, and should report the marginal value of the
second intervention — a number this mission measured only as an average over fixed budgets
(1.38 → 0.62 → 0.21 → 0.04 for the candidate).

## 7.3 Concrete mission specification

| Item | Proposal |
|---|---|
| Title | Interventional causal discovery under latent confounding and continuous budget |
| Gap it answers | `algorithms.ts` still cannot answer causal questions about systems with unobserved causes; the current lab assumes causal sufficiency |
| Entry point | new `api-server/src/os/causal-latent-lab.ts` reusing `causal-lab.ts` primitives; no new table, worker or scheduler, same integration contract as §6.3 |
| Benchmark | 10–12 nodes; families: sufficient chain/diamond/confounder **plus** two latent-confounder families and one zero-ambiguity control; ≥ 12 seeds fixed by power argument |
| Baselines | exact observational BIC; PC; FCI (sound but less informative); greedy one-step targeting; uniform random targeting; a "refuse to orient" policy scored honestly under both a point-DAG and an abstention metric |
| Success | pre-registered primary test above, plus the falsifier that a latent-confounder family must *not* be falsely oriented |
| Cost | CPU only, < 5 minutes per full benchmark; no GPU, no provider call, no paid resource |
| Out of scope | any neural world model, any GPU pilot, any deployment |

## 7.4 What should *not* happen next

- **Do not unblock `world-models` on the strength of this result.** An 8-node linear-Gaussian
  learner is a prerequisite and a demonstration; it is not a simulator, and the program item
  correctly requires a verifier-coupled simulator plus owner-approved compute.
- **Do not flip `causal_analysis` to `supported`.** §6.4 proposes a scoped `partial` answer;
  a bare `supported` would overstate what has been tested.
- **Do not extend the seed set of the finished run to convert NOT ACCEPTED into ACCEPTED.**
  The result is what it is; the fix belongs in a new mission with a correct criterion.
- **Do not build a second benchmark for the same question.** The harness in `causal-lab.ts`
  is reusable; a parallel harness would fragment the evidence base.

## 7.5 What this mission leaves behind, independent of any future decision

1. A working, dependency-free causal learner inside WORA (`causal-lab.ts`), usable today by
   any module that needs intervention semantics, with a documented scope.
2. A reproducible benchmark (`npm run proof:causal`, 70 s deterministic) and 12 tests that
   pin the properties which, when broken, silently invert conclusions: label permutation,
   clamp-before-propagation, paired data streams, a null control family.
3. A record of five defects found by controls rather than by intuition
   (`04-benchmarks-and-tests.md` §4.4) — including two that would have made the candidate
   look better than it is.
4. One knowledge record written as `failed_approach`, because one pre-registered check did
   not clear. It is discoverable through the existing knowledge store, which is what that
   kinds list is for.

If the repository owners merge nothing else from this work, item 4 is still the most useful
artefact: it is a measurement that refused to pass.
