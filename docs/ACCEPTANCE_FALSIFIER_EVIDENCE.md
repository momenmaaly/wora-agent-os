# Acceptance-rule falsifier (variant B) — evidence

Preregistration docs/ACCEPTANCE_FALSIFIER_PREREG.md
(sha256 5fb9353db23a814512475afc5d508d18c7e9ff9cd4989ab223
20d1bf30874c26, 21,034 B) landed alone first on PR #69 as
6eb5136148ede92e67cb8a76c86a75159f07a294, before variant-B
code or outcome data. Incidence characterization (design
input, domain wora-acceptance-incidence-v1, stage-1 status
and truth parameters only) is recorded in the
preregistration: clean exact ambiguity 3/512 (modular
3/128), noisy near-fit 5/256 (modular 3/64, gated 2/64),
OOG near-fit 0/320 with all 38 OOG margin-0 cases above
the 0.5 tolerance. Runner
experiments/substrate/run_acceptance_falsifier.mjs
(sha256 dbc31dcb55028ae94136cd0537e7d57f7c1f75e993f6f3923
4b3e7a4d0be4c0f, 50,838 B); variant B implemented in the
runner on top of experiments/substrate/exact_fit_core.mjs
reused byte-identical from item17 (sha256 0154798d).
Raw results
experiments/substrate/results_acceptance_falsifier.json
(sha256 5cc0c31105947f6810230073422546083fecfb274371494826
e48b5c0f280a8c, 12,349,198 B). Gate figures printed before
arm aggregates. No runtime code changed; planner shadow
dormant, cognitive loop default-off, no
merge/activation/deployment/production/config change, no
spending.

Heads verified before prereg: PR #69 111869d
(latest-per-name 12/14 success, api (22)/(24) in progress,
0 failures at preregistration time), PR #74 108abd4
(latest-per-name 14/14 success). CI on the new head is
reported in the PR comment / cycle state; a red check is
fixed only in-branch.

## Gate (before arm results)

448/448 gate units passed under excess-over-mode K=4:
per-unit excess exceedances 0/448, excess max 0.20625,
pooled excess -0.0653041295 (pooled mean shuffled
force-fit 0.0543945313, 3899/71680; mean mode accuracy
0.1196986607), all 4 permutations exact-rule abstain
448/448 units, shuffled B final acceptance 0/448 (shuffled
A also 0/448; shuffled exact-ambiguity and near-fit
triggers 0 everywhere), gate evaluations 2,289,218,331
(separate from arm evaluations). Old statistic,
descriptive only and not gating: per-unit mean
exceedances over 0.25 = 5/448, primary single-draw
exceedances 5/448, primary max 1.0, max over 1792 draws
1.0. The 5 old-statistic units are clean indices 126
(mean 0.34375, mode 0.35, excess -0.00625), 178 (0.425,
0.425, 0), 196 (0.25625, 0.05, excess 0.20625 — the
excess max, not a mode artifact), noisy 50 (0.275,
0.275, 0), noisy 72 (0.4, 0.375, 0.025); exact abstention
held on all. Invariants 912/912, including B identical to
A on A paths and B superset of A on every compared
search, derived seeds matching the registered SHA-256
formula 448/448 distinct, first-parameter counts matching
the preregistration table.

## Acceptance (B only)

Label: PARTIALLY VERIFIED, scoped exactly as registered
(clean-oracle near-fit ambiguity discrimination inside
[-6,6]^2, 8 pair-separating probes, exact-consistency
unique survivor among tied-best signatures, combined with
unchanged A paths, frozen stage-1 rule, tolerance 0.5,
these families/counts/stratification, grammar 45,969, 36
examples, shadow/lab only). All items passed:

1. Gates 448/448, pooled excess -0.0653041295 <= 0.25,
   shuffled B final 0/448: pass.
2. Invariants 912/912 + seed/diversity checks: pass.
3. Exercised: OOG stage-1 false acceptance 4/80
   (minimum 3), clean exact-ambiguity triggered 1/224
   (minimum 1, met exactly; incidence expectation 3.0),
   noisy near-fit triggered 4/128 (minimum 3; expectation
   5.0): pass.
4. OOG B final false acceptance 1/80, Wilson95 [0.0022,
   0.0675]; step_select 1/32 Wilson95 [0.0055, 0.1574],
   cubic_cross/abs_diff/mod5_linear each 0/16; shuffled B
   0/448: pass. Stage-1 false accepts (all step_select,
   gated program with truth parameters, all
   follow-up-triggered): index 14 seed 1963728506 [3,1,0,1]
   train MAE 0.4722 margins 26/26 probeMAE 4.1875 vetoed;
   index 42 seed 235997333 [1,3,2,-2] MAE 0.5 margins
   28/28 probeMAE 2.125 vetoed; index 69 seed 284597571
   [2,1,2,0] MAE 0 margins 36/36 probeMAE 0.4375 FINALLY
   ACCEPTED (held-out accuracy 0.8, MAE 1.35, pool 122,
   queries 16) — the single B/A false acceptance, on the
   S3 path, not the near-fit path; index 74 seed
   2783381539 [1,2,1,-3] MAE 0.1667 margins 30/30
   probeMAE 1.375 vetoed. Paired references: A final
   1/80 (identical), S_old/N/R final 2/80 each. OOG
   exact-ambiguity triggered 0/80, near-fit triggered
   0/80, as incidence priced.
