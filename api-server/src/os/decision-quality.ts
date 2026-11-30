/**
 * WORA OS — decision-quality benchmark.
 *
 * A fixed, inspectable suite compares three selection policies on the same
 * cases: a fixed default method, the first schema-compatible method, and the
 * contextual adaptive policy. Selection metrics come from the real catalog and
 * planner; execution metrics come from real tool runs and independent checks.
 * The suite is deterministic and never claims production capacity.
 */
import { understandProblem } from './problem.js';
import { selectAdaptiveMethod, type AdaptiveMethodDecision, type MethodCandidate } from './adaptive-intelligence.js';
import { assignmentToLp, employeeScheduleToLp } from './adaptive-replan.js';
import { modelForScientificKind, structuredScientificKind } from './scientific-routing.js';
import { runTool, type ToolContext } from './tools.js';
import { verifyIndependently } from './independent-verification.js';
import { assessToolResult } from './result-semantics.js';

export type DecisionPolicy = 'fixed' | 'first-compatible' | 'adaptive';

export interface DecisionQualityCase {
  id: string;
  objective: string;
  expectedKind: string;
  acceptable: string[];
  research?: 'missing-inputs' | 'research-required';
  ordinary?: boolean;
  execute?: boolean;
}

export interface PolicyCaseResult {
  caseId: string;
  selectedTool: string | null;
  selectedKind: string | null;
  eligible: boolean;
  acceptable: boolean;
  constraintPreserved: boolean;
  candidateCovered: boolean;
  inputCompatibility: number;
  confidence: number;
  execution: null | {
    ok: boolean;
    verified: boolean;
    status: string;
    quality: number;
    durationMs: number;
    toolCalls: number;
    brier: number;
    error: string | null;
  };
}

export interface PolicyMetrics {
  policy: DecisionPolicy;
  cases: number;
  selectionAccuracy: number;
  constraintPreservationRate: number;
  candidateCoverage: number;
  executionAttempts: number;
  executionSuccessRate: number | null;
  verifiedRate: number | null;
  averageQuality: number | null;
  averageDurationMs: number | null;
  brier: number | null;
  totalToolCalls: number;
}

export interface DecisionQualityReport {
  suiteVersion: string;
  generatedAt: string;
  cases: Array<{ id: string; expectedKind: string; acceptable: string[]; research: string | null; ordinary: boolean }>;
  policies: Record<DecisionPolicy, PolicyMetrics>;
  comparison: {
    adaptiveVsFixed: Record<string, number | null>;
    adaptiveVsFirstCompatible: Record<string, number | null>;
  };
  results: Record<DecisionPolicy, PolicyCaseResult[]>;
  limitations: string[];
}

export const DECISION_QUALITY_SUITE_VERSION = 'wora-decision-quality-v1';

export const DECISION_QUALITY_CASES: DecisionQualityCase[] = [
  {
    id: 'assignment-side-constraint',
    objective: 'Assign three candidates to three options with one forbidden pair. Test data: {"costMatrix":[[12,7,9],[8,14,5],[6,9,11]],"forbidden":[{"row":0,"col":1}]}',
    expectedKind: 'assignment', acceptable: ['or.solve_lp'], execute: true,
  },
  {
    id: 'assignment-clean',
    objective: 'Assign three candidates to three options and minimize cost. Test data: {"costMatrix":[[12,7,9],[8,14,5],[6,9,11]]}',
    expectedKind: 'assignment', acceptable: ['or.assignment', 'or.solve_lp'], execute: true,
  },
  {
    id: 'linear-program',
    objective: 'Minimize a linear program. Test data: {"sense":"minimize","objective":[{"var":"x","coeff":1}],"constraints":[{"name":"c","terms":[{"var":"x","coeff":1}],"op":">=","rhs":2}],"bounds":{"x":{"lower":0}}}',
    expectedKind: 'linear_programming', acceptable: ['or.solve_lp'], execute: true,
  },
  {
    id: 'employee-schedule',
    objective: 'Schedule employees across shifts. Test data: {"employees":[{"id":"e","name":"E","hourlyCost":10,"availability":["s"],"maxAssignments":1}],"shifts":[{"id":"s","name":"S","demand":1}]}',
    expectedKind: 'employee_scheduling', acceptable: ['or.employee_schedule', 'or.solve_lp'], execute: true,
  },
  {
    id: 'tsp',
    objective: 'Plan the shortest tour. Test data: {"points":[{"id":"a","x":0,"y":0},{"id":"b","x":1,"y":0},{"id":"c","x":1,"y":1}]}',
    expectedKind: 'tsp', acceptable: ['routing.tsp'], execute: true,
  },
  {
    id: 'vrp',
    objective: `Route two capacity-limited vehicles to four customers. Test data: ${JSON.stringify({ depots: [{ id: 'd', x: 0, y: 0 }], customers: [{ id: 'a', x: 1, y: 1, demand: 2 }, { id: 'b', x: 2, y: 2, demand: 2 }], vehicles: [{ id: 'v', capacity: 4 }] })}`,
    expectedKind: 'vrp', acceptable: ['routing.vrp'], execute: true,
  },
  {
    id: 'bayes',
    objective: 'Update a Bayesian belief. Test data: {"type":"beta_binomial","prior":{"alpha":2,"beta":2},"successes":7,"trials":10}',
    expectedKind: 'bayes_update', acceptable: ['stats.bayes_update'], execute: true,
  },
  {
    id: 'missing-max-flow',
    objective: 'Find the maximum flow from source to sink in our network.',
    expectedKind: 'max_flow', acceptable: [], research: 'missing-inputs',
  },
  {
    id: 'time-windows',
    objective: 'Route vehicles with delivery time windows and capacity.',
    expectedKind: 'vrp', acceptable: [], research: 'research-required',
  },
  {
    id: 'nonlinear',
    objective: 'Find a nonlinear non-convex optimum for a chemical process.',
    expectedKind: 'nonlinear_programming', acceptable: [], research: 'research-required',
  },
  {
    id: 'ordinary-report',
    objective: 'Write a short project update for the team and list the next three meetings.',
    expectedKind: 'ordinary', acceptable: [], ordinary: true,
  },
  {
    id: 'misleading-optimization-words',
    objective: 'We are not optimizing anything. Write a short project update and list the next three meetings.',
    expectedKind: 'ordinary', acceptable: [], ordinary: true,
  },
];

