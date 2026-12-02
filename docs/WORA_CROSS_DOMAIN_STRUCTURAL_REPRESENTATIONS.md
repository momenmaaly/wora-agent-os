# WORA Personal — Cross-Domain Structural Representations and Transfer

Phase 4 of the WORA Personal research program. It continues the persisted mission `generalization.cross-domain-representations` from commit `e959623`.

Native implementation. No paid API, GPU, external model, production database or deployment.

## 0. Phase 3 evidence reconciliation

Before Phase 4, two Phase 3 discrepancies were reconciled without changing the original artifact.

Original artifact: `docs/evidence/continual-adaptation-proof-2026-12-01.json`
Reconciliation: `docs/evidence/phase3-continual-reconciliation-2026-12-01.json`
Report: `docs/WORA_PHASE3_EVIDENCE_RECONCILIATION.md`

Findings:

- **175 versus 150:** 175 is the all-stage hidden total including the 25 stable-stage tasks. 150 is the shifted-stage-only denominator used by the architecture comparison.
- **+2 versus -1:** +2 is the sum of all per-stage adaptation gains including stable +3. -1 is the shifted-stage-only aggregate.
- Both pairs are different metric windows, not calculation errors. The original artifact is preserved with its SHA-256 recorded.

Exact reconciliation:

| Metric | Value |
|---|---:|
| all-stage hidden tasks | 175 |
| all-stage post solved | 109 |
| shifted-stage hidden tasks | 150 |
| shifted-stage post solved | 92 |
| stable-stage hidden tasks | 25 |
| stable-stage post solved | 17 |
| all-stage adaptation gain sum | +2 |
| shifted-stage adaptation gain sum | -1 |

## 1. Question

Can WORA discover and reuse representations across structurally different domains with different feature semantics, rather than relying on a shared numeric feature interface?

The benchmark was not weakened to make this true. Domains use genuinely different payloads and different predicate computations.

## 2. Domains

| Domain | Payload | Role | Example structural predicates |
|---|---|---|---|
| graph | directed graph nodes and edges | seen / training | connected, symmetric, acyclic, reachable, invertible, bounded |
| sequence | symbol sequence | seen / training | ordered, symmetric, periodic, balanced, stable |
| grid | binary matrix | seen / training | connected, symmetric, reachable, closed, bounded |
| logic | CNF clauses over three variables | **unseen holdout** | satisfiable/invertible, unit-free/stable, implication acyclic, reachable contradiction |
| planning | state-transition graph | **unseen holdout** | reachable goal, acyclic, closed, reversible/symmetric |
| math | integer | **unseen holdout** | ordered digits, symmetric, periodic, invertible mod 10, prime/stable |

The candidate trains on graph, sequence and grid only. Logic, planning and mathematics are unseen domains.

The candidate does not receive the latent label formula. Domain adapters expose a generic relational predicate set; the candidate discovers compositions of those predicates. This is a supplied relational basis, not a supplied final representation vocabulary. Predicate ablations test which parts matter.

## 3. Data and leakage control

Five independent seeds: `11, 29, 47, 71, 101`.

Per seed:

- 90 training tasks: 30 each from graph, sequence and grid.
- 30 seen-domain hidden tasks: 10 each.
- 15 unseen-domain adaptation examples: 5 each from logic, planning and math.
- 30 unseen-domain hidden tasks: 10 each.
- 30 structurally novel tasks: 5 each from all six domains, one ambiguous/null task per domain.

Five-seed denominators:

| Set | Tasks |
|---|---:|
| seen hidden | 150 |
| unseen hidden | 150 |
| novel tasks | 150 |
| novel scored (non-null) | 120 |
| ambiguous null opportunities | 30 per evaluation, 60 across zero-shot and adapted |
| training | 450 |
| unseen adaptation examples | 75 |

Development and holdout ids are disjoint. Candidate construction sees development examples only. Hidden labels remain in the evaluator.

## 4. Architectures compared

