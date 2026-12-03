# 4. Automated tests and reproducible benchmarks

## 4.1 How to reproduce everything

```bash
cd api-server
npm ci                       # once; 247 packages
npm run proof:causal         # full benchmark, ~70 s, exits 1 when a check fails
npm run proof:causal -- --json docs/causal/causal-proof.json
npx tsx --test src/os/causal-lab.test.ts    # 12 tests, ~5.4 s
npx tsc --noEmit             # typecheck
```

**Environment note.** On this sandbox the *full* `npm test` run has pre-existing failures in
`src/runtime/runtime.test.ts` (browser and process-provider tests) because no Chromium
executable is installed — `No Chromium executable was found. Set
WORA_BROWSER_EXECUTABLE_PATH or install Chromium.` They are unrelated to this work: the
diff against the `issue32` base is one added line in `package.json` plus new files, and
`runtime.test.ts` is byte-identical. `npx tsc --noEmit` is clean on the whole project.

The proof script is deterministic: identical seeds, identical data streams, identical
numbers on every run. The only fields that differ between runs are `elapsedMs` and
`createdAt`, which is why the determinism test compares results with those two fields
removed.

## 4.2 Benchmark configuration (fixed in code, not per run)

| Parameter | Value | Rationale |
|---|---|---|
| Nodes | 8 | At 5 nodes, two distinct interventions resolve essentially the whole class and the task saturates (§4.4) |
| Samples per dataset | 900 | 300 was too thin at 8 nodes: skeletons carried spurious edges and the comparison became noise |
| Holdout families | `chain`, `collider`, `confounder`, `bow` | Never used in development; `diamond` is the only dev family |
| Seeds | 12: 11, 29, 47, 71, 101, 131, 151, 173, 197, 223, 251, 277 | Fixed by a power argument before the headline run (a sign test needs ~12 informative pairs for 80 % power against a 70/30 split) |
| Budgets | 0, 1, 2, 3 | 1 is the tight regime; 3 is the saturation check |
| Max parents | 3 | Sparse-graph assumption, declared |
| BIC penalty multiplier | 2 | Calibrated on skeleton recovery; **shared by every architecture**, so it cannot favour the candidate |
| PC alpha / max conditioning set | 0.01 / 2 | Conventional |

## 4.3 The twelve tests, and what each one pins down

| # | Test | What it prevents |
|---|---|---|
| 1 | Seeds carry one dev family and four unseen holdout families; graphs acyclic and deterministic | Holdout leakage; non-reproducible graphs |
| 2 | **Node labels are permuted so index order cannot leak causal direction** | A benchmark where "orient by index" silently recovers the truth — this was a real defect (§4.3 defect 2) |
| 3 | An intervention clamps its target exactly and propagates to descendants | The sampler bug in defect 1 |
| 4 | Observational data alone cannot orient a chain; the class stays wide | A benchmark whose "hard" case is secretly easy |
| 5 | The collider family has zero ambiguity, for all 12 seeds | The null control must stay null |
| 6 | Exact search recovers the skeleton of an unseen graph, but orientation is still a coin flip | A baseline weak enough to make the candidate look good |
| 7 | Interventional mean effects match an exact path expansion | Silent errors in `meanEffects` |
| 8 | **Every architecture sees the identical observational sample** | The RNG confound in defect 3 |
| 9 | Evaluation is deterministic for a seed and architecture | Hidden nondeterminism |
| 10 | Interventions beat observational at budget 1 while `active-blind` does not | The claim, plus the ablation that isolates evidence from targeting |
| 11 | The harness refuses to certify a thin run (2 seeds) and records why | A harness that passes because it was asked to |
| 12 | `causalSnapshot` exposes criteria without running the benchmark | Criteria drifting into the implementation |

Test 11 is the important one for the mission constraint "the candidate must not define its
own evaluation criteria". It asserts that a deliberately under-powered run comes back
`accepted: false` with the `seeds` check failed and the reason in the evidence string, and
that a knowledge record is still written.

## 4.4 Defects found and fixed while building this — the design search

These are reported because a benchmark whose history is hidden is not evidence. Each
defect produced plausible-looking numbers; each was caught by a control, not by intuition.

**Defect 1 — the sampler clamped after propagation.** `sampleCausal` computed every node
from its parents and *then* overwrote the target. Children were therefore generated from
the pre-intervention regime, so the interventional data was consistent with no DAG.
Symptom: structural error *rose* with the number of interventions (SHD 3.10 → 7.45), with
reversals growing monotonically. Fixed by clamping inside the topological sweep. Caught by
asking why more information made things worse — a question that only has a technical
answer, never a scientific one.

**Defect 2 — node labels were topological.** Graphs were numbered in causal order, so a
CPDAG completion rule of "orient undirected edges from low index to high" recovered the
truth by construction. Every abstaining baseline looked clairvoyant. Fixed by permuting
labels per graph; test 2 pins it. This one would have silently inverted the entire
conclusion, in the candidate's favour.

**Defect 3 — the RNG seed included the architecture and budget.** `mulberry32(seed * 31 +
budget * 17 + architecture.length)` gave each arm a *different* observational sample, so
every comparison was unpaired against a different draw of the data. Symptom: differences
between arms that changed direction when the arm names changed length. Fixed by seeding on
the graph instance only; test 8 pins it. This was the single largest variance reduction in
the study.

**Defect 4 — hill climbing got stuck and inflated the candidate.** Measuring the baseline
honestly revealed extra edges (up to 3.9 per graph) and a score that preferred the true DAG
without ever reaching it. Exact subset-DP search replaced it. Effect: the *baseline*
improved from SHD 3.20 to 2.50 and extra edges went from 1.30 to 0.00 per graph. The
candidate's apparent advantage shrank — which is the correct direction for a benchmark to
push.

**Defect 5 — mixed-sign BIC reading.** An earlier analysis read `localBic(4,[2,6]) =
-784.2` as *better* than `-811.4` and concluded the scorer was broken. Lower is better for
this score; the scorer was right. Recorded because the mistake was in the analysis, not the
code, and it is the kind of error that produces confident nonsense.

**A design decision that also changed the numbers:** the probe set for effect-prediction
error is fixed to all nodes. An earlier version averaged only over nodes the policy had
*not* intervened on, which rewarded targeting for selecting easy probes rather than for
learning a better model.

## 4.5 The design search over benchmark size

Measured with the final code (exact search, permuted labels, penalty 2) on the first six
seeds, SHD averaged over the four holdout families:

| Nodes | Samples | Analytic chance | Observational | Active @ b=1 | Random @ b=1 | Verdict |
|---|---|---|---|---|---|---|
| 5 | 300 | 1.50 | 1.33 | 0.42 | 0.42 | **Saturated** — one intervention resolves the class for either policy; the interesting question disappears |
| 6 | 600 | 1.88 | 1.71 | 0.21 | 0.58 | A gap is visible but the graphs are small and the class narrows quickly |
| 8 | 900 | 2.63 | 2.88 | 0.54 | 1.50 | **Chosen** — 5.25 orientation-ambiguous edges on average, one intervention cannot exhaust them |

Two things in this table are worth stating rather than hiding:

1. At 5 nodes the two policies tie exactly. That configuration was discarded *because* it
   flatters random targeting, not because it flattered the candidate.
2. At 8 nodes the exact observational baseline sits slightly **above** the analytic chance
   level (2.88 vs 2.63), because it occasionally commits to a skeleton error on top of the
   unavoidable orientation coin flip. That is the honest position of a strong baseline and
   it is why the candidate is compared to the analytic chance level and to the baseline
   separately.
