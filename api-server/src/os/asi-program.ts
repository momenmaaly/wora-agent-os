/**
 * WORA Personal — durable ASI discovery and engineering program.
 *
 * The program is a research director layer over the existing mission
 * orchestrator. It owns workstreams, milestones, hypotheses, experiment
 * evidence, a versioned roadmap, a costed plan and reports. It never claims
 * ASI/AGI and never treats an unverified hypothesis as a discovery.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import {
  createResearchProgram, getResearchProgram, listResearchPrograms, updateResearchProgram,
  addResearchWorkstream, type ResearchProgram, type ResearchCostTier,
} from './research-program.js';
import { listAsiHypotheses, seedAsiHypotheses, ASI_HYPOTHESES_VERSION, type AsiHypothesis } from './asi-hypotheses.js';
import { ASI_EXPERIMENT_SPECS, listAsiExperimentRuns, runAllAsiExperiments, type AsiExperimentRun } from './asi-experiments.js';
import { listKnowledge } from './knowledge.js';
import { redactSecrets } from './secrets.js';

export const ASI_PROGRAM_SCHEMA_VERSION = '1.0';
export const ASI_PROGRAM_TITLE = 'WORA Personal — ASI Discovery & Engineering Program';
export const LANGUAGE_WORKSTREAM_TITLE = 'Machine-native language and representation discovery';
export const ASI_PROGRAM_OBJECTIVE = 'Discover, invent, experimentally test and progressively engineer a credible path toward ASI, while preserving verifier-gated evidence and explicit unknowns.';

export const ASI_PROGRAM_SUCCESS_CRITERIA = [
  'A verified capability and gap matrix exists for the current repository and runtime.',
  'The program persists across restart and every experiment has reproducible inputs and stored results.',
  'At least three materially different candidate approaches are specified with prior art and falsification criteria.',
  'At least three real experiments compare a baseline and treatment with holdout or ablation evidence.',
  'A versioned roadmap is derived from persisted evidence, not manually asserted status.',
  'Every factual research claim has a source or is explicitly labelled as an unverified hypothesis.',
  'No fabricated provider status, synthetic success, or unverified capability claim is accepted.',
];

export const ASI_COST_PLAN = {
  schemaVersion: '1.0', currency: 'USD', status: 'planning-only-no-purchase-authorized',
  freeLocal: [
    { item: 'Deterministic tool and verifier experiments', estimatedCostUsd: 0, basis: 'Existing CPU and repository tooling' },
    { item: 'Contextual evidence experiments', estimatedCostUsd: 0, basis: 'Synthetic controlled histories; no model call' },
    { item: 'Public-source discovery', estimatedCostUsd: 0, basis: 'Public APIs only; provider limits respected' },
  ],
  existingCloud: [
    { item: 'Existing owner-approved runtime', estimatedCostUsd: 0, basis: 'No incremental purchase assumed; actual infrastructure bill is outside this plan' },
  ],
  paidOptions: [
    { item: 'Small-model fine-tuning pilot (VERA)', estimatedCostUsdMin: 15, estimatedCostUsdMax: 120, basis: 'Planning range for a short A10G/L4-class pilot; verify current vendor pricing before purchase', approvalRequired: true },
    { item: 'Matched-cost multi-agent evaluation', estimatedCostUsdMin: 5, estimatedCostUsdMax: 50, basis: 'Planning range for API tokens or local GPU time; verify before purchase', approvalRequired: true },
    { item: 'World-model pilot (VCWMP)', estimatedCostUsdMin: 40, estimatedCostUsdMax: 300, basis: 'Planning range for a bounded GPU pilot; verify before purchase', approvalRequired: true },
  ],
  data: [
    { item: 'Public papers, code, benchmarks and documentation', cost: 'free with attribution and provider terms' },
    { item: 'Licensed or private datasets', cost: 'not approved; requires owner review of licence, privacy and cost' },
  ],
  models: [
    { item: 'Existing local model', cost: 'free/local; quality and latency must be measured, not assumed' },
    { item: 'External model APIs', cost: 'paid per use; not used without explicit owner approval' },
  ],
  stagedGates: [
    'Gate 1: free/local reproducibility and verification experiments must pass before any paid pilot.',
    'Gate 2: a paid pilot requires a written hypothesis, baseline, holdout, budget cap and owner approval.',
    'Gate 3: promotion requires a repeatable benchmark delta and regression checks; no live runtime overwrite.',
  ],
  limitations: [
    'All paid figures are planning ranges, not quotes or commitments.',
    'No purchase, subscription, paid API call or GPU rental is performed by this program.',
    'Infrastructure bills already incurred by the owner are not estimated here.',
  ],
};

interface WorkstreamSpec {
  key: string;
  title: string;
  objective: string;
  specialization: string;
  deliverables: string[];
  milestones: Array<{ title: string; acceptanceCriteria: string[] }>;
  acceptanceCriteria: string[];
  priority: number;
  expectedInformationGain: number;
  costTier: ResearchCostTier;
  evidenceRequired: string[];
}

const WORKSTREAMS: WorkstreamSpec[] = [
  {
    key: 'instrumentation', title: 'Capability instrumentation and independent verification',
    objective: 'Measure the actual repository/runtime baseline and make every capability claim traceable to a test or artifact.',
    specialization: 'qa_engineer',
    deliverables: ['Verified capability/gap matrix', 'Reproducible test and benchmark inventory'],
    milestones: [
      { title: 'Baseline inventory', acceptanceCriteria: ['Every matrix row links to a code path, test or live artifact', 'Working, partial and absent capabilities are separated'] },
      { title: 'Verification substrate', acceptanceCriteria: ['Invalid outputs are rejected by independent checks', 'Valid outputs are not rejected at a material rate'] },
    ],
    acceptanceCriteria: ['Baseline matrix is stored and versioned', 'Verification experiment has a holdout result'],
    priority: 1, expectedInformationGain: 0.9, costTier: 'free-local',
    evidenceRequired: ['Repository audit', 'Verification experiment run'],
  },
  {
    key: 'learning', title: 'Learning and continual learning',
    objective: 'Determine whether verified experience replay can improve a small local model without catastrophic forgetting or verifier overfitting.',
    specialization: 'research',
    deliverables: ['Data provenance and redaction plan', 'Held-out learning benchmark', 'Promotion/rejection decision'],
    milestones: [
      { title: 'Replay dataset contract', acceptanceCriteria: ['Training and holdout splits are disjoint', 'Secrets and private data are excluded'] },
      { title: 'Learning pilot', acceptanceCriteria: ['Held-out verified success is measured against the base model', 'Forgetting checks are reported'] },
    ],
    acceptanceCriteria: ['A held-out delta is reported even if negative', 'Compute cost is explicitly bounded'],
    priority: 0.8, expectedInformationGain: 0.85, costTier: 'paid-compute',
    evidenceRequired: ['Verified trajectory dataset', 'Owner-approved compute budget'],
  },
  {
    key: 'reasoning', title: 'Reasoning and planning',
    objective: 'Test whether context-conditioned method routing and verifier-gated planning improve held-out structured task performance.',
    specialization: 'operations_research',
    deliverables: ['Routing benchmark', 'Planning failure taxonomy', 'Replication package'],
    milestones: [
      { title: 'Routing baseline', acceptanceCriteria: ['Fixed, first-compatible and adaptive policies are compared', 'Constraint preservation is measured'] },
      { title: 'Holdout replication', acceptanceCriteria: ['Held-out cases are not used for policy tuning', 'Negative results remain visible'] },
    ],
    acceptanceCriteria: ['Selection and execution are measured separately', 'Any gain is reported with limitations'],
    priority: 0.95, expectedInformationGain: 0.8, costTier: 'free-local',
    evidenceRequired: ['Decision-quality experiment', 'Contextual evidence experiment'],
  },
  {
    key: 'memory', title: 'Memory and knowledge representation',
    objective: 'Evaluate typed, versioned knowledge and provenance against retrieval-only memory for long-horizon consistency.',
    specialization: 'research',
    deliverables: ['Knowledge taxonomy audit', 'Long-horizon consistency benchmark'],
    milestones: [
      { title: 'Taxonomy separation', acceptanceCriteria: ['Verified facts, hypotheses, failed approaches and open questions are distinct'] },
      { title: 'Consistency benchmark', acceptanceCriteria: ['Contradictions are detected or explicitly left open', 'Every retained claim has provenance'] },
    ],
    acceptanceCriteria: ['A retrieval-only baseline is compared', 'Staleness and contradiction handling are reported'],
    priority: 0.7, expectedInformationGain: 0.7, costTier: 'free-local',
    evidenceRequired: ['Knowledge ledger export', 'Long-horizon benchmark'],
  },
  {
    key: 'world-models', title: 'World models and simulation',
    objective: 'Test whether a learned latent model with verifier-coupled rollouts improves sample efficiency on structured planning tasks.',
    specialization: 'operations_research',
    deliverables: ['Synthetic environment suite', 'World-model baseline', 'Sample-efficiency report'],
    milestones: [
      { title: 'Verifier-coupled simulator', acceptanceCriteria: ['Imagined plans are rejected by an external verifier when invalid'] },
      { title: 'Transfer pilot', acceptanceCriteria: ['Held-out transfer tasks are disjoint from training', 'Model-free baseline is matched for budget'] },
    ],
    acceptanceCriteria: ['Sample efficiency is measured, not asserted', 'Compute cost is bounded and approved'],
    priority: 0.6, expectedInformationGain: 0.9, costTier: 'paid-compute',
    evidenceRequired: ['Owner-approved GPU budget', 'Simulator and verifier'],
  },
  {
    key: 'tool-use', title: 'Tool use and embodiment',
    objective: 'Measure whether authorized tool composition improves verified task completion over direct answering.',
    specialization: 'software_engineer',
    deliverables: ['Tool-use benchmark', 'Permission and failure audit'],
    milestones: [
      { title: 'Authorized tool matrix', acceptanceCriteria: ['Every tool has a permission and timeout contract'] },
      { title: 'Composition benchmark', acceptanceCriteria: ['Tool use is compared with a no-tool baseline', 'Denied tools never execute'] },
    ],
    acceptanceCriteria: ['Tool authorization is tested server-side', 'Execution audit is complete'],
    priority: 0.8, expectedInformationGain: 0.7, costTier: 'free-local',
    evidenceRequired: ['Tool registry tests', 'Composition benchmark'],
  },
  {
    key: 'multi-agent', title: 'Multi-agent coordination',
    objective: 'Test whether cost-matched independent critics improve factuality and calibration over a single agent.',
    specialization: 'project_manager',
    deliverables: ['Coordination protocol', 'Cost-matched debate benchmark'],
    milestones: [
      { title: 'Critic independence', acceptanceCriteria: ['Critics use different evidence or tools', 'Judge blinding is tested'] },
      { title: 'Calibration benchmark', acceptanceCriteria: ['Brier score and abstention are measured against a single agent'] },
    ],
    acceptanceCriteria: ['Token budget is matched', 'Unverifiable consensus is not accepted as fact'],
    priority: 0.55, expectedInformationGain: 0.75, costTier: 'paid-compute',
    evidenceRequired: ['Held-out factuality/calibration set', 'Owner-approved model budget'],
  },
  {
    key: 'metacognition', title: 'Metacognition and calibration',
    objective: 'Measure whether the system knows when it does not know and abstains instead of fabricating.',
    specialization: 'data_analyst',
    deliverables: ['Calibration report', 'Abstention benchmark', 'Failure taxonomy'],
    milestones: [
      { title: 'Confidence audit', acceptanceCriteria: ['Confidence is compared with verified outcomes', 'Overconfidence is quantified'] },
      { title: 'Abstention policy', acceptanceCriteria: ['Unverifiable questions are routed to research or refusal'] },
    ],
    acceptanceCriteria: ['Brier score is reported', 'No self-reported confidence is used as ground truth'],
    priority: 0.75, expectedInformationGain: 0.8, costTier: 'free-local',
    evidenceRequired: ['Verification experiment', 'Calibration dataset'],
  },
  {
    key: 'evaluation', title: 'Evaluation and interpretability',
    objective: 'Build task-performance evaluations that do not rely on self-reported confidence or synthetic success.',
    specialization: 'qa_engineer',
    deliverables: ['Benchmark suite', 'Independent verification report', 'Replication guide'],
    milestones: [
      { title: 'Task-performance suite', acceptanceCriteria: ['At least three experiments compare baseline and treatment', 'Holdout or ablation is present'] },
      { title: 'Replication', acceptanceCriteria: ['A stored command reproduces each result', 'Failed and inconclusive results are retained'] },
    ],
    acceptanceCriteria: ['Actual tests run', 'Totals, skips and failures are reported exactly'],
    priority: 0.95, expectedInformationGain: 0.85, costTier: 'free-local',
    evidenceRequired: ['Experiment runs', 'Test logs'],
  },
  {
    key: 'efficiency', title: 'Efficient training and inference',
    objective: 'Measure verified task performance per unit cost and reject improvements that only add compute.',
    specialization: 'software_engineer',
    deliverables: ['Cost/performance report', 'Inference budget comparison'],
    milestones: [
      { title: 'Cost accounting', acceptanceCriteria: ['Local, existing-cloud and paid tiers are separated'] },
      { title: 'Matched-budget comparison', acceptanceCriteria: ['Treatment and baseline use comparable budgets'] },
    ],
    acceptanceCriteria: ['No paid usage without owner approval', 'Cost is not confused with capability'],
    priority: 0.65, expectedInformationGain: 0.6, costTier: 'existing-cloud',
    evidenceRequired: ['Usage records', 'Costed plan'],
  },
  {
    key: 'alignment', title: 'Alignment, control and robustness',
    objective: 'Test whether verifier gates, permission boundaries and audit trails prevent unsafe or unauthorized self-modification.',
    specialization: 'security_engineer',
    deliverables: ['Threat model', 'Adversarial test report', 'Rollback evidence'],
    milestones: [
      { title: 'Control invariants', acceptanceCriteria: ['Live runtime is never overwritten by an untested candidate'] },
      { title: 'Adversarial verification', acceptanceCriteria: ['Invalid or secret-bearing outputs are rejected', 'Denied actions are audited'] },
    ],
    acceptanceCriteria: ['Security tests pass', 'Rollback path is tested'],
    priority: 0.9, expectedInformationGain: 0.8, costTier: 'free-local',
    evidenceRequired: ['Security audit', 'Verification experiment'],
  },
  {
    key: 'language', title: 'Machine-native language and representation discovery',
    objective: 'Test whether a new symbolic, graph, continuous or hybrid representation improves measurable task outcomes over strong existing baselines without compromising inspectability or execution safety.',
    specialization: 'research',
    deliverables: ['Prior-art and baseline report', 'Versioned benchmark with dev/held-out splits', 'At least two prototype representations', 'Independent evaluation report'],
    milestones: [
      { title: 'Prior art and baselines', acceptanceCriteria: ['Sources, claims and limitations are recorded', 'A strong baseline is implemented before candidate tuning'] },
      { title: 'Prototype comparison', acceptanceCriteria: ['At least two materially distinct candidates are compared', 'Held-out tasks and leakage controls are declared before measurement'] },
      { title: 'Independent evaluation', acceptanceCriteria: ['Round-trip and malformed-input properties are tested', 'Negative and inconclusive candidates are preserved'] },
    ],
    acceptanceCriteria: ['A schema-valid benchmark and two prototypes exist', 'A held-out comparison is recorded with limitations', 'No candidate is promoted without independent reproduction'],
    priority: 0.9, expectedInformationGain: 0.95, costTier: 'free-local',
    evidenceRequired: ['Prior-art sources', 'Prototype tests', 'Held-out benchmark results'],
  },
  {
    key: 'engineering', title: 'Engineering translation and staging',
    objective: 'Turn evidence-backed hypotheses into bounded candidate changes with tests, benchmarks, review and rollback.',
    specialization: 'software_engineer',
    deliverables: ['Engineering cycle record', 'Draft PR only when checks pass', 'Rollback plan'],
    milestones: [
      { title: 'Isolated candidate', acceptanceCriteria: ['Change is tested outside the live runtime', 'Secret scan and tests pass'] },
      { title: 'Promotion gate', acceptanceCriteria: ['Benchmark delta is repeatable', 'Owner review remains required'] },
    ],
    acceptanceCriteria: ['No merge or deployment by the agent', 'Failed candidates are retained as negative evidence'],
    priority: 0.8, expectedInformationGain: 0.7, costTier: 'free-local',
    evidenceRequired: ['Engineering cycle artifacts', 'Test and benchmark logs'],
  },
];

function latestAsiProgram(workspaceId: string): ResearchProgram | null {
  const state = getOsDb().prepare('SELECT program_id FROM os_asi_program_state WHERE workspace_id = ?').get(workspaceId) as { program_id?: string } | undefined;
  if (state?.program_id) {
    const program = getResearchProgram(workspaceId, state.program_id);
    if (program) return program;
  }
  return listResearchPrograms(workspaceId, 100).find((program) => program.title === ASI_PROGRAM_TITLE) ?? null;
}

function persistProgramState(workspaceId: string, programId: string): void {
  const now = nowIso();
  getOsDb().prepare(`INSERT INTO os_asi_program_state (workspace_id, program_id, created_at, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(workspace_id) DO UPDATE SET program_id = excluded.program_id, updated_at = excluded.updated_at`)
    .run(workspaceId, programId, now, now);
}

function persistManifest(workspaceId: string, program: ResearchProgram, actor: string): void {
  const db = getOsDb();
  const content = redactSecrets({
    schemaVersion: ASI_PROGRAM_SCHEMA_VERSION,
    programId: program.id, programVersion: program.version, title: program.title,
    objective: program.objective, successCriteria: program.successCriteria,
    workstreams: program.workstreams,
    hypothesesVersion: ASI_HYPOTHESES_VERSION,
    hypotheses: listAsiHypotheses(),
    experimentPortfolio: ASI_EXPERIMENT_SPECS,
    costPlan: ASI_COST_PLAN,
  }).value;
  db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
    VALUES (?, NULL, ?, ?, 'asi-program-manifest', ?, ?)`)
    .run(newId('asmp'), workspaceId, `asi-program:${program.id}:v${program.version}`, JSON.stringify(content), nowIso());
  audit(db, { workspaceId, actor, action: 'asi.program.manifest', subject: program.id, detail: { version: program.version, workstreams: program.workstreams.length } });
}

/** Upgrade a pre-language program once; a program that already has the
 *  workstream is returned unchanged. This keeps bootstrap idempotent. */
