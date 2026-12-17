# Collective active selection — evidence record

Date: 2026-12-17. Pre-registration:
`docs/COLLECTIVE_ACTIVE_SELECTION_PREREG.md`
(sha256 `c7821a7be3086d0ab6d9ea3fc90021e7df971b7d52923dc8ba1bd0f7cb2148e3`,
8,305 bytes; committed before held-out/transfer/replication families were
generated). Experiment: `experiments/collective/run_active.py`,
raw results `experiments/collective/results_active.json`.
Builds on PR #64 (no-fallback evidence exchange) and PR #65
(specialization tied pooled_single_union 15/16 primary).

Setup in brief: 8 specialists (MULT/ADD space x block A/B x stride
shard) scan sequentially in up to 10 rounds (270 candidates per agent
per round on 5 block points; 10,800 point-evaluations per round, max
scan 108,000 per family, cap 120,000). After each round exact-fit sets
are intersected across blocks within each space; surviving fits are
disambiguated by actively selected oracle queries (query pool
{-15,...,39}, excluding the scoring range; point maximising prediction
entropy, evaluating all fits at all pool points charged), a unique
survivor must pass 7 validation queries before scanning stops, and
eliminated fits are purged with scanning resuming. No fallback.
Design parameters were prototyped on dev seed 101 and the already
reported PR #65 sets only, as disclosed in the pre-registration;
heldout seed 808, transfer seed 909, replication seed 1111 were not
inspected during design.

Gate: `shuffled_active_seq` solved 0/8 on every set (pooled
out-accuracy 0.0625 / 0.0875 / 0.0375). Gate passes. No arm exceeded
the 960,000 cap on any set.

Results (solved/8, pooled out-accuracy, actual point-evaluations,
oracle queries):

| arm | heldout (808) | transfer (909) | replication (1111) |
|---|---|---|---|
| communicating_active_seq | 8, 1.0, 183,823, 57 | 8, 1.0, 270,502, 60 | 8, 1.0, 227,023, 57 |
| pooled_single_union | 8, 1.0, 960,000, 0 | 7, 0.875, 960,000, 0 | 8, 1.0, 960,000, 0 |
| pooled_single_union_twostage | 8, 1.0, 864,205, 0 | 7, 0.875, 864,210, 0 | 8, 1.0, 864,250, 0 |
| pooled_single_union_active_seq | 8, 1.0, 205,312, 56 | 7, 0.875, 292,088, 53 | 8, 1.0, 270,112, 56 |
| independent_active | 4, 0.5375, 864,226, 31 | 3, 0.45, 864,539, 23 | 5, 0.65, 864,626, 40 |
| shuffled_active_seq | 0, 0.0625, 864,000, 0 | 0, 0.0875, 864,000, 0 | 0, 0.0375, 864,000, 0 |

Wall seconds and uncounted exact-fit signature counts are in the raw
JSON (communicating wall 0.053–0.082 s per set in this serial
simulation; no parallel wall-time claim).

Reading, exactly as the numbers fall: on the pre-registered primary
metric (combined heldout+transfer), communicating_active_seq solved
16/16 spending 454,325 actual point-evaluations vs
pooled_single_union_twostage 15/16 spending 1,728,415 — more solved at
26.3% of the spend, so both pre-registered success criteria (a) and
the spend bound in (b) are met. The transfer family every non-active
arm missed was `2mod11+abs+6` (out-accuracy 0.0 for union and
twostage); both active arms solved it with 9 oracle queries,
consistent with the pre-registered spurious-fit mechanism.

Against the simulation-ceiling control with identical query access,
pooled_single_union_active_seq solved 15/16 primary spending 497,400:
the communicating collective solved one more primary family
(`3mod11+abs+6` on transfer, where the active single exhausted its
10 rounds without a surviving fit) at 91.3% of the active single's
spend, and on replication tied 8/8 at fewer evaluations (227,023 vs
270,112). Under the pre-registration's scope assumption this supports
a collective contribution beyond active selection itself, within this
accounting: specialists check 5 points per candidate against the
single agent's 10, so a round buys twice the candidate coverage per
point-evaluation, and intersection across blocks plus coordinated
early stopping converts that coverage into fewer total evaluations.
Independent specialists with the same query access but no exchange
solved 7/16 primary, and shuffled false evidence 0/16, so the result
is attributable to exchanged evidence, not to query access alone.

Limits, stated plainly: the primary solved difference is one family
out of 16; agents are programmatic strategies, not independent
models; family forms overlap the development/PR #64/#65 form classes
by design; active arms receive oracle answers at selected points
(non-active arms do not — that access is the intervention, and the
active single control is the fair comparison for the collective
claim); exact-fit signature computation is not counted in
point-evaluations (fit counts in raw JSON); parameters were tuned on
previously reported sets as disclosed. No breakthrough or general
collective-intelligence claim is supported beyond these numbers.

Reproduce: `cd experiments/collective && python3 run_active.py`
(wall times will differ; solved counts, evaluations and query counts
are deterministic).