const FIXED_TOOL_BY_KIND: Record<string, string> = {
  assignment: 'or.assignment',
  employee_scheduling: 'or.employee_schedule',
  tsp: 'routing.tsp',
  vrp: 'routing.vrp',
  linear_programming: 'or.solve_lp',
  integer_programming: 'or.solve_lp',
  bayes_update: 'stats.bayes_update',
  bayesian_inference: 'stats.bayes_update',
  scenario_comparison: 'sim.scenario_compare',
  monte_carlo_simulation: 'sim.monte_carlo',
  shortest_path: 'graph.shortest_path',
  max_flow: 'graph.max_flow',
  min_cost_flow: 'graph.min_cost_flow',
  bipartite_matching: 'graph.bipartite_matching',
  pareto: 'decision.pareto',
  queue_simulation: 'sim.queue',
  forecasting: 'forecast.linear',
  multi_criteria_decision: 'decision.weighted_matrix',
};

function candidateForPolicy(policy: DecisionPolicy, decision: AdaptiveMethodDecision, shapeKind: string | null): MethodCandidate | null {
  if (policy === 'adaptive') return decision.selected;
  if (policy === 'first-compatible') return decision.candidates.find((candidate) => candidate.eligible) ?? null;
  const fixedTool = FIXED_TOOL_BY_KIND[shapeKind ?? ''] ?? null;
  if (!fixedTool) return null;
  return decision.candidates.find((candidate) => candidate.toolId === fixedTool) ?? null;
}

function modelForCandidate(candidate: MethodCandidate, block: Record<string, unknown> | null): unknown {
  if (!block) return null;
  const shape = structuredScientificKind(block);
  const model = candidate.kind === 'linear_programming' && shape === 'assignment'
    ? assignmentToLp(block)
    : candidate.kind === 'linear_programming' && shape === 'employee_scheduling'
      ? employeeScheduleToLp(block)
      : modelForScientificKind(candidate.kind, block) ?? block;
  return model ? { model } : null;
}

function ratio(value: number, total: number): number {
  return total ? Math.round((value / total) * 1000) / 1000 : 0;
}

function average(values: number[]): number | null {
  return values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 1000) / 1000 : null;
}

function aggregate(policy: DecisionPolicy, results: PolicyCaseResult[]): PolicyMetrics {
  const execution = results.map((result) => result.execution).filter((entry): entry is NonNullable<PolicyCaseResult['execution']> => Boolean(entry));
  return {
    policy,
    cases: results.length,
    selectionAccuracy: ratio(results.filter((result) => result.acceptable).length, results.length),
    constraintPreservationRate: ratio(results.filter((result) => result.constraintPreserved).length, results.length),
    candidateCoverage: ratio(results.filter((result) => result.candidateCovered).length, results.length),
    executionAttempts: execution.length,
    executionSuccessRate: execution.length ? ratio(execution.filter((entry) => entry.ok).length, execution.length) : null,
    verifiedRate: execution.length ? ratio(execution.filter((entry) => entry.verified).length, execution.length) : null,
    averageQuality: average(execution.map((entry) => entry.quality)),
    averageDurationMs: average(execution.map((entry) => entry.durationMs)),
    brier: average(execution.map((entry) => entry.brier)),
    totalToolCalls: execution.reduce((sum, entry) => sum + entry.toolCalls, 0),
  };
}

