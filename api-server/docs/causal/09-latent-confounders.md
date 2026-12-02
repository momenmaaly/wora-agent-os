# 9. Third mission — causal discovery when a variable is missing

**Status:** executed. Criteria and implementation committed in `275accc`; the numbers below were
produced afterwards and committed separately, so the ordering is visible in history.
**Artefact:** `docs/causal/causal-latent.json`
**Run:** `npm run proof:causal:latent` (~0.8 s, CPU only)

---

## 9.1 The gap this closes

Missions 1 and 2 built a learner whose every assumption is written down, and one of those
assumptions is the permissive one: **causal sufficiency** — no unobserved common cause among
the modelled variables. It is stated in the catalog entry, the limitations list and the docs.

It was also never enforced, and that is the problem. The tool accepted data, searched, and
returned a directed graph. Nothing in the output distinguished

> `x5 → x0` because x5 causes x0

from

> `x5 → x0` because some variable nobody measured causes both.

Those two worlds produce the same conditional independences. The second one produced a
*direction* in the output anyway. A caller acting on that graph would intervene on x5 and see
nothing move, and the tool would have no way of having warned them.

So the capability gap is not "learn better graphs". It is: **the system asserted a direction it
could not know, and gave the caller no signal that it was guessing.** That is the failure mode
this mission is about, and it is the one that matters most for an agent that acts on its own
conclusions.

## 9.2 What was built, and what is not claimed

`api-server/src/os/causal-latent-lab.ts` (new), plus a real `causal.interventional` tool that
the catalog had been advertising since the last integration without the tool existing.

**Learner.** Conditional-independence skeleton over partial correlations, sound unshielded-
collider orientation, and circles everywhere the data do not determine a mark. One intervention
is spent on the highest-degree variable; a shift in a neighbour under `do(target)` licenses a
tail at the target, and its absence licenses an arrowhead.

**Not claimed:** none of this is novel. It is FCI-style PAG reasoning — Spirtes, Glymour and
Scheines; Zhang (2008) for MAG/PAG completeness; interventional variants by Javidian and
Valtorta. The scientific content of this mission is the *measurement* and the *refusal
semantics in the product*, not the algorithm.

**What is deliberately absent.** Reachability rules R2–R4 and the possible-d-sep refinement are
not implemented. The consequence is stated rather than hidden: observation alone leaves most
marks undetermined, so definite directions come from experiments.

## 9.3 What was declared before measuring

`LATENT_CRITERIA` and `LATENT_SEEDS` in the module, committed in `275accc`.

| Element | Value |
|---|---|
| Seeds | 1009, 1013, 1019, 1021, 1031, 1033, 1039, 1049, 1051, 1061, 1063, 1069 — disjoint from missions 1–2 |
| Samples | 900 per graph, 6 observed nodes, 3 latent variables generated and then **dropped before the learner sees them** |
| Significance | α = 0.01 for every conditional-independence test |
| Dev family | `confounded-pair` (1 directed edge + 1 confounded pair) |
| Unseen holdout families | `latent-mediator`, `mixed`, `no-latent` (control), `fully-confounded` (falsification control) |
| Arms | `naive-sufficient` (the existing learner), `conservative` (abstain), `fci-lite` (observational), `fci-lite-interventional` (budget 1) |
| Soundness threshold | ≤ 0.1 false directions per graph, and ≥ 0.25 fewer than the baseline |
| Controls | no invented confounding on the latent-free family; no direction at all on the fully confounded family; the baseline must still be *good* where latents are absent |

That last control was added on purpose. A benchmark that makes its baseline look stupid by
starving it is not evidence of anything, so the run asserts the opposite: on `no-latent`, the
old learner must still be competent.

## 9.4 Result — 13/13 checks, accepted

Per graph, averaged over 12 seeds × 5 families (60 graphs).

| Architecture | Interventions | False directions | Reversed | Correct | **Precision** | Circles |
|---|---|---|---|---|---|---|
| `naive-sufficient` | 0 | 1.400 | 1.217 | 1.983 | **43.1 %** | 0.00 |
| `conservative` (abstain) | 0 | 0.000 | 0.000 | 0.000 | — | 9.13 |
| `fci-lite` | 0 | 0.000 | 0.000 | 0.000 | — | 7.80 |
| `fci-lite-interventional` | 1 | 0.000 | 0.000 | 0.883 | **100 %** | 5.72 |

Read it as two separate facts, because they are two separate claims.

**The old learner answers every time and is wrong more often than right.** Of the directional
claims it makes, 43.1 % are correct. It is not merely uncertain; it is confidently wrong, and
nothing in its output says so. `reversed` (truth `a → b`, claimed `b → a`) is the statistical
half of this: 1.217 per graph, versus 0.000 for either latent-aware arm.

**The new learner makes no claim it cannot support, and one experiment buys real answers.**
Observation alone leaves it with circles — it recovers the skeleton and the unshielded
colliders, and refuses the rest. With a single intervention it produces 0.883 correct
directions per graph at 100 % precision, and its circles drop from 7.80 to 5.72.

The per-family detail shows where the old learner fails and where it does not:

