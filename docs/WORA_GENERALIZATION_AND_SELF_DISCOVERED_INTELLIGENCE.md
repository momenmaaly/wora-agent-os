# WORA Personal — Generalization and Self-Discovered Intelligence

Phase 2 of the WORA Personal research program. It continues from commit `215abdd` and the Phase 1 open-ended architecture result. The implementation is native: no external model, paid provider, production database or deployment.

## 1. Question

Phase 1 discovered a parameterized macro and fitted affine operations inside a supplied list-operation vocabulary. Phase 2 asks a different question:

> Can WORA discover reusable internal representations from examples, reuse them across procedurally generated problem families, and retain them while learning new families?

This is a controlled research instrument, not an AGI claim.

## 2. Audit of Phase 1

The implementation and evidence were re-checked before extending them:

- `open-ended-lab.ts` discovers `drop(k) > sortAsc` by anti-unification and learns `3x+2` / `4x-1` from demonstrations.
- The combined cycle scored 11/11 development, 6/6 hidden holdout and 4/4 on the deeper transfer suite.
- Candidates are persisted as `os_artifacts`; the worker claims them transactionally.
- The worker restart proof persisted two accepted cycles and preserved master-mission evidence.
- The master mission was linked through an objective, milestone and `architecture.evaluated` event.

Phase 2 preserves those capabilities and adds a new evaluator, lab and proof. It does not replace the Phase 1 evidence.

## 3. Procedural evaluation

`generalization-lab.ts` generates independent development and holdout sets from five seeds: `11, 29, 47, 71, 101`.

Each seed produces:

- 16 development tasks;
- 13 holdout tasks;
- 6 deep composition tasks;
- one misleading task;
- one ambiguous task whose correct behaviour is abstention;
- one unsupported task whose correct behaviour is abstention;
- five problem domains: list, math, logic, state and relational.

Development and holdout instances use separate RNG streams and disjoint task ids. Candidate construction receives development examples only. Holdout seeds, inputs and expected outputs stay in the evaluator.

The generator is deterministic. The same seed reproduces the same tasks and predictions.

## 4. Domains and representations

Domains share a numeric feature interface but differ in feature semantics:

| Domain | Feature source |
|---|---|
| list | raw values |
| math | arithmetic sequence values |
| logic | bits |
| state | state, action, cost and capacity |
| relational | degree, neighbour count, component size and edge count |

The learner is not given the domain name, latent schema or expected output.

The supplied operator vocabulary includes affine maps, sort, take, drop, cumulative sum, differences, threshold, parity, square, absolute value and scalar reductions. The **operator library is supplied**. The lab discovers:

- which operator fragments recur;
- their parameter slots and fitted parameters;
- which fragments transfer to another domain;
- when a task is ambiguous and abstention is correct.

Discovered fragments are anti-unified from solved development programs. A fragment is retained only after it passes a held-out development validation example. This distinguishes a reusable representation from a spurious program that merely fits one training set.

## 5. Competing architectures

The same procedural holdouts are scored for five architectures:

| Architecture | Mechanism |
|---|---|
| `schema-library` | meta-learner that discovers fragments, fits parameters and reuses them |
| `fixed-search` | enumerative search per task, no retained representations |
| `memory-nearest` | nearest development example |
| `affine-only` | affine first-feature rule only |
| `majority` | most frequent development output |

The fixed-search baseline is not weakened. The candidate can reach deeper compositions only by composing retained fragments with a bounded local search.

## 6. Results

Five seeds, 65 holdout tasks:

| Metric | Schema library | Fixed search | Memory | Affine only | Majority |
|---|---:|---:|---:|---:|---:|
| Hidden solved | **40/65** | 35/65 | 6/65 | 25/65 | 8/65 |
| Deep composition solved | **11/30** | 8/30 | 1/30 | 7/30 | 2/30 |
| Cross-domain correct reuse | **16** | 0 | 0 | 0 | 0 |
| Cross-domain uses | 17 | 0 | 0 | 0 | 0 |
| Correct abstention | **10/10** | 10/10 | 0/10 | 10/10 | 0/10 |
| False confident answers | **0** | 0 | 10 | 0 | 10 |
| Retained after later learning | **47** | 35 | 6 | 25 | 8 |
| Retention drop | **0** | 0 | 0 | 0 | 0 |
| Negative transfer | 1 | 0 | 0 | 0 | 0 |
| Programs searched | 1,192,373 | 385,049 | 220,514 | 23,772 | 220,514 |
| Evaluation time | ~0.8 s | ~0.2 s | ~0.1 s | <0.01 s | ~0.1 s |

The candidate beats fixed search on hidden tasks and on deep composition. It reuses learned fragments in 17 cross-domain uses, 16 of which are correct. The one negative transfer is reported rather than hidden.

Retention is measured by keeping previously solved programs and checking that they remain available after later domains are learned. The candidate has no retention drop.

## 7. Failures and corrections

1. **Spurious library fragments**
   - An early library learned fragments from three-example development tasks and underperformed fixed search (31/65 versus 34/65).
   - Correction: five development examples plus two validation examples; a fragment is learned only if it passes validation.
   - The fixed-search baseline was not changed.

