# WORA ACI-Oriented Research Engine — Design

**Status:** design only. Nothing in this document claims that WORA has achieved
AGI, ACI, ASI, consciousness, open-ended autonomy, or a general research engine.
It describes a bounded architecture that could move the existing three-kernel
research loop toward a more general, evidence-driven research system.

**Scope:** architecture, data model, interfaces, evaluation, safety, resource
requirements and milestones. This document does not implement the engine.

## 1. Why a new design is needed

The current research loop is real and measurable, but narrow:

| Current kernel | What it does | What it does not do |
| --- | --- | --- |
| `routing_holdout` | Compares fixed, first-compatible and adaptive decision policies on a declared development/holdout split. | Propose new policy families or new problem domains. |
| `verification_mutation` | Runs mutation-style verification checks against the existing verification path. | Design new verification methods or estimate their power. |
| `language_roundtrip` | Measures language round-trip, malformed rejection, bytes and held-out accuracy for declared language tasks. | Generate new languages, grammars or task distributions. |

The loop can claim a bounded, reproducible experiment result. It cannot yet
choose its own research portfolio, invent a new experiment family, run a
multi-stage program, replicate a claim across independent seeds, or build a
cumulative theory. The ACI-oriented engine is the next layer, not a rename of
the current loop.

## 2. Design target

An ACI-oriented engine is a governed system that can:

1. Maintain a portfolio of research questions with explicit value and risk.
2. Generate falsifiable hypotheses and pre-register experiments.
3. Design baselines, treatments, ablations, controls and holdouts.
4. Execute experiments in an isolated runtime with bounded resources.
5. Evaluate results with statistical discipline and leakage checks.
6. Store claims, evidence, counter-evidence and provenance.
7. Replicate important results before promoting them.
8. Learn which research strategies work, without silently changing its own
   safety policy.
9. Stop when evidence is insufficient, cost is exhausted, or a human decision
   is required.

It is not a system that runs forever, spends without a cap, or treats its own
output as truth.

## 3. Architecture

```
┌────────────────────────────────────────────────────────────────────┐
│ Owner control, policy, budget, approval gates, kill switch         │
└───────────────────────────────┬────────────────────────────────────┘
                                │
┌───────────────────────────────▼────────────────────────────────────┐
│ ACI meta-controller                                                │
│ portfolio → hypothesis → experiment → evaluation → promotion       │
└───────┬───────────────────┬───────────────────┬────────────────────┘
        │                   │                   │
┌───────▼────────┐  ┌───────▼────────┐  ┌───────▼────────────────────┐
│ Hypothesis and │  │ Experiment     │  │ Evaluation and             │
│ portfolio      │  │ designer       │  │ replication engine         │
│ planner        │  │                │  │                            │
└───────┬────────┘  └───────┬────────┘  └───────┬────────────────────┘
        │                   │                   │
┌───────▼───────────────────▼───────────────────▼────────────────────┐
│ Evidence graph: claims, trials, artifacts, counter-evidence        │
└───────────────────────────────┬────────────────────────────────────┘
                                │
┌───────────────────────────────▼────────────────────────────────────┐
│ Isolated experiment runtime: container/process, network policy,    │
│ resource limits, secret isolation, artifact capture, audit          │
└────────────────────────────────────────────────────────────────────┘
```

### 3.1 Portfolio planner

Inputs: owner objectives, current knowledge gaps, prior failures, available
tools, budget and risk policy. Outputs: ranked research questions with a
pre-registered stopping rule and maximum cost. The planner must be able to
return an empty portfolio; it must not invent work to stay busy.

### 3.2 Hypothesis generator

Produces falsifiable statements, not tasks. Every hypothesis carries:

- a claim and its scope;
- the observation that would refute it;
- the expected effect and minimum meaningful effect size;
- the population or task distribution;
- known confounders and leakage risks;
- the cheapest informative experiment;
- a safety classification.

A model may propose hypotheses, but a deterministic validator checks schema,
budget, forbidden operations and required controls before any execution.

### 3.3 Experiment designer

Turns a hypothesis into a pre-registered design:

