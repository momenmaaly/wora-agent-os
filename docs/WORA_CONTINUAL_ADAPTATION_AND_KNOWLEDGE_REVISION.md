# WORA Personal — Continual Adaptation, Knowledge Revision and Learning Without Forgetting

Phase 3 of the WORA Personal research program. It continues the persisted mission `generalization.continual-adaptation` from commit `db81ee8`.

The implementation is native: no external model, paid provider, production database or deployment.

## 1. Question

> Can WORA acquire, revise, retain and reuse knowledge when the task distribution changes, without catastrophic forgetting or uncontrolled negative transfer?

The research also asks whether the existing schema library is the right final architecture. It is not assumed to be.

## 2. Audit at `db81ee8`

The Phase 1 and Phase 2 work was re-read before implementation:

- Phase 2 schema library, procedural generator, fixed/memory/affine/majority baselines.
- Persisted candidate `generalization.continual-adaptation` with a one-hour cooldown.
- Durable worker, mission runtime, self-improvement queue, `os_artifacts`, audit and master-mission link.
- The Phase 2 next objective was the persisted continual-adaptation mission.

Phase 3 reuses those systems and adds a sequential continual lab. It does not create a parallel research program.

## 3. Sequential stages and distribution shifts

`continual-lab.ts` generates five stages per seed:

| Stage | Shift | Development | Hidden holdout |
|---|---|---:|---:|
| stable | baseline distribution | 10 | 5 |
| sudden | new parameters from an independent seed | 10 | 5 |
| gradual | mixture of two independent distributions | 10 | 6 |
| reversal | output sign reversal on the same task families | 10 | 5 |
| new-family | unseen deep compositions plus ambiguous and unsupported tasks | 10 | 14 |

Five independent seeds: `11, 29, 47, 71, 101`.

Development and holdout task ids are disjoint in every stage. Candidate construction sees development examples only. Holdout inputs and expected outputs stay in the evaluator.

The reversal stage keeps the original family labels and changes the target concept by negating outputs. This is a genuine concept reversal, not a renamed task.

## 4. Architectures compared

| Architecture | Mechanism |
|---|---|
| `fixed-search` | enumerative search per task; no learning |
| `schema-library` | one global fragment library learned sequentially |
| `contextual` | separate libraries selected by development validation |
| `counterexample` | global library plus counterexample-driven revision records |
| `episodic` | nearest stored program, no symbolic library |
| `hybrid` | context libraries + guarded global fallback + revision + episodic fallback |
| `majority` | most frequent development output |

The fixed-search baseline is not weakened. The hybrid was not assumed to win; it had to beat the strongest baseline on hidden holdouts.

### Hybrid details

- Context libraries isolate stages and preserve earlier knowledge.
- A global library is retained as a fallback for current-stage prediction.
- A **guarded update** keeps a prior solution when it still validates on development evidence. Only tasks that are not covered use the new solution.
- Counterexample revision appends a new version and marks the prior program `superseded`. Historical versions are never deleted.
- Episodic retrieval is a fallback only when the symbolic paths fail validation.

## 5. Results

Five seeds, 150 shifted hidden tasks (stages 1–4):

| Architecture | Shifted solved | Adaptation gain | Retention drop | Negative transfer | False confident | Correct abstention |
|---|---:|---:|---:|---:|---:|---:|
| **hybrid** | **92/150** | **-1** | **2** | **2** | **0** | **10/10** |
| schema library | 85/150 | -4 | 6 | 6 | 0 | 10/10 |
| counterexample | 85/150 | -4 | 6 | 6 | 0 | 10/10 |
| contextual | 81/150 | 14 | 2 | 2 | 0 | 10/10 |
| fixed search | 63/150 | 0 | 0 | 0 | 0 | 10/10 |
| episodic | 14/150 | -2 | 8 | 8 | 0 | 10/10 |
| majority | 14/150 | 1 | 3 | 4 | 10 | 0/10 |

The hybrid beats the strongest baseline, the global schema library, by 7 shifted tasks and beats fixed search by 29.

### Per-stage hybrid aggregate

| Stage | Pre solved | Post solved | Total | Adaptation gain | Detection cases | Retention drop | Negative transfer |
|---|---:|---:|---:|---:|---:|---:|---:|
| stable | 14 | 17 | 25 | +3 | 0 | 0 | 0 |
| sudden | 19 | 18 | 25 | -1 | 2 | 1 | 1 |
| gradual | 22 | 22 | 30 | 0 | 3 | 1 | 1 |
| reversal | 16 | 16 | 25 | 0 | 3 | 0 | 0 |
| new-family | 36 | 36 | 70 | 0 | 5 | 0 | 0 |

Detection is counted when pre-learning hidden accuracy is below 80% for a stage/seed pair. The hybrid detects 13 of 20 shifted stage/seed cases.

