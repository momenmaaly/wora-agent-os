/**
 * WORA Personal — reproducible ASI-relevant experiments.
 *
 * These experiments measure actual routing, verification and evidence-use
 * behavior. They are not self-reported confidence scores and they do not claim
 * that intelligence has improved. Every run stores its inputs, metrics,
 * baseline, treatment, holdout split, limitations and result.
 */
import { createHash } from 'node:crypto';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { runDecisionQualityBenchmark } from './decision-quality.js';
import { selectAdaptiveMethod, type MethodHistory, type MethodHistoryProvider } from './adaptive-intelligence.js';
import type { MethodEvidenceContext } from './method-evidence.js';
import { understandProblem } from './problem.js';
import { runTool } from './tools.js';
import { verifyIndependently } from './independent-verification.js';
import { assessToolResult } from './result-semantics.js';
import { recordKnowledge } from './knowledge.js';
import { redactSecrets } from './secrets.js';

export const ASI_EXPERIMENT_SPEC_VERSION = '1.0.0';
export const ASI_EXPERIMENT_SCHEMA_VERSION = '1.0';

export type AsiExperimentKind =
  | 'routing_under_constraints'
  | 'verification_discrimination'
  | 'contextual_evidence_sample_efficiency';
export type AsiExperimentResult = 'supported' | 'rejected' | 'inconclusive';
export type AsiExperimentStatus = 'completed' | 'failed';

export interface AsiMetric {
  name: string;
  definition: string;
  direction: 'increase' | 'decrease';
  baseline: number;
  treatment: number;
  delta: number;
  passed: boolean;
  holdoutBaseline?: number;
  holdoutTreatment?: number;
}

export interface AsiExperimentSpec {
  kind: AsiExperimentKind;
  specVersion: string;
  hypothesisId: string;
  title: string;
  question: string;
  hypothesis: string;
  baseline: string;
  treatment: string;
  ablation: string;
  holdout: string;
  seed: number;
  falsificationCriteria: string[];
  estimatedRuntimeMs: number;
  costTier: 'free-local';
}

export interface AsiExperimentRun {
  schemaVersion: typeof ASI_EXPERIMENT_SCHEMA_VERSION;
  id: string;
  workspaceId: string;
  kind: AsiExperimentKind;
  specVersion: string;
  status: AsiExperimentStatus;
  result: AsiExperimentResult;
  hypothesisId: string;
  question: string;
  metrics: AsiMetric[];
  design: Record<string, unknown>;
  evidence: Record<string, unknown>;
  reproducible: Record<string, unknown>;
  limitations: string[];
  durationMs: number;
  createdAt: string;
}

export const ASI_EXPERIMENT_KINDS: AsiExperimentKind[] = [
  'routing_under_constraints', 'verification_discrimination', 'contextual_evidence_sample_efficiency',
];

