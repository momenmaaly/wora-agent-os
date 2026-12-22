# Sprint Day 5 — Generalization / transfer T0–T3 (evidence)

Run id: transfer-day5-2026-12-22T09:38:41.593Z. Preregistration sha256
`fb7d818be0971013af312cdf770f354d68243e0d9d5714fa86e364d797ba8f4e`
(16628 B), frozen before implementation/data; PREREG.md unedited, no
amendments. Seed formula:
`seed(kind,i) = uint32BE(SHA256("wora-sprint-day5-transfer-v1:" + kind + ":" + i))`.
Environment: node v24.22.1, linux/x64, 4 cpus, 4 workers. Started
2026-12-22T09:38:41.593Z, finished 2026-12-22T09:47:52.203Z, wall
550.6 s (cap 4 h). Acceptance B imported from the actual runtime
module path `../../api-server/src/os/substrate-learning.ts`; in
staging that file and `substrate.ts` are copied from
runtime-learning-staging mirroring the repo layout so the import path
matches the repo. Branch (repo landing): `research/transfer-day5`
stacked on `integration/runtime-learning-day4`; integration decision
CONSOLIDATE evidence, no merge to main, no activation.
`llm_assisted` NOT RUN (no-spending, never simulated). T3c NOT RUN
(adapter-assisted/deferred, excluded from native claim).

Pipeline validated before the frozen run on disjoint smoke seeds
(domain `wora-sprint-day5-transfer-smoke-v1`, 42 tasks, hard gates
PASS, 95.9 s; smoke output is not evidence) and `test.mjs` (7 checks
passed). The frozen seed set was run once.

## HARD GATE FAILURE — no arm scores emitted

Gate G3 failed: shuffled solved = 1 on T0 (frozen bound 0 every
tier). Per preregistration section 4, a hard-gate failure stops the
run with nonzero exit and no arm scores are emitted. Accordingly
results.json carries provenance, the design-input table, gate
figures, storage and wrong/random library records, and the gate
failure — per-task arm rows, summaries, criteria and tier labels are
suppressed. All tier claims from this run are therefore NOT VERIFIED
(run invalid under its frozen gates), regardless of any arm outcomes
computed internally. A redesigned rerun needs a new preregistration
before data; no threshold weakening after results.

Cause, from deterministic gate-arm forensics (shuffled arm only,
recomputed after the failure to distinguish implementation bug from
genuine gate behaviour; no claim-arm scores extracted): task t0-35,
family gated, truth params [-1,-1,1,5], i.e.
f(x,z) = max(-x,-z) + min(x,z) + 5 = 5 identically, since
max(-x,-z) = -min(x,z). The truth is a degenerate constant function
(design table: T0 gated degenerate-constant fraction 1/16 = 0.0625).
All 36 training outputs are 5, so label shuffling is the identity
(shuffle label agreement 36/36, distinct training outputs 1);
acceptance B stage-1 accepted the constant program
bilinear [0,0,0,5] (meanAbsError 0, signatureMargin 36, 8 oracle
probes, probeMeanAbsError 0, path stage1_octant), held-out 40/40.
This is genuine mechanism behaviour on a degenerate draw, not an
implementation defect. Degenerate draws are disclosed and scored
under the frozen rule, never dropped or re-drawn.

## Gates (printed before arm accuracy)

- G1 certificates: T2 G0 non-equivalence 96/96 (0 matching of 45,969
  G0 programs each on [-15,15]^2: 96/96); T1 representability
  certification computed 32/32 (representable 32). PASS.
- G2 leakage: acquisition/held-out direct-input overlap 0, exact-key
  hits 0, probe inputs disjoint from acquisition and held-out direct
  inputs (violations 0), seed formula re-verified 256/256 rows,
  derived seeds distinct 562/562, library reload identical true,
  tamper rejected true. Composition/aggregation (x,z) pairs
  coinciding with training inputs (descriptive, not direct held-out
  inputs): 591. PASS.
- G3 degenerate rates: empty excess-over-mode pooled by tier
  {"t0":-0.0383,"t1":-0.0359,"t2":-0.0458,"t3a":-0.0523,"t3b":-0.0555};
  shuffled pooled
  {"t0":-0.0770,"t1":-0.0680,"t2":-0.0563,"t3a":-0.0820,"t3b":-0.0703};
  per-family max empty 0, shuffled -0.0292 (bounds pooled <=0.025,
  per family <=0.05 — both satisfied); shuffled solved by tier
  {"t0":1,"t1":0,"t2":0,"t3a":0,"t3b":0} (bound 0 every tier —
  FAILED on T0, see cause above); shuffled final false acceptance on
  T2 0. FAIL.
