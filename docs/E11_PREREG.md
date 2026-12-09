# E11 pre-registration: one intervention, four learners, a never-intervened held-out check

Status: prereg only. No arm has been run. Label: rediscovery. Every method here is textbook (constraint-based recovery, Bayesian structure learning with BDeu, expected-entropy intervention design). The "system" arm is a textbook Bayesian learner standing in for a system; nothing here says anything about Wora's own capability. A claim about Wora needs Wora's own method to enter, as a separate later step. Conventional baseline is the constraint-based arm; it is not assumed beatable, and a baseline win is a result (see section 7).

## 1. Gate record, fixed and already counted (GATE_SPEC.md, sha256 94fc59a2..., count_causal.py 69f179f9..., count_budget.py cc6db1fa...)
- Space: 543 labelled DAGs on 4 binary variables, 185 Markov classes, 484 DAGs (0.891) in a class larger than 1. Gate (a) PASS.
- Gate (b): best non-adaptive set averages 1.174 interventions, random order 1.973, mean gap 0.80. PASS.
- Gate (c): n=200 VOID as pre-registered (test error 0.407, above the 0.30 cap; edges visible 0.340). n=1000 PASS (test error 0.208: false positives 0.0104, false negatives 0.267; edges visible 0.765). Only n=1000 is used here.
- Limit stated up front, post hoc: the visible-edge fraction had no pre-fixed threshold. 23.5 percent of edges are invisible at n=1000, which is the source of the 0.267 false-negative rate. Only 2,114 of 5,430 models (0.389) have all edges visible, so exact recovery on all models is capped near 0.28 for every arm by construction.
- Budget: one intervention, chosen from population-level identification counts, not from any accuracy. Chosen order identifies 0.650 of DAGs at one intervention, 0.985 at two, 1.0 at three; random order 0.387, 0.746, 1.0. Two is near 1 and three is void (gap 0). Population-level ceiling of models both all-visible and identified by the chosen order at budget 1: 1,504 of 5,430 (0.277).

## 2. Models, data, seeds (shared across arms)
Model m = (DAG index gi, table seed s in 1..10): 5,430 models. Tables: P(X=1 | parent configuration) i.i.d. U(0.1, 0.9), random.Random(1000*gi+s). Observational sample: n=1000, RandomState(1000*gi+s+7), same for every arm. Interventional sample: perfect intervention do(v ~ Bernoulli(0.5)) on the variable v an arm names, n=1000, RandomState(1000*gi+s+11+100000*v), so arms that pick the same v get the same data. Held-out fresh sample: 2,000 draws from the true model under do(u ~ Bernoulli(0.5)), RandomState(1000*gi+s+13+100000*u). Same intervention-sample budget (1,000) for all arms. Visibility (scorer only, never given to an arm): all edges X->Y have 2*n*I(X;Y | Pa(Y)\X) >= 20 at n=1000, population quantity from the true tables.