| Architecture | Representation | Learning |
|---|---|---|
| `majority` | none | most frequent development label |
| `numeric-flat` | fixed 8-number vector of domain aggregates | nearest class centroid |
| `episodic` | predicate vector memory | nearest predicate-set neighbour |
| `per-domain` | separate symbolic formula per domain | domain-specific rule |
| **`relational-transfer`** | **shared symbolic formula over generic predicates** | **rule learned across seen domains, applied to unseen domains** |
| `relational-context` | shared + per-domain formulas | context-specific rule selection |
| `relational-hybrid` | shared + per-domain + episodic + legacy shared | ensemble vote |

The rule learner enumerates boolean literals and depth-2 conjunctions/disjunctions. It selects by validation accuracy with a simplicity tie-break. It does not receive the latent formula.

No neural architecture was added. There is no evidence that a neural model would improve this small synthetic benchmark, and the instruction not to assume a neural network is an improvement is respected.

## 5. Results — five seeds

Candidate: `relational-transfer`.

| Architecture | Seen zero-shot | Seen adapted | Unseen zero-shot | Unseen adapted | Retention drop | Negative transfer | Adaptation gain | False confident |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **relational-transfer** | **143/150** | **144/150** | **124/150** | **140/150** | **-1** | **1** | **+16** | **60/60** |
| episodic | 143/150 | 144/150 | 123/150 | 128/150 | -1 | 0 | +5 | 60/60 |
| majority | 128/150 | 128/150 | 118/150 | 118/150 | 0 | 0 | 0 | 60/60 |
| per-domain | 140/150 | 140/150 | 118/150 | 112/150 | 0 | 0 | -6 | 60/60 |
| numeric-flat | 52/150 | 100/150 | 62/150 | 90/150 | -48 | 6 | +28 | 60/60 |
| relational-context (ablation) | 143/150 | 144/150 | 124/150 | 140/150 | -1 | 1 | +16 | 60/60 |
| relational-hybrid (ablation) | 143/150 | 145/150 | 124/150 | 133/150 | -2 | 0 | +9 | 60/60 |

Definitions:

- **Seen zero-shot:** seen-domain hidden solved before any unseen adaptation.
- **Seen adapted:** seen-domain hidden solved after adding unseen adaptation examples.
- **Unseen zero-shot:** unseen-domain hidden solved before adaptation.
- **Unseen adapted:** unseen-domain hidden solved after five examples per unseen domain.
- **Retention drop:** seen zero-shot solved minus seen adapted solved. Negative means improvement.
- **Negative transfer:** seen examples correct zero-shot but wrong after adaptation.
- **Adaptation gain:** unseen adapted minus unseen zero-shot.
- **False confident:** predictions on ambiguous null novel tasks. There are 30 null opportunities per evaluation, 60 across zero-shot and adapted.

The candidate beats the strongest baseline, episodic retrieval, by **12 unseen tasks** after adaptation and by **22** over majority. It beats per-domain by **22** and numeric-flat by **50**.

Zero-shot unseen improvement over episodic is only **1 task** (124 vs 123). This is a real limitation and is the next research objective.

### Per-domain candidate results

| Domain | Role | Zero-shot | Adapted |
|---|---|---:|---:|
| graph | seen | 48/50 | 48/50 |
| sequence | seen | 45/50 | 45/50 |
| grid | seen | 50/50 | 50/50 |
| logic | unseen | 34/50 | 45/50 |
| planning | unseen | 50/50 | 50/50 |
| math | unseen | 40/50 | 45/50 |

Logic and mathematics are where adaptation contributes most. Planning transfers zero-shot on this generator.

## 6. Ablations

### Component ablations

- `relational-context` ties the candidate at 140/150 adapted unseen.
- `relational-hybrid` drops to 133/150 because the legacy shared vote overrides newer evidence.
- `per-domain` drops to 112/150 because no rule exists for unseen domains.
- `episodic` reaches 128/150.
- `numeric-flat` reaches 90/150 and loses 48 seen tasks after adaptation.

The simplest architecture, shared relational transfer, is the candidate. Extra context and hybrid machinery did not add measurable value in this benchmark.

### Predicate ablations

Removing one predicate from the formula search and retraining the shared rule:

