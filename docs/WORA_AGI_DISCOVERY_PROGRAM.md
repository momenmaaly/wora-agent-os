# WORA Personal — Autonomous AGI Discovery & Architecture Program

Status: first native architecture baseline implemented and measured (2026-12-01)
Related: `docs/WORA_ASI_DISCOVERY_PROGRAM.md`, `docs/WORA_AUTONOMOUS_SELF_IMPROVEMENT.md`
Code: `api-server/src/os/architecture-lab.ts`

## 1. Objective and honesty boundary

The objective is to discover, design, build and independently evaluate candidate general-intelligence architectures. WORA must not treat orchestration of external LLMs as evidence of a native architecture, and must not call a small benchmark “AGI”.

The program therefore separates three claims:

| Claim | Evidence required |
|---|---|
| Capability | A task family is solved above a declared baseline, with holdout tasks and replayable outputs. |
| Architecture | The mechanism is implemented in WORA and the evaluator is independent of the learner. |
| Generality | Transfers to families the designer did not tune on. This is not established by the current lab. |

The current lab establishes only a narrow capability and an architecture baseline.

## 2. Native architecture lab v1

`architecture-lab.ts` implements a non-LLM learner:

- a deterministic DSL of 20 list primitives;
- bounded breadth-first program synthesis to depth 3;
- three candidates: identity baseline, nearest-memory baseline, native program synthesis;
- six development tasks and five hidden holdout tasks;
- independent verification that replays every reported program.

No model, embedding, paid provider or network call is used. The lab runs inside the API/worker process in milliseconds.

## 3. Measured results (2026-12-01)

| Candidate | Dev solved | Holdout solved |
|---|---|---|
| `identity-baseline` | 0/6 | 0/5 |
| `nearest-memory-baseline` | 0/6 | 0/5 |
| `native-program-synthesis-v1` | 6/6 | 4/5 |

Verification passed: prediction shape, task identity, correctness recomputation and program replay.

The one holdout failure is useful. The task requires “unique sorted, then reverse”. The learner found `dedupe`, which fits both training examples but fails the unseen test input. This is a real generalization failure, not a scoring bug, and it is why the holdout exists.

## 4. What this does and does not show

It shows:

- WORA can learn a small program from examples without a model;
- the evaluator is independent and can catch a plausible but wrong hypothesis;
- a native candidate can beat trivial baselines on held-out tasks.

It does not show:

- general intelligence;
- transfer outside list transformations;
- language, perception, planning or open-world learning;
- that external LLMs are unnecessary for WORA’s product work;
- that three self-improvement cycles constitute sustained autonomy.

## 5. Next experiments

Each experiment must include a baseline, a holdout and a failure analysis before it is called an improvement.

1. **Compositional generalization**: train on primitive pairs and test on unseen compositions. Measure exact-program recovery and output accuracy separately.
2. **Hypothesis preference**: compare shortest-program, reusable-primitive and counterexample-guided preference. The `dedupe` failure is the first regression case.
3. **Abstraction learning**: let the learner define a new primitive from solved sub-programs, then test whether it reduces search on unseen tasks without overfitting.
4. **Memory and transfer**: persist learned programs and test reuse on related task families with a held-out family.
5. **Native world model**: a deterministic transition model with planning, evaluated against a reactive baseline on held-out trajectories.
6. **Calibration**: measure whether the learner knows when its program is likely wrong; prefer abstention over a confident wrong answer.
7. **Hybrid boundary**: test whether external models help only as research instruments, with the native evaluator still deciding acceptance.

## 6. Evaluation integrity rules

- The learner never sees holdout expected outputs.
- The evaluator recomputes correctness and replays programs.
- Baselines run on the same tasks.
- A failure is recorded, not hidden or relabeled.
- A small sample is labeled small.
- No claim of AGI, ASI, ACI or “general intelligence” is made from this lab.
- External models are optional and must not be required to run the native evaluation.

## 7. API and operations

| Method | Path | Access |
|---|---|---|
| GET | `/api/os/architecture-lab` | Workspace read |
| POST | `/api/os/architecture-lab/run` | Owner/admin |

Runs persist as `os_artifacts` kind `architecture-evaluation`, write a knowledge record and an audit event. The self-improvement proof embeds one run in `docs/evidence/self-improvement-proof-2026-12-01.json`.

## 8. Known limitations

- The task suite is hand-authored and tiny.
- The DSL is fixed; the learner cannot invent primitives yet.
- Search is bounded and may miss deeper programs.
- The holdout is not adversarially generated.
- The lab is not connected to the product’s general task execution; it is a controlled research instrument.
- No safety claim is made beyond process isolation, bounded inputs and deterministic evaluation.

## 9. Phase 1 open-ended representation result (2026-12-01)