| Family | `naive-sufficient` correct / false | `fci-lite` false |
|---|---|---|
| `no-latent` (control) | 4.00 / 0.00 | 0.00 |
| `confounded-pair` | 1.58 / 1.00 | 0.00 |
| `latent-mediator` | 2.42 / 1.00 | 0.00 |
| `mixed` | 1.92 / 2.00 | 0.00 |
| `fully-confounded` | 0.00 / 3.00 | 0.00 |

The baseline is exact on the latent-free control — so its errors elsewhere are caused by the
latents, not by a weak implementation. And on `fully-confounded`, every single direction it
asserts is wrong (3.00 of 3.00). That column is the mission in one line.

**What is *not* a win.** `fci-lite` gets 0.000 correct directions. Observationally, the
abstaining baseline and the latent-aware learner score identically on direction accuracy. The
advantage is not "it finds more right answers from observational data" — it does not. It is:
it does not invent wrong ones, it reports what remains undetermined, and it names the variable
whose experiment would resolve the most. Only the interventional arm turns ambiguity into
answers.

## 9.5 What changed after the first run — full disclosure

Two things I got wrong, both found by running the benchmark rather than by reading the code.

1. **A rule I implemented was unsound.** I applied a version of the reachability rule "R1"
   (arrow at γ, α and β non-adjacent, γ–β adjacent ⇒ arrowhead at β). On the `no-latent`
   control it produced a bidirected mark on **5 of 6 edges of a fully directed graph** — it
   invented confounding where there was none. The rule as I wrote it is wrong: a sound form
   needs circle-mark preconditions I had not implemented. It was removed rather than patched,
   and there is now a regression test (`collider orientation is sound`) that fails if it
   returns. The module header records why.

2. **The first informativeness criterion was stated on the wrong arm.** I had declared it on
   the observational arm. It failed: 0.000. That is a *true statement* about collider-only
   orientation, not a bug — but the criterion was measuring the wrong thing, because withholds
   are the design. It now reads on the interventional arm. Both the original failure and this
   correction are reported here rather than quietly deleted.

Two counters were also added after the first run, because the first version of the table could
have misled:

- `falseDirectional` (truth confounded, learner asserts a direction) is **structural**: a
  learner with no bidirected mark *must* convert every confounded edge into a direction, so on
  these graphs it is exactly the number of confounded edges — 1.400 for any seed. It is
  reported as a capability gap, and a separate `reversed` counter carries the statistical
  claim.
- `precision` was added because recall alone rewards recklessness: a learner that never claims
  a direction can never be wrong, and the abstaining arm would look perfect.

The `holdout-families-unseen` check was also tightened: it had validated the declared
constants rather than what the seeds actually generate, and every seed includes the dev family
as an in-distribution control. It now checks every seed's generated families.

## 9.6 Limitations

- **Synthetic only.** Linear-Gaussian, 6 nodes, 3 latents, 900 samples. No real interventions
  from WORA traffic exist to test against.
- **The latent assumption is declared by the caller, not detected.** The tool does not test
  whether confounding is present; it trusts a flag. Getting that flag wrong in either
  direction produces the corresponding failure.
- **Observation alone is nearly uninformative**, by construction. If a caller cannot
  experiment, this capability is close to saying "unknown" more honestly — which is worth
  something, but it is not discovery.
- **One intervention, one node, one target-selection heuristic** (highest ambiguity). No
  comparison against random targeting was run for this mission, so no claim about *which*
  experiment is best is made here.
- **No external oracle.** Baselines are re-implementations inside this module, which is weaker
  than comparing against `pcalg`/`causallearn`.
- **Developer visibility.** The agent that wrote the criteria could see the benchmark. The
  mitigations are structural (falsification controls, a baseline-honesty check, disclosed
  post-hoc changes), not procedural independence.

## 9.7 Integration

- `causal.interventional` is now a **real tool**. The algorithm catalog had been advertising
  that id since the previous integration while `getTool()` could not resolve it — the catalog
  test failed on it, which is how it was found. The tool recovers the exact ground-truth graph
  from observational + interventional data on a generated 8-node chain, and its `do(x0)` effect
  estimate correctly leaves x5 (a *cause* of x0) at ≈ 0 (−0.003).
- New catalog entry `causal-latent-discovery`, same tool, different precondition. The
  sufficient-variable entry excludes itself here: its own precondition is "no unobserved common
  causes". Selection is by declared assumption, not preference.
- `hasLatentConfounders` feature: with latents declared, a causal request is **scoped-partial
  instead of unsupported**, because an adjacency plus a named experiment is still a usable
  answer. Without latents and without an intervention the gap stays explicit and unsupported.
- Scientific catalog: method `latent-aware-causal-discovery`, status `partial`, reachable from
  `selectScientificMethod`. It was initially unreachable — both causal methods shared one
  algorithm id, so selection could never surface it. That was fixed rather than left as a
  registration-only entry.
- Self-improvement: evaluator `causal-latent-architecture` and `seedCausalLatentResearch`,
  wired into the worker tick next to the interventional seeder, linked to a durable master
  objective and milestone.

## 9.8 Next capability gap

The learner still assumes the mechanism does not change: `beta` is fixed for the whole sample.
Real systems drift, and a model learned before a regime change is confidently wrong afterwards
— the same failure class as 9.1, one level up: *the system asserts a stable causal fact about a
world that has stopped being stable.* The next mission is non-stationary / regime-change causal
transfer: detect that the identified structure no longer explains the data, and say which
edges were withdrawn rather than continuing to serve them.
