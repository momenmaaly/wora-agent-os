# Causal discovery in WORA — mission index

Branch `arena/35aeeda5-wora-agent-os`, based on OpenHands' `wora/issue-32-autonomous-rnd-readiness`
(`63d7de5`) merged into the Arena branch. `main` (`a1ca08c`) does not contain this work.

**One sentence:** WORA could not represent "changing X changes Y" — its own capability
registry returns `unsupported('causal inference')`. This mission adds a native,
zero-dependency interventional causal learner, measures it against an analytic chance
level and a strong exact baseline on four structurally unseen graph families, and reports
a **NOT ACCEPTED** verdict because one of fourteen pre-registered checks did not clear.

| # | Deliverable | File |
|---|---|---|
| 1 | Research gap report | [`01-research-gap.md`](01-research-gap.md) |
| 2 | Competing architecture proposals | [`02-competing-proposals.md`](02-competing-proposals.md) |
| 3 | Working prototype in WORA | [`03-prototype.md`](03-prototype.md) |
| 4 | Automated tests and reproducible benchmarks | [`04-benchmarks-and-tests.md`](04-benchmarks-and-tests.md) |
| 5 | Evidence of improvement — and the honest negative | [`05-evidence.md`](05-evidence.md) |
| 6 | Integration proposal (OpenHands / Arena coexistence) | [`06-integration-proposal.md`](06-integration-proposal.md) |
| 7 | Recommendation for the next autonomous research mission | [`07-next-mission.md`](07-next-mission.md) |
| 8 | Second mission — fresh-seed confirmation | [`08-confirmation.md`](08-confirmation.md) |
| 9 | Third mission — causal discovery under latent confounding | [`09-latent-confounders.md`](09-latent-confounders.md) |
| 10 | Fourth mission — non-stationary causal intelligence | [`10-nonstationary.md`](10-nonstationary.md) |
| 11 | Fifth mission — causal reasoning under feedback | [`11-feedback.md`](11-feedback.md) |
| — | Raw benchmark artefact | [`causal-proof.json`](causal-proof.json) |
| — | Raw confirmation artefact | [`causal-confirmation.json`](causal-confirmation.json) |
| — | Raw latent-confounder artefact | [`causal-latent.json`](causal-latent.json) |
| — | Raw non-stationary artefacts | [`causal-nonstationary.json`](causal-nonstationary.json), [`causal-nonstationary-followup.json`](causal-nonstationary-followup.json) |
| — | Raw feedback artefact | [`causal-feedback.json`](causal-feedback.json) |
| 12 | Mission 6 — representation discovery charter and evaluation | [`12-representation-discovery-charter.md`](12-representation-discovery-charter.md) |
| — | Raw representation-discovery evidence | [`causal-representation-evaluation.json`](causal-representation-evaluation.json) |
| 13 | Mission 7 — unknown temporal lag order | [`13-unknown-lag-order-charter.md`](13-unknown-lag-order-charter.md) |
| — | Raw lag-order evidence | [`causal-lag-order-evaluation.json`](causal-lag-order-evaluation.json) |

## The three numbers to remember

| Budget | Observational (exact) | Random target | MEC-disagreement target |
|---|---|---|---|
| 0 | 2.50 | 2.50 | 2.50 |
| 1 | — | 1.38 | **0.62** |
| 3 | — | 0.35 | **0.04** |

Analytic chance level 2.63. Structural Hamming distance against the true DAG, 12 seeds ×
4 unseen families. Interventions are what break the tie; *which* intervention only matters
while the budget is tight.

## Reproduce

```bash
cd api-server
npm ci && npm run proof:causal && npm run proof:causal:confirm && npm run proof:causal:latent && npm run proof:causal:nonstationary && npm run proof:causal:feedback
npx tsx --test src/os/causal-lab.test.ts src/os/causal-latent-lab.test.ts src/os/causal-nonstationary-lab.test.ts src/os/causal-feedback-lab.test.ts src/os/causal-integration.test.ts
```

## Honest status

- Mission 1: 13/14 checks passed, verdict **NOT ACCEPTED** — the sign test against random
  targeting was p = 0.109 (mean gain 0.75, paired t p = 0.0006).
- Mission 2 (fresh seeds 301–499, mean-based criterion declared first): **CONFIRMED**, 6/6,
  mean gain 0.563, paired t p = 0.00105, sign p = 0.065 reported as secondary. The first
  verdict was not retro-edited.
- Native: no provider, GPU, network or paid call anywhere in the prototype or the benchmark.
- **Integrated**: reachable from the capability registry (conditional on intervention data),
  reported as `partial` in the scientific catalog, seeded into the self-improvement loop,
  and linked to a durable mission objective and milestone.
- Mission 3 (latent confounding, seeds 1009–1069): **ACCEPTED**, 13/13. Over 60 graphs the
  sufficient-variable learner's directional claims are 43.1 % correct and 1.22 per graph are
  simply reversed; the latent-aware learner makes none of those errors and, with one
  intervention, reaches 0.883 correct directions per graph at 100 % precision. Observation
  alone yields no directions — that limitation is stated, not averaged away.
- Mission 4 (non-stationary mechanisms, seeds 41–67, 4 held-out environments): primary verdict
  **NOT ACCEPTED** 15/17, reported as such. Change localisation F1 1.00 vs 0.66 for a
  correlation test, 0 % false alarms vs 13 %, post-change prediction error 0.014 vs 0.179 for a
  never-adapting model (40W/0L, p = 0.00002), change type 88 % over four classes. Against a
  re-estimating baseline the predictive gain is nil (+0.001, p = 0.38) — the advantage is in
  attribution, retention and abstention, and the report says so. Follow-up 4b **ACCEPTED** 5/5.
- Mission 5 (feedback, seeds 41–67 plus an independent replication on 5–113, 42 streams):
  **ACCEPTED 10/10** and replicated 10/10. Total-effect error 0.047 against 0.543 for the best
  lag-only arm, instantaneous loops identified exactly on 80 % of streams, 0 false cycle edges,
  stability 42/42, and a proof rather than a claim that an instantaneous loop and a hidden common
  cause are the same distribution (difference 0.0e+0).
- Mission 6 (latent representation, exact 12-seed × 8-family preregistered design): **ACCEPTED**; 14/14 checks independently verified, source fingerprints saved. Scope remains the synthetic linear/non-Gaussian benchmark; no production/deployment claim.
- Mission 7 (unknown lag order, exact 12-seed × 4-family design): **ACCEPTED**; 7/7 checks and an independent verifier passed. The order-3 SHD gain is 9.167 edges (paired t(11)=15.938, p=6.010e-9); scope remains the declared identity-observed structural VAR benchmark.
- Repository-level full test suite was attempted but did not finish within 30 minutes; browser runtime tests also failed because this environment has no Chromium executable. Mission-specific representation/self-improvement/worker tests and the Mission 7 lab tests pass. No production deployment or PR merge is claimed.