Adaptation gain is near zero because the guarded hybrid often already solves part of a shifted stage with validated prior knowledge. This is transfer, not evidence that no learning happened. The contextual architecture, which does not use the guarded global fallback, shows +14 adaptation gain but a lower final score.

## 6. Knowledge revision

The hybrid produced:

- **345 revision records**
- **154 superseded versions**
- historical versions preserved with reason, stage, context and counterexamples

Revision records include expected and predicted values on development counterexamples. A superseded program is not deleted or silently overwritten. The artifact and audit log retain the history.

The revision mechanism is local and deterministic. It does not call an external model or install untrusted code.

## 7. Failures and rejected approaches

1. **Global schema pollution**
   - A single global library learned shifted and reversed programs into the same context.
   - Result: 6 retained-task regressions and 6 negative transfers.
   - Resolution: context isolation plus a guarded fallback.

2. **Unguarded overwrite**
   - Replacing a validated program with a new program reduced performance on a shifted stage.
   - Resolution: keep the prior solution when it still validates; learn only the remaining tasks.

3. **Episodic-only retrieval**
   - Solved 14/150 shifted tasks with 8 retained-task regressions.
   - Rejected as the candidate; retained as a reported baseline.

4. **Hybrid without guarded updates**
   - Higher variance and false confidence before validation gating.
   - Resolution: validation-aware fallback and abstention on ambiguity.

5. **Near-zero adaptation gain**
   - The guarded hybrid often transfers rather than relearns.
   - This is reported as a limitation, not hidden. The next mission targets transfer across structurally different domains.

## 8. Independent evaluation

- Five independent seeds.
- Candidate construction sees development tasks only.
- Hidden stage holdouts are disjoint from development ids.
- Strong baselines include fixed search, global schema, contextual, counterexample, episodic and majority.
- Calibration is measured on ambiguous and unsupported tasks.
- Retention is measured before and after every stage.
- Negative transfer is measured as a previously correct task becoming wrong.
- Replay reproduces seed 11 stage metrics.
- All failures are reported.

Acceptance checks passed:

- candidate beats fixed search: 92 versus 63;
- candidate beats the strongest baseline: 92 versus 85;
- retention drop ≤ 2;
- negative transfer ≤ 2;
- false confident = 0;
- correct abstention = 10/10;
- revision history exists with superseded versions;
- reproducible;
- no holdout leakage;
- independent verification passed.

The `multiple-seeds` check requires five seeds in production. Tests use two seeds for speed; the proof uses five.

## 9. Autonomous continuation

The worker seeds the persisted continual mission from the active master objective. The proof does **not** register the candidate by hand.

Verified:

1. Active master objective “Continual adaptation and knowledge revision”.
2. Worker calls `seedContinualResearch` and creates `generalization.continual-adaptation`.
3. Worker runs the five-seed evaluation; cycle accepted.
4. Master milestone and `continual.evaluated` event persist.
5. A cross-domain follow-up is persisted with a one-hour cooldown.
6. A normal-clock restart does not run it early.
7. A restart with `WORA_SELF_IMPROVEMENT_NOW_MS` two hours ahead runs the next mission automatically.
8. Two cycles complete; the master mission stays active; SQLite integrity is `ok`.

The injected clock is an accelerated test mechanism. It is not real elapsed-time operation.

## 10. APIs and storage

- `GET /api/os/continual-lab`
- `POST /api/os/continual-lab/run` — owner/admin only
- Self-improvement evaluator `continual-architecture`
- Existing `generalization-architecture` candidates with focus `continual-adaptation` route to the continual lab

New evaluations use `os_artifacts` kind `continual-evaluation`. No schema migration or second database was added. Master linkage uses the existing mission tables.

## 11. Next objective

The first continual cycle persisted:

- **Key:** `generalization.cross-domain-representations`
- **Question:** Can WORA transfer representations across structurally different domains rather than only numeric feature schemas?
- **Hypothesis:** Relational and context-aware representations improve transfer to domains with different feature semantics while preserving calibration.
- **Cooldown:** one hour

After that mission runs, the queue persists its own next objective. The loop does not stop at a fixed cycle count.

## 12. Honest limitations

- Synthetic procedural tasks only.
- Domains share a numeric feature interface; this is feature-schema transfer, not natural-language or perceptual transfer.
- The operator library is supplied; fragments, parameters, context selection, revisions and guarded updates are learned.
- The hybrid has near-zero pre-to-post gain because validated prior knowledge already covers part of each shift.
- Two retained-task regressions and two negative transfers remain in the five-seed aggregate.
- Two worker cycles are a bounded proof, not sustained autonomy.
- The cooldown proof uses an injected future clock.
- No external model, paid provider, deployment or production database was used.
- This is not AGI evidence and does not claim autonomous scientific discovery.

## 13. Commands

```bash
cd api-server
npm run proof:continual
npm test
npm run typecheck
npm run build
```

Evidence: `docs/evidence/continual-adaptation-proof-2026-12-01.json`.