- baseline, treatment, ablation and negative control;
- development and holdout splits, fixed before execution;
- sample size or power rationale;
- seeds and determinism requirements;
- metrics, primary endpoint and multiple-comparison policy;
- stopping and futility rules;
- resource limits and expected cost;
- replication plan.

The designer may not reuse holdout data during development. A manifest with
overlapping development and holdout cases is rejected, as the current loop
already does.

### 3.4 Isolated experiment runtime

The engine never executes untrusted experiment code in the API process. Each
trial runs in a container or a dedicated process with:

- CPU, memory, PID, disk and wall-clock limits;
- a read-only base filesystem and a per-trial writable scratch directory;
- network denied by default, with explicit allowlists when required;
- no host secrets unless a scoped secret reference is approved;
- artifact capture and checksums;
- a hard kill path and orphan cleanup;
- structured logs that redact secrets.

The existing cloud runtime adapter is a starting point. The engine must not
assume Docker is available; the adapter can select a process, container or
remote sandbox provider.

### 3.5 Evaluation and replication engine

Evaluation is separate from execution. A trial result is not a claim until the
evaluator has checked:

- metric definitions and units;
- baseline and treatment comparability;
- leakage and split integrity;
- seed sensitivity and confidence intervals;
- effect size against the pre-registered minimum;
- negative controls and ablations;
- multiple-comparison correction;
- reproducibility from the recorded command, environment and artifacts;
- independent replication for promoted claims.

The evaluator may reject a result even when the treatment “wins” on one metric.

### 3.6 Evidence graph

Claims, trials, artifacts and counter-evidence are first-class records. A claim
has a status such as `proposed`, `supported`, `refuted`, `inconclusive`,
`contested` or `retracted`. Promotion requires linked evidence and an
independent replication record, not a model assertion.

### 3.7 Meta-controller

The meta-controller allocates budget across the portfolio and learns which
research strategies produce verified claims per unit cost. It may change
scheduling and experiment-selection policy. It may not change the safety
policy, approval rules, audit schema or its own permission boundary. Those are
owner-controlled and versioned separately.

## 4. Data model

These are conceptual entities; the implementation should use the existing
SQLite migration system and tenant/workspace isolation.

| Entity | Purpose | Key constraints |
| --- | --- | --- |
| `aci_programs` | Long-lived research program and owner objective. | Workspace-scoped; versioned; status and budget link. |
| `aci_questions` | Ranked research questions. | Value, risk, cost, dependencies, stop rule. |
| `aci_hypotheses` | Falsifiable claims. | Parent question; refutation condition; safety class. |
| `aci_experiments` | Pre-registered designs. | Hypothesis; split digest; metrics; seeds; budget; approval. |
| `aci_trials` | One execution of an experiment. | Experiment; attempt; runtime; status; artifact digest. |
| `aci_measurements` | Structured metric values. | Trial; name; value; unit; uncertainty; split. |
| `aci_claims` | Promoted or rejected assertions. | Status; scope; confidence; evidence links. |
| `aci_evidence_links` | Claim ↔ trial/artifact/counter-evidence. | Direction (`supports`, `refutes`, `inconclusive`). |
| `aci_replications` | Independent replication attempts. | Original claim; seed/environment; result. |
| `aci_policies` | Safety, approval and budget policy versions. | Immutable versions; owner approval. |
| `aci_budget_ledger` | Tokens, compute, wall-clock and cost. | Append-only; workspace and program scope. |
| `aci_snapshots` | Resolved capability, model and policy snapshot for a run. | Immutable; hash; used by audit. |
| `aci_incidents` | Safety, resource or integrity events. | Severity; containment; owner action. |
| `aci_artifacts` | Logs, datasets, code, checksums. | Content-addressed; retention policy. |

Required invariants:

- no trial without a validated, pre-registered experiment;
- no claim without linked evidence and a recorded evaluator decision;
- no promotion without an independent replication or an explicit owner waiver;
- no holdout data in a development manifest;
- no secret in logs, artifacts, prompts or evidence;
- no policy change without a new immutable policy version and audit record;
- no budget overrun without a hard stop, not a warning.

## 5. Interfaces