The fixed-primitive lab now has a successor research instrument: `open-ended-lab.ts`. It keeps a supplied base vocabulary but discovers:

- a parameterized macro `drop(k) > sortAsc`, anti-unified from `drop(2) > sortAsc` and `drop(3) > sortAsc`; and
- affine operations `3x+2` and `4x-1`, fitted exactly from demonstrations.

Measured on 11 development tasks and 6 hidden holdout tasks:

| Candidate | Development | Hidden holdout |
|---|---|---|
| Fixed primitives | 9/11 | 4/6 |
| Discovered macro + learned affine | 11/11 | 6/6 |

The candidate retained 11/11 after the holdout, abstained correctly on an unsupported task, and reproduced identical predictions on a second run. The deeper `macro-transfer` suite also passed 4/4 versus 2/4 for fixed primitives.

Honest boundary: the affine hypothesis class and the base operations are supplied. The macro is genuinely discovered by anti-unification; the affine coefficients are genuinely learned. This is not a self-invented neural architecture and not AGI evidence. The next mission is `open-ended.macro-transfer`, scheduled with a one-hour cooldown and linked to the master mission. The restart proof also registered an immediately available copy after restart; the restarted worker ran and accepted it (4/4 versus 2/4).

See `docs/WORA_OPEN_ENDED_ARCHITECTURE.md` and `docs/evidence/open-ended-architecture-proof-2026-12-01.json`.

## 10. Phase 2 generalization result (2026-12-01)

The program now includes a procedural generalization lab rather than only hand-authored holdouts. Across five independent seeds and five domains it generated 65 hidden tasks. A schema-library learner that discovers and validates reusable fragments scored 40/65 versus 35/65 for fixed search, 11/30 versus 8/30 on deep compositions, and 16 correct cross-domain reuses from 17 uses. It abstained correctly on 10/10 ambiguous or unsupported tasks and had zero retention drop.

Honest boundary: the domains share a numeric feature interface, the operator vocabulary is supplied, and the tasks are synthetic. This is feature-schema transfer, not general natural-language or perceptual intelligence. One cross-domain reuse was wrong and is recorded.

The autonomous continuation proof kept the master mission active, had the worker seed the first candidate from the master objective, respected the one-hour cooldown, and ran the follow-up automatically after an injected future clock and two worker restarts. See `docs/WORA_GENERALIZATION_AND_SELF_DISCOVERED_INTELLIGENCE.md`.

## 11. Phase 3 continual adaptation result (2026-12-01)

The program now tests knowledge revision and retention across sequential distribution shifts. Five procedural seeds include stable, sudden, gradual, reversal and unseen-family stages. The guarded hybrid context architecture solved 92/150 shifted hidden tasks versus 85/150 for the strongest global schema baseline and 63/150 for fixed search, with a retention drop of 2 and negative transfer of 2.

The hybrid keeps context-specific knowledge, uses a validated global fallback, preserves prior solutions that still validate, and records append-only revisions: 345 revision records and 154 superseded versions. It produced zero false confident answers and 10/10 correct abstentions.

Honest boundary: the hybrid's adaptation gain is near zero because validated prior knowledge already solves part of each shift. Two retained-task regressions remain. This is feature-schema transfer on synthetic tasks, not AGI evidence. See `docs/WORA_CONTINUAL_ADAPTATION_AND_KNOWLEDGE_REVISION.md`.

## 12. Phase 4 cross-domain structural transfer (2026-12-01)

The program now tests six structurally different domains: graph, sequence, grid, logic, planning and mathematics. The candidate trains on graph, sequence and grid only. Logic, planning and mathematics are hidden unseen domains.

The shared relational-transfer architecture solved 124/150 unseen hidden tasks zero-shot and 140/150 after five adaptation examples per unseen domain. The strongest baseline, episodic retrieval, solved 123 and 128. Retention drop was -1, negative transfer 1, adaptation gain +16. Predicate ablations show `bounded`, `ordered`, `reachable` and `invertible` contribute most.

Honest boundaries: zero-shot improvement over episodic retrieval is only one task; false confidence is 60/60 ambiguous novel opportunities; the generic predicate basis is supplied. Context and hybrid additions tied or reduced the score, so the simpler shared architecture is the candidate.

### Unresolved intelligence gaps

1. Zero-shot structural transfer over episodic retrieval is only +1.
2. Calibrated abstention is missing.
3. The base relational predicates are supplied rather than invented.
4. Natural-language and perceptual representations are untested.
5. Causal and interventional transfer are untested.
6. Compositional unseen combinations are not isolated.
7. Neural-relational hybrids are untested.
8. The autonomous proof is two bounded cycles.

The next persisted objective is `generalization.zero-shot-structural-transfer`. See `docs/WORA_CROSS_DOMAIN_STRUCTURAL_REPRESENTATIONS.md`.