2. **Ambiguous equal-input tasks**
   - If all development inputs are identical, several programs fit and no evidence distinguishes them.
   - Correction: the learner detects the condition and abstains. The ambiguous task expects abstention.

3. **Negative transfer**
   - One cross-domain fragment use was wrong across the five seeds.
   - The failure is recorded in evidence and bounded in the acceptance check. It is not hidden.

4. **Misleading examples**
   - A sorted training distribution can make a shallow `take` program fit while the holdout needs `sort`.
   - The candidate prefers retained library fragments; fixed search chooses the shallow program and fails the misleading task.

## 8. Continual and meta-learning evidence

The evaluation processes domains sequentially. After each domain, development tasks update the fragment library, then holdout tasks are scored. Later domains reuse fragments learned earlier. Retention is checked against the stored solved programs.

Measured:

- 16 correct cross-domain reuses from 17 uses;
- 47 retained solves after all domains;
- 0 retention drop;
- 0 false confident answers;
- 10/10 correct abstentions;
- 11/30 deep tasks versus 8/30 for fixed search.

This is feature-schema transfer across controlled domains. It is not evidence of natural-language, perceptual or open-world cross-domain intelligence.

## 9. Autonomous continuation

The worker now seeds the first generalization candidate from the active master objective. The proof does **not** register the candidate by hand.

Sequence verified by `proof:generalization`:

1. An active master mission owns the objective "Generalization and self-discovered intelligence".
2. The worker starts, calls `seedGeneralizationResearch`, and creates `generalization.phase2.v1`.
3. The worker evaluates it; the cycle is accepted.
4. Results persist and link a completed master milestone and `generalization.evaluated` event.
5. A follow-up `generalization.continual-adaptation` candidate is persisted with `availableAt` one hour later.
6. A normal-clock worker restart does not run the follow-up early.
7. A restart with `WORA_SELF_IMPROVEMENT_NOW_MS` set two hours ahead claims and evaluates it automatically.
8. A second cycle is accepted and the next follow-up is persisted.
9. The master mission remains active; SQLite integrity is `ok`.

The proof runs two worker cycles and two restarts. It is bounded evidence, not sustained autonomy.

## 10. APIs and storage

- `GET /api/os/generalization-lab`
- `POST /api/os/generalization-lab/run` — owner/admin only
- `POST /api/os/self-improvement/candidates` accepts evaluator `generalization-architecture` and the new focus values
- `selfImprovementTick` accepts an injectable `now`; the worker also reads `WORA_SELF_IMPROVEMENT_NOW_MS`

New artifacts use the existing `os_artifacts` table with kind `generalization-evaluation`. No schema migration or second database was added.

The master mission uses the existing `os_master_missions`, `os_master_mission_objectives`, `os_master_mission_milestones` and event tables.

## 11. Security

- No external model, network call or paid provider.
- Candidate construction cannot see holdout instances.
- Evaluation checks development/holdout id separation.
- Artifacts pass through `redactSecrets`; the proof checks for credential signatures.
- Mutation endpoints require owner/admin.
- No untrusted package, install script or plugin code is executed.
- The operator library and synthetic generator are local, bounded and deterministic.

## 12. Commands

```bash
cd api-server
npm run proof:generalization
npm test
npm run typecheck
npm run build
```

Evidence: `docs/evidence/generalization-phase2-proof-2026-12-01.json`.

## 13. Remaining gaps and next mission

Remaining gaps:

- Shared numeric feature interface, not raw perception or natural language.
- Supplied operator vocabulary.
- Synthetic tasks and five seeds, not a broad benchmark.
- Bounded two-cycle autonomy.
- One measured negative transfer.
- No neural, differentiable or retrieval-augmented candidate yet.

Next mission:

- **Key:** `generalization.continual-adaptation`
- **Question:** Can the schema library adapt to a changing procedural distribution without forgetting earlier domains?
- **Hypothesis:** Domain-aware schema validation and counterexample-guided retirement reduce negative transfer while preserving retention.
- **Focus:** `continual-adaptation`
- **Cooldown:** one hour
- **Evidence on completion:** retention before/after, negative transfer, adaptation to the newest domain and independent replay.

The loop persists the next objective automatically. It does not stop at a fixed number of cycles and does not claim success before the evaluator passes.

## 14. Phase 3 continuation

The persisted `generalization.continual-adaptation` mission is implemented in `continual-lab.ts`. It adds sequential stable, sudden, gradual, reversal and unseen-family stages, five independent seeds, hidden stage holdouts, context-specific libraries, guarded updates and append-only revision records.

Across 150 shifted hidden tasks the guarded hybrid solved 92 versus 85 for the strongest global schema baseline and 63 for fixed search. Retention drop was 2, negative transfer 2, false confident 0, correct abstention 10/10. The hybrid produced 345 revision records and 154 superseded versions.

Honest boundary: the hybrid's pre-to-post adaptation gain is -1 because guarded prior knowledge already solves part of each shift. This is transfer, not evidence of strong relearning. See `docs/WORA_CONTINUAL_ADAPTATION_AND_KNOWLEDGE_REVISION.md` and `docs/evidence/continual-adaptation-proof-2026-12-01.json`.
