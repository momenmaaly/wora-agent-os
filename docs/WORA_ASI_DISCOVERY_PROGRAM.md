# WORA Personal — ASI Discovery & Engineering Program

Status: implemented vertical slice (issue #28)
Governing context: WORA V2 Master Product Blueprint (`WORA-MPB-001`)
Branch: `wora/asi-rnd-program`

## 1. What this is

WORA Personal now has a durable research-director layer that can:

1. bootstrap a 13-workstream ASI discovery program;
2. persist hypotheses with prior art, assumptions, mechanisms and falsification criteria;
3. run four real, reproducible experiments against declared baselines through an extensible kernel registry;
4. store metrics, evidence, limitations and a reproducibility digest;
5. derive a versioned roadmap from stored evidence, not asserted status;
6. produce owner reports and a costed, approval-gated plan;
7. run one pending experiment per worker cycle when autonomy is enabled.

This is not a claim that WORA has achieved ASI or AGI. The program explicitly records unknowns, blocked workstreams and inconclusive results.

## 2. Repository findings and reused capabilities

The implementation reuses existing WORA OS infrastructure instead of creating a parallel system:

- `api-server/src/os/research-program.ts` — append-only research programs, versioned workstreams and mission linkage.
- `api-server/src/os/decision-quality.ts` — fixed / first-compatible / adaptive routing benchmark.
- `api-server/src/os/adaptive-intelligence.ts` — contextual method selection.
- `api-server/src/os/method-evidence.ts` — context-scoped evidence ledger and Beta-smoothed history.
- `api-server/src/os/tools.ts` — real tool registry and execution.
- `api-server/src/os/independent-verification.ts` — independent output verification.
- `api-server/src/os/result-semantics.ts` — result status semantics.
- `api-server/src/os/knowledge.ts` — candidate knowledge ledger.
- `api-server/src/os/worker.ts` — opt-in durable worker loop.
- `api-server/src/os/autonomy.ts` — owner-controlled autonomy gate.
- `api-server/src/os/migrations.ts` — versioned SQLite migrations.
- `api-server/src/os/router.ts` — authenticated OS API and RBAC.
- `api-server/src/os/roles.ts` — viewer/member/admin/owner roles.
- `api-server/src/os/secrets.ts` — secret redaction before persistence.
- `api-server/src/os/registry.ts` — seeded, workspace-authorized agents per specialization.

The audit found no existing ASI experiment runner, no persisted ASI hypothesis catalog, no derived ASI roadmap and no costed research plan. Those are new. Existing research programs, mission orchestration, tools, verification, evidence and worker loops were extended, not duplicated.

## 3. Program model

### 3.1 Workstreams

The bootstrap creates 13 workstreams, each with deliverables, milestones, acceptance criteria, evidence requirements, priority, expected information gain and cost tier:

1. Capability instrumentation and independent verification
2. Learning and continual learning
3. Reasoning and planning
4. Memory and knowledge representation
5. World models and simulation
6. Tool use and embodiment
7. Multi-agent coordination
8. Metacognition and calibration
9. Evaluation and interpretability
10. Efficient training and inference
11. Alignment, control and robustness
12. Machine-native language and representation discovery
13. Engineering translation and staging

Workstreams still use the existing `research-program` invariants: append-only versions, optimistic concurrency, and only catalog specializations with a real active workspace-authorized agent.

### 3.2 Hypotheses

Four materially different candidate paths are versioned in `asi-hypotheses.ts`:

| ID | Candidate | Path | Status |
|---|---|---|---|
| `asi-h-contextual-orchestration` | Contextual Orchestration Ladder (COL) | orchestration | unverified hypothesis |
| `asi-h-verified-experience-replay` | Verified Experience Replay for Continual Learning (VERA) | training | unverified hypothesis |
| `asi-h-world-model-planning` | Verifier-Coupled World-Model Planning (VCWMP) | architecture | unverified hypothesis |
| `asi-h-calibrated-deliberation` | Calibrated Multi-Agent Deliberation (CMAD) | hybrid | unverified hypothesis |

Each includes public prior art with a stated difference, assumptions, mechanism, expected measurable effect, risks, falsification criteria, resource requirements and the next experiment. Hypotheses are also written to the existing knowledge ledger as `candidate` records; they cannot self-promote to verified.

## 4. Experiments

The registered experiment kinds are deterministic except for real tool execution timing. Each stores its spec, metrics, baseline, treatment, ablation, holdout, limitations, seed and a stable input digest. Kinds are registered in `research-kernel-registry.ts`; the manifest validator and executor both resolve through that registry instead of an if-chain.

### 4.1 Routing under constraints

Compares fixed routing, first-compatible routing and adaptive contextual routing on the existing 12-case decision-quality suite. Executable cases call real tools and pass through independent verification.

Measured in the verified smoke run:

- selection accuracy: `0.917` → `1.0`
- constraint preservation: `0.917` → `1.0`
- verified execution rate: `0.857` → `1.0`
- Brier score: `0.068` → `0.038` (lower is better)
- result: `supported`

### 4.2 Verification discrimination

Runs five real valid tool outputs (assignment, LP, employee scheduling, TSP, VRP), then mutates each into a deterministic invalid output. The baseline trusts the executor; the treatment uses independent verification plus result semantics. Scheduling, TSP and VRP are held out from assignment/LP calibration.

Measured in the verified smoke run:

- invalid-output rejection: `0` → `1.0`
- valid-output acceptance: `1.0` → `1.0`
- false-acceptance rate: `1.0` → `0`
- holdout invalid-output rejection: `0` → `1.0`
- result: `supported`

Limitation: these are deterministic mutations, not adversarial examples discovered by an attacker. Verifier coverage is tool-specific.

### 4.3 Contextual evidence sample efficiency

Compares no history, pooled global history and context-scoped history on seven structured selection cases. Assignment with a forbidden pair, TSP, VRP and Bayesian update are held out.

Measured in the verified smoke run:

- holdout selection accuracy: `1.0` → `1.0`
- overall selection accuracy: `1.0` → `1.0`
- result: `inconclusive`

Why it is inconclusive: the existing adaptive policy correctly rejects `or.assignment` for a forbidden-pair model at the tool-contract level, so misleading global history cannot override native incompatibility. The experiment records this instead of claiming a gain. This is also covered by the existing regression test “misleading history cannot override a native tool-contract incompatibility”.

### 4.4 Extension manifest integrity

Compares accepting every manifest against strict schema, compatibility and
permission-sensitivity review. The ablation applies schema validation without
permission review. Dev cases cover valid skill/plugin manifests, missing schema
version, unknown fields, inline evaluation flags and a high-risk permission.
Holdout cases cover a reserved environment variable, an incompatible WORA
range, a community native plugin and an HTTP plugin without a URL.

Measured in the verified run:

- invalid-manifest rejection: `0` → `1.0`
- valid-manifest acceptance: `1.0` → `1.0`
- high-risk permission approval: `0` → `1.0`
- holdout invalid rejection: `0` → `1.0`
- ablation high-risk approval: `0`
- result: `supported`

Limitation: these are deterministic fixtures, not adversarial packages, and
the experiment measures the manifest boundary rather than the runtime sandbox.

## 5. Derived roadmap

`buildAsiRoadmap` derives stage status from stored runs and explicit blockers. In the smoke run the counts were:

- `evidence-backed`: 2 (verification substrate; contextual orchestration)
- `experimented`: 2 (calibration/oversight; alignment/control)
- `blocked`: 2 (continual learning; world models)
- `hypothesis`: 2 (multi-agent deliberation; recursive engineering)

Blocked stages state the exact missing resource: owner-approved GPU budget, redacted trajectory dataset, verifier-coupled simulator, or cost-matched critics. No stage is evidence of ASI.

## 6. Cost plan

`ASI_COST_PLAN` separates:

- free/local work: deterministic tools, verifiers, synthetic histories, public-source discovery;
- existing cloud: owner-approved runtime already in place, with no incremental purchase assumed;
- paid options: small-model fine-tuning (`$15–$120` planning range), matched-cost multi-agent evaluation (`$5–$50`), world-model pilot (`$40–$300`).

All paid options are `approvalRequired: true`. The ranges are planning estimates to be verified before purchase. No purchase, subscription, paid API call or GPU rental is performed by this code.

Staged gates:

1. free/local reproducibility and verification must pass first;
2. a paid pilot requires a written hypothesis, baseline, holdout, budget cap and owner approval;
3. promotion requires a repeatable benchmark delta and regression checks, with no live runtime overwrite.

## 7. Persistence and API

Migration `24` adds:

- `os_asi_program_state` — workspace → current program ID;
- `os_asi_experiment_runs` — experiment runs with status, result, metrics, design, evidence, reproducibility and limitations.

Both use `workspace_id` scoping and indexes. Program state is also persisted in the existing append-only `os_artifacts` store. Hypotheses, manifests, roadmaps and reports are versioned artifacts.

Owner/admin APIs:

- `POST /api/os/asi/program/bootstrap`
- `POST /api/os/asi/experiments/:kind/run`
- `POST /api/os/asi/experiments/run-all`
- `POST /api/os/asi/roadmap/refresh`
- `POST /api/os/asi/report`

Read APIs:

- `GET /api/os/asi/program`
- `GET /api/os/asi/hypotheses`
- `GET /api/os/asi/portfolio`
- `GET /api/os/asi/experiments?kind=&limit=`
- `GET /api/os/asi/experiments/:id`
- `GET /api/os/asi/roadmap`
- `GET /api/os/asi/cost-plan`
- `GET /api/os/asi/report`
- `GET /api/os/research-loop/kernels` — registered experiment catalog

All mutations are owner/admin-only and rate-limited. Reads are workspace-scoped; another authenticated workspace gets `404` for a run or program it does not own. Viewer roles are blocked by the existing RBAC middleware.

## 8. Worker integration

`worker.ts` runs at most one pending experiment per cycle, and only when:

- autonomy is enabled by the owner, and
- the ASI program already exists.

Experiment failure is isolated and cannot stop mission recovery. The worker does not auto-purchase compute and does not run blocked paid experiments.

## 9. Security and honesty controls

- Hypotheses remain `unverified_hypothesis`; knowledge records remain `candidate`.
- A failed experiment is stored as `inconclusive` and is never written as evidence for a hypothesis.
- A rejected experiment writes a `failed_approach` knowledge record.
- Reports state zero spend only for actions performed by this program; owner infrastructure bills are out of scope.
- Secrets are passed through `redactSecrets` before persistence.
- Experiments require no external model or paid API.
- No merge, deployment, force-push or history rewrite is performed.
- The worker cannot overwrite the live runtime; engineering promotion remains owner-reviewed.

## 10. Verification

Run:

```bash
cd api-server
npm run typecheck
npx tsx --test src/os/asi-program.test.ts src/os/asi-experiments.test.ts src/os/asi-persistence.test.ts src/os/asi-api.test.ts
npm test
```

Expected focused results:

- 16 tests across program, experiments and persistence;
- 4 HTTP tests covering owner bootstrap, viewer denial, workspace isolation, experiment execution, roadmap, report, hypotheses, portfolio and cost plan.

## 11. Known limitations and blockers

- The contextual-evidence experiment is inconclusive; no contextual gain is claimed.
- The routing suite is a fixed regression suite, not a random production sample.
- Verification coverage is tool-specific and mutation-based.
- VERA, VCWMP and CMAD are specified hypotheses, not implemented training or model runs.
- Paid pilots are blocked pending owner approval and budget.
- Multi-agent deliberation, world models, long-horizon memory consistency and adversarial alignment evaluation have no completed experiment yet.
- The ASI program is a research and engineering control plane; it does not by itself make WORA an ASI.
- No automatic daily/weekly report scheduler is enabled; reports are generated by owner action or API call.
- No UI was added for this slice; the existing OS API is the interface. Issue #28 is a backend/research capability task.

## 12. Autonomous research loop

The language workstream feeds the persistent discovery loop documented in `docs/WORA_AUTONOMOUS_RESEARCH_LOOP.md`. That loop generates candidates from unmet criteria, non-supporting runs and knowledge gaps, validates one manifest per cycle, executes it and stores evidence.

## 13. Manual configuration

Required for the free/local slice:

- `AUTH_SECRET` for authenticated OS API access.
- A writable `WORA_OS_DB` (default `data/wora-os.db`).
- Owner or admin role to bootstrap, run experiments, refresh the roadmap or generate reports.

Not required:

- No external model key.
- No paid API key.
- No GPU.
- No marketplace or plugin credentials.

Before any paid pilot:

- owner approval of the budget cap;
- a written hypothesis, baseline, holdout and stopping rule;
- verification of current vendor pricing.

## 14. Files added or changed

Added:

- `api-server/src/os/asi-hypotheses.ts`
- `api-server/src/os/asi-experiments.ts`
- `api-server/src/os/asi-program.ts`
- `api-server/src/os/asi-program.test.ts`
- `api-server/src/os/asi-experiments.test.ts`
- `api-server/src/os/asi-persistence.test.ts`
- `api-server/src/os/asi-api.test.ts`
- `docs/WORA_ASI_DISCOVERY_PROGRAM.md`
- `docs/WORA_AUTONOMOUS_RESEARCH_LOOP.md`
- `docs/WORA_LANGUAGE_DISCOVERY.md`
- `api-server/src/os/research-loop.ts`
- `api-server/src/os/language-discovery.ts`

Changed:

- `api-server/src/os/migrations.ts` — migrations 24–26.
- `api-server/src/os/research-program.ts` — milestones, acceptance criteria, priority, information gain, cost tier, evidence requirements and legacy normalization.
- `api-server/src/os/router.ts` — ASI APIs.
- `api-server/src/os/worker.ts` — ASI experiment tick.
- `api-server/src/os/adaptive-intelligence.ts` — injectable history provider for controlled experiments.
- `api-server/src/os/migrations.test.ts` — version 26 expectations and lease table checks.

## 12. Native architecture lab baseline (2026-12-01)

The program now includes a separate, non-LLM architecture lab (`api-server/src/os/architecture-lab.ts`). It is not a new ASI claim and does not replace the experiment kernel. It provides a smallest-honest native baseline: bounded program synthesis over 20 deterministic list primitives, evaluated on six development tasks and five hidden holdout tasks.

Measured: `native-program-synthesis-v1` solved `6/6` development tasks and `4/5` holdout tasks; identity and nearest-memory baselines solved `0/6` and `0/5`. The one holdout failure is a genuine generalization error: `dedupe` fit both training examples, but the unseen input required `uniqueSorted` then `reverse`.

See `docs/WORA_AGI_DISCOVERY_PROGRAM.md` for the evaluation rules and the next experiments. The lab uses no external model, paid provider or network call.
