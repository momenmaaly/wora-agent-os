# 1. Research gap report — WORA cannot reason about interventions

**Date:** 2026-12-02
**Branch:** `arena/35aeeda5-wora-agent-os`
**Base:** merge of `refs/arena-inspect/issue32` (`63d7de5`, OpenHands' latest R&D-readiness branch) into the Arena branch. `main` is still `a1ca08c` and does not contain any of this code.

---

## 1.1 The gap is declared by WORA's own code, not imported from a wish list

This gap was not chosen because causal inference is fashionable. It was read out of the
current implementation. Every claim below is a citation to code in this repository at the
commit named above; none of it comes from documentation.

| Evidence | Location | What it says |
|---|---|---|
| Capability registry refuses the request | `api-server/src/os/algorithms.ts:698` | `if (f.problemType === 'causal_analysis') return unsupported('causal inference');` |
| Capability registry refuses the requirement | `api-server/src/os/algorithms.ts:688-691` | `['causal_analysis', …].includes(requirement)` → `causal_analysis: 'causal inference'` marked unsupported |
| Planner refuses to make causal claims | `api-server/src/os/algorithms.ts:360, 367, 639` | six separate guarantees of the form "it is not a causal claim", "Do not accept the forecast as evidence of a causal mechanism" |
| World models are blocked, not started | `api-server/src/os/asi-program.ts:410-411` | `{ id: 'world-models', title: 'World models and verifier-coupled planning', status: 'blocked' }` |
| The world-model route needs owner-approved GPU | `api-server/src/os/asi-hypotheses.ts:178` | `paidCompute: ['Owner-approved GPU hours for world-model training', …]` for `asi-h-world-model-planning` |

So WORA currently has exactly two positions on causal questions: *refuse the request*
(`unsupported`), or *specify a hypothesis and block it* on GPU budget. There is no third
position, and there is no native capability that answers "what happens to Y if I change X".

## 1.2 What the research kernel does instead — and why that is a gap, not a substitute

The 227 files under `api-server/src/os/` contain a genuinely substantial research kernel:
durable master missions, open-ended architecture discovery, procedural generalisation,
continual adaptation with knowledge revision, cross-domain structural representation
transfer, language discovery, and a research-loop concurrency/lease layer.

All of it reasons **associationally**. `cross-domain-lab.ts` transfers *structure* that
predicts well in a new domain; `continual-lab.ts` adapts to distribution shift;
`generalization-lab.ts` tests held-out task families. None of these can represent the
difference between

- "X and Y co-vary, and a model that uses X predicts Y", and
- "setting X changes Y".

That difference is not a nuance. A system that cannot represent it will happily recommend
an action because it predicts the outcome, when the association is produced by a common
cause or by the outcome causing the predictor. The registry's blanket `unsupported` is
therefore honest, and it is also the single largest hole in the "native intelligence"
track: every other capability in the kernel composes with causal structure, and none of
them can supply it.

## 1.3 Why this is the right next gap, and not a harder one

Candidate gaps were compared against four filters: (a) it must be declared incomplete by
the code, (b) it must be testable without GPU, network, provider calls or paid resources,
(c) it must produce a number that can be compared to an explicit baseline, and (d) it must
not require duplicating the mission runtime, database, scheduler or worker.

Causal discovery from interventions is the only candidate that passes all four:

- (a) `unsupported('causal inference')`, and `world-models` blocked at the program level.
- (b) The linear-Gaussian interventional setting is closed-form algebra — no training.
  The entire prototype is arithmetic over samples; no model weights, no provider call.
- (c) The baseline is not a strawman and the metric is not invented by the candidate:
  Markov equivalence gives an *analytic* chance level (see §5) that any non-intervening
  learner is pinned to.
- (d) It stores results through the existing `knowledge.ts` and `mission-runtime.ts`;
  it adds no table, queue, scheduler or worker.

## 1.4 The specific sub-question this mission attacks

"Can interventions help at all" is settled science — a single intervention breaks
orientation ties that no amount of observational data can break. The open engineering
question, and the one that costs real money in an agent, is different:

> **Given a budget of one or two interventions, which one do you run?**

That is the question this mission measures. It is where a native implementation either
earns its place in WORA or does not.

## 1.5 Prior art, stated plainly

The algorithmic principle used here is **not** novel. It is established literature:

- P. Spirtes, C. Glymour, R. Scheines, *Causation, Prediction, and Search* (2000) — PC and
  the observational equivalence class.
- D. Chickering, "Optimal structure identification with greedy search", JMLR 2002 — GES,
  score-equivalence, the CPDAG.
- J. Pearl, *Causality* (2000) — do-calculus and intervention semantics.
- F. Eberhardt, R. Scheines, "Interventions and causal inference", Philosophy of Science
  2007 — which interventions identify which structures.
- A. Hauser, P. Bühlmann, "Characterization and greedy learning of interventional Markov
  equivalence classes of DAGs", JMLR 2012 (GIES), and the same authors' "Two optimal
  strategies for active learning of causal models from interventions" — selecting
  interventions to separate members of the current equivalence class.
- M. Silander, P. Myllymäki, PMLR 2006 — exact structure learning by dynamic programming
  over subsets, used here for the eight-node baseline.
- J. Peters, D. Janzing, B. Schölkopf, *Elements of Causal Inference* (2017).

(Hauser & Bühlmann's 2012 JMLR paper was re-verified online in this session; the remaining
references are standard works cited from memory and were not re-fetched. No claim in this
document depends on a page number.)

**What is therefore claimed as contribution, and what is not.**

- *Not claimed:* the invention of equivalence-class-based intervention targeting. The
  candidate policy is a re-implementation of a known principle.
- *Claimed:* a native, dependency-free implementation that fills a hole WORA's own code
  declares; a benchmark whose acceptance criteria live outside the implementation and
  which returns **NOT ACCEPTED** on the one claim that does not hold up; and a measured
  statement of *where* targeting matters (tight budget) and *where it does not*
  (saturated budget, and the `bow` family).