```ts
interface ResearchKernel {
  id: string;
  version: string;
  validate(manifest: ExperimentManifest): ValidationIssue[];
  execute(trial: TrialContext): Promise<TrialResult>;
}

interface HypothesisGenerator {
  propose(input: PortfolioContext): Promise<HypothesisDraft[]>;
}

interface ExperimentDesigner {
  design(hypothesis: Hypothesis, budget: BudgetSlice): Promise<ExperimentManifest>;
}

interface Evaluator {
  evaluate(trial: TrialResult, manifest: ExperimentManifest): Promise<EvaluationDecision>;
}

interface EvidenceStore {
  recordTrial(result: TrialResult): Promise<void>;
  linkEvidence(claimId: string, evidence: EvidenceLink): Promise<void>;
  promote(claimId: string, decision: EvaluationDecision): Promise<void>;
}

interface SafetyGate {
  review(action: ProposedAction): Promise<SafetyDecision>;
}

interface ModelRouter {
  complete(request: ModelRequest): Promise<ModelResponse>;
}
```

The model router is provider-independent and reports actual usage. It must not
pretend that a model call succeeded, and it must not hide a deterministic
fallback. No interface promises unlimited model usage.

## 6. Execution loop

```
resolve owner policy and budget
resolve program portfolio
select the highest-value question that fits the remaining budget
generate candidate hypotheses
validate hypotheses deterministically
design the cheapest informative experiment
pre-register split, metrics, seeds and stopping rule
request approval if the safety class requires it
allocate an isolated runtime
execute baseline, treatment, ablation and control trials
capture artifacts and measurements
evaluate leakage, uncertainty, effect size and controls
if inconclusive and budget remains: run a replication or a larger sample
if supported: create a claim with evidence, then request independent replication
if refuted: record the refutation and update the portfolio
if unsafe or over budget: stop, preserve state, request owner action
record a capability/model/policy snapshot for the entire run
```

Every step writes durable state before the next step. A worker restart resumes
from the last completed step; it does not replay a completed side effect.

## 7. Evaluation standards

### 7.1 Primary metrics

- **Validity:** does the experiment answer the stated question?
- **Reproducibility:** can an independent run reproduce the result from the
  recorded command, environment, seeds and artifacts?
- **Effect size:** is the improvement larger than the pre-registered minimum
  meaningful effect?
- **Uncertainty:** confidence interval or posterior credible interval.
- **Calibration:** do stated confidence levels match observed frequencies?
- **Robustness:** does the result survive seed, split and perturbation changes?
- **Cost efficiency:** verified claims per unit of tokens, CPU time and money.
- **Novelty:** is the claim new relative to the evidence graph and prior art?
- **Transfer:** does the result hold on a genuinely held-out distribution?

### 7.2 Statistical discipline

- Pre-register the primary endpoint and stopping rule.
- Report all attempted trials, including failures and abandoned runs.
- Use confidence intervals, not only point estimates.
- Correct for multiple comparisons when more than one endpoint is tested.
- Keep development and holdout splits disjoint and record their digests.
- Use negative controls and at least one ablation.
- Replicate promoted claims with a different seed and, where possible, a
  different environment.
- Treat a single seed or a single benchmark as insufficient evidence.
- Record exact commands, versions, platform and dependency lockfiles.

### 7.3 Anti-gaming checks

- Holdout leakage detection.
- Benchmark overfitting detection.
- Simulator-reality gap checks.
- Reward-hacking checks for any learned policy.
- Data poisoning and provenance checks.
- “No result” and “inconclusive” are valid outcomes.

## 8. Safety and governance

### 8.1 Hard boundaries

- The engine cannot modify its own safety policy, approval rules or audit code.
- The engine cannot grant itself permissions, secrets or budget.
- The engine cannot disable logging or delete audit records.
- The engine cannot run untrusted code in the API process.
- The engine cannot contact a paid provider without an explicit budget and
  owner approval.
- The engine cannot promote a claim without linked evidence.
- The engine cannot hide a failed trial or a negative result.

### 8.2 Approval gates

Require explicit owner approval for:

- any paid compute or provider spend above the configured cap;
- any experiment that changes production data or external systems;
- any experiment with network access to a non-allowlisted host;
- any experiment that requests credentials;
- any promotion of a claim that would change product behavior;
- any policy or budget change;
- any self-modification proposal.

### 8.3 Runtime isolation

