# 2. Competing architecture proposals

Four routes were considered for filling the causal hole. They are scored against the
constraints the mission imposes: no paid resources, no GPU pilot, no duplicate runtime,
and — most importantly — a result that can be measured against a baseline the candidate
does not get to define.

| | **A. Interventional discovery over the equivalence class** (chosen) | **B. Observational identifiability via non-Gaussianity (LiNGAM-style)** | **C. Neural world model / verifier-coupled simulator** | **D. Invariant prediction across domains** |
|---|---|---|---|---|
| Core mechanism | Fit an interventional BIC score to observational + interventional data; pick the next intervention by maximum disagreement across the current Markov equivalence class | Exploit non-Gaussian noise to orient edges without experiments (independent component analysis on residuals) | Learn a differentiable simulator and plan inside it | Find predictors whose conditional relation to the target is stable across environments |
| Fills the `unsupported('causal inference')` hole | Yes — produces an oriented graph and intervention effects | Partly — produces a graph, but only under a strong distributional assumption | Yes in principle | No — yields invariant predictors, not interventions |
| Testable without GPU / network / provider | Yes (closed-form algebra) | Yes | **No** — `asi-program.ts` blocks this on owner-approved GPU hours; also needs a verifier-coupled simulator that does not exist | Yes |
| Marginal cost of a measurement | Microseconds to seconds | Seconds | GPU hours | Seconds |
| Falsifiable by an external criterion | **Yes** — Markov equivalence yields an analytic chance level; a family with zero ambiguity acts as a null control | Weakly — the null is "Gaussian noise", which the benchmark generates, so the candidate would be graded on its own assumption | Not within budget | Weakly — "stable across environments" is defined by whoever builds the environments |
| Integration footprint | Two new files + one npm script; no table, no worker | Same | Large: training pipeline, checkpoint store, GPU budget, new worker | Medium: needs a multi-environment corpus that does not exist natively |
| Risk of the candidate defining its own success | **Low** — the criteria are module constants, the null is analytical, and the harness can and does fail the candidate | High — orientation quality depends on a noise assumption the benchmark would have to supply | Very high | High |
| Verdict | **Selected** | Rejected: interesting, but the benchmark would be measuring an assumption it injected | Rejected: blocked by the program itself, and out of budget | Rejected: does not answer the intervention question |

## 2.1 Why A over B, in one paragraph

B is the cheaper-looking route: no experiments at all, just smarter algebra on
observational data. It was rejected for a design reason rather than a mathematical one.
Its identifiability guarantee is purchased with an assumption — non-Gaussian additive
noise — that the *benchmark generator* would have to provide. A candidate that is graded
on data it assumes into existence is doing self-assessment with extra steps, which is the
one thing this mission forbids. A's null model, by contrast, is a theorem: without
interventions the graph is identified only up to its Markov equivalence class, so any
non-intervening learner is pinned to a chance level that can be computed in closed form
before a single number is measured. That is a baseline the candidate cannot move.

## 2.2 Why not C, given that "world models" is the headline gap

Because `asi-program.ts` already blocks it, for a good reason: a learned world model needs
a verifier to be trustworthy, and a verifier-coupled simulator does not exist yet. Building
the training pipeline first would produce an unfalsifiable artefact and burn GPU budget
that requires owner approval. A is the cheaper prerequisite: once an agent can represent
"setting X changes Y" on small graphs, a world model has something to be checked against.
The recommendation in `07-next-mission.md` keeps C as the follow-on, not the opener.

## 2.3 The choice *inside* A: what the candidate actually is

Within A there are three separable design decisions, and they were made explicitly:

1. **Score.** Interventional BIC, where a node's own mechanism is scored only on rows in
   which that node was not intervened on. Pooling an intervened node's clamped rows into
   its own regression would be a specification error.
2. **Search.** Exact structure learning by dynamic programming over node subsets, for
   eight nodes. This was chosen *after* measuring that hill climbing got stuck: it made
   the baseline strictly stronger and removed optimiser luck from the comparison. A
   method that is only competitive because its baseline is badly optimised proves nothing.
3. **Targeting policy.** Choose the intervention whose predicted effects vary most across
   the members of the current equivalence class — the candidate under test. Three
   controls exist so the policy cannot take credit for something else:
   - `random-intervention` — same scorer, same budget, uniform target choice;
   - `active-blind` — active targeting, but interventional rows are withheld from the
     scorer, isolating "which experiment" from "using its result";
   - `majority` and `observational-ges` — the trivial and the strong observational baselines.

## 2.4 What would have made the candidate fail, stated before the run

If interventions had added nothing over the exact observational learner, or if active
targeting had been indistinguishable from random targeting at every budget, the honest
output would have been a negative result recorded as `failed_approach`. The harness is
built so that this is a normal outcome, not an exception: `accepted` is the conjunction of
all pre-registered checks, and the run reported in `05-evidence.md` in fact ends
**NOT ACCEPTED**.
