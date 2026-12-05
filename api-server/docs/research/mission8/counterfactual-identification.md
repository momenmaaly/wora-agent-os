# Capability B: estimands, identification, and abstention boundary

This note formalizes what the current linear-additive prototype can estimate and what it must not claim. Randomization is not a magic certificate for individual counterfactuals.

## Distinct quantities

### Average causal effect (ATE)

For binary treatment, `ATE = E[Y(1) - Y(0)]`. For a continuous dose, the corresponding population quantity may be a dose-response contrast or slope under a specified model. A randomized experiment identifies the population contrast of assigned treatment under consistency, valid random assignment (or exchangeability), positivity, no interference, well-defined treatment versions, and appropriate handling of missingness. If assignment is randomized but treatment uptake is not, intention-to-treat is identified; the effect of treatment received needs additional assumptions (e.g. an instrument/compliance model).

The prototype's OLS slope from records marked randomized estimates a linear population-average dose response only when its linearity, design, and data assumptions hold. A small standard error is sampling uncertainty under that model, not evidence that the model or randomization claim is correct.

### Conditional average treatment effect (CATE)

`CATE(x) = E[Y(1)-Y(0) | X=x]` for measured pre-treatment covariates X. A randomized design can identify it when treatment is exchangeable within X strata, both treatments have support in those strata, covariates are pre-treatment, and there is enough data. The current module has no covariate interface and does not estimate CATE. It must not imply individualized heterogeneity from a population slope.

### Individual counterfactual

For a unit observed under treatment `t`, the alternate outcome `Y_i(t')` is unobserved. Randomization identifies the marginal distributions of `Y(0)` and `Y(1)`, but not their joint pairing for the same individual. For example, two populations can each have 50% `Y(0)=0` and 50% `Y(0)=1`, and likewise the same marginal for `Y(1)`, while one pairs each unit's outcomes equally and another pairs them oppositely. The randomized data distributions are identical; unit-level counterfactuals and individual treatment effects differ.

Thus a plug-in estimate `y_factual + beta * (t_alt - t_factual)` is **not point-identified by randomization alone**. It is a model-conditioned prediction only if an additive structural equation and invariance of the same unit's disturbance across treatment settings are explicitly assumed. That assumption is cross-world and generally untestable from a single factual observation. The prediction must be labelled conditional on assumptions, carry parameter uncertainty, and abstain or return a set/range if multiple compatible models yield different answers.

### Structural causal model identification

Randomized treatment can identify an intervention response without identifying the full SCM, causal graph, latent variables, structural functions, exogenous-noise realization, or cross-world joint distribution. Observational data alone identify causal effects only under additional assumptions (e.g. measured confounders, correct graph, positivity, consistency). Hidden confounding and observationally compatible SCMs can imply different `do()` and counterfactual outcomes. A model fit is not proof that the fitted mechanism is the true mechanism.

## Required implementation boundary

- Distinguish `identified population effect` from `assumption-conditioned individual prediction` in types and outputs.
- No randomized design evidence, no adequate treatment variation, violated randomization, detected functional-form misspecification, or detected structural drift => no causal effect/counterfactual claim.
- A randomized average effect may be reported while individual counterfactual prediction remains `not identified`.
- An assumption-conditioned point prediction is allowed only when the caller explicitly asserts and records additive constant effect, no interference, consistency, and unit-residual invariance. The system must show that this is an assumption, not an empirically verified property.
- When multiple models consistent with the evidence imply different unit-level counterfactuals, report non-identifiability (or a compatible range), not the most convenient model's answer.

## What randomized observations alone identify here

Under a valid randomized continuous-dose design, the average linear slope is estimable (with sampling uncertainty) if the linear model is adequate. Randomized records alone do **not** identify a CATE without observed covariates and support, a person's missing potential outcome, the individual's causal effect, an SCM's latent structure, or the cross-world residual coupling. Deliberate mislabelling of confounded observational records as randomized can bias the average estimate; no outcome-only test can certify the assignment mechanism. The data provenance/design declaration is an external assumption that must be preserved, not inferred from a boolean generated alongside outcomes.

## Protocol status

`counterfactual-protocol.json` now separates population estimation from assumption-conditioned individual prediction; includes observational/unknown-design, misspecification, mechanism-drift, and cross-world-compatibility controls; and specifies an independent verifier and interval-coverage criterion. The protocol, runner, verifier, and code remain **pre-freeze**. There is no freeze receipt and no sealed output. Changes described here are pre-outcome development, not retroactive tuning.
