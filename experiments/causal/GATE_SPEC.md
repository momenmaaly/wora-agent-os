# Causal-space first gate, fixed before counting (counting only, nothing built)

Space: all 543 labelled DAGs on 4 binary variables (acyclic subsets of the 3^6 pair orientations).
Table generator: P(X=1 | parent configuration) drawn i.i.d. from U(0.1, 0.9); 10 table draws per DAG (table seeds 1..10, random.Random(1000*dag_index+seed)); 5,430 models. Dataset seeds: same seed plus 7. Sample sizes n in {200, 1000}, both counted. Observational data only for gate (c) and faithfulness.
Test: G-test of independence of a pair given a conditioning set Z, alpha 0.01 (critical values df1 6.635, df2 9.210, df4 13.277), all 6 pairs times all subsets Z of the other two nodes = 24 tests per model.
Faithfulness: an edge X->Y is visible if 2*n*I(X;Y | Pa(Y)\X) >= 20 (population conditional mutual information, nats). Count the visible fraction of edges at each n.
Gate (a): fraction of the 543 DAGs whose Markov equivalence class (same skeleton and v-structures) has size above 1 must be >= 0.5.
Gate (b): for DAGs with class size above 1, mean over DAGs of (mean number of single-variable perfect interventions, random node order without replacement, averaged over all 24 orders, until the DAG is the only member of its class that is interventionally equivalent to itself) minus (smallest set size that does so) must be >= 0.5. Interventional equivalence of two same-class DAGs: equal Markov-equivalence key for the DAG and for the DAG with edges into each intervened node removed (Hauser-Buhlmann). Best is non-adaptive minimum set.
Gate (c): test error rate (wrong decision against d-separation truth, false positives plus false negatives) at each n must be >= 0.01 and <= 0.30. Both printed with the false-positive and false-negative parts.
Any failure voids before design. Verifier gets the prereg and the numbers only; counts at both n; (a) and (b) must reproduce exactly, faithfulness and (c) within 2 percentage points (own seeds allowed).