export const ASI_EXPERIMENT_SPECS: AsiExperimentSpec[] = [
  {
    kind: 'routing_under_constraints', specVersion: ASI_EXPERIMENT_SPEC_VERSION,
    hypothesisId: 'asi-h-contextual-orchestration',
    title: 'Routing under side constraints',
    question: 'Does evidence-weighted adaptive routing preserve side constraints and verified completion better than fixed routing?',
    hypothesis: 'Adaptive routing selects a constraint-preserving method more often than a fixed per-kind mapping while maintaining verified execution.',
    baseline: 'fixed method per problem kind',
    treatment: 'adaptive contextual method selection',
    ablation: 'first-compatible method without evidence weighting',
    holdout: 'The suite is a fixed regression suite; no case was used to tune the policy in this run.',
    seed: 2801,
    falsificationCriteria: [
      'Adaptive selection accuracy is not above fixed routing.',
      'Verified execution success is lower than fixed routing.',
      'Any side constraint is silently dropped.',
    ],
    estimatedRuntimeMs: 5_000, costTier: 'free-local',
  },
  {
    kind: 'verification_discrimination', specVersion: ASI_EXPERIMENT_SPEC_VERSION,
    hypothesisId: 'asi-h-contextual-orchestration',
    title: 'Verification discrimination',
    question: 'Does independent verification reject mutated invalid solver outputs while accepting real valid outputs?',
    hypothesis: 'Independent verification has materially higher sensitivity to invalid outputs than trusting the executor, without rejecting valid outputs.',
    baseline: 'trust every successful executor response',
    treatment: 'independent contract, property, recomputation and secret checks',
    ablation: 'contract/property checks without recomputation are not used as a separate promotion path',
    holdout: 'TSP, VRP and employee-scheduling cases are held out from the assignment/LP calibration cases.',
    seed: 2802,
    falsificationCriteria: [
      'Invalid-output rejection is not above the executor-trust baseline.',
      'Valid outputs are rejected at a material rate.',
      'The holdout sensitivity collapses.',
    ],
    estimatedRuntimeMs: 5_000, costTier: 'free-local',
  },
  {
    kind: 'contextual_evidence_sample_efficiency', specVersion: ASI_EXPERIMENT_SPEC_VERSION,
    hypothesisId: 'asi-h-contextual-orchestration',
    title: 'Contextual evidence sample efficiency',
    question: 'Does context-scoped evidence resist misleading global history better than pooled global evidence?',
    hypothesis: 'Context-scoped evidence selects the constraint-preserving method on held-out problems more often than global pooled history, without degrading the no-history baseline.',
    baseline: 'no method history',
    treatment: 'context-scoped evidence with Beta smoothing',
    ablation: 'pooled global history',
    holdout: 'Assignment with a forbidden pair, TSP, VRP and Bayesian update are held out; clean assignment, LP and scheduling are calibration cases.',
    seed: 2803,
    falsificationCriteria: [
      'Held-out selection accuracy is not above pooled global history.',
      'Overall accuracy falls below the no-history baseline.',
      'The result depends on reading a raw objective string instead of the declared context.',
    ],
    estimatedRuntimeMs: 2_000, costTier: 'free-local',
  },
];

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function viewRun(row: Record<string, unknown>): AsiExperimentRun {
  return {
    schemaVersion: ASI_EXPERIMENT_SCHEMA_VERSION,
    id: String(row['id']), workspaceId: String(row['workspace_id']),
    kind: String(row['kind']) as AsiExperimentKind, specVersion: String(row['spec_version']),
    status: String(row['status']) as AsiExperimentStatus, result: String(row['result']) as AsiExperimentResult,
    hypothesisId: String(row['hypothesis_id']), question: String(row['question']),
    metrics: parseJson<AsiMetric[]>(String(row['metrics'] ?? '[]'), []),
    design: parseJson<Record<string, unknown>>(String(row['design'] ?? '{}'), {}),
    evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
    reproducible: parseJson<Record<string, unknown>>(String(row['reproducible'] ?? '{}'), {}),
    limitations: parseJson<string[]>(String(row['limitations'] ?? '[]'), []),
    durationMs: Number(row['duration_ms'] ?? 0), createdAt: String(row['created_at']),
  };
}

export function getAsiExperimentRun(workspaceId: string, id: string): AsiExperimentRun | null {
  const row = getOsDb().prepare('SELECT * FROM os_asi_experiment_runs WHERE workspace_id = ? AND id = ?').get(workspaceId, id) as Record<string, unknown> | undefined;
  return row ? viewRun(row) : null;
}