- G4 binding constraints: max oracle probes per acceptance-B call 16
  (budget 8 + follow-up/ambiguity as implemented); max reuse-stage
  evaluations 694,026, max discovery-stage evaluations 3,999,978
  (cap 4,000,000/task-stage; budget-exhausted stages 454 — cap
  binds, budget_exhausted is an abstention outcome, counted); max
  stage wall 4,871 ms (cap 120,000 ms — untested, never binds);
  library sizes canonical 11, discovery 429; total counted
  evaluations 4,871,428,941 vs envelope 3,000,000,000 (ENVELOPE
  EXCEEDED — reported; the binding cap is wall <= 4 h per prereg
  section 1, wall was 550.6 s); peak RSS 532,090,880 B.
- G5 exercised minima (claim gates, computed; labels not assigned
  because the hard gate failed): T1 representable 32 (>=20: true),
  reuse-only vs from-scratch differing predictions 32 (>=8: true);
  T2 stage-1 false accepts 6 (>=3 for veto sub-claim: true); T3a
  surface changed 32/32 (>=24: true); T0 extrapolation exercised per
  family {"bilinear":16,"modular":16,"gated":16,"quadratic":16}
  (>=8/family: true).

## Labels

- T0: NOT VERIFIED (hard gate G3 failed; no arm scores emitted).
- T1: NOT VERIFIED (same).
- T2: NOT VERIFIED (same); veto sub-claim NOT VERIFIED (same,
  although the G5 exercised minimum was met: stage-1 false accepts 6).
- T3a: NOT VERIFIED (same). T3b: NOT VERIFIED (same).
- T3c: NOT VERIFIED (NOT RUN, adapter-assisted/deferred).
  llm_assisted: NOT RUN (no-spending; never simulated).
- General native learning: NOT VERIFIED (one seed set in any case;
  ceiling would have been PARTIALLY VERIFIED scoped per tier).
  T0/T1 success is not general intelligence.

## Four capabilities, infrastructure vs cognitive, native vs external

- Storage (infrastructure): canonical 11-term library serialized
  125 B, sha256
  `fbd4aceed8af6cfc25f8a22443487ca4f27cdccb69dff69a9ffcb92eb6e8f07b`,
  fresh-process reload identical true, tamper rejected true.
  PARTIALLY VERIFIED scoped (infrastructure only; gate G2 figures).
- Retrieval: not scored (arm scores suppressed). NOT VERIFIED.
- Acquisition: not scored (arm scores suppressed); T2 mechanism
  attribution not emitted. NOT VERIFIED.
- Native learning (general): NOT VERIFIED. Native vs external:
  supplied (designer G0 exhaustive) and supplied-oracle arms are
  external/designer contribution, never blended into native scores;
  no scores of either kind are emitted from this run. Infrastructure
  (storage, serialization, worker execution) reported separately
  from cognitive results.

## Costs

- Carried acquisition fixed cost 45,020,896 evaluations (PR #79,
  counted in full, not re-spent); amortization/break-even not
  emitted (arm scores suppressed).
- Total counted evaluations 4,871,428,941 (envelope exceeded, see
  G4); wall 550.6 s end-to-end including setup/screening/
  verification; peak RSS 532,090,880 B. Evaluation counts
  descriptive; no efficiency claim.
- Wrong library (T1): ["(abs(z)-z)","(z-abs(x))","(z-sq(z))","1",
  "max((1-z),x)","min((x-1),1)","min((x-z),1)","min(sq(x),sq(z))",
  "sq((abs(x)+z))","x","z"]. Random library: ["((1+z)*x)",
  "((x+x)*x)","(1-1)","(abs(z)+sq(x))","(max(x,z)-x)","(min(1,x)+z)",
  "1","min(1,min(x,z))","min(1,x)","x","z"].

## Implementation notes (disclosed, pre-data unless stated)

- Counting convention copied from functional-coverage lib.mjs:
  nativeDiscovery evaluations include 429-library setup evaluations
  in every call and count n examples per candidate combination.
  Per-task-stage cap 4,000,000 evaluations; budget_exhausted is an
  abstention outcome (454 stages), counted and reported in G4.
- Abstaining arms predict constant 0 for held-out accuracy; solved
  requires acceptance plus held-out 40/40 (T3b >=38/40).
- Workers receive training examples, held-out direct inputs only as
  acceptance-B probe exclusions, and a truth descriptor solely to
  wire the counted clean-truth oracle callback; learner arms receive
  examples + oracle callback only. Held-out answers never enter a
  worker; scoring is parent-side.
- Post-failure reporting changes only (no mechanism/gate/data
  change, frozen run not repeated): verify.mjs gained a
  hard-gate-failure branch recomputing the gate headline numbers
  from results.json; this EVIDENCE.md was written from results.json
  gate figures plus the shuffled-arm forensics above.

## Reproduction

```
node experiments/transfer-day5/test.mjs
node experiments/transfer-day5/run.mjs --smoke --out /tmp/transfer-day5-smoke.json
node experiments/transfer-day5/run.mjs 2>&1 | tee experiments/transfer-day5/run.log
node experiments/transfer-day5/verify.mjs
```

Negatives preserved as they fall; no threshold weakening after
results. Gate figures and provenance are in results.json; run.log
carries the gate-first console record including the nonzero exit.
