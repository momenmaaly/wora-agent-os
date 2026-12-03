# Capability B investigation: causal and counterfactual reasoning

## Repository audit (read-only)

The current causal research code already contains more than association-only tooling, but the capabilities are compartmentalized:

- `src/os/causal-lab.ts` samples and scores DAG structures and interventions, estimates population total effects, and uses interventional evidence to orient candidate graphs. Its output represents graph/effect summaries, not individual potential outcomes under a counterfactual treatment.
- `src/os/causal-latent-lab.ts` uses partial ancestral graphs and preserves circle marks where latent confounding leaves direction unidentified; it also contains an interventional arm. It does not abduct person-specific disturbances or predict a factual unit's alternate-world outcome.
- `src/os/causal-feedback-lab.ts` explicitly constructs observationally equivalent feedback/acyclic twins and computes equilibrium intervention effects. It addresses non-identification at the population-system level, not individual counterfactuals.
- `src/os/causal-nonstationary-lab.ts` tracks changes in local mechanisms under a known structure, but does not gate individual counterfactual prediction on an audit of whether the deployed mechanism is still current.

This audit was by source inspection only. None of the historic causal proof/benchmark evaluators or their tests were run.

## Proposed bounded capability

`counterfactual-reasoning.ts` separates three steps for a linear additive structural equation: identify a slope only from randomized variation, abduct the factual unit's residual by preserving its factual outcome, and predict under a changed treatment. It also compares independently randomized regimes and invalidates a stale slope if the estimated mechanism shift exceeds a fixed threshold. It returns no effect or counterfactual when randomized evidence is absent or lacks variation.

The current development experiment is binary-treatment and unconfounded; its separate same-family validation shows candidate counterfactual MAE 0.131 versus persistence MAE 3.057 on 24 tasks, with every task better than persistence. This is development-only synthetic evidence (artifact SHA-256 `22e00534e988d07564dbf0a11160cc9b4996d8b6c1a49c64b0161744bc8edbfa`) and does not test hidden confounding, continuous treatments, unseen structure, or calibrated abstention. Focused unit tests cover randomized effect recovery, observational-only abstention, detected drift, and no false alarm on fabricated stable cases. An initial synthetic unit-test fixture produced a failed slope-recovery assertion because its deterministic residual sequence was accidentally correlated with assigned treatment; the fixture was changed to exactly balance residuals across treatment groups, and all four tests then passed. This was a fixture-design correction before any sealed experiment, not a model/criteria change against confirmation outcomes.

The preregistered next step is `counterfactual-protocol.json`, which specifies a continuous-dose target with hidden common causes, observation-only non-identification controls, regime-shift checks, baselines, and acceptance thresholds. At this handoff the sealed runner/verifier and external freeze receipt have not been created; no sealed counterfactual outcomes have been generated or inspected. Do not describe the protocol as frozen or the development results as confirmation.
