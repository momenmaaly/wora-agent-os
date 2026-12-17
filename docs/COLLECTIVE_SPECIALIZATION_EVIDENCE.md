# Collective specialization — evidence record

Date: 2026-12-17. Pre-registration:
`docs/COLLECTIVE_SPECIALIZATION_PREREG.md`
(sha256 `5b9627ebbc29fa4038111d9d979f87414901f8b5fd5ff5db7026a077a3c8b641`,
6,016 bytes; committed before held-out/transfer/replication families were
generated). Experiment: `experiments/collective/run_specialized.py`,
raw results `experiments/collective/results_specialized.json`.
Choice stated in the pre-registration before held-out results:
specialization in different candidate spaces, not active query
selection, because PR #64's unsolved families were unrepresentable in
its candidate space.

Setup in brief: 8 specialists (MULT/ADD space x block A/B x stride
shard), cap 120,000 actual point-evaluations per family for every arm
(960,000 per 8-family set), no fallback. Dev selection (seed 101):
MULT solved 6/8, ADD 2/8, so `pooled_single_bestspace` = MULT;
dev selection spent 960,000 point-evaluations per space, reported in
the raw results and charged to that arm's accounting.

Gate: `shuffled_specialized` solved 0/8 on every set (pooled
out-accuracy 0.025 / 0.0125 / 0.025). Gate passes. No arm exceeded the
960,000 cap on any set.

Results (solved/8, pooled out-accuracy, actual point-evaluations):

| arm | heldout (505) | transfer (606) | replication (707) |
|---|---|---|---|
| communicating_specialized | 8, 1.0, 960,000 | 7, 0.875, 960,000 | 8, 1.0, 960,000 |
| pooled_single_bestspace (MULT) | 3, 0.375, 960,000 | 4, 0.5, 960,000 | 7, 0.875, 960,000 |
| pooled_single_union | 8, 1.0, 960,000 | 7, 0.875, 960,000 | 8, 1.0, 960,000 |
| pooled_single_union_twostage | 8, 1.0, 864,155 | 7, 0.875, 864,100 | 8, 1.0, 864,110 |
| independent_specialized | 2, 0.275, 960,000 | 4, 0.5, 960,000 | 6, 0.7875, 960,000 |
| shuffled_specialized | 0, 0.025, 960,000 | 0, 0.0125, 960,000 | 0, 0.025, 960,000 |

Wall seconds per arm per set and uncounted exact-fit signature counts
are in the raw JSON (communicating wall 0.25–0.41 s per set in this
serial simulation; no parallel wall-time claim).

Reading, exactly as the numbers fall: on the primary combined
heldout+transfer metric, communicating_specialized solved 15/16 vs
pooled_single_bestspace 7/16, so the pre-registered hypothesis is
supported under its stated scope assumption (a single agent = one
candidate space). It did NOT exceed the strongest pooled single agent:
pooled_single_union also solved 15/16 (and 8/8 replication), and
pooled_single_union_twostage solved the same 15/16 while spending
about 10% fewer actual point-evaluations (864,155 and 864,100 vs
960,000). Specialization here is coverage of two spaces, fully
replicable by one union-space agent; no collective advantage beyond
that, and no collective-intelligence claim, is supported. One transfer
family (`2mod11+abs+6`) was unsolved by every arm including both union
singles. Agents are programmatic strategies, not independent models.
Family forms overlap the development/PR #64 form classes by design;
held-out/transfer/replication seeds were not inspected during design.

Reproduce: `cd experiments/collective && python3 run_specialized.py`
(wall times will differ; solved counts and point-evaluations are
deterministic).