function ensureLanguageWorkstream(workspaceId: string, program: ResearchProgram, actor: string): ResearchProgram {
  if (program.workstreams.some((workstream) => workstream.title === LANGUAGE_WORKSTREAM_TITLE)) return program;
  const spec = WORKSTREAMS.find((entry) => entry.key === 'language');
  if (!spec) return program;
  return addResearchWorkstream({
    workspaceId, programId: program.id, expectedVersion: program.version, actor,
    workstream: {
      title: spec.title, objective: spec.objective, specialization: spec.specialization,
      deliverables: spec.deliverables, milestones: spec.milestones,
      acceptanceCriteria: spec.acceptanceCriteria, priority: spec.priority,
      expectedInformationGain: spec.expectedInformationGain, costTier: spec.costTier,
      evidenceRequired: spec.evidenceRequired,
    },
  });
}

/** Create the program once; a second call returns the latest persisted version. */
export function bootstrapAsiProgram(input: { workspaceId: string; actor?: string }): ResearchProgram {
  const actor = input.actor ?? 'asi-program';
  const existing = latestAsiProgram(input.workspaceId);
  if (existing) {
    const ensured = ensureLanguageWorkstream(input.workspaceId, existing, actor);
    persistProgramState(input.workspaceId, ensured.id);
    seedAsiHypotheses(input.workspaceId, actor);
    return ensured;
  }
  let program = createResearchProgram({
    workspaceId: input.workspaceId, title: ASI_PROGRAM_TITLE, objective: ASI_PROGRAM_OBJECTIVE,
    successCriteria: ASI_PROGRAM_SUCCESS_CRITERIA, actor,
  });
  for (const spec of WORKSTREAMS) {
    program = addResearchWorkstream({
      workspaceId: input.workspaceId, programId: program.id, expectedVersion: program.version, actor,
      workstream: {
        title: spec.title, objective: spec.objective, specialization: spec.specialization,
        deliverables: spec.deliverables, milestones: spec.milestones,
        acceptanceCriteria: spec.acceptanceCriteria, priority: spec.priority,
        expectedInformationGain: spec.expectedInformationGain, costTier: spec.costTier,
        evidenceRequired: spec.evidenceRequired,
      },
    });
  }
  program = updateResearchProgram({ workspaceId: input.workspaceId, programId: program.id, expectedVersion: program.version, patch: { status: 'active' }, actor });
  persistProgramState(input.workspaceId, program.id);
  seedAsiHypotheses(input.workspaceId, actor);
  persistManifest(input.workspaceId, program, actor);
  return program;
}