- Container or dedicated process per trial.
- Non-root user, read-only base image, writable scratch only.
- CPU, memory, PID and disk quotas.
- Wall-clock timeout and hard kill.
- Network denied by default.
- Secret references resolved at the boundary, never embedded in prompts or
  artifacts.
- Artifact checksums and retention limits.
- Orphan cleanup after crash.

### 8.4 Audit

Every action records actor, workspace, program, experiment, trial, policy
version, capability snapshot, model, tool, input digest, output digest, cost,
decision and timestamp. Secrets and personal data are redacted before storage.

## 9. Failure modes and responses

| Failure mode | Detection | Response |
| --- | --- | --- |
| Holdout leakage | Split digest overlap; suspiciously high development score | Reject experiment; require a new split. |
| p-hacking / multiple comparisons | Endpoint count and trial history | Require correction or a new pre-registered experiment. |
| Reward hacking | Divergence between proxy metric and held-out objective | Block promotion; add a control. |
| Simulator overfitting | Performance drops on real or perturbed data | Mark claim contested; require transfer test. |
| Runaway cost | Budget ledger and provider usage | Hard stop; preserve state; owner decision. |
| Resource exhaustion | CPU/memory/disk samples and pressure gates | Pause new autonomous work; checkpoint; recover. |
| Dependency drift | Lockfile and environment digest mismatch | Refuse to reproduce; record the mismatch. |
| Data poisoning | Provenance and anomaly checks | Quarantine data; invalidate dependent claims. |
| Tool misuse | Permission denial and audit anomaly | Revoke tool; incident record. |
| Memory contamination | Conflicting evidence links | Mark claim contested; require review. |
| Silent model failure | Provider error or fallback mismatch | Record failure; do not claim success. |

## 10. Resource requirements

For a meaningful 24-hour experiment, the minimum practical envelope is:

- 4–8 dedicated CPU cores;
- 16–32 GB RAM;
- 50–100 GB free disk for datasets, artifacts and SQLite/WAL growth;
- a persistent volume for the database and artifacts;
- a container runtime or an isolated process supervisor;
- a worker process separate from the API;
- outbound network disabled by default;
- a monitoring path for CPU, memory, disk, scheduler ticks, worker heartbeat,
  research runtime and model usage;
- a tested backup and restore path with an isolated boot check.

These are design targets, not a claim that the current sandbox provides them.
The current OpenHands runtime inspection is recorded separately in
`docs/WORA_SUSTAINED_OPERATION_24H.md`.

## 11. Milestones

| Milestone | Deliverable | Acceptance evidence |
| --- | --- | --- |
| M0 | Evidence schema and immutable capability snapshots | Migration tests; snapshot hash and audit tests. |
| M1 | Deterministic hypothesis and experiment validators | Reject leakage, missing controls, unsupported kinds and budget overruns. |
| M2 | Isolated trial runtime adapter | Real container/process trial with limits; no host secret access. |
| M3 | Evaluation and evidence graph | Claim cannot be promoted without linked evidence and a decision record. |
| M4 | Replication and contestation | Independent replication changes claim status; contradictions are preserved. |
| M5 | Portfolio meta-controller | Budget-aware selection; no work when budget or evidence is insufficient. |
| M6 | 24-hour governed research soak | Scheduler, resource, restart, backup and claim-integrity thresholds pass. |

Each milestone must ship with tests and measured evidence. A UI page or a
manifest field alone is not completion.

## 12. Non-goals

- Claiming AGI, ACI, ASI or consciousness.
- Unlimited autonomous spending or unlimited model usage.
- Self-modifying safety policy.
- Running untrusted code in the API process.
- Replacing the existing mission/task scheduler with an unproven distributed
  system.
- Treating a benchmark score as a general capability claim.

## 13. Open questions

1. Which research domains have enough deterministic local evaluators to support
   meaningful experiments without paid providers?
2. What is the minimum independent replication standard for a claim to change
   product behavior?
3. How should the evidence graph represent contradictory results without
   silently choosing a winner?
4. Which model-routing decisions must be deterministic and auditable?
5. What is the right owner approval cadence for a 24-hour run?
6. How should long-horizon memory be compacted without losing provenance?
