# Active-discrimination probes — evidence

Pre-registration `docs/ACTIVE_DISCRIMINATION_PREREG.md` frozen
before any code or data for this cycle: sha256
3530d850c5e2606f56e27ec58af85d141a7419a76902d46b7b1f0a7e62524134,
19,763 bytes, landed alone as bd59b29 on PR #69 branch
`research/sealed-substrate-kernel` (head verified f69aa55 first,
CI 27/27 success including api (22)/(24); first push attempt
interrupted by a service restart, verified absent at head
f69aa55, retried once and approved). Mechanism
`induceProgramActiveDiscrimination` in
`api-server/src/os/substrate-learning.ts` (new export only, stage-1
code unmodified) plus one new mirror test (11/11 pass, typecheck
clean under repo settings: strict + noUncheckedIndexedAccess,
ES2022/NodeNext). Runner
`experiments/substrate/run_active_discrimination.mjs`, oracle
`experiments/substrate/active_discrimination_oracle.mjs`, raw
`experiments/substrate/results_active_discrimination.json`.
Generators unchanged. Shadow/lab only; nothing in the runtime
calls this. No merge, production, config, or spending change.
Integrity-remediation branches untouched.

Design as registered: stage 1 frozen signature rule
(meanAbsError <= 0.5, signatureMargin >= 1); stage 2 only on
stage-1 acceptance — up to 4 best signature-distinct rivals, up
to 8 probe inputs in [-10,10]^2 excluding acquisition and
held-out (x,z) pairs, selected by summed accepted-vs-rival
disagreement with Chebyshev diversity >= 3, clean-truth oracle
queried once per probe (acquisition cost, never held-out), final
acceptance requires probeMeanAbsError <= 0.5. Fresh seeds OOG
20262101-20262140 (32 stratified 8/family + 8 step_select
oversample; step_select 16 total), in-grammar 20262151-20262158,
noisy 20262171-20262186, continual 20262191-20262198. Six
controls on every subset; `llm_assisted` NOT RUN (no-spending
authorization; not simulated, reason in raw results).

## Gate (before arm results)

72/72 gate units passed (40 OOG + 8 in-grammar + 16 noisy + 8
continual): exactKeyHits/overlap 0 everywhere, shuffled
exact-abstains everywhere, shuffled force-fit accuracy <= 0.25
everywhere (bound re-registered as-is), empty accuracy <= 0.25
where gated, retention report/predictions identical after durable
save and fresh-process reload, probe inputs disjoint from
acquisition and held-out pairs on every native and shuffled
search, shuffled-B sequence leaves A identical.

## Exactness and invariants

152/152 compared searches: signature == exhaustive core fields,
program-margin graded == exhaustive, bucketed guided ==
exhaustive, signatureMargin >= program margin with superset
acceptance, margin/accounting fields exact, and all active
invariants (stage-1 fields equal standalone signature report,
finalAccept implies stage-1 acceptance, probes spent only on
stage-1 acceptance, oracleQueries <= 8 and equal to probes
selected, rivalCount <= 4 with rival signatures distinct from
accepted and each other, activeEvaluations accounting identity,
probe disjointness, finalAccept exactly the registered rule).
Signature probe evaluations total 7,171,807.

## Acceptance figures

- OOG false acceptance: stage-1 (signature-only) 3/40, all
  step_select (3/16; cubic_cross/abs_diff/mod5_linear 0/8 each);
  final after probes 0/40 (bound <= 5/40), step_select 0/16
  (bound <= 2/16), each other family 0/8 (bound <= 1/8). Wilson
  95% final rate [0, 0.0876] overall, [0, 0.1936] step_select —
  0/40 is compatible with a true rate up to about 8.8% overall
  and 19.4% for step_select; not a guarantee. Program-margin
  false acceptance on the same seeds 3/40, exact rule 0/40.
- The three probe-vetoed stage-1 false accepts, all gated
  programs carrying truth parameters: seed 20262107 truth
  step_select [3,2,-2,-3], train meanAbsError 0.1667, margins
  34/34, probeMeanAbsError 0.875 (7/8 probes exact, one abs error
  7 at (-9,-10)), held-out accuracy 0.825, MAE 0.575; seed
  20262119 truth [3,2,-1,2], train 0.1389, margins 32/32,
  probeMeanAbsError 1.25 (7/8 exact, one abs error 10 at
  (-10,-10)), held-out 0.925/0.4; seed 20262140 truth [3,2,1,0],
  train 0.1944, margins 32/32, probeMeanAbsError 1.25 (7/8 exact,
  one abs error 10 at (-10,-10)), held-out 0.8/1.55. No other
  seed in any subset was probe-vetoed.
- Shuffled: stage-1 acceptance 0/72, final acceptance 0/72,
  zero probes spent on shuffled evidence.
- Clean in-grammar: stage-1 8/8, final 8/8, exact-rule
  false-abstention 0/8, program-margin 7/8; probeMeanAbsError 0
  and 8/8 exact probes on every seed.