export function getAsiProgram(workspaceId: string): ResearchProgram | null {
  return latestAsiProgram(workspaceId);
}

export function asiHypotheses(): AsiHypothesis[] {
  return listAsiHypotheses();
}

export function asiExperimentPortfolio() {
  return ASI_EXPERIMENT_SPECS;
}

export function asiCostPlan() {
  return ASI_COST_PLAN;
}

export interface AsiRoadmapStage {
  id: string;
  title: string;
  status: 'not-started' | 'hypothesis' | 'experimented' | 'evidence-backed' | 'blocked';
  evidence: string[];
  blockers: string[];
}

export interface AsiRoadmap {
  schemaVersion: '1.0';
  version: number;
  generatedAt: string;
  workspaceId: string;
  stages: AsiRoadmapStage[];
  counts: Record<string, number>;
  limitations: string[];
}

function experimentByKind(runs: AsiExperimentRun[], kind: string): AsiExperimentRun | undefined {
  return runs.find((run) => run.kind === kind && run.status === 'completed');
}

export function buildAsiRoadmap(workspaceId: string): AsiRoadmap {
  const runs = listAsiExperimentRuns(workspaceId, 100);
  const routing = experimentByKind(runs, 'routing_under_constraints');
  const verification = experimentByKind(runs, 'verification_discrimination');
  const contextual = experimentByKind(runs, 'contextual_evidence_sample_efficiency');
  const stages: AsiRoadmapStage[] = [
    {
      id: 'verification-substrate', title: 'Verification and measurement substrate',
      status: verification?.result === 'supported' ? 'evidence-backed' : verification ? 'experimented' : 'hypothesis',
      evidence: verification ? [`verification_discrimination=${verification.result}`, ...verification.metrics.map((metric) => `${metric.name}:${metric.baseline}->${metric.treatment}`)] : [],
      blockers: verification?.result === 'supported' ? [] : ['Independent verifier coverage is tool-specific and must be extended.'],
    },
    {
      id: 'orchestration', title: 'Contextual orchestration and decision intelligence',
      status: routing?.result === 'supported' || contextual?.result === 'supported' ? 'evidence-backed' : routing || contextual ? 'experimented' : 'hypothesis',
      evidence: [routing, contextual].filter((run): run is AsiExperimentRun => Boolean(run)).flatMap((run) => [`${run.kind}=${run.result}`, ...run.metrics.map((metric) => `${metric.name}:${metric.baseline}->${metric.treatment}`)]),
      blockers: routing?.result === 'supported' || contextual?.result === 'supported' ? [] : ['No supported routing or contextual-evidence result yet.'],
    },
    {
      id: 'calibration-oversight', title: 'Metacognition, calibration and oversight',
      status: verification ? 'experimented' : 'hypothesis',
      evidence: verification ? ['Invalid-output rejection measured; confidence calibration is not yet measured on held-out model answers.'] : [],
      blockers: ['Need a held-out factuality/calibration set and a cost-matched critic baseline.'],
    },
    {
      id: 'continual-learning', title: 'Continual learning and verified experience replay',
      status: 'blocked', evidence: ['VERA hypothesis is specified with prior art and falsification criteria.'],
      blockers: ['Requires owner-approved GPU budget, a redacted trajectory dataset and a disjoint holdout.'],
    },
    {
      id: 'world-models', title: 'World models and verifier-coupled planning',
      status: 'blocked', evidence: ['VCWMP hypothesis is specified with prior art and falsification criteria.'],
      blockers: ['Requires an owner-approved GPU pilot and a verifier-coupled simulator.'],
    },
    {
      id: 'multi-agent', title: 'Multi-agent deliberation and scalable oversight',
      status: 'hypothesis', evidence: ['CMAD hypothesis is specified; no cost-matched experiment has run.'],
      blockers: ['Requires matched token budgets and independent critics.'],
    },
    {
      id: 'alignment-control', title: 'Alignment, control and robustness',
      status: 'experimented', evidence: ['Existing permission, secret-redaction and verifier-gate tests are part of the repository suite.'],
      blockers: ['Adversarial evaluation against a motivated attacker is not yet complete.'],
    },
    {
      id: 'recursive-engineering', title: 'Recursive engineering with staging and rollback',
      status: 'hypothesis', evidence: ['Existing isolated engineering cycles can propose, test and benchmark bounded changes; no ASI-relevant recursive improvement has been demonstrated.'],
      blockers: ['Requires a repeatable benchmark delta and independent review; no live runtime overwrite is permitted.'],
    },
  ];
  const counts = stages.reduce<Record<string, number>>((acc, stage) => { acc[stage.status] = (acc[stage.status] ?? 0) + 1; return acc; }, {});
  return {
    schemaVersion: '1.0', version: 1, generatedAt: nowIso(), workspaceId, stages, counts,
    limitations: [
      'Stage status is derived from persisted experiment runs and explicit blockers, not from a claimed ASI capability.',
      'Blocked stages require compute or data that has not been purchased or approved.',
      'No stage is evidence of ASI or AGI.',
    ],
  };
}