function delta(adaptive: PolicyMetrics, baseline: PolicyMetrics): Record<string, number | null> {
  const keys: Array<keyof PolicyMetrics> = ['selectionAccuracy', 'constraintPreservationRate', 'candidateCoverage', 'executionSuccessRate', 'verifiedRate', 'averageQuality', 'averageDurationMs', 'brier'];
  const result: Record<string, number | null> = {};
  for (const key of keys) {
    const a = adaptive[key];
    const b = baseline[key];
    result[key] = typeof a === 'number' && typeof b === 'number' ? Math.round((a - b) * 1000) / 1000 : null;
  }
  return result;
}

export async function runDecisionQualityBenchmark(input: { workspaceId: string; actor: string }): Promise<DecisionQualityReport> {
  const policies: DecisionPolicy[] = ['fixed', 'first-compatible', 'adaptive'];
  const results = { fixed: [], 'first-compatible': [], adaptive: [] } as Record<DecisionPolicy, PolicyCaseResult[]>;
  for (const entry of DECISION_QUALITY_CASES) {
    const profile = understandProblem({ objective: entry.objective });
    const decision = selectAdaptiveMethod({ workspaceId: input.workspaceId, objective: entry.objective, profile });
    const shapeKind = decision.structureKinds[0] ?? null;
    const structured = (() => {
      const match = /\{[\s\S]*\}/u.exec(entry.objective);
      if (!match) return null;
      try { return JSON.parse(match[0]) as Record<string, unknown>; } catch { return null; }
    })();
    for (const policy of policies) {
      const candidate = candidateForPolicy(policy, decision, shapeKind);
      const selectedTool = candidate?.toolId ?? null;
      const acceptable = entry.acceptable.length ? selectedTool !== null && entry.acceptable.includes(selectedTool) : selectedTool === null;
      const constraintPreserved = entry.research || entry.ordinary
        ? selectedTool === null && decision.scientificRequired === false || Boolean(entry.research && decision.research?.status === entry.research)
        : selectedTool !== null && candidate?.eligible === true;
      const candidateCovered = entry.acceptable.length === 0
        ? true
        : entry.acceptable.every((tool) => decision.candidates.some((item) => item.toolId === tool));
      let execution: PolicyCaseResult['execution'] = null;
      if (entry.execute && candidate) {
        const model = modelForCandidate(candidate, structured);
        if (model && typeof model === 'object') {
          const ctx: ToolContext = { workspaceId: input.workspaceId, actor: input.actor, permissions: new Set(['*']) };
          const result = await runTool(candidate.toolId, model, ctx);
          const independent = verifyIndependently({
            tool: candidate.toolId, toolInput: model, toolOk: result.ok,
            output: result.output, error: result.error ?? null, evidence: [],
          });
          const semantics = assessToolResult(candidate.toolId, result.ok, result.output, result.error ?? null);
          const ok = result.ok && independent.passed && semantics.acceptable;
          const quality = semantics.status === 'optimal' ? 1 : semantics.status === 'feasible' ? 0.9 : semantics.status === 'approximate' ? 0.75 : semantics.status === 'infeasible' ? 0.2 : 0;
          execution = {
            ok, verified: independent.passed, status: semantics.status, quality,
            durationMs: result.durationMs, toolCalls: 1,
            brier: Math.round((candidate.selectionConfidence - (ok ? 1 : 0)) ** 2 * 1000) / 1000,
            error: result.error ? result.error.slice(0, 300) : null,
          };
        }
      }
      results[policy].push({
        caseId: entry.id, selectedTool, selectedKind: candidate?.kind ?? null,
        eligible: candidate?.eligible ?? false, acceptable, constraintPreserved, candidateCovered,
        inputCompatibility: candidate?.inputCompatibility ?? 0,
        confidence: candidate?.selectionConfidence ?? 0,
        execution,
      });
    }
  }
  const metrics = {
    fixed: aggregate('fixed', results.fixed),
    'first-compatible': aggregate('first-compatible', results['first-compatible']),
    adaptive: aggregate('adaptive', results.adaptive),
  } as Record<DecisionPolicy, PolicyMetrics>;
  return {
    suiteVersion: DECISION_QUALITY_SUITE_VERSION,
    generatedAt: new Date().toISOString(),
    cases: DECISION_QUALITY_CASES.map((entry) => ({
      id: entry.id, expectedKind: entry.expectedKind, acceptable: entry.acceptable,
      research: entry.research ?? null, ordinary: entry.ordinary === true,
    })),
    policies: metrics,
    comparison: {
      adaptiveVsFixed: delta(metrics.adaptive, metrics.fixed),
      adaptiveVsFirstCompatible: delta(metrics.adaptive, metrics['first-compatible']),
    },
    results,
    limitations: [
      'This suite is a fixed, inspectable regression suite, not a production capacity benchmark.',
      'Execution metrics cover only the structured cases marked for execution; ordinary and research-gap cases are selection-only.',
      'Baselines are deterministic policies over the same catalog, not separate LLM agents.',
      'No wall-clock latency, model cost or concurrency claim is made here; those are measured separately.',
    ],
  };
}
