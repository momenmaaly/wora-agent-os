# 13. Mission 7 charter — unknown temporal lag order

Status: **preregistered evaluation ACCEPTED on the declared synthetic VAR benchmark; no production or real-world validation.** This mission was selected after Mission 6 because its implementation fits only previous-sample predictors (`causal-representation-lab.ts`, `subsetFit`), and its report explicitly excludes unknown or variable lag order. This is a bounded gap in the discovered representation → temporal-structure path, and a more direct next experiment than starting an unconstrained world-model program.

## 13.1 Question and scope

Can an observation-only learner select sparse causal lagged parents and the maximum lag from a held-out time series, rather than being given the true VAR order? The evaluation isolates temporal order in an identity-observed basis, so failures cannot be hidden by mixing/ICA errors. It does not claim latent mixing recovery, arbitrary nonlinear dynamics, or causal identification without the stated structural-VAR assumptions. Mission 6 remains unchanged and its accepted artifact is not re-scored by this follow-up.

## 13.2 Frozen design

- CPU-only deterministic synthetic structural VARs with four variables, independent non-Gaussian innovations, 1,800 generated rows after burn-in, stable sparse coefficients, and a contiguous 70/30 train/held-out split. The learner receives observations and a maximum search order of 3, never the true order or edge list.
- Four declared families: true order 1 (false-high-order control), true order 2, true order 3, and order 3 with no lag-1 edges (tests whether selection relies on adjacent-lag edges). Twelve development seeds (8101, 8111, 8123, 8147, 8161, 8179, 8191, 8209, 8221, 8237, 8243, 8263) are separate from twelve evaluation seeds (8303, 8311, 8321, 8333, 8347, 8353, 8363, 8377, 8387, 8393, 8401, 8419). The seed and family sets are fixed in source and cannot be altered for accepted evidence.
- Candidate: train-only BIC forward selection over lagged predictors, evaluated on held-out one-step-ahead prediction using observed lag history. Baselines: fixed VAR(1), true-order oracle, and training-mean predictor. The oracle is a ceiling, not a deployable method. Report exact maximum-order accuracy, lag-labelled edge SHD, and held-out MSE for each seed. Development seeds alone may resolve implementation defects or fixed thresholds; evaluation-seed outcomes cannot tune the method, and failed criteria remain failed.
- Primary: paired per-seed t-test on order-3 lag-edge SHD (fixed VAR(1) minus selected-order SHD), α=0.05, minimum mean gain 1 edge. Secondary exact sign test is reported, not decisive.
- Additional frozen checks: at least 10/12 exact order selections for each family; no more than 2/12 false high-order selections on the order-1 control; order-3 held-out MSE must improve by at least 5% over fixed VAR(1) on average. Publish count, order, edge, MSE and abstention summaries; deterministic replay; independent verification from per-seed rows.

## 13.3 Results (2026-12-02)

The full 12-seed × four-family evaluation ran CPU-only. All seven frozen checks passed. The evaluator and independent verifier are runnable as `npm run proof:causal:lag-order -- docs/causal/causal-lag-order-evaluation.json` and `npm run verify:causal:lag-order -- docs/causal/causal-lag-order-evaluation.json`.

- **Verdict: ACCEPTED for this benchmark.** On order-3 streams, fixed VAR(1) mean lag-edge SHD was **9.33**; BIC-selected mean SHD was **0.17**, a mean paired gain of **9.167** edges. Paired *t*(11)=**15.938**, *p*=**6.010×10⁻⁹**, 12 wins / 0 losses. The secondary exact sign-test *p*=**0.000488** is reported but not decisive.
- Exact selected maximum-order counts: order-1 **11/12**, order-2 **11/12**, order-3 **12/12**, order-3 with no lag-1 edges **12/12**. The order-1 false-high-order control selected order >1 on **1/12** seeds.
- Order-3 mean held-out one-step MSE was **0.9888** for the selected model vs **1.0965** for fixed VAR(1) and **1.1540** for the training-mean predictor; the selected model reduced error by **9.82%** vs fixed VAR(1) (threshold 5%) and beat the mean baseline in all 12 cells. Oracle mean lag SHD on that family was **0.17**. Across all families, candidate mean SHD was 0.17, 0.25, 0.17, and 0.50 respectively for order-1, order-2, order-3, and order-3-no-lag1.
- The independent verifier re-read the artifact, checked its SHA-256 source fingerprints, exact 48-cell design and uniqueness, independently recomputed lag-labelled SHD, the order-3 paired t statistic, sign result, order counts, order-1 false-high count, and held-out MSE gain. It passed.
- The self-improvement integration test seeded the Mission 7 candidate, enqueued it through `selfImprovementTick`, ran one durable research job, and confirmed an accepted result retained all 48 per-seed rows and seven checks. The OS worker seeder is also covered by a focused worker assertion. This is benchmark/research-loop plumbing, not a production causal API.

## 13.4 Interpretation and limitations

Demonstrated: under the declared stable sparse structural VAR assumptions, with a supplied maximum lag of 3 and an already identified four-variable basis, a simple training-only BIC forward search selected useful lag structure on these fixed seed/family cells and substantially improved over the fixed-lag-1 baseline on order-3 streams.

Not demonstrated: discovering a latent basis jointly with unknown lag order; choosing an unbounded maximum order; robustness to nonlinearities, latent confounding, measurement noise, irregular sampling, nonstationarity, short series, or real data; any production API or deployment. The order-1 control has one false high-order selection. This follows Mission 6 but does not broaden that mission's accepted claims or alter its criteria.