## 3. Arms
All arms get the observational sample, then name one variable v, then get the interventional sample, then return a graph and a held-out prediction.
- **BASE_RAND**: constraint baseline, v uniform over the 4 variables (RandomState(1000*gi+s+19)).
- **BASE_CHOSEN**: same baseline, v chosen from its own observational output (below).
- **BAYES_CHOSEN**: Bayesian learner with its own expected-entropy intervention choice.
- **BAYES_RAND**: Bayesian learner with v as in BASE_RAND. I added this arm (not in the parent's list of three) so that learner and intervention choice can be separated; without it any difference between BASE_CHOSEN and BAYES_CHOSEN mixes both. It can be struck without affecting the others.

Constraint baseline, fixed:
1. Skeleton: for each pair, G-test (alpha 0.01, critical values df1 6.635, df2 9.210, df4 13.277) of independence given each of the 4 subsets Z of the other two nodes, tried in the order empty, lower index, higher index, both. Adjacent iff every subset rejects independence. Separating set = first Z that accepts.
2. V-structures: for non-adjacent x, y and common neighbour c with c not in the separating set, orient x->c<-y. An edge oriented both ways stays undirected.
3. Meek rules R1 to R3 applied to closure.
4. After the interventional sample on v: for each undirected edge v-u, G-test (no conditioning) of v and u in the interventional sample. Dependent: v->u. Independent: u->v. Then Meek rules again.
5. Output a partially directed graph. BASE_CHOSEN's v: take the DAGs in the 543 list whose skeleton and v-structures equal the learned observational graph; if there are none, v is the node with most undirected edges (lowest index on ties). Otherwise adaptive greedy as in count_budget.py: pick v maximising the number of interventional-equivalence groups it splits that set into, ties by smaller largest group, then lowest index.

Bayesian learner, fixed:
- Hypothesis space: the 543 DAGs, uniform prior. Score: BDeu with equivalent sample size 1 (alpha_ijk = 1/(r_i*q_i)); observational data scored for all nodes, interventional data scored for all nodes except the intervened one (pooled counts for the other nodes).
- BAYES_CHOSEN's v: for each of the 4 candidates v, 30 Monte Carlo simulations (RandomState(1000*gi+s+17), one stream per model, independent of the true model): draw a DAG from the current posterior, draw CPTs from the Dirichlet posterior given the observational data, simulate an interventional sample of 1000 under do(v ~ Bernoulli(0.5)), compute the posterior, take its entropy; pick v with the lowest mean entropy, ties by lowest index.
- Final answer: MAP DAG (ties by lowest index) for exact recovery and SHD; full posterior for the held-out prediction.

## 4. Held-out check
After its single intervention on v, each arm predicts, for each of the 3 variables u not equal to v, the joint of the other three variables under do(u ~ Bernoulli(0.5)). Parameters for every arm come from one estimator: Dirichlet(1,1) posterior mean per node and parent configuration, from the pooled observational and interventional data excluding the intervened node's interventional rows. The arms differ only in the graph handed over: BAYES arms use the posterior-weighted average of the prediction over all 543 DAGs, BASE arms use the single graph returned (a partially directed graph is completed by the lowest-index DAG in the list that matches its skeleton, v-structures and directed edges; if none, the empty graph). This difference is part of what is compared. Score: total variation distance between the prediction and the empirical distribution of the 2,000 fresh samples, averaged over the 3 variables u. Printed alongside, not an arm: (i) noise floor, TV between the true model's exact joint and the same empirical distribution; (ii) reference, true graph with the same estimator.

## 5. Scoring
Success: exact recovery (all edges directed and equal to truth; for BASE arms an undirected edge is a miss) and SHD (per pair, 1 if the pair status differs among absent, ->, <-, undirected). Reported for every arm on both denominators, always printed together: all 5,430 models and the 2,114 all-visible models. Paired comparison between arms on the same models, exact McNemar, alpha 0.01.

## 6. Gates before any arm
1. Ceiling print, before any accuracy: models all-visible (2,114) and identified by the chosen order at one intervention (1,504). Void if the ceiling does not exceed 0.10 of all models, which it does.
2. Gate 6, the baseline with chosen order on its own: BASE_CHOSEN exact-recovery rate on the all-visible denominator. VOID if above 0.9 or below 0.1 (rule fixed before counting). Also printed on all models.
3. Printed: edge-level and model-level visibility, per-arm count of interventions used (must be 1 for every arm and model), the number of models where BASE_CHOSEN falls back to the most-undirected-edges rule.

## 7. Predictions and falsifiers, fixed before gate 6
Primary: BASE_CHOSEN minus BASE_RAND exact-recovery rate on the all-visible denominator.
- Predicted: between +0.10 and +0.27. Upper bound is the population-level gap of 0.263 plus nothing; finite-sample error can only reduce it. Reason: the chosen order identifies 0.650 of DAGs against 0.387 for random at one intervention.
- Falsified (choice does not matter at finite sample): gap below +0.05. Between +0.05 and +0.10: reported as weaker than predicted, not falsified. Above +0.30: harness defect (exceeds the ceiling plus 0.03 tolerance).
BAYES_CHOSEN versus BASE_CHOSEN on exact recovery, all-visible: no direction predicted, exploratory. A BASE_CHOSEN win or tie (difference within 0.02) means the textbook constraint method with the chosen order is at least as good as full Bayesian averaging at this budget, so the Bayesian arm adds nothing in this space; it is not a defect and is reported as such. A BAYES_CHOSEN win is a finding about finite-sample handling in this space only.
Held-out: BAYES arms predicted to have lower TV than BASE arms on models where the baseline returns undirected edges, because averaging over graphs hedges the unresolved orientation. Falsified if BASE TV is lower or within 0.005 on those models. Every arm's mean TV must exceed the noise floor, and the true-graph reference must be at or below every arm on average; either failing is a harness defect.
Attribution rule: no gain is attributed to Bayesian learning or to intervention choice except where BAYES_RAND, BASE_RAND, BASE_CHOSEN, BAYES_CHOSEN isolate it.

## 8. Leak list: what each part can see
1. Sampler: sees the true DAG and tables; produces data only. Arms never receive graph, tables or visibility.
2. Visibility labels: exist only in the scorer.
3. Interventional data: drawn after the arm names v, and only for that v.
4. Held-out samples: never shown to any arm; u is fixed by the scorer as every variable not equal to v.
5. Tests: G-test thresholds fixed here; no tuning on arm results; no arm reads another arm's output.
6. BASE_CHOSEN and Bayesian learners use the 543-DAG list as hypothesis space, which is public structure, not truth.
7. Bayesian entropy simulation draws from the learner's own posterior and never calls the true model.
8. Seeds shared as in section 2; arms differ only through their own choices.
9. Scorer: sees truth, arm outputs; writes only scores.

## 9. Defects and limits stated before the run
Visibility defined from observational conditional mutual information only (interventional visibility not checked). 61 percent of models cannot be exactly recovered by any arm; all-model rates are capped near 0.28. Bayes expected-entropy choice uses 30 simulations per candidate and is noisy. BASE_CHOSEN and BAYES_CHOSEN use different selection rules, so BAYES_RAND is needed. BDeu equivalent sample size 1 and Dirichlet(1,1) are conventions, not tuned. Four binary variables, one table range, one intervention type. Visible-edge threshold of 20 and the 0.9/0.1 void rule are choices made without evidence. The result concerns textbook methods and not Wora.

## 10. Independent re-run
The Phase 1 independent verifier (assigned by the parent) receives this prereg and the gate numbers only (sections 1 and 6), not the author's code. It counts at n=1000 only. Population-level numbers (a, b, budget identification fractions) must reproduce exactly; finite-sample rates within 2 percentage points; held-out TV within 0.01. The author's code is not shared before the verifier reports.