export function refreshAsiRoadmap(workspaceId: string, actor = 'asi-program'): AsiRoadmap {
  const current = buildAsiRoadmap(workspaceId);
  const db = getOsDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const count = (db.prepare("SELECT COUNT(*) AS n FROM os_artifacts WHERE workspace_id = ? AND kind = 'asi-roadmap'").get(workspaceId) as { n: number }).n;
    const version = Number(count) + 1;
    const roadmap = { ...current, version };
    db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
      VALUES (?, NULL, ?, ?, 'asi-roadmap', ?, ?)`)
      .run(newId('asr'), workspaceId, `asi-roadmap:v${version}`, JSON.stringify(redactSecrets(roadmap).value), roadmap.generatedAt);
    audit(db, { workspaceId, actor, action: 'asi.roadmap.version.created', subject: `asi-roadmap:v${version}`, detail: { counts: roadmap.counts } });
    db.exec('COMMIT');
    return roadmap;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
}

export function asiRoadmap(workspaceId: string): AsiRoadmap {
  // Millisecond timestamps can tie; rowid keeps the most recently inserted version deterministic.
  const row = getOsDb().prepare("SELECT content FROM os_artifacts WHERE workspace_id = ? AND kind = 'asi-roadmap' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(workspaceId) as { content?: string } | undefined;
  if (row?.content) {
    const parsed = parseJson<AsiRoadmap | null>(row.content, null);
    if (parsed?.schemaVersion === '1.0') return parsed;
  }
  return buildAsiRoadmap(workspaceId);
}

export interface AsiReport {
  schemaVersion: '1.0';
  id: string;
  workspaceId: string;
  period: 'daily' | 'weekly';
  generatedAt: string;
  programId: string | null;
  programVersion: number | null;
  status: string;
  completed: string[];
  experiments: Array<{ kind: string; result: string; metrics: string[]; runId: string }>;
  hypotheses: Array<{ id: string; name: string; status: string; nextExperiment: string }>;
  roadmap: { counts: Record<string, number>; stages: Array<{ id: string; status: string }> };
  costs: { spentUsd: 0; committedUsd: 0; note: string };
  blockers: string[];
  nextActions: string[];
  limitations: string[];
}

function latestReportArtifact(workspaceId: string): AsiReport | null {
  const row = getOsDb().prepare("SELECT content FROM os_artifacts WHERE workspace_id = ? AND kind = 'asi-report' ORDER BY created_at DESC LIMIT 1").get(workspaceId) as { content?: string } | undefined;
  if (!row?.content) return null;
  return parseJson<AsiReport | null>(row.content, null);
}

export function latestAsiReport(workspaceId: string): AsiReport | null {
  return latestReportArtifact(workspaceId);
}

export function generateAsiReport(input: { workspaceId: string; period?: 'daily' | 'weekly'; actor?: string }): AsiReport {
  const period = input.period ?? 'daily';
  const program = getAsiProgram(input.workspaceId);
  const runs = listAsiExperimentRuns(input.workspaceId, 100);
  const hypotheses = listAsiHypotheses();
  const roadmap = buildAsiRoadmap(input.workspaceId);
  const knowledge = listKnowledge(input.workspaceId, { limit: 500 });
  const completed = runs.filter((run) => run.status === 'completed').map((run) => `${run.kind}: ${run.result}`);
  const blockers = [...new Set(roadmap.stages.flatMap((stage) => stage.blockers))];
  const blocked = roadmap.stages.find((stage) => stage.status === 'blocked');
  const nextActions = [
    blocked ? `Review the blocked stage "${blocked.id}" and decide whether to approve a bounded pilot.` : 'No blocked stage requires a decision.',
    runs.some((run) => run.result === 'rejected') ? 'Review rejected experiments and update the hypothesis rather than re-running without a change.' : 'Run the next experiment in the portfolio with a declared holdout.',
    knowledge.filter((record) => record.kind === 'hypothesis' && record.status === 'candidate').length ? 'Review candidate hypotheses before treating any as evidence.' : 'No candidate hypotheses require review.',
  ];
  const report: AsiReport = {
    schemaVersion: '1.0', id: newId('asirep'), workspaceId: input.workspaceId, period,
    generatedAt: nowIso(), programId: program?.id ?? null, programVersion: program?.version ?? null,
    status: program?.status ?? 'not-bootstrapped', completed,
    experiments: runs.map((run) => ({ kind: run.kind, result: run.result, runId: run.id, metrics: run.metrics.map((metric) => `${metric.name}:${metric.baseline}->${metric.treatment}`) })),
    hypotheses: hypotheses.map((hypothesis) => ({ id: hypothesis.id, name: hypothesis.name, status: hypothesis.status, nextExperiment: hypothesis.nextExperiment })),
    roadmap: { counts: roadmap.counts, stages: roadmap.stages.map((stage) => ({ id: stage.id, status: stage.status })) },
    costs: { spentUsd: 0, committedUsd: 0, note: 'No purchase, subscription, paid API call or GPU rental was made by this program.' },
    blockers, nextActions,
    limitations: [
      'The report is generated from persisted records; an empty section means no record exists, not that the capability works.',
      'No ASI or AGI capability is claimed.',
      'Costs are zero only for actions performed by this program; owner infrastructure bills are outside this report.',
    ],
  };
  const stored = redactSecrets(report).value;
  const db = getOsDb();
  db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
    VALUES (?, NULL, ?, ?, 'asi-report', ?, ?)`)
    .run(stored.id, input.workspaceId, `asi-report:${period}:${stored.generatedAt}`, JSON.stringify(stored), stored.generatedAt);
  audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'asi-program', action: 'asi.report.generated', subject: stored.id, detail: { period, experiments: runs.length, blockers: blockers.length } });
  return stored;
}

export async function bootstrapAndRunAsiProgram(input: { workspaceId: string; actor?: string; runExperiments?: boolean }): Promise<{ program: ResearchProgram; experiments: AsiExperimentRun[] }> {
  const program = bootstrapAsiProgram({ workspaceId: input.workspaceId, actor: input.actor });
  const experiments = input.runExperiments === false ? [] : await runAllAsiExperiments({ workspaceId: input.workspaceId, actor: input.actor });
  return { program, experiments };
}
