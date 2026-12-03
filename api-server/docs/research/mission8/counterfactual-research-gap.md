# Capability B investigation: causal and counterfactual reasoning

## Repository audit (read-only)

The current causal research code already contains more than association-only tooling, but the capabilities are compartmentalized:

- `src/os/causal-lab.ts` samples and scores DAG structures and interventions, estimates population total effects, and uses interventional evidence to orient candidate graphs. Its output represents graph/effect summaries, not individual potential outcomes under a counterfactual treatment.
- `src/os/causal-latent-lab.ts` uses partial ancestral graphs and preserves circle marks where latent confounding leaves direction unidentified; it also contains an interventional arm. It does not abduct person-specific disturbances or predict a factual unit's alternate-world outcome.
- `src/os/causal-feedback-lab.ts` explicitly constructs observationally equivalent feedback/acyclic twins and computes equilibrium intervention effects. It addresses non-identification at the population-system level, not individual counterfactuals.
- `src/os/causal-nonstationary-lab.ts` tracks changes in local mechanisms under a known structure, but does not gate individual counterfactual prediction on an audit of whether the deployed mechanism is still current.

This audit was by source inspection only. None of the historic causal proof/benchmark evaluators or their tests were run.

## Proposed bounded capability

`counterfactual-reasoning.ts` separates a population-average linear slope from an individual prediction. The latter is explicitly labelled assumption-conditioned and requires caller-declared consistency, no interference, additive constant effect, unit-residual invariance, and regime matching; its interval is parameter-only and excludes cross-world/SCM uncertainty. It compares independently randomized regimes and blocks reuse after detected or inconclusive drift. It abstains when design evidence is absent, variation is inadequate, gross dose-response lack-of-fit is detected, assumptions are absent, or compatible SCM predictions disagree. Formal estimand definitions and the randomized-data non-identifiability boundary are in `counterfactual-identification.md`.

The binary-treatment development/validation experiment shows candidate counterfactual MAE 0.150/0.131 versus persistence MAE 2.911/3.057 (24 cases each; every case beat persistence). This is development-only synthetic evidence (artifact SHA-256 `ab002f6c9e5ff356125a2b61bf01e97dbb507c0b904b7bf55ae1fa8caced8aa3`) and does not test hidden confounding, continuous treatments, unseen structure, or calibrated abstention. Six focused unit tests now cover ATE identification, unobserved counterfactual coupling, residual abduction under stated assumptions, observational abstention, false randomization certification, quadratic misspecification, structural drift, and inadequate variation. An initial synthetic unit-test fixture produced a failed slope-recovery assertion because its deterministic residual sequence was accidentally correlated with assigned treatment; the fixture was changed to exactly balance residuals across treatment groups. This was corrected before any sealed experiment, not tuned against confirmation outcomes.

`counterfactual-protocol.json` has been revised after `counterfactual-identification.md` formalized ATE/CATE/individual-CF/SCM identification. A guarded runner and separate verifier are now drafted for continuous-dose, confounded, misspecified, shifted and observationally equivalent worlds. They are not yet frozen or externally timestamped. No sealed counterfactual outcomes have been generated or inspected; do not describe these files as a completed confirmation.