| Predicate removed | Adapted unseen | Drop |
|---|---:|---:|
| bounded | 128/150 | 12 |
| ordered | 132/150 | 8 |
| reachable | 133/150 | 7 |
| invertible | 134/150 | 6 |
| stable | 138/150 | 2 |
| balanced | 139/150 | 1 |
| connected, symmetric, periodic, acyclic, unique, closed | 140/150 | 0 |

`bounded`, `ordered`, `reachable` and `invertible` are the representations that contribute most across the five latent formulas. Some predicates are irrelevant to particular seed formulas, so their aggregate drop is zero; this is expected and reported rather than hidden.

## 7. What was discovered

- A shared rule over generic structural predicates, learned only from graph, sequence and grid development examples.
- Compositions such as `connected AND NOT periodic`, `symmetric OR ordered`, `acyclic XOR unique`, `balanced AND closed`, `reachable OR stable`, `invertible AND NOT bounded`, and `unique AND bounded` are selected per seed by validation.
- The candidate applies the learned composition to unseen logic, planning and mathematics.
- Predicate ablations identify which structural properties carry the transfer.

The base predicate vocabulary is supplied by the domain adapters. The candidate discovers the task-relevant composition, not the base vocabulary. This is a smaller claim than open-ended representation invention.

## 8. Negative transfer and calibration

- Negative transfer: **1 seen task** across five seeds.
- Retention drop: **-1** (one more seen task solved after adaptation).
- False confidence: **60/60** ambiguous novel opportunities. The candidate does not abstain.
- No calibrated abstention is claimed. This is a known gap and is part of the next objective.

## 9. Autonomous research proof

The worker seeded the persisted cross-domain mission from the active master objective. The proof did not register the candidate manually.

Verified:

1. Active master objective “Cross-domain structural representations”.
2. Worker creates `generalization.cross-domain-representations`.
3. Worker runs the five-seed evaluation; cycle accepted.
4. Master milestone and `cross-domain.evaluated` event persist.
5. Next objective `generalization.zero-shot-structural-transfer` is persisted with a one-hour cooldown.
6. A normal-clock restart does not run it early.
7. A restart with `WORA_SELF_IMPROVEMENT_NOW_MS` two hours ahead runs the next mission automatically.
8. Two cycles complete; master mission stays active; SQLite integrity is `ok`.

The injected clock is an accelerated test mechanism, not real elapsed-time operation.

## 10. APIs and storage

- `GET /api/os/cross-domain-lab`
- `POST /api/os/cross-domain-lab/run` — owner/admin only
- Self-improvement evaluator `cross-domain-architecture`
- Existing `generalization-architecture` candidates with focus `cross-domain` route to the cross-domain lab

No schema migration or second database was added. Evaluations use `os_artifacts` kind `cross-domain-evaluation`. Master linkage uses existing mission tables.

## 11. Unresolved intelligence gaps

1. **Zero-shot structural transfer is weak.** The candidate is only +1 over episodic retrieval without adaptation examples.
2. **Calibrated abstention is missing.** False confidence is 60/60 on ambiguous novel tasks.
3. **The relational predicate basis is supplied.** Inventing new predicates from raw structure remains open.
4. **Natural language and perception are absent.** This is feature-schema and symbolic-structure transfer, not language or vision.
5. **Causal and interventional transfer are absent.** The benchmark does not test interventions or counterfactual world models.
6. **Compositional unseen combinations are not isolated.** Novel holdouts test structural novelty, not all combinations of known predicates.
7. **Neural-relational hybrids are untested.** No neural model was added because no evidence justified one here.
8. **The proof is bounded.** Two worker cycles are not sustained autonomy.

## 12. Next persisted objective

- **Key:** `generalization.zero-shot-structural-transfer`
- **Question:** Can WORA transfer structural representations to unseen domains without any domain-specific adaptation examples?
- **Hypothesis:** A relational abstraction with calibrated novelty detection closes the small zero-shot gap over episodic retrieval while preserving retention.
- **Evaluator:** `cross-domain-architecture`, focus `zero-shot`
- **Cooldown:** one hour

## 13. Commands

```bash
cd api-server
npm run proof:cross-domain
npm run evidence:reconcile-phase3
npm test
npm run typecheck
npm run build
```

Evidence: `docs/evidence/cross-domain-structural-transfer-proof-2026-12-01.json`.
