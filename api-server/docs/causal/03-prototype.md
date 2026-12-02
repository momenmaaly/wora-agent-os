# 3. Working prototype in WORA

**Files added (all new; no existing WORA file was modified except one line in `package.json`):**

| Path | Lines | Role |
|---|---|---|
| `api-server/src/os/causal-lab.ts` | ~1 300 | The lab: graph generator, sampler, interventional BIC scorer, exact structure search, PC baseline, equivalence-class machinery, targeting policies, metrics, evaluation harness, knowledge/mission integration |
| `api-server/src/os/causal-lab.test.ts` | ~230 | 12 tests, ~5.4 s |
| `api-server/src/scripts/causal-proof.ts` | ~90 | Reproducible benchmark; `npm run proof:causal` |
| `api-server/package.json` | 1 line | `"proof:causal": "tsx src/scripts/causal-proof.ts"` |

No table was created, no migration written, no worker, queue or scheduler introduced. The
lab borrows the existing database, knowledge store and master-mission runtime.

## 3.1 Why it is zero-dependency

Everything is closed-form algebra over samples:

- Sampling from a linear-Gaussian SCM: topological sweep, Box–Muller noise.
- Local score: ordinary least squares with intercept, solved by Gaussian elimination with
  partial pivoting, wrapped in an extended-BIC penalty.
- Conditional independence (PC baseline): partial correlation from the inverse of a
  correlation submatrix, Fisher z-test, `erf` by Abramowitz–Stegun 7.1.26.
- Exact structure search: subset DP over `2^n` predecessor sets, then a second DP over
  orderings. For eight nodes this is microseconds.

There is no provider call, no network access, no GPU, no model weights and no external
package. `runCausalEvaluation` reports `native: true`, `externalModelRequired: false`.

## 3.2 The candidate, stated as an algorithm

```
learn(graph, policy, budget):
    data ← [ observational(900) ]                       # one stream, shared by all policies
    hypothesis ← exactDag(data)                         # global BIC optimum, ≤ 3 parents

    repeat budget times:
        if policy is active:
            target ← argmax over nodes of
                     Σ_{j ≠ node} Var_{M ∈ MEC(hypothesis)} [ E[j | do(node = 1), M] ]
        else:
            target ← uniform over not-yet-intervened nodes
        data ← data + interventional(900, do(target = 1))
        if policy is not blind:
            hypothesis ← exactDag(data)                 # revision of the hypothesis
        else:
            hypothesis ← exactDag([data[0]])             # interventional rows withheld

    return hypothesis, predicted effects
```

Three properties are worth naming because they are what makes the measurement mean
something:

1. **The clamp happens before descendants are generated.** `do(X = v)` replaces X's
   mechanism and *then* children are drawn. An earlier version clamped after propagation,
   producing samples inconsistent with every DAG under do-calculus; see §4.3.
2. **The score is interventional, not pooled.** For child `c`, rows from a dataset where
   `c` was the intervention target are excluded from `c`'s regression, because that
   dataset replaced exactly `c`'s mechanism.
3. **Revisions are visible.** `revisions` counts how often the hypothesis changed after
   seeing interventional data — the self-correction signal, per graph.

## 3.3 What is deliberately *not* in the prototype

- No latent confounders (would need FCI/RFCI), no cycles, no selection bias.
- No continuous-valued or multi-target interventions; each intervention is a single-node
  clamp to `+1`, one at a time.
- No non-linear mechanisms — the score is Gaussian, so the world is linear-Gaussian by
  construction. This is a scope restriction, disclosed, not a hidden assumption.
- No "real" data. Everything is synthetic, because WORA has no intervention logs, and
  inventing a data source would have been the dishonest option.

## 3.4 Public surface

```ts
// generation and sampling
generateCausalSeed(seed)            → { dev, holdout, noiseControl }
sampleCausal(graph, n, rng, do?)    → { rows, intervention, value }

// estimation
exactDag(datasets, nodes)           → parents            (exact, ≤14 nodes; greedy fallback above)
pcCpdag(rows, alpha, maxCondition)  → { directed, undirected }
cpdagOf(parents)                    → Cpdag              (exact, via equivalence-class enumeration)
mecMembers(parents, cap)            → number[][][]       (the whole class, bounded)
mecDisagreement(parents, data, node) → number
chooseActiveTarget(parents, data, used) → node
meanEffects(parents, beta, cause, value) → number[]

// measurement
learnCausal(graph, architecture, budget, seed) → CausalOutcome
structuralMetrics(graph, outcome)   → shd, missing, extra, reversed, ambiguity, …
evaluateCausalSeed(seed, architecture, budget) → CausalSeedResult
pairedContrast(seeds, budget, candidate, baseline, baselineBudget?) → PairedContrast
runCausalEvaluation({ workspaceId, seeds?, budgets? }) → CausalEvaluation
causalSnapshot(workspaceId)         → the pre-registered criteria, without running anything
```

`runCausalEvaluation` writes one knowledge record per run — `proven_improvement` when
every check passes, `failed_approach` when it does not — and emits a master-mission event
if one is active. Both are advisory: a failure to record never invalidates a measurement.

## 3.5 Cost

| Operation | Cost |
|---|---|
| Full benchmark, 12 seeds × 6 architectures × 4 budgets, 4 holdout graphs | ~70 s, single core, ~40 MB |
| The 12-test suite | ~5.4 s |
| One `evaluateCausalSeed` (4 graphs) at budget 1 | ~0.6 s |

Nothing here needs a machine larger than the one that ran it.
