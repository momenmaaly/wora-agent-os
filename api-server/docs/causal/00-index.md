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
| — | Raw benchmark artefact | [`causal-proof.json`](causal-proof.json) |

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
npm ci && npm run proof:causal && npx tsx --test src/os/causal-lab.test.ts
```

## Honest status

- 13/14 checks passed; verdict **NOT ACCEPTED** because the sign test against random
  targeting is p = 0.109 (mean gain 0.75, paired t p = 0.0006).
- Native: no provider, GPU, network or paid call anywhere in the prototype or the benchmark.
- **Integrated**: reachable from the capability registry (conditional on intervention data),
  reported as `partial` in the scientific catalog, seeded into the self-improvement loop,
  and linked to a durable mission objective and milestone.
- Not merged to `main`, not deployed. Draft PR open on this branch.