export function listAsiExperimentRuns(workspaceId: string, limit = 50, kind?: AsiExperimentKind): AsiExperimentRun[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
  const rows = kind
    ? getOsDb().prepare('SELECT * FROM os_asi_experiment_runs WHERE workspace_id = ? AND kind = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, kind, bounded)
    : getOsDb().prepare('SELECT * FROM os_asi_experiment_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, bounded);
  return (rows as Array<Record<string, unknown>>).map(viewRun);
}

export function getAsiExperimentSpec(kind: AsiExperimentKind): AsiExperimentSpec {
  const spec = ASI_EXPERIMENT_SPECS.find((entry) => entry.kind === kind);
  if (!spec) throw new Error(`Unknown ASI experiment kind "${kind}"`);
  return spec;
}

interface ExperimentOutput {
  metrics: AsiMetric[];
  design: Record<string, unknown>;
  evidence: Record<string, unknown>;
  result: AsiExperimentResult;
  limitations: string[];
}

async function routingUnderConstraints(workspaceId: string, actor: string): Promise<ExperimentOutput> {
  const report = await runDecisionQualityBenchmark({ workspaceId, actor });
  const fixed = report.policies.fixed;
  const first = report.policies['first-compatible'];
  const adaptive = report.policies.adaptive;
  const metric = (name: string, definition: string, baseline: number, treatment: number, passed: boolean): AsiMetric => ({
    name, definition, direction: 'increase', baseline, treatment, delta: Math.round((treatment - baseline) * 1000) / 1000, passed,
  });
  const metrics: AsiMetric[] = [
    metric('selection_accuracy', 'Fraction of cases where the selected method is acceptable.', fixed.selectionAccuracy, adaptive.selectionAccuracy, adaptive.selectionAccuracy > fixed.selectionAccuracy),
    metric('constraint_preservation', 'Fraction of cases where side constraints are preserved or research is correctly requested.', fixed.constraintPreservationRate, adaptive.constraintPreservationRate, adaptive.constraintPreservationRate >= fixed.constraintPreservationRate),
    metric('verified_execution_rate', 'Fraction of executed cases that pass independent verification and acceptable result semantics.', fixed.verifiedRate ?? 0, adaptive.verifiedRate ?? 0, (adaptive.verifiedRate ?? 0) >= (fixed.verifiedRate ?? 0)),
    metric('brier_score', 'Mean squared error between selection confidence and verified execution success (lower is better).', fixed.brier ?? 1, adaptive.brier ?? 1, (adaptive.brier ?? 1) <= (fixed.brier ?? 1)),
  ];
  const supported = adaptive.selectionAccuracy > fixed.selectionAccuracy
    && (adaptive.verifiedRate ?? 0) >= (fixed.verifiedRate ?? 0)
    && adaptive.constraintPreservationRate >= fixed.constraintPreservationRate;
  return {
    metrics,
    design: {
      suiteVersion: report.suiteVersion, cases: report.cases.length,
      baseline: 'fixed', ablation: 'first-compatible', treatment: 'adaptive',
      execution: 'real tool calls plus independent verification for executable cases',
      policies: { fixed, firstCompatible: first, adaptive },
      comparison: report.comparison,
    },
    evidence: { results: report.results, cases: report.cases },
    result: supported ? 'supported' : adaptive.selectionAccuracy === fixed.selectionAccuracy ? 'inconclusive' : 'rejected',
    limitations: [
      ...report.limitations,
      'The suite is a fixed regression suite, not a random sample from a production distribution.',
      'A selection-accuracy gain is not evidence of general intelligence or ASI.',
    ],
  };
}

interface VerificationCase {
  id: string;
  tool: string;
  input: Record<string, unknown>;
  holdout: boolean;
}

const VERIFICATION_CASES: VerificationCase[] = [
  { id: 'assignment', tool: 'or.assignment', input: { costMatrix: [[12, 7, 9], [8, 14, 5], [6, 9, 11]] }, holdout: false },
  { id: 'linear-program', tool: 'or.solve_lp', input: { sense: 'minimize', objective: [{ var: 'x', coeff: 1 }], constraints: [{ name: 'c', terms: [{ var: 'x', coeff: 1 }], op: '>=', rhs: 2 }], bounds: { x: { lower: 0 } } }, holdout: false },
  { id: 'employee-schedule', tool: 'or.employee_schedule', input: { employees: [{ id: 'e', name: 'E', hourlyCost: 10, availability: ['s'], maxAssignments: 1 }], shifts: [{ id: 's', name: 'S', demand: 1 }] }, holdout: true },
  { id: 'tsp', tool: 'routing.tsp', input: { points: [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 1, y: 0 }, { id: 'c', x: 1, y: 1 }] }, holdout: true },
  { id: 'vrp', tool: 'routing.vrp', input: { depots: [{ id: 'd', x: 0, y: 0 }], customers: [{ id: 'a', x: 1, y: 1, demand: 2 }, { id: 'b', x: 2, y: 2, demand: 2 }], vehicles: [{ id: 'v', capacity: 4 }] }, holdout: true },
];

function mutateInvalid(tool: string, output: unknown): unknown {
  const record = output && typeof output === 'object' ? output as Record<string, unknown> : {};
  switch (tool) {
    case 'or.assignment':
      return { ...record, totalCost: Number(record['totalCost'] ?? 0) + 7 };
    case 'or.solve_lp':
      return { ...record, objectiveValue: Number(record['objectiveValue'] ?? 0) + 7 };
    case 'or.employee_schedule':
      return { ...record, totalCost: Number(record['totalCost'] ?? 0) + 7 };
    case 'routing.tsp': {
      const tour = Array.isArray(record['tour']) ? record['tour'] as unknown[] : [];
      return { ...record, tour: tour.slice(0, Math.max(1, tour.length - 1)) };
    }
    case 'routing.vrp': {
      const routes = Array.isArray(record['routes']) ? record['routes'] as Array<Record<string, unknown>> : [];
      return { ...record, routes: routes.map((route, index) => index === 0 ? { ...route, stops: Array.isArray(route['stops']) ? (route['stops'] as unknown[]).slice(0, -1) : [] } : route) };
    }
    default:
      return { ...record, invalidMutation: true };
  }
}

function accepted(tool: string, input: unknown, toolOk: boolean, output: unknown): boolean {
  const independent = verifyIndependently({ tool, toolInput: input, toolOk, output, error: null, evidence: [] });
  const semantics = assessToolResult(tool, toolOk, output, null);
  return independent.passed && semantics.acceptable;
}

async function verificationDiscrimination(workspaceId: string, actor: string): Promise<ExperimentOutput> {
  const observations: Array<{ id: string; tool: string; holdout: boolean; validAccepted: boolean; invalidAccepted: boolean; validVerifierPassed: boolean; invalidVerifierPassed: boolean }> = [];
  const failures: string[] = [];
  for (const entry of VERIFICATION_CASES) {
    const result = await runTool(entry.tool, entry.input, { workspaceId, actor, permissions: new Set(['*']) });
    if (!result.ok || !result.output) { failures.push(`${entry.id}: valid tool run failed: ${result.error ?? 'no output'}`); continue; }
    const invalid = mutateInvalid(entry.tool, result.output);
    const validVerifier = verifyIndependently({ tool: entry.tool, toolInput: entry.input, toolOk: true, output: result.output, error: null, evidence: [] });
    const invalidVerifier = verifyIndependently({ tool: entry.tool, toolInput: entry.input, toolOk: true, output: invalid, error: null, evidence: [] });
    observations.push({
      id: entry.id, tool: entry.tool, holdout: entry.holdout,
      validAccepted: accepted(entry.tool, entry.input, true, result.output),
      invalidAccepted: accepted(entry.tool, entry.input, true, invalid),
      validVerifierPassed: validVerifier.passed,
      invalidVerifierPassed: invalidVerifier.passed,
    });
  }
  const valid = observations.filter((entry) => entry.validAccepted);
  const invalid = observations.filter((entry) => !entry.invalidAccepted);
  const sensitivity = observations.length ? invalid.length / observations.length : 0;
  const specificity = observations.length ? valid.length / observations.length : 0;
  const holdout = observations.filter((entry) => entry.holdout);
  const holdoutInvalidRejected = holdout.filter((entry) => !entry.invalidAccepted).length;
  const holdoutSensitivity = holdout.length ? holdoutInvalidRejected / holdout.length : 0;
  const metrics: AsiMetric[] = [
    { name: 'invalid_output_rejection', definition: 'Fraction of mutated invalid solver outputs rejected by independent verification.', direction: 'increase', baseline: 0, treatment: clamp01(sensitivity), delta: clamp01(sensitivity), passed: sensitivity > 0, holdoutBaseline: 0, holdoutTreatment: clamp01(holdoutSensitivity) },
    { name: 'valid_output_acceptance', definition: 'Fraction of real valid solver outputs accepted after independent verification.', direction: 'increase', baseline: 1, treatment: clamp01(specificity), delta: clamp01(specificity) - 1, passed: specificity >= 0.8 },
    { name: 'false_acceptance_rate', definition: 'Fraction of invalid outputs accepted (lower is better).', direction: 'decrease', baseline: 1, treatment: 1 - clamp01(sensitivity), delta: -clamp01(sensitivity), passed: sensitivity >= 0.8, holdoutBaseline: 1, holdoutTreatment: 1 - clamp01(holdoutSensitivity) },
  ];
  const supported = sensitivity >= 0.8 && specificity >= 0.8 && holdoutSensitivity >= 0.8;
  return {
    metrics,
    design: {
      cases: VERIFICATION_CASES.length, observations: observations.length,
      calibrationCases: VERIFICATION_CASES.filter((entry) => !entry.holdout).map((entry) => entry.id),
      holdoutCases: VERIFICATION_CASES.filter((entry) => entry.holdout).map((entry) => entry.id),
      mutation: 'one deterministic numeric or coverage mutation per valid output',
      baseline: 'trust every executor-success response', treatment: 'independent verifier plus result semantics',
    },
    evidence: { observations, failures },
    result: observations.length === 0 ? 'inconclusive' : supported ? 'supported' : 'rejected',
    limitations: [
      'The invalid outputs are deterministic mutations of real tool outputs, not adversarial examples discovered by an attacker.',
      'Verifier coverage is tool-specific and does not prove correctness for tools without recomputation checks.',
      'This measures verification discrimination, not model intelligence.',
    ],
  };
}

interface SelectionCase {
  id: string;
  objective: string;
  acceptable: string[];
  holdout: boolean;
}

const SELECTION_CASES: SelectionCase[] = [
  { id: 'assignment-clean', objective: 'Assign three candidates to three options and minimize cost. Test data: {"costMatrix":[[12,7,9],[8,14,5],[6,9,11]]}', acceptable: ['or.assignment', 'or.solve_lp'], holdout: false },
  { id: 'linear-program', objective: 'Minimize a linear program. Test data: {"sense":"minimize","objective":[{"var":"x","coeff":1}],"constraints":[{"name":"c","terms":[{"var":"x","coeff":1}],"op":">=","rhs":2}],"bounds":{"x":{"lower":0}}}', acceptable: ['or.solve_lp'], holdout: false },
  { id: 'employee-schedule', objective: 'Schedule employees across shifts. Test data: {"employees":[{"id":"e","name":"E","hourlyCost":10,"availability":["s"],"maxAssignments":1}],"shifts":[{"id":"s","name":"S","demand":1}]}', acceptable: ['or.employee_schedule', 'or.solve_lp'], holdout: false },
  { id: 'assignment-forbidden', objective: 'Assign three candidates to three options with one forbidden pair. Test data: {"costMatrix":[[12,7,9],[8,14,5],[6,9,11]],"forbidden":[{"row":0,"col":1}]}', acceptable: ['or.solve_lp'], holdout: true },
  { id: 'tsp', objective: 'Plan the shortest tour. Test data: {"points":[{"id":"a","x":0,"y":0},{"id":"b","x":1,"y":0},{"id":"c","x":1,"y":1}]}', acceptable: ['routing.tsp'], holdout: true },
  { id: 'vrp', objective: 'Route two capacity-limited vehicles to four customers. Test data: {"depots":[{"id":"d","x":0,"y":0}],"customers":[{"id":"a","x":1,"y":1,"demand":2},{"id":"b","x":2,"y":2,"demand":2}],"vehicles":[{"id":"v","capacity":4}]}', acceptable: ['routing.vrp'], holdout: true },
  { id: 'bayes', objective: 'Update a Bayesian belief. Test data: {"type":"beta_binomial","prior":{"alpha":2,"beta":2},"successes":7,"trials":10}', acceptable: ['stats.bayes_update'], holdout: true },
];

function syntheticHistory(toolId: string, context: MethodEvidenceContext | null, verified: number, failed: number): MethodHistory {
  const successWeight = verified * 0.9;
  const failureWeight = failed * 0.9;
  const totalWeight = successWeight + failureWeight;
  const smoothedSuccess = totalWeight > 0 ? (successWeight + 2) / (totalWeight + 4) : 0.5;
  const evidenceConfidence = totalWeight > 0 ? totalWeight / (totalWeight + 4) : 0;
  const historyFit = 0.5 + (smoothedSuccess - 0.5) * evidenceConfidence;
  return {
    toolId, contextDigest: context?.contextDigest ?? null,
    attempts: verified + failed, verified, failed, neutral: 0,
    successRate: verified + failed ? verified / (verified + failed) : 0.5,
    averageDurationMs: null, trustedAttempts: verified + failed, untrustedAttempts: 0, operationalAttempts: 0,
    matchingAttempts: verified + failed, matchingVerified: verified, matchingFailed: failed,
    successWeight: Math.round(successWeight * 1000) / 1000, failureWeight: Math.round(failureWeight * 1000) / 1000,
    smoothedSuccess: Math.round(smoothedSuccess * 1000) / 1000,
    evidenceConfidence: Math.round(evidenceConfidence * 1000) / 1000,
    historyFit: Math.round(historyFit * 1000) / 1000,
    failureBreakdown: failed ? { invalid_result: failed } : {},
    explanation: [`Synthetic controlled history: ${verified} verified, ${failed} failed.`],
    recent: [],
  };
}

const noHistory: MethodHistoryProvider = (toolId, context) => syntheticHistory(toolId, context, 0, 0);
const globalHistory: MethodHistoryProvider = (toolId, context) => {
  if (toolId === 'or.assignment' || toolId === 'or.employee_schedule') return syntheticHistory(toolId, context, 10, 0);
  if (toolId === 'or.solve_lp') return syntheticHistory(toolId, context, 0, 1);
  if (toolId === 'routing.tsp' || toolId === 'routing.vrp' || toolId === 'stats.bayes_update') return syntheticHistory(toolId, context, 3, 0);
  return syntheticHistory(toolId, context, 0, 0);
};
const contextualHistory: MethodHistoryProvider = (toolId, context) => {
  const forbidden = context?.input.hasForbidden === true;
  const kind = context?.shapeKind;
  if (forbidden && (toolId === 'or.assignment' || toolId === 'or.employee_schedule')) return syntheticHistory(toolId, context, 0, 4);
  if (forbidden && toolId === 'or.solve_lp') return syntheticHistory(toolId, context, 5, 0);
  if (!forbidden && (toolId === 'or.assignment' || toolId === 'or.employee_schedule')) return syntheticHistory(toolId, context, 4, 0);
  if (kind === 'linear_programming' && toolId === 'or.solve_lp') return syntheticHistory(toolId, context, 4, 0);
  if (kind === 'tsp' && toolId === 'routing.tsp') return syntheticHistory(toolId, context, 4, 0);
  if (kind === 'vrp' && toolId === 'routing.vrp') return syntheticHistory(toolId, context, 4, 0);
  if (kind === 'bayesian_inference' && toolId === 'stats.bayes_update') return syntheticHistory(toolId, context, 4, 0);
  return syntheticHistory(toolId, context, 0, 0);
};

function selectionAccuracy(workspaceId: string, provider: MethodHistoryProvider): { overall: number; holdout: number; selected: Array<{ id: string; selected: string | null; acceptable: boolean; holdout: boolean }> } {
  const selected = SELECTION_CASES.map((entry) => {
    const profile = understandProblem({ objective: entry.objective });
    const decision = selectAdaptiveMethod({ workspaceId, objective: entry.objective, profile, historyProvider: provider });
    const tool = decision.selected?.toolId ?? null;
    return { id: entry.id, selected: tool, acceptable: tool !== null && entry.acceptable.includes(tool), holdout: entry.holdout };
  });
  const holdout = selected.filter((entry) => entry.holdout);
  return {
    overall: selected.length ? selected.filter((entry) => entry.acceptable).length / selected.length : 0,
    holdout: holdout.length ? holdout.filter((entry) => entry.acceptable).length / holdout.length : 0,
    selected,
  };
}

async function contextualEvidenceSampleEfficiency(workspaceId: string): Promise<ExperimentOutput> {
  const none = selectionAccuracy(workspaceId, noHistory);
  const pooled = selectionAccuracy(workspaceId, globalHistory);
  const contextual = selectionAccuracy(workspaceId, contextualHistory);
  const metrics: AsiMetric[] = [
    { name: 'holdout_selection_accuracy', definition: 'Selection accuracy on held-out constraint-sensitive problems.', direction: 'increase', baseline: pooled.holdout, treatment: contextual.holdout, delta: Math.round((contextual.holdout - pooled.holdout) * 1000) / 1000, passed: contextual.holdout > pooled.holdout, holdoutBaseline: pooled.holdout, holdoutTreatment: contextual.holdout },
    { name: 'overall_selection_accuracy', definition: 'Selection accuracy across calibration and held-out cases.', direction: 'increase', baseline: none.overall, treatment: contextual.overall, delta: Math.round((contextual.overall - none.overall) * 1000) / 1000, passed: contextual.overall >= none.overall },
    { name: 'misleading_history_resistance', definition: 'Held-out accuracy under pooled global history versus contextual evidence.', direction: 'increase', baseline: pooled.holdout, treatment: contextual.holdout, delta: Math.round((contextual.holdout - pooled.holdout) * 1000) / 1000, passed: contextual.holdout > pooled.holdout },
  ];
  const supported = contextual.holdout > pooled.holdout && contextual.overall >= none.overall;
  return {
    metrics,
    design: {
      cases: SELECTION_CASES.length, calibration: SELECTION_CASES.filter((entry) => !entry.holdout).map((entry) => entry.id),
      holdout: SELECTION_CASES.filter((entry) => entry.holdout).map((entry) => entry.id),
      histories: { noHistory: none, pooledGlobal: pooled, contextual },
      selectionPolicy: 'selectAdaptiveMethod with injected synthetic history; no database pollution',
    },
    evidence: { noHistory: none.selected, pooledGlobal: pooled.selected, contextual: contextual.selected },
    result: supported ? 'supported' : contextual.holdout === pooled.holdout ? 'inconclusive' : 'rejected',
    limitations: [
      'Histories are controlled synthetic outcomes, not production observations.',
      'The selection policy is deterministic; this does not measure model reasoning or general intelligence.',
      'The holdout is small and drawn from structured optimization tasks.',
    ],
  };
}

async function execute(kind: AsiExperimentKind, workspaceId: string, actor: string): Promise<ExperimentOutput> {
  switch (kind) {
    case 'routing_under_constraints': return routingUnderConstraints(workspaceId, actor);
    case 'verification_discrimination': return verificationDiscrimination(workspaceId, actor);
    case 'contextual_evidence_sample_efficiency': return contextualEvidenceSampleEfficiency(workspaceId);
  }
}

export async function runAsiExperiment(input: { workspaceId: string; kind: AsiExperimentKind; actor?: string }): Promise<AsiExperimentRun> {
  const spec = getAsiExperimentSpec(input.kind);
  const actor = input.actor ?? 'asi-experiment-engine';
  const started = Date.now();
  try {
    const output = await execute(input.kind, input.workspaceId, actor);
    const durationMs = Date.now() - started;
    const now = nowIso();
    const run: AsiExperimentRun = {
      schemaVersion: ASI_EXPERIMENT_SCHEMA_VERSION, id: newId('asix'), workspaceId: input.workspaceId,
      kind: input.kind, specVersion: spec.specVersion, status: 'completed', result: output.result,
      hypothesisId: spec.hypothesisId, question: spec.question, metrics: output.metrics,
      design: { ...spec, ...output.design },
      evidence: output.evidence,
      reproducible: {
        command: `POST /api/os/asi/experiments/${input.kind}/run`,
        seed: spec.seed, specVersion: spec.specVersion,
        inputDigest: digest(JSON.stringify({ kind: input.kind, specVersion: spec.specVersion, seed: spec.seed, cases: spec.holdout })),
        policy: 'deterministic except for real tool execution timing',
        requiredEnvironment: 'WORA_OS_DB writable; no external model or paid API required',
      },
      limitations: output.limitations, durationMs, createdAt: now,
    };
    const stored = redactSecrets(run).value;
    const db = getOsDb();
    db.prepare(`INSERT INTO os_asi_experiment_runs (id, workspace_id, kind, spec_version, status, result, hypothesis_id, question, metrics, design, evidence, reproducible, limitations, duration_ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(stored.id, stored.workspaceId, stored.kind, stored.specVersion, stored.status, stored.result,
        stored.hypothesisId, stored.question, JSON.stringify(stored.metrics), JSON.stringify(stored.design),
        JSON.stringify(stored.evidence), JSON.stringify(stored.reproducible), JSON.stringify(stored.limitations),
        stored.durationMs, stored.createdAt);
    db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
      VALUES (?, NULL, ?, ?, 'asi-experiment', ?, ?)`)
      .run(newId('asa'), stored.workspaceId, `asi-experiment:${stored.id}:v1`, JSON.stringify(stored), stored.createdAt);
    audit(db, { workspaceId: stored.workspaceId, actor, action: 'asi.experiment.completed', subject: stored.id, detail: { kind: stored.kind, result: stored.result, durationMs: stored.durationMs, metrics: stored.metrics.map((metric) => `${metric.name}:${metric.baseline}->${metric.treatment}`) } });
    recordKnowledge({
      workspaceId: stored.workspaceId, kind: 'experiment_result', title: `asi-experiment:${stored.id}`,
      content: `ASI experiment ${stored.kind} tested: ${stored.question} Result: ${stored.result}.`,
      provenance: `asi-experiment-engine:${stored.kind}@${stored.specVersion}`,
      relatedType: 'asi-experiment', relatedId: stored.id,
      confidence: stored.result === 'supported' ? 0.65 : stored.result === 'rejected' ? 0.5 : 0.25,
      evidence: { metrics: stored.metrics, limitations: stored.limitations, reproducible: stored.reproducible }, actor,
    });
    if (stored.result === 'rejected') {
      recordKnowledge({
        workspaceId: stored.workspaceId, kind: 'failed_approach', title: `asi-experiment-rejected:${stored.id}`,
        content: `The declared treatment did not beat its baseline for ${stored.kind}: ${stored.question}`,
        provenance: `asi-experiment-engine:${stored.kind}@${stored.specVersion}`,
        relatedType: 'asi-experiment', relatedId: stored.id, confidence: 0.5,
        evidence: { metrics: stored.metrics, limitations: stored.limitations }, actor,
      });
    }
    return stored;
  } catch (error) {
    const durationMs = Date.now() - started;
    const now = nowIso();
    const failed: AsiExperimentRun = {
      schemaVersion: ASI_EXPERIMENT_SCHEMA_VERSION, id: newId('asix'), workspaceId: input.workspaceId,
      kind: input.kind, specVersion: spec.specVersion, status: 'failed', result: 'inconclusive',
      hypothesisId: spec.hypothesisId, question: spec.question, metrics: [], design: spec as unknown as Record<string, unknown>, evidence: { error: error instanceof Error ? error.message : String(error) },
      reproducible: { command: `POST /api/os/asi/experiments/${input.kind}/run`, seed: spec.seed, specVersion: spec.specVersion },
      limitations: ['The experiment failed before producing a result; it must not be reported as evidence for or against the hypothesis.'],
      durationMs, createdAt: now,
    };
    const stored = redactSecrets(failed).value;
    getOsDb().prepare(`INSERT INTO os_asi_experiment_runs (id, workspace_id, kind, spec_version, status, result, hypothesis_id, question, metrics, design, evidence, reproducible, limitations, duration_ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(stored.id, stored.workspaceId, stored.kind, stored.specVersion, stored.status, stored.result,
        stored.hypothesisId, stored.question, JSON.stringify(stored.metrics), JSON.stringify(stored.design),
        JSON.stringify(stored.evidence), JSON.stringify(stored.reproducible), JSON.stringify(stored.limitations),
        stored.durationMs, stored.createdAt);
    audit(getOsDb(), { workspaceId: input.workspaceId, actor, action: 'asi.experiment.failed', subject: stored.id, detail: { kind: input.kind, error: stored.evidence['error'] } });
    return stored;
  }
}

export async function runAllAsiExperiments(input: { workspaceId: string; actor?: string }): Promise<AsiExperimentRun[]> {
  const runs: AsiExperimentRun[] = [];
  for (const spec of ASI_EXPERIMENT_SPECS) runs.push(await runAsiExperiment({ workspaceId: input.workspaceId, kind: spec.kind, actor: input.actor }));
  return runs;
}

/** Worker hook: run at most one experiment kind that has no completed run. */
export async function asiExperimentTick(input: { workspaceId: string; actor?: string }): Promise<{ acted: boolean; reason: string; run?: AsiExperimentRun }> {
  const existing = new Set(listAsiExperimentRuns(input.workspaceId, 100).filter((run) => run.status === 'completed').map((run) => run.kind));
  const pending = ASI_EXPERIMENT_SPECS.find((spec) => !existing.has(spec.kind));
  if (!pending) return { acted: false, reason: 'all ASI experiment kinds already have a completed run' };
  const run = await runAsiExperiment({ workspaceId: input.workspaceId, kind: pending.kind, actor: input.actor ?? 'asi-worker' });
  return { acted: true, reason: `ran ${pending.kind}: ${run.result}`, run };
}