- Noisy in-grammar: stage-1 16/16, final 16/16 (bound >= 14/16),
  program-margin 15/16, exact rule 0/16; probeMeanAbsError 0 and
  8/8 exact probes on every seed (accepted programs functionally
  the truth at probe points); final-accepted held-out MAE 0,
  exact accuracy 1, vs retrieval-only MAE 1477.4984 (mean exact
  accuracy 0.0328), empty 1500.1609, baseline 1488.4172.
- Continual: stage-1 A 8/8, B 7/8; final A 8/8, B 7/8 (the B
  non-acceptance, seed 20262191, is a stage-1 signatureMargin 0
  rejection at train error 0, spending zero probes);
  program-margin A 7/8, B 6/8; forgetting 0 on all 8 sequences,
  A-after identical, retention identical. Continual label
  unchanged as previously scoped.

All 15 registered acceptance checks passed.

## Probe cost (counted, per subset)

Only stage-1-accepted searches spend. Native searches spending
probes: OOG 3/40, in-grammar 8/8, noisy 16/16, continual A 8/8,
continual B 7/8; shuffled 0/72. Total oracle queries 336, exactly
8 per spending search (42 searches), mean 8, max 8. Stage-2
evaluations on spending searches: rival re-scoring dominates —
OOG rivalSearch 4,964,652 + rivalSignature 1,152 +
probeSelection 5,755 on stage-1 5,103,573 (active total
10,075,132); in-grammar 13,239,072 + 4,544 + 15,320 on
13,616,739 (26,875,675); noisy 26,478,144 + 6,784 + 30,680 on
27,228,404 (53,744,012); continual A 13,239,072 + 3,328 + 15,365
on 13,611,704 (26,869,469); continual B 11,584,188 + 3,456 +
13,385 on 11,911,305 (23,512,334). A spending search roughly
doubles its evaluation count because stage 2 re-scores the full
grammar; no efficiency claim. Oracle queries are acquisition
cost reported separately, never folded into evaluations and never
scored as held-out.

## Calibration and reading

Train meanAbsError still does not separate false accepts
(0.1389-0.1944) from noisy true accepts; probeMeanAbsError does
on these seeds (vetoed 0.875-1.25 vs every final-accepted seed
exactly 0), but the veto margin is thin in structure: each veto
rests on a single probe point with abs error 7-10 while the
other 7 probes agree exactly, so the mean-over-8 criterion
crosses 0.5 only because that one disagreement is large. A
misspecification whose largest selected-point disagreement were
<= 4 in total would pass. Probe points concentrate on pool
boundary rows/columns (e.g. z=10, x=-10) despite the diversity
rule, as declared in advance. What was learned vs stored: the
accepted program is induced from acquisition examples; probes add
8 counted oracle answers per accepted search used only for the
accept/abstain decision, not refit; the stored report (program,
rivals, probes, finalAccept) round-trips identically. External
contribution: none; llm_assisted NOT RUN. Infrastructure
(storage/retrieval/retention identity) and cognitive figures
(acceptance/veto rates) are reported separately above; neither
upgrades the other.

## Label and limitations

PARTIALLY VERIFIED, scoped strictly to an active-discrimination
stage after the frozen signature rule (meanAbsError <= 0.5,
signatureMargin >= 1) in which up to 8 counted clean-oracle probes
at maximal accepted-vs-rival disagreement points in [-10,10]^2,
disjoint from acquisition and held-out inputs, with
probeMeanAbsError <= 0.5 required for final acceptance, controls
final false acceptance at rate <= 1/8 overall and per
out-of-grammar family on 40 fresh seeds (step_select 16) from
these families and retains final acceptance at rate >= 7/8 on 16
fresh seeds under this integer-noise model at this grammar size
(45,969 candidates, 36 examples), shadow only. Previous cycles'
labels stand as recorded; general native learning NOT VERIFIED.

Limitations as registered: clean oracle only (noisy-oracle
querying untested and would veto true programs at an unmeasured
rate); probe pool extends into the extrapolation region with
querying rights assumed, not established (acquisition-square-only
pooling is a weaker separate test); rivals are in-grammar only,
so a misspecification agreeing with the accepted program on all 8
selected points passes; 0/40 bounds the rate only to Wilson upper
0.0876 overall / 0.1936 step_select; budget 8, rival count 4,
pool bound 10, diversity 3, and both 0.5 tolerances are
designer-chosen; retrieval/empty/baseline MAE controls are weak
on the MAE scale. Falsifiers for any wider reading: a final false
accept above the per-family bounds on fresh seeds, noisy-oracle
veto of true programs, or probe-pool restriction to the
acquisition square collapsing the veto.

Instinct package item13 added; independent review still required,
no verdict claimed. Next step is chosen under the continuous-cycle
protocol including mainline reconciliation: this research
branch's result gets an explicit integration/rejection/
consolidation decision in cycle-state, and the single
continuation belongs to the mainline integration track.
