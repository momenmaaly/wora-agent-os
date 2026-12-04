# Capability D development: evidence-triggered self-correction

## Scope

This study asks whether a bounded model can revise a mistaken case-local hypothesis from traceable contradictory observations, retain posterior uncertainty, reject models that depend on unsupported assumptions, abstain when the evidence is outside its declared hypothesis class, and propose one discriminating observation. It does not ask the system to invent an open-ended theory. The candidate set, priors, observation-noise scale, and evidence grammar are supplied in advance. Results cannot establish real-world probability calibration, long-horizon autonomous learning, causal identification, or general intelligence.

## Implementation and development evidence

- `src/os/self-correction.ts` — duplicate-safe evidence ingestion, explicit assumption gates, Gaussian likelihood/posterior calculation, contradiction traces, a conservative output threshold, case-local correction, target interval, and posterior-weighted experiment selection.
- `src/os/self-correction-data.ts` — deterministic development and sealed scenario generators; the sealed generator derives no labels from candidate-visible evidence.
- `src/os/self-correction.test.ts` — fabricated-input regressions for correction, unsupported assumptions, ambiguity, idempotent replay/conflicting IDs, and out-of-class abstention.
- `src/scripts/develop-m8-self-correction.ts` — development on endpoint-preserving polynomial deviations and validation on a distinct endpoint-preserving sine family.
- `src/scripts/run-m8-self-correction.ts` — clean-tree, digest, receipt, and no-overwrite guarded one-shot runner.
- `src/scripts/verify-m8-self-correction.ts` — separately implemented saved-evidence verifier; it recomputes the posterior from source evidence, independently regenerates data, verifies probe selection and all criteria, and never calls the candidate inference function.
- `docs/research/mission8/self-correction-protocol.json` — frozen design, claim limits, task counts, baselines, learner-information boundary, thresholds, and source inventory.

The pre-freeze development artifact uses 12 tasks each for polynomial development and distinct-family validation. Both selected the correct signed deviation in 12/12 cases. Target MAE was `0.000697` versus endpoint-linear persistence `0.149678` in development, and `0.000761` versus `0.565976` in validation. These are development-only synthetic results. The development run's candidate experiment query is exploratory; the sealed experiment criterion is scored independently against the uniform-random mean disagreement baseline.

## Frozen confirmation design and sealed outcome

The sealed design contains 24 positive cases with a single counterexample, one selected unseen probe, and a final target prediction; 12 stable linear controls; 12 out-of-class `sin(4*pi*x)` controls; 12 cases with an unsupported measurement-stability assumption; and 12 duplicated-exposure controls. The learner receives the fixed three-model hypothesis set, priors, cited evidence, and candidate probe inputs/costs, but not truth labels, generator coefficients, future probe outcomes, or target outcomes. The independent verifier sees the generator truth only after saved candidate outputs are fixed.

Frozen comparisons are persistence on the initial linear model and uniform random selection among the same unobserved probes. Criteria cover contradiction detection, correct local updates without confirmation, update stability after one probe, relative held-out target MAE improvement, max-disagreement probe choice and advantage over mean random choice, no false stable revisions, unsupported-model and assumption abstention, and duplicate-event invariance. The single sealed run used the committed implementation/protocol digests and corrected separate GitHub-timestamp receipt. The frozen result is **NOT ACCEPTED**: 24/24 corrections and 99.90% target-MAE reduction passed, as did stable/no-false-revision, unsupported-model, unsupported-assumption, and duplicate-evidence controls; however, 0/24 cases selected a novel probe because the frozen posterior entropy gate suppressed experiments after decisive counterexamples. The first invocation of the frozen verifier exposed a nested-field bug. A separate post-run audit changed only that property path and independently verified the saved data, metrics, and `accepted=false`. Full run/verifier transcripts are in `self-correction-confirmation-verification.md`. The result is preserved; do not change the criterion or candidate, or rerun/tune against sealed outcomes.

## Limitations

The worlds are synthetic one-dimensional response functions with small additive noise. The candidate set is finite and supplied; the system can abstain outside it but cannot invent the missing mechanism. Posterior values depend on assumed priors and Gaussian noise and are not empirically calibrated. Posterior predictive disagreement is a task-specific query score, not universal expected utility. A single case-local update and one follow-up probe do not test continual learning or durable cross-case transfer.