5. Clean B final acceptance 224/224 (stage-1 223/224,
   program-margin 184/224, exact abstain 1/224): pass.
   The one exact-ambiguity trigger: index 60 seed
   2311513143 modular [3,2,-1,13,1], 8 probes, pairs
   separated 1/1, unique survivor = truth, held-out
   exact 40/40. S_old/R 223/224, N 213/224 descriptive.
6. Noisy B final acceptance 128/128 (>= 112) and
   strictly greater than A 124/128 (paired gain 4):
   pass. Near-fit triggered 4/128, resolved 4/4, every
   survivor = truth, held-out exact 40/40 each: index 22
   seed 3139979339 modular [4,4,-3,13,3] train MAE 0.3333;
   index 23 seed 2824082827 modular [-2,3,-3,13,2] MAE
   0.2778; index 47 seed 2711710800 modular [-2,4,3,13,-1]
   MAE 0.4444; index 80 seed 923289442 gated [-2,-3,0,0]
   MAE 0.4722 (all margins 0/0, 8 probes, pairs 1/1,
   unique survivor; A abstained zero-spend on all 4).
   Accepted held-out MAE B 0 vs retrieval-only 10.2156,
   empty 19.4283, baseline 12.3035 over accepted tasks.
   Stage-1 124/128, program-margin 98/128, exact abstain
   128/128. S_old/R 124/128, N 118/128 descriptive.
7. Continual B A-task 16/16, B-task 16/16, forgetting 0
   on 16/16, retention identical 16/16, triggers 0,
   queries 256. A identical; S_old/R 16/16+16/16, N
   16/16+14/16. Shuffled-B B final 0/16. Continual label
   remains as previously scoped.
8. Descriptive rates/costs: oracle queries total B 3136
   (OOG 64, clean 1792, noisy 1024, continual 256) vs A
   3104, S_old/N/R 3064. The B-over-A query delta is
   exactly the 4 near-fit searches x 8 probes. Native
   evaluations (incl. held-out applications) B
   1,432,415,778, A 1,425,794,514, S_old 1,424,139,262,
   N 1,424,638,158, R 1,424,639,182; gate evaluations
   2,289,218,331 separate. Controls mean held-out
   accuracy: OOG retrieval 0.0181 / empty 0.0144 /
   baseline 0.0156; clean 0.0645 / 0.0183 / 0.0651; noisy
   0.0594 / 0.0219 / 0.0584. llm_assisted NOT RUN
   (no-spending; never simulated, reason in raw JSON).

## Reading

The acceptance-rule question left by item19 is now
answered at the registered scope. Incidence pricing
worked: the two triggers that were unexercised at item19
counts (clean exact ambiguity 0/64 twice, noisy near-fit
expected 0.625/32) were exercised by family-concentrated
counts (1/224 and 4/128, against expectations 3.0 and
5.0), and both discrimination paths resolved to the truth
in every triggered case (1/1 exact, 4/4 near-fit), with B
gaining exactly the 4 noisy tasks A abstained on and no
OOG near-fit exposure (0/80 triggered, as incidence
priced 0/320). The cost is 8 counted clean-oracle queries
per triggered search. What this does not show: the S3
path still finally accepted 1/80 OOG (index 69, train MAE
0, probeMAE 0.4375 inside tolerance, held-out MAE 1.35) —
probe tolerance 0.5 admits a gated program that matches
step_select truth parameters inside the square closely
enough; S_old/N/R accepted 2/80 on the same seeds, so
follow-up probing halved but did not eliminate final
false acceptance at these counts. Clean/noisy overall
rates are stratified-sample rates (clean modular 128/224,
noisy modular+gated only), not population rates;
bilinear/quadratic noisy near-fit remains untested.
Clean-oracle probing rights are assumed, not established.
The excess-over-mode gate passed with max excess 0.20625
while the old statistic would have failed 5/448 units,
four of them mode-concentration units and one (clean
196) a genuine excess of 0.20625 under the 0.25 bound;
whether the repair is legitimate remains Instinct's call
(item20), with both statistics reported.

Four capabilities, separately: storage/retrieval labels
unchanged (retention identical everywhere, infrastructure
only); acquisition: probe/oracle cost counted above,
mechanical; native learning: NOT VERIFIED, no upgrade
from this cycle — B is an acceptance mechanism over a
designer-supplied grammar, not concept acquisition.
Infrastructure progress: incidence-priced design and the
B trigger are evaluation/acceptance infrastructure.
Cognitive progress: none claimed beyond the scoped B
mechanism. Consolidation into PR #74 remains gated on
Instinct items 11-20 and momen's merge decision; no
merge/activation/deployment this cycle.
