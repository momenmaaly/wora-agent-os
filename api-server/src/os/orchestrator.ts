/**
 * WORA OS — orchestration engine.
 *
 * Pipeline per mission: understand → decompose → assign → execute → review →
 * retry/reassign → deliver. Everything is persisted in SQLite; handoffs use a
 * mandatory structured contract; completion requires acceptance criteria and
 * evidence — never an agent's say-so. If a review fails twice the task fails
 * and dependents are blocked, loudly.
 */
import { writeFileSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { runTool, getTool, isIdempotentTool, effectiveToolRisk, type ToolContext } from './tools.js';
import { requiresHumanApproval, createApproval, getTaskApproval, listMissionApprovals, actionScope, extractAmount, isApprovalExpired, payloadDigest } from './governance.js';
import { classifyAction } from './actions.js';
import { maybeDistillPlaybook, findPlaybookFor, recordPlaybookReuse } from './playbooks.js';
import { listAgents, getAgent, ensureSeedAgents, type AgentRecord } from './registry.js';
import { addMemory, type MemoryScope } from './memory.js';
import { workspacePath } from './workspace.js';
import { resolveAndSnapshot, authorizeTool } from '../extensions/capabilities.js';
import { listRegisteredTools, listCapabilitySnapshots, listSkillContexts } from '../extensions/store.js';
import { applySkillPolicy, persistSkillContext, selectSkillsForTask, skillContextForTool } from '../extensions/skill-intelligence.js';
import { selectAlgorithm } from './algorithms.js';
import { recordVerification, listVerifications } from './verification.js';
import { claimTask, heartbeatTask, releaseTaskLease, checkpointTask, latestTaskCheckpoint, listTaskLeases, clearMissionLeases, clearMissionLease, recoverExpiredTaskLeases, getExecutionLimits, getTaskLease, claimMissionLease, heartbeatMissionLease, releaseMissionLease, getMissionLease, recoverExpiredMissionLeases } from './task-queue.js';
import { understandProblem, saveProblemProfile, getProblemProfile } from './problem.js';
import { verifyIndependently } from './independent-verification.js';
import { redactSecrets } from './secrets.js';
import { assessConvergence, applyConvergenceRequirement } from './convergence.js';
import { readExpectedFailure, assessExpectedFailure, describeCommandRun } from './expected-failure.js';
import { chainBudgetStatus, currentCommit } from './execution-budget.js';
import { missingComponents as convergenceMissingComponents } from './chain-distance.js';
import { openTaskToolInput, sealTaskToolInput } from '../security/task-fields.js';
import { collectCandidateLessons } from './lessons.js';
import { comparePlans, savePlanVersion, listPlanVersions, verifyPlanExecution, replanMission, type PlanProvenance } from './planning.js';
import { decideToolGate } from './tool-gate.js';
import { compareSolutionStrategies, saveDecisionRecord, listDecisionRecords, assessReplan } from './decision.js';
import { applyAdaptiveReplan, alternativeForTask, planAdaptation, assignmentToLp, employeeScheduleToLp } from './adaptive-replan.js';
import { replanTaskInput } from './task-replan.js';
import { recordAttempt, priorAttemptBrief } from './attempt-ledger.js';
import { candidateLogLines } from './candidate-log.js';
import { runMissionCandidates, landingGap, candidateCount, type MissionCandidateOutcome } from './repair-candidates.js';
import { shouldWave, dispatchWave, type WaveBundle } from './wave-dispatch.js';
import { findingTestForBacklogItem } from './health-findings.js';
import { repairPlanViolations, inventedAcceptanceViolations, isRepairObjective, toolCanChangeSource } from './repair-plan-guard.js';
import { recordRunOutcome, recordTaskStatus } from './run-record.js';
import { anchorTaskInput } from './plan-working-directory.js';
import { composeMissionPlan, saveComposition, getComposition } from './capability-composition.js';
import { cleanupMissionSessions } from '../runtime/cloud.js';
import { closeBrowserSession, listBrowserSessions } from '../runtime/browser.js';
import { filterProblemForActor, modelProblem, saveProblemModel, getProblemModel, type UnifiedProblem } from './problem-model.js';
import { writeMeasuredBelief } from './belief-write.js';
import { inferProblemStructure } from './problem-structure.js';
import { evaluateSemanticCompatibility } from './semantic-contracts.js';
import { verifyMissionOutcome, getMissionOutcome } from './outcome-verification.js';
import { recordTerminalEvidence } from './mission-evidence.js';
import { buildDeterministicReasoning, filterReasoningForActor, summarizeReasoning, updateReasoningWithEvidence } from './reasoning-engine.js';
import { saveReasoningModel, getReasoningModel, recordOutcomeReasoningEvidence } from './reasoning-store.js';
import type { ClarificationAnswer } from './clarification.js';
import { extractUrls, findingFromToolOutput, planResearch, synthesizeResearch } from './research.js';
import { formulateScientificProblem, type FormulationKind } from './scientific-formulation.js';
import { matchCapabilities } from '../extensions/capability-intelligence.js';
import { persistTeamPlan, resolveTaskAgent, selectReplacement, recordAgentPerformance, getTeamPlan, listSelectionDecisions } from './selection.js';
import { logger } from '../lib/logger.js';
import { assessToolResult } from './result-semantics.js';
import { extractStructuredJsonBlocks } from './structured-input.js';
import { ADVANCED_SCIENTIFIC_KINDS, modelForScientificKind, scientificKindForTool, scientificToolForKind, structuredScientificKind } from './scientific-routing.js';
import { selectAdaptiveMethod, type AdaptiveMethodDecision } from './adaptive-intelligence.js';
import { recordMethodEvidence } from './method-evidence.js';
import { researchUnresolvedMethod } from './method-research.js';
import { runModelPlanner, plannerRecord, type PlannerOutcome, type PlannerRecord } from './planner.js';
import { executionBudgetSnapshot } from './execution-budget.js';
import { patchFingerprint } from './repo-sync.js';
import { readExpectation, verdictFor } from './expectation.js';

export type MissionStatus = 'planning' | 'running' | 'awaiting_approval' | 'paused' | 'cancelled' | 'completed' | 'partial' | 'failed';
export type TaskStatus = 'created' | 'planned' | 'assigned' | 'running' | 'reviewing' | 'completed' | 'failed' | 'blocked' | 'cancelled';

export interface PlanTask {
  title: string;
  objective: string;
  specialization: string;
  tool: string | null;
  toolInput: Record<string, unknown>;
  dependsOn: number[];
  acceptance: string[];
  detail: string;
  /** Optional persisted assignment for capability-guided plans. */
  agentId?: string;
  /** Only schema-compatible, already-authorized alternatives; never a silent substitution. */
  fallbackTools?: string[];
  /** Values copied from an earlier task's verified output before execution. */
  inputBindings?: InputBinding[];
}

export interface InputBinding {
  key: string;
  /** Zero-based plan position of the upstream task. */
  taskIndex: number;
  /** Path into the upstream structured output; defaults to the whole output. */
  path?: string[];
}

/* ─── Sample optimization data (clearly labeled) ────────── */
export function sampleEmployeeInput() {
  const firstNames = ['Amina', 'Omar', 'Layla', 'Youssef', 'Mona', 'Karim', 'Sara', 'Hassan', 'Nadia', 'Tarek', 'Salma', 'Adel', 'Hoda', 'Mahmoud', 'Yara', 'Sherif', 'Aya', 'Mostafa', 'Dina', 'Khaled'];
  const shifts = [
    { id: 'morning', name: 'Morning (06-14)', demand: 5 },
    { id: 'afternoon', name: 'Afternoon (12-20)', demand: 4 },
    { id: 'evening', name: 'Evening (14-22)', demand: 4 },
    { id: 'night', name: 'Night (22-06)', demand: 4 },
    { id: 'weekend', name: 'Weekend flex', demand: 3 },
  ];
  const availabilityByIndex = [
    ['morning', 'afternoon', 'weekend'],
    ['afternoon', 'evening', 'night'],
    ['morning', 'evening', 'weekend'],
    ['evening', 'night', 'afternoon'],
    ['morning', 'afternoon', 'evening'],
    ['night', 'evening', 'weekend'],
    ['morning', 'weekend', 'night'],
    ['afternoon', 'morning', 'evening'],
    ['evening', 'weekend', 'afternoon'],
    ['night', 'morning', 'afternoon'],
  ];
  const employees = firstNames.map((name, i) => ({
    id: `emp-${String(i + 1).padStart(2, '0')}`,
    name: `${name} (sample)`,
    hourlyCost: 16 + ((i * 7) % 18),
    availability: availabilityByIndex[i % availabilityByIndex.length]!,
    maxAssignments: 1,
  }));
  return { employees, shifts, sample: true as const };
}

const slugify = (text: string) =>
  text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'wora-app';

function parseCreateAgentObjective(objective: string): { name: string; role: string; specialization: string } {
  const match = objective.match(/create\s+(?:a\s+)?(?:an\s+)?([a-z ]{2,60}?)\s+agent/i) ?? objective.match(/(?:agent)\s*(?:for|to)\s+([a-z ]{2,60})/i);
  const descriptor = (match?.[1] ?? 'generalist').trim().toLowerCase().replace(/\s+/g, ' ');
  const specByKeyword: Array<[RegExp, string]> = [
    [/test|qa|quality/i, 'qa_engineer'],
    [/frontend|front-end|ui/i, 'frontend_engineer'],
    [/backend|back-end|api/i, 'backend_engineer'],
    [/secur|threat/i, 'security_engineer'],
    [/research/i, 'research'],
    [/data|statistic/i, 'data_analyst'],
    [/schedul|optimi|allocat/i, 'operations_research'],
    [/project/i, 'project_manager'],
    [/product/i, 'product_manager'],
    [/marketing/i, 'marketing_specialist'],
    [/financ/i, 'finance_analyst'],
    [/diagnostic|computer|device/i, 'computer_diagnostics'],
    [/browser/i, 'browser_automation'],
    [/engineer|software|developer/i, 'software_engineer'],
  ];
  const specialization = specByKeyword.find(([re]) => re.test(descriptor))?.[1] ?? 'generalist';
  const label = descriptor.replace(/\b\w/g, (c) => c.toUpperCase());
  return { name: `${label} Agent`, role: `Persistent ${descriptor} specialist created from an instruction: "${objective.slice(0, 200)}"`, specialization };
}

function scientificGapTask(text: string, missing: string[], kind: string): PlanTask {
  const gap = `SCIENTIFIC INPUT GAP — ${kind} cannot be formulated or executed. Missing: ${missing.join('; ') || 'supported structured input'}. No sample values were substituted.`;
  return {
    title: 'Report the scientific input gap honestly',
    objective: text,
    specialization: 'business_analyst',
    tool: 'text.extract_summary',
    toolInput: { text: `${gap} Supply the missing structured data or attach a real dataset; do not invent numeric values.`, sentences: 3 },
    dependsOn: [],
    acceptance: ['Missing scientific inputs are stated explicitly', 'No sample values are invented', 'No solver is executed without a formulation'],
    detail: gap,
  };
}

const SCIENTIFIC_TOOL: Record<FormulationKind, string> = {
  linear_programming: 'or.solve_lp',
  integer_programming: 'or.solve_lp',
  shortest_path: 'graph.shortest_path',
  assignment: 'or.assignment',
  employee_scheduling: 'or.employee_schedule',
  monte_carlo_simulation: 'sim.monte_carlo',
  forecasting: 'forecast.linear',
  multi_criteria_decision: 'decision.weighted_matrix',
  max_flow: 'graph.max_flow',
  min_cost_flow: 'graph.min_cost_flow',
  bipartite_matching: 'graph.bipartite_matching',
  tsp: 'routing.tsp',
  vrp: 'routing.vrp',
  pareto_multi_objective: 'decision.pareto',
  bayesian_inference: 'stats.bayes_update',
  queue_simulation: 'sim.queue',
  scenario_comparison: 'sim.scenario_compare',
};

function scientificAcceptance(kind: FormulationKind): string[] {
  switch (kind) {
    case 'shortest_path': return ['Path starts at start and ends at goal', 'Every path step is a real edge', 'A* is checked against an independent Dijkstra baseline', 'Negative weights are rejected'];
    case 'monte_carlo_simulation': return ['Quantiles are ordered p10 ≤ p50 ≤ p90', 'Seed and trial count are recorded', 'Result is labelled simulated, not observed'];
    case 'forecasting': return ['Only supplied observations are used', 'Holdout metrics and residual bands are reported', 'No causal or guaranteed prediction is claimed'];
    case 'multi_criteria_decision': return ['Weights and scores are complete', 'Weighted scores are recomputed', 'Robustness under ±25% weight perturbation is reported'];
    case 'assignment': return ['No row or column is assigned twice', 'Total cost is recomputed', 'Indices are inside the cost matrix'];
    case 'employee_scheduling': return ['Demand is covered', 'Availability and workload caps are respected', 'Labor cost is recomputed'];
    case 'max_flow': return ['Flow is conserved at intermediate nodes', 'Every edge flow is within capacity', 'Source outflow equals max flow', 'Min-cut capacity equals max flow'];
    case 'min_cost_flow': return ['Exactly the requested demand is delivered', 'Flow is conserved and within capacity', 'Total cost is recomputed', 'No negative residual cycle remains'];
    case 'bipartite_matching': return ['Every pair is a real edge and used once', 'Matching size is consistent', 'No augmenting path remains'];
    case 'tsp': return ['Every node is visited exactly once', 'Tour starts at the requested node', 'Cost is recomputed', 'Heuristic results are labelled approximate'];
    case 'vrp': return ['Every customer is served exactly once', 'Every route respects vehicle capacity', 'Total distance is recomputed', 'Heuristic results are labelled feasible/approximate'];
    case 'pareto_multi_objective': return ['Every non-frontier candidate is dominated', 'No frontier point is dominated', 'Weighted ranking is recomputed', 'Trade-offs and sensitivity are reported'];
    case 'bayesian_inference': return ['Posterior parameters are recomputed', 'Credible interval contains the posterior mean', 'Prior sensitivity is assessed or marked absent', 'No false precision is claimed'];
    case 'queue_simulation': return ['Every generated customer is served', 'Waits are non-negative', 'Utilization is within [0,1]', 'The seed is recorded'];
    case 'scenario_comparison': return ['Every scenario is present and labelled simulated', 'Quantiles are ordered', 'Baseline deltas are recomputed', 'Same-seed reruns reproduce the result'];
    default: return ['Solver reports Optimal', 'Objective and every constraint are independently recomputed', 'Bounds and integrality are checked', 'Non-optimal statuses are surfaced, not hidden'];
  }
}

function translatedModelForKind(kind: FormulationKind, model: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!model) return null;
  if (kind === 'linear_programming') {
    const shape = structuredScientificKind(model);
    if (shape === 'assignment') return assignmentToLp(model);
    if (shape === 'employee_scheduling') return employeeScheduleToLp(model);
  }
  return model;
}

function multiScientificPlan(text: string, blocks: Record<string, unknown>[], workspaceId: string, adaptive?: AdaptiveMethodDecision): PlanTask[] | null {
  const profile = understandProblem({ objective: text });
  const decision = adaptive ?? selectAdaptiveMethod({ workspaceId, objective: text, profile, blocks });
  if (decision.branches.length < 2) return null;
  const selectedBranches = decision.branches.filter((branch) => branch.selected && modelForScientificKind(branch.selected.kind, blocks[branch.index] ?? null) !== null);
  if (selectedBranches.length < 1) return null;
  const tasks: PlanTask[] = [];
  for (const branch of selectedBranches) {
    const selected = branch.selected!;
    const model = modelForScientificKind(selected.kind, translatedModelForKind(selected.kind, blocks[branch.index] ?? null));
    if (model === null) continue;
    const planned = scientificPlan(text, selected.kind, model);
    if (!planned) continue;
    const base = tasks.length;
    const label = selected.kind.replaceAll('_', ' ');
    planned[0]!.title = `Formulate the ${label} problem explicitly`;
    planned[1]!.title = `Execute the ${label} method and verify the result`;
    planned[0]!.dependsOn = [];
    planned[1]!.dependsOn = [base];
    planned[1]!.inputBindings = [{ key: 'model', taskIndex: base, path: ['model'] }];
    planned[0]!.detail = `${planned[0]!.detail} Adaptive branch ${branch.index + 1} selected ${selected.name} (${selected.score.toFixed(3)}). ${selected.reasons.join(' ')}`;
    planned[1]!.detail = `${planned[1]!.detail} Selected automatically; no user algorithm selection was required. Independent branches may execute in parallel when worker capacity allows.`;
    tasks.push(...planned);
  }
  return tasks.length >= 2 ? tasks : null;
}

function automaticScientificPlan(text: string, structured: Record<string, unknown> | null, blocks: Record<string, unknown>[] = [], workspaceId = 'wora-preview', adaptive?: AdaptiveMethodDecision): PlanTask[] | null {
  const profile = understandProblem({ objective: text });
  const decision = adaptive ?? selectAdaptiveMethod({ workspaceId, objective: text, profile, blocks });
  if (blocks.length > 1) {
    const multi = multiScientificPlan(text, blocks, workspaceId, decision);
    if (multi) return multi;
  }
  const selected = decision.selected;
  if (!selected && decision.research && (decision.research.status === 'research-required' || decision.research.status === 'missing-inputs')) {
    const gap = scientificGapTask(text, decision.missingInformation.length ? decision.missingInformation : ['a complete structured model'], decision.research.requirement ?? 'unresolved method');
    gap.detail = `${gap.detail} ${decision.rationale} Research: ${decision.research.status}; candidates: ${decision.research.candidates.slice(0, 3).map((candidate) => `${candidate.name} (${candidate.implementation})`).join('; ') || 'none'}.`;
    return [gap];
  }
  const selectedKind = selected?.kind ?? scientificKindForTool(profile.scientific.method?.toolId ?? null);
  const effectiveModel = selectedKind === 'linear_programming' ? translatedModelForKind('linear_programming', structured) : structured;
  const shapeKind = structuredScientificKind(effectiveModel);
  const kind = selectedKind ?? shapeKind;
  if (!kind) return null;
  // Preserve the established sample/playbook paths for legacy optimization
  // objectives that do not embed a real model. Advanced methods never invent data.
  if (!structured && !ADVANCED_SCIENTIFIC_KINDS.has(kind)) return null;
  const model = modelForScientificKind(kind, effectiveModel);
  if (model === null) {
    const missing = selected?.requiredInputs ?? profile.scientific.method?.requiredInputs ?? [];
    const research = decision.research ?? researchUnresolvedMethod({ objective: text, profile, excludeExisting: true });
    const gap = scientificGapTask(text, missing.length ? missing : ['a complete structured model'], kind.replaceAll('_', ' '));
    gap.detail = `${gap.detail} ${decision.rationale} Research: ${research.status}; candidates: ${research.candidates.slice(0, 3).map((candidate) => `${candidate.name} (${candidate.implementation})`).join('; ') || 'none'}.`;
    return [gap];
  }
  const planned = scientificPlan(text, kind, model);
  if (!planned) return [scientificGapTask(text, selected?.requiredInputs ?? profile.scientific.method?.requiredInputs ?? ['a valid scientific model'], kind.replaceAll('_', ' '))];
  const rationale = selected ? `${selected.name} scored ${selected.score.toFixed(3)}. ${selected.reasons.join(' ')}` : profile.scientific.rationale.join(' ') || 'Selected from structured model features.';
  const methodName = selected?.name ?? profile.scientific.method?.name ?? kind.replaceAll('_', ' ');
  const toolId = selected?.toolId ?? profile.scientific.method?.toolId ?? scientificToolForKind(kind);
  planned[0]!.detail = `${planned[0]!.detail} Adaptive method selection: ${methodName} (${toolId}). ${rationale}`;
  planned[1]!.detail = `${planned[1]!.detail} Selected automatically; no user algorithm selection was required.`;
  return planned;
}

function scientificPlan(text: string, kind: FormulationKind, model: unknown): PlanTask[] | null {
  const formulation = formulateScientificProblem({ kind, model, objective: text });
  if (!formulation.executable) return null;
  const tool = SCIENTIFIC_TOOL[kind];
  return [
    {
      title: 'Formulate the scientific problem explicitly',
      objective: text,
      specialization: 'operations_research',
      tool: 'meta.formulate_scientific_problem',
      toolInput: { kind, model, objective: text.slice(0, 4_000) },
      dependsOn: [],
      acceptance: [
        'Decision variables, input data, objective and constraints are explicit',
        'Assumptions, solver and verification criteria are recorded',
        'No missing numeric value is imputed',
      ],
      detail: `Formulation ${formulation.digest.slice(0, 16)} · ${formulation.problemClass} · solver=${formulation.solver}. Objective: ${formulation.objective}. Constraints: ${formulation.constraints.join('; ')}.`,
    },
    {
      title: kind === 'shortest_path' ? 'Solve the shortest path and verify optimality' : 'Execute the formulated scientific method and verify the result',
      objective: text,
      specialization: 'operations_research',
      tool,
      toolInput: {},
      inputBindings: [{ key: 'model', taskIndex: 0, path: ['model'] }],
      dependsOn: [0],
      acceptance: scientificAcceptance(kind),
      detail: `Uses the formulation from task 0 (${formulation.digest.slice(0, 16)}). ${formulation.limitations.join(' ')}`,
    },
  ];
}

/**
 * Whether an objective actually asks for an agent to be created.
 *
 * Paths, URLs and quoted identifiers are removed first, because a repository called
 * "wora-agent-os" is a location and not an instruction, and the words that remain have to
 * read as an imperative about an agent: "create a persistent agent", "add an agent named
 * Sam", "set up an agent that triages tickets". Anything vaguer is not this journey, and
 * the objective falls through to the plans that can at least try to do the work.
 */
export function asksToCreateAgent(objective: string): boolean {
  const spoken = objective
    .replace(/\S*\/\S*/gu, ' ')
    .replace(/https?:\S+/gu, ' ')
    .replace(/`[^`]*`/gu, ' ')
    .replace(/"[^"]*"/gu, ' ');
  return /\b(create|add|make|build|register|provision|spin up|set up)\b[^.;]{0,80}\bagents?\b/iu.test(spoken);
}

export function buildPlan(objective: string, track?: string, workspaceId = 'wora-preview', actor = 'system', adaptive?: AdaptiveMethodDecision): PlanTask[] {
  const text = objective.trim();
  if (track === 'composite') return composeMissionPlan({ workspaceId, objective: text, track, actor }).tasks;
  // 'generic' forces the grounded fallback pipeline (used for kickoff missions so org building never recurses).
  if (track === 'generic') {
    return [
      {
        title: 'Analyze the objective and extract requirements',
        objective: text,
        specialization: 'business_analyst',
        tool: 'text.extract_summary',
        toolInput: { text: `Objective received: ${text}. Extract the actionable requirements, implicit constraints and open questions.`, sentences: 3 },
        dependsOn: [],
        acceptance: ['Requirements distilled from the actual instruction', 'Open questions flagged instead of assumed'],
        detail: 'Kickoff analysis — deterministic distillation, no invented requirements.',
      },
    ];
  }
  const explicit = text;

  // Capability-guided mission: derive required capability, search the existing
  // registry, check trust/permissions, then either select one executable
  // capability or record an honest gap. Never installs or invokes a package.
  if (track === 'capability' || /\b(?:find|select|discover|use)\b.{0,40}\b(?:capability|extension|best\s+(?:tool|skill|plugin)|missing\s+capability)\b/i.test(text)) {
    const match = matchCapabilities({ workspaceId, objective: text });
    const selectedTool = match.selected?.tool ?? null;
    if (selectedTool) {
      const selected = match.selected!;
      const rawJson = /with\s+(\{[\s\S]+\})/u.exec(text)?.[1];
      let toolInput: Record<string, unknown> = {};
      if (rawJson) { try { toolInput = JSON.parse(rawJson) as Record<string, unknown>; } catch { toolInput = { text: text.slice(0, 4_000) }; } }
      else if (/\.echo$/u.test(selectedTool) || selectedTool.includes('echo')) toolInput = { text: text.slice(0, 4_000) };
      return [{
        title: `Use ${selected.kind} capability ${selectedTool}`,
        objective: text,
        specialization: selected.specialization ?? 'generalist',
        agentId: selected.agentId ?? undefined,
        tool: selectedTool,
        toolInput,
        dependsOn: [],
        acceptance: [
          'The selected capability is approved, enabled and authorized for the assigned agent',
          'The capability is executable (not just discoverable)',
          'Execution is recorded in the audit trail and independently verified',
        ],
        detail: `${match.explanation} Trust=${selected.trust}; permissions=${selected.permissions.join(', ') || 'none'}; health=${selected.health}.`,
      }];
    }
    return [{
      title: 'Report the capability gap honestly',
      objective: text,
      specialization: 'generalist',
      tool: 'text.extract_summary',
      toolInput: {
        text: `CAPABILITY GAP — no approved executable capability matched this objective. Missing/requested: ${(match.gap?.missing ?? []).join(', ') || 'unknown'}. Search terms for an operator: ${(match.gap?.searchTerms ?? []).join(', ') || 'none'}. No extension was installed or invoked.`,
        sentences: 3,
      },
      dependsOn: [],
      acceptance: ['The gap is stated explicitly', 'No unverified extension is installed or invoked', 'The missing capability and search terms are recorded'],
      detail: match.explanation,
    }];
  }

  // Plugin tool execution: "run tool <plugin.tool> with {json}"
  const pluginToolMatch = /(?:run|execute|call)\s+(?:the\s+)?(?:plugin\s+)?tool\s+([a-z0-9][a-z0-9._-]{1,80})(?:\s+with\s+([\s\S]+))?/iu.exec(text);
  if (pluginToolMatch?.[1]) {
    const toolId = pluginToolMatch[1];
    const registered = listRegisteredTools(workspaceId, { activeOnly: true }).find((tool) => tool.toolId === toolId);
    if (registered) {
      const raw = pluginToolMatch[2]?.trim();
      let toolInput: Record<string, unknown> = {};
      if (raw) {
        try { toolInput = JSON.parse(raw) as Record<string, unknown>; }
        catch { toolInput = { text: raw.slice(0, 4_000) }; }
      }
      return [{
        title: `Execute plugin tool ${toolId}`,
        objective: text,
        specialization: 'generalist',
        tool: toolId,
        toolInput,
        dependsOn: [],
        acceptance: ['The plugin tool executed under the agent capability profile', 'Execution recorded in the audit log', 'Output attached as evidence'],
        detail: `Runs ${toolId} from plugin ${registered.pluginKey}. The agent must have the plugin assigned, enabled and approved; otherwise the task fails with a capability denial.`,
      }];
    }
  }

  // Journey 2 — create a specialized agent.
  //
  // This used to be /create\b.*\bagent\b|\bagent\b.*\b(named|called|to)\b/i over the whole
  // objective, and that read a path as an instruction: every health-filed repair objective
  // names the repository copy "repo/wora-agent-os", and the word "to" appears later in the
  // sentence, so ten repair missions in block 30 were planned as "create an agent" and none
  // of them could repair anything. The test is now on the words of the instruction with
  // paths, URLs and quoted identifiers removed, and it requires an imperative that asks for
  // an agent, so a directory name can never be read as a request.
  if (asksToCreateAgent(text)) {
    const draft = parseCreateAgentObjective(text);
    return [
      {
        title: `Create the persistent "${draft.name}" agent`,
        objective: text,
        specialization: 'organization_manager',
        tool: 'agents.create',
        toolInput: { ...draft, instructions: `You are the ${draft.name}. Specialization: ${draft.specialization}. Ground outputs in granted tools, attach evidence, escalate uncertainty. Created from: "${text.slice(0, 300)}"` },
        dependsOn: [],
        acceptance: ['Agent record persisted in the registry', 'Specialization, tools and permissions resolved', 'Audit log entry written'],
        detail: 'Creates a real registry entry — not a profile card. The agent is immediately usable by the orchestrator.',
      },
    ];
  }

  // Journey 1 — inspect my computer
  if (/(inspect|diagnos|check|audit|scan)\b.{0,80}\b(computer|machine|device|laptop|pc|server|host|system)\b|حاسوب|فحص.*جهاز/i.test(text)) {
    return [
      {
        title: 'Run host diagnostics with evidence',
        objective: text,
        specialization: 'computer_diagnostics',
        tool: 'system.diagnostics',
        toolInput: {},
        dependsOn: [],
        acceptance: ['Real host signals collected (CPU/memory/load/runtime/disk path)', 'Findings vs. pre-flight thresholds reported', 'Scope of inspection stated explicitly'],
        detail: 'Honest scope note: checks the machine running the WORA runtime. Inspecting the end-user device requires the Local Device Agent (not connected).',
      },
    ];
  }

  // Structured scientific payloads are executed through the real formulation
  // and solver tools. Missing values are reported, never replaced by samples.
  const structuredBlocks = extractStructuredJsonBlocks(text);
  const structured = structuredBlocks.length === 1 ? structuredBlocks[0]! : null;
  const automatic = automaticScientificPlan(text, structured, structuredBlocks, workspaceId, adaptive);
  if (automatic) return automatic;
  if (structured && Array.isArray(structured['edges']) && typeof structured['source'] === 'string' && typeof structured['sink'] === 'string') {
    const hasCost = structured['edges'].some((edge) => edge && typeof edge === 'object' && 'cost' in edge) || structured['demand'] !== undefined;
    const kind: FormulationKind = hasCost ? 'min_cost_flow' : 'max_flow';
    const planned = scientificPlan(text, kind, structured);
    if (planned) return planned;
    return [scientificGapTask(text, hasCost ? ['capacitated edges with costs', 'source', 'sink', 'demand'] : ['capacitated edges', 'source', 'sink'], kind.replaceAll('_', ' '))];
  }
  if (structured && Array.isArray(structured['left']) && Array.isArray(structured['right']) && Array.isArray(structured['edges'])) {
    const planned = scientificPlan(text, 'bipartite_matching', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['left nodes', 'right nodes', 'allowed edges'], 'bipartite matching')];
  }
  if (structured && Array.isArray(structured['depots']) && Array.isArray(structured['customers']) && Array.isArray(structured['vehicles'])) {
    const planned = scientificPlan(text, 'vrp', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['depots', 'customers with demand', 'vehicles with capacity'], 'vehicle routing')];
  }
  if (structured && (Array.isArray(structured['points']) || Array.isArray(structured['distanceMatrix'])) && !structured['depots']) {
    const planned = scientificPlan(text, 'tsp', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['points or a square distance matrix'], 'traveling salesperson')];
  }
  if (structured && Array.isArray(structured['objectives']) && Array.isArray(structured['candidates'])) {
    const planned = scientificPlan(text, 'pareto_multi_objective', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['objectives', 'candidates with complete values'], 'multi-objective analysis')];
  }
  if (structured && (structured['type'] === 'beta_binomial' || structured['type'] === 'normal_normal')) {
    const planned = scientificPlan(text, 'bayesian_inference', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['prior parameters', 'observations or successes/trials'], 'Bayesian inference')];
  }
  if (structured && Number.isInteger(structured['customers']) && Number.isInteger(structured['servers'])) {
    const planned = scientificPlan(text, 'queue_simulation', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['customers', 'interarrival mean', 'service mean', 'servers', 'seed'], 'queue simulation')];
  }
  if (structured && Array.isArray(structured['scenarios'])) {
    const planned = scientificPlan(text, 'scenario_comparison', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['at least two complete scenarios'], 'scenario comparison')];
  }
  const graphIntent = /shortest\s*path|dijkstra|a\*|graph\s+(?:route|path|network)|network\s+path|route\s+optim|أقصر\s+مسار|مسار\s+الشبكة/i.test(text);
  if (graphIntent) {
    const graphModel = structured && Array.isArray(structured['edges']) ? structured : null;
    if (!graphModel) return [scientificGapTask(text, ['weighted edges', 'start node', 'goal node'], 'shortest path')];
    const planned = scientificPlan(text, 'shortest_path', graphModel);
    if (planned) return planned;
    return [scientificGapTask(text, ['a valid non-negative weighted graph with start and goal'], 'shortest path')];
  }
  if (structured && Array.isArray(structured['objective']) && Array.isArray(structured['constraints']) && !structured['employees']) {
    const kind: FormulationKind = structured['integerVars'] || structured['binaryVars'] ? 'integer_programming' : 'linear_programming';
    const planned = scientificPlan(text, kind, structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['a valid linear objective and constraint model'], kind.replaceAll('_', ' '))];
  }
  if (structured && Array.isArray(structured['employees']) && Array.isArray(structured['shifts'])) {
    const planned = scientificPlan(text, 'employee_scheduling', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['valid employees and shifts'], 'employee scheduling')];
  }
  if (structured && Array.isArray(structured['costMatrix'])) {
    const planned = scientificPlan(text, 'assignment', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['a rectangular numeric cost matrix'], 'assignment')];
  }
  if (structured && Array.isArray(structured['items']) && /simulat|monte carlo|risk|uncertain|محاكاة|مخاطر/i.test(text)) {
    const planned = scientificPlan(text, 'monte_carlo_simulation', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['complete three-point estimates'], 'Monte Carlo simulation')];
  }
  if (structured && Array.isArray(structured['series']) && /forecast|project|predict|تنبؤ|توقع/i.test(text)) {
    const planned = scientificPlan(text, 'forecasting', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['at least eight observations and a horizon'], 'forecast')];
  }
  if (structured && Array.isArray(structured['criteria']) && Array.isArray(structured['alternatives'])) {
    const planned = scientificPlan(text, 'multi_criteria_decision', structured);
    if (planned) return planned;
    return [scientificGapTask(text, ['criteria, weights and complete alternative scores'], 'multi-criteria decision')];
  }

  // Journey 5 — optimization / scheduling / allocation
  if (/optimi[sz]e|schedul|allocat|assignment|linear program|shift|employee|مخزون|جدولة|توزيع|تخصيص/i.test(text)) {
    const wantsEmployees = /employee|shift|staff|workforce|وردية|موظف/i.test(text);
    const algorithmSelection = selectAlgorithm({ objective: text });
    const sample = sampleEmployeeInput();
    // A validated playbook distilled from an earlier mission outranks the bundled sample.
    const playbook = findPlaybookFor(workspaceId, 'or.employee_schedule', text, actor);
    const playbookEmployees = playbook?.toolInput as { employees: typeof sample.employees; shifts: typeof sample.shifts } | undefined;
    const provenanceDetail = playbook
      ? `Reused validated playbook ${playbook.id} (${playbook.successRuns} successful re-solve${playbook.successRuns === 1 ? '' : 's'}) distilled from an earlier mission. Same data as before — for a fresh roster use Intelligence → الجدولة التشغيلية.`
      : 'No operational roster was embedded in the instruction, so this run used the bundled SAMPLE roster (20 employees × 5 shifts, labeled "sample"). For operational use, solve with real data in Intelligence → الجدولة التشغيلية.';
    const employeeToolInput = playbookEmployees && Array.isArray(playbookEmployees.employees) && Array.isArray(playbookEmployees.shifts)
      ? playbookEmployees
      : { employees: sample.employees, shifts: sample.shifts };
    if (playbook) recordPlaybookReuse(workspaceId, playbook.id, 'orchestrator');
    const task: PlanTask = wantsEmployees
      ? {
          title: 'Formulate and solve the employee/shift allocation',
          objective: text,
          specialization: 'operations_research',
          tool: 'or.employee_schedule',
          toolInput: employeeToolInput,
          dependsOn: [],
          acceptance: ['Feasible MIP solution (HiGHS)', 'Demand met per shift', 'Availability respected', 'Min labor cost achieved', 'Constraints independently revalidated'],
          detail: `${provenanceDetail} Algorithm selection: ${algorithmSelection.primary?.name ?? 'unresolved'} (${algorithmSelection.primary?.toolId ?? 'no tool'}); ${algorithmSelection.primary?.guarantee ?? 'No algorithm was selected.'}`,
        }
      : {
          title: 'Solve the assignment problem',
          objective: text,
          specialization: 'operations_research',
          tool: 'or.assignment',
          toolInput: { costMatrix: [[12, 7, 9], [8, 14, 5], [6, 9, 11]], rowLabels: ['option-A', 'option-B', 'option-C'], colLabels: ['candidate-1', 'candidate-2', 'candidate-3'] },
          dependsOn: [],
          acceptance: ['Optimal assignment found (Hungarian algorithm)', 'Total cost reported'],
          detail: `No numeric parameters were embedded in the instruction, so a small SAMPLE cost matrix was solved to demonstrate the pipeline. Provide the real matrix in Intelligence. Algorithm selection: ${algorithmSelection.primary?.name ?? 'unresolved'} (${algorithmSelection.primary?.toolId ?? 'no tool'}); ${algorithmSelection.primary?.guarantee ?? 'No algorithm was selected.'}`,
        };
    return [task];
  }

  // Browser research — real Chromium navigation, inspection, screenshot and a
  // Markdown artifact, using one persistent session across all task steps.
  const browserIntent = /browser|web\s*(page|site)|website|documentation|متصفح|موقع/i.test(text)
    && /open|visit|browse|inspect|research|summari[sz]e|capture|navigate|click|screenshot|افتح|تصفح|لقط/i.test(text);
  if (browserIntent) {
    const urls = extractUrls(text);
    const url = urls[0] ?? 'https://developer.mozilla.org/en-US/docs/Web/JavaScript';
    return [
      {
        title: 'Open the source page in a real browser',
        objective: `${text} (source: ${url})`,
        specialization: 'browser_automation',
        tool: 'browser.open',
        toolInput: { url },
        dependsOn: [],
        acceptance: ['A real Chromium browser session opens the URL', 'HTTP status and actual page title are returned'],
        detail: 'Runs in a dedicated Playwright child process with the session workspace as its only application data directory.',
      },
      {
        title: 'Inspect navigation and visible content',
        objective: text,
        specialization: 'browser_automation',
        tool: 'browser.inspect',
        toolInput: {},
        inputBindings: [{ key: 'sessionId', taskIndex: 0, path: ['sessionId'] }],
        dependsOn: [0],
        acceptance: ['Actual navigation links, headings and visible text are extracted', 'No content is fabricated when the page has none'],
        detail: 'Persistent browser session; reads the live DOM rather than replaying a canned page.',
      },
      {
        title: 'Write the Markdown summary in the cloud workspace',
        objective: text,
        specialization: 'browser_automation',
        tool: 'cloud.write_file',
        toolInput: { path: 'research-summary.md' },
        inputBindings: [
          { key: 'sessionId', taskIndex: 1, path: ['sessionId'] },
          { key: 'content', taskIndex: 1, path: ['markdown'] },
        ],
        dependsOn: [0, 1],
        acceptance: ['A real Markdown file is written inside the isolated workspace', 'The file contains the inspected page evidence'],
        detail: 'The file is path-confined to the session workspace; path traversal and symlink escapes are rejected.',
      },
      {
        title: 'Capture the browser screenshot',
        objective: text,
        specialization: 'browser_automation',
        tool: 'browser.screenshot',
        toolInput: { fullPage: true, name: 'research-screenshot.png' },
        inputBindings: [{ key: 'sessionId', taskIndex: 2, path: ['sessionId'] }],
        dependsOn: [2],
        acceptance: ['A real PNG screenshot is captured and recorded as a downloadable artifact', 'Password fields are masked'],
        detail: 'The screenshot is written by Chromium inside the browser session and registered with checksum-verifiable evidence.',
      },
      {
        title: 'Close the browser session',
        objective: text,
        specialization: 'browser_automation',
        tool: 'browser.close',
        toolInput: {},
        inputBindings: [{ key: 'sessionId', taskIndex: 3, path: ['sessionId'] }],
        dependsOn: [3],
        acceptance: ['Chromium process is closed', 'Session state is reported as stopped, not completed'],
        detail: 'Cleanup is explicit; artifacts remain available after the browser process exits.',
      },
    ];
  }

  // Journey 4 — build a working web application
  if (/(build|create|develop|make|scaffold|implement)\b.{0,80}\b(web\s*(app|application|site)|application|app|platform|portal|saas)\b|تطبيق ويب|موقع/i.test(text)) {
    const appName = slugify(text.split(/\s+/).slice(0, 6).join(' '));
    return [
      {
        title: 'Define scope and acceptance criteria',
        objective: text,
        specialization: 'product_manager',
        tool: 'text.extract_summary',
        toolInput: { text: `Objective: ${text}. The deliverable is a working, tested, zero-dependency web application: static kanban UI, Node http JSON API (tasks CRUD), and a passing node:test suite. Acceptance: the suite is green, the API round-trips a task, and the UI renders the board.`, sentences: 3 },
        dependsOn: [],
        acceptance: ['Scope and acceptance criteria recorded', 'Deliverable definition is testable'],
        detail: 'Scope distilled deterministically from the objective — no fabricated requirements.',
      },
      {
        title: `Generate the working application "${appName}"`,
        objective: text,
        specialization: 'frontend_engineer',
        tool: 'scaffold.webapp',
        toolInput: { name: appName, brief: text },
        dependsOn: [0],
        acceptance: ['Static UI + JSON API generated into the sandboxed workspace', 'Application is runnable with `node server.mjs`', 'node:test suite executed as evidence'],
        detail: 'Generates a real artifact (kanban board + HTTP API), not a proposal. Files and test output are attached as evidence.',
      },
      {
        title: 'Security scan of the generated code',
        objective: text,
        specialization: 'security_engineer',
        tool: 'security.scan',
        toolInput: { path: `apps/${appName}` },
        dependsOn: [1],
        acceptance: ['No hardcoded secrets', 'No dangerous constructs (eval/child_process/TLS bypass)'],
        detail: 'Pattern-based static triage of the generated artifact.',
      },
      {
        title: 'Verify the test suite independently',
        objective: text,
        specialization: 'qa_engineer',
        tool: 'host.exec',
        toolInput: { command: 'node', args: ['--test', 'test/app.test.mjs'], cwd: `apps/${appName}` },
        dependsOn: [2],
        acceptance: ['`node --test` exits green inside the generated app', 'API round-trip assertions pass'],
        detail: 'Independent re-execution — the QA agent trusts evidence, not the generator.',
      },
    ];
  }

  // Journey 3 — build a virtual organization
  if (/organization|organisation|company|marketplace|startup|منظمة|شركة/i.test(text)) {
    return [
      {
        title: 'Build the virtual organization',
        objective: text,
        specialization: 'organization_manager',
        tool: 'org.build',
        toolInput: { objective: text },
        dependsOn: [],
        acceptance: ['Departments created and persisted', 'Agents created with roles and reporting lines', 'Project and kickoff workflow created'],
        detail: 'Creates a persistent organization: departments, agents, reporting relationships, one project, and a kickoff mission.',
      },
    ];
  }

  // Research with explicit URLs
  const urls = extractUrls(text);
  if (/research|investigate|study|بحث/i.test(text) && urls.length) {
    return urls.map((url, i) => ({
      title: `Fetch and read source ${i + 1}`,
      objective: `${text} (source ${i + 1}: ${url})`,
      specialization: 'research',
      tool: 'web.fetch_read',
      toolInput: { url },
      dependsOn: [],
      acceptance: ['Page fetched with status < 400 or failure reported honestly', 'Readable text extracted (title + excerpt)'],
      detail: 'Fetches only the URLs explicitly present in the instruction.',
    }));
  }

  // Forecasting with a reusable problem-structure check. A forecast is planned
  // only when the target, horizon and at least eight observations are present.
  const structure = inferProblemStructure(text);
  if (structure.kind === 'forecasting' && structure.forecasting) {
    const forecast = structure.forecasting;
    if (forecast.canExecute && forecast.observations.length >= 8 && forecast.horizon?.steps) {
      return [{
        title: `Forecast ${forecast.targetVariable ?? 'the target'} with the implemented linear baseline`,
        objective: text,
        specialization: 'data_analyst',
        tool: 'forecast.linear',
        toolInput: { series: forecast.observations, steps: forecast.horizon.steps },
        dependsOn: [],
        acceptance: [
          'Only the supplied chronological observations are used',
          'At least eight observations and a 1–90 period horizon are present',
          'Honest holdout metrics and residual bands are reported',
          'The linear baseline is not presented as a causal or guaranteed prediction',
        ],
        detail: `Problem structure: forecasting; target=${forecast.targetVariable ?? 'unspecified'}; horizon=${forecast.horizon.steps} ${forecast.horizon.unit} period(s); observations=${forecast.observations.length}. Method: forecast.linear (linear trend baseline, implemented). Limitations: ${forecast.assumptions.join(' ')}`,
      }];
    }
    const gap = `FORECAST INPUT GAP — target=${forecast.targetVariable ?? 'unspecified'}; horizon=${forecast.horizon?.steps ?? 'unspecified'}; supplied observations=${forecast.observations.length}; missing: ${forecast.missingInputs.join('; ') || 'none'}. No observation was invented or replaced with a sample series.`;
    return [{
      title: 'Report the forecast input gap honestly',
      objective: text,
      specialization: 'data_analyst',
      tool: 'text.extract_summary',
      toolInput: { text: `${gap} The implemented forecast requires ${forecast.missingInputs.join(' and ') || 'valid inputs'}. Ask the user for those inputs or attach the real series; do not execute a forecast from fabricated data.`, sentences: 3 },
      dependsOn: [],
      acceptance: ['Missing forecast inputs are stated explicitly', 'No forecast is fabricated', 'No sample series is substituted'],
      detail: gap,
    }];
  }

  // Default — grounded analysis + recorded rationale
  return [
    {
      title: 'Analyze the objective and extract requirements',
      objective: text,
      specialization: 'business_analyst',
      tool: 'text.extract_summary',
      toolInput: { text: `Objective received: ${text}. Extract the actionable requirements, implicit constraints and open questions.`, sentences: 3 },
      dependsOn: [],
      acceptance: ['Requirements distilled from the actual instruction', 'Open questions flagged instead of assumed'],
      detail: 'Deterministic distillation — no invented requirements.',
    },
    {
      title: 'Record the working analysis in shared memory',
      objective: text,
      specialization: 'generalist',
      tool: 'text.extract_summary',
      toolInput: { text: `Decision log for objective: ${text}. Record what was analyzed, what evidence was attached and what remains open.`, sentences: 2 },
      dependsOn: [0],
      acceptance: ['Analysis summary produced', 'Handoff contract attached'],
      detail: 'Fallback pipeline when no specialized track matches.',
    },
  ];
}

/* ─── Mission lifecycle ─────────────────────────────────── */
export function createMission(input: {
  workspaceId: string; objective: string; actor?: string; track?: string; requestedBy?: string; correlationId?: string;
  /** The chain of work this mission belongs to, for the chain cap in the execution budget. */
  chainId?: string | null;
  memoryScopes?: MemoryScope[]; memoryScopeIds?: Partial<Record<MemoryScope, string[]>>;
  clarifications?: ClarificationAnswer[];
  /** A pre-validated model plan; omission keeps the release-native deterministic plan. */
  plan?: PlanTask[];
  planProvenance?: PlanProvenance;
  /* A problem model already built for this mission, so retrieval runs once and runs where the route is
     chosen. Omission keeps the old behaviour: this function builds it itself. */
  problemModel?: UnifiedProblem;
  /* The mission id, when the caller minted it before the mission existed, so the retrieval audit row
     records the mission it served. */
  missionId?: string;
  /* The belief the drain read when it chose this mission's route, recorded on the plan so finalisation can
     find the signature the decision applied to. Absent means no route decision: nothing is written. */
  belief?: { signature: string; decisionSource: 'measured' | 'default'; beliefHash: string | null };
}): string {
  const objective = input.objective.trim().slice(0, 4000);
  if (!objective) throw new Error('Objective is required');
  const actor = input.actor ?? 'system';
  const clarifications = (input.clarifications ?? [])
    .map((entry) => ({ questionId: entry.questionId.trim().slice(0, 120), answer: entry.answer.trim().slice(0, 2000) }))
    .filter((entry) => entry.questionId && entry.answer)
    .slice(0, 12);
  const planningObjective = clarifications.length
    ? `${objective}\n\nClarifications supplied by the user:\n${clarifications.map((entry) => `- ${entry.questionId}: ${entry.answer}`).join('\n')}`
    : objective;
  const clarificationEvidence = clarifications.map((entry, index) => ({
    id: `clarification-${index + 1}`,
    statement: entry.answer,
    kind: 'user-fact' as const,
    source: `user:clarification:${entry.questionId}`,
    confidence: 1,
  }));
  ensureSeedAgents(input.workspaceId);
  const db = getOsDb();
  const missionId = input.missionId ?? newId('msn');
  const composed = input.track === 'composite' ? composeMissionPlan({
    workspaceId: input.workspaceId, objective: planningObjective, track: input.track, actor,
    scopes: input.memoryScopes, scopeIds: input.memoryScopeIds,
  }) : null;
  const unified = composed?.model ?? input.problemModel ?? modelProblem({
    workspaceId: input.workspaceId, objective, track: input.track, actor, missionId,
    scopes: input.memoryScopes, scopeIds: input.memoryScopeIds,
  });
  const reasoning = buildDeterministicReasoning({
    workspaceId: input.workspaceId, objective: planningObjective, track: input.track, baseProblem: unified,
    actor, scopes: input.memoryScopes, scopeIds: input.memoryScopeIds,
    evidence: clarificationEvidence,
  });
  const researchPlan = planResearch({ objective: planningObjective, reasoning, problem: unified, urls: extractUrls(planningObjective) });
  reasoning.research = {
    plan: researchPlan,
    findings: [],
    synthesis: synthesizeResearch({ plan: researchPlan, findings: [] }),
    updatedAt: nowIso(),
  };
  unified.reasoning = summarizeReasoning(reasoning);
  const problem = unified.baseProfile;
  const adaptive = selectAdaptiveMethod({ workspaceId: input.workspaceId, objective: planningObjective, profile: problem });
  const plan = input.plan ?? composed?.tasks ?? buildPlan(planningObjective, input.track, input.workspaceId, actor, adaptive);
  /* A repair objective whose plan cannot change source is refused here, where a plan becomes
     a mission, so it is refused whatever produced the plan. The planner path checks it too,
     but block 30 showed why this cannot live only there: the queue's missions are planned by
     the synchronous deterministic builder, and ten of them ran a one-task plan that created
     an agent for a repair objective. Nothing downstream could repair anything, and every
     gate let it through because none of them looked at the plan as a whole. */
  const planRefusals = repairPlanViolations(planningObjective, plan.map((task) => ({
    tool: task.tool ?? null,
    toolInput: (task.toolInput ?? null) as Record<string, unknown> | null,
  })));
  if (planRefusals.length) {
    const refusal = new Error(planRefusalMessage(planRefusals, input.planProvenance)) as Error & { code?: string };
    refusal.code = 'repair_plan_refused';
    throw refusal;
  }
  const planProvenance: PlanProvenance = {
    ...(input.planProvenance ?? {
      source: 'deterministic' as const, provider: null, model: null, latencyMs: 0, fallbackReason: null,
      validationErrors: [], promptHash: null, modelPlanAccepted: false,
    }),
    ...(input.belief ? {
      beliefSignature: input.belief.signature, beliefHash: input.belief.beliefHash,
      decisionSource: input.belief.decisionSource,
    } : {}),
  };
  const planComparison = comparePlans(plan, input.workspaceId, problem);
  const decision = compareSolutionStrategies(plan, input.workspaceId, problem);
  const ts = nowIso();
  const requestedBy = input.requestedBy ?? actor;
  // BEGIN IMMEDIATE makes the autonomy budget check and the mission insert one
  // serialized write, so concurrent workers cannot both cross the same limit.
  const autonomousRequest = requestedBy === 'autonomy' || requestedBy === 'mission-runtime';
  // A chain that keeps spawning missions without producing an artifact stops
  // here, on the same maxConsecutiveFailures value the workspace counter uses.
  const chainId = typeof input.chainId === 'string' && input.chainId.length > 0 ? input.chainId : null;
  if (autonomousRequest && chainId) {
    const chain = chainBudgetStatus(input.workspaceId, chainId);
    if (!chain.allowed) throw new Error(chain.stopReason ?? `chain limit reached for ${chainId}`);
  }
  db.exec(autonomousRequest ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    if (autonomousRequest) {
      const budget = executionBudgetSnapshot(input.workspaceId);
      if (!budget.allowed) throw new Error(`execution budget stop: ${budget.stopReason}`);
    }
    db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, correlation_id, chain_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(missionId, input.workspaceId, objective, 'planning', requestedBy, input.correlationId ?? null, chainId, ts, ts);
    const taskIds: string[] = [];
    const insertTask = db.prepare(
      `INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, agent_id, status, depends_on, acceptance, tool, tool_input, fallback_tools, input_bindings, detail, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const [index, task] of plan.entries()) {
      const taskId = newId('tsk');
      taskIds.push(taskId);
      insertTask.run(taskId, missionId, input.workspaceId, index, task.title, task.objective, task.specialization, task.agentId ?? null, JSON.stringify(task.dependsOn), JSON.stringify(task.acceptance), task.tool, sealTaskToolInput(input.workspaceId, taskId, task.toolInput), JSON.stringify(task.fallbackTools ?? []), JSON.stringify(task.inputBindings ?? []), task.detail, ts, ts);
    }
    // Store resolved dependency ids
    const updateDeps = db.prepare('UPDATE os_tasks SET depends_on = ? WHERE id = ?');
    for (const [index, task] of plan.entries()) {
      if (task.dependsOn.length) updateDeps.run(JSON.stringify(task.dependsOn.map((i) => taskIds[i]!)), taskIds[index]!);
    }
    saveProblemProfile(input.workspaceId, missionId, problem);
    saveProblemModel(input.workspaceId, missionId, unified);
    saveReasoningModel({ ...reasoning, missionId });
    const chosenPlan = planComparison.plans.find((candidate) => candidate.strategy === decision.preferredPlan.planStrategy) ?? planComparison.preferred;
    savePlanVersion({ workspaceId: input.workspaceId, missionId, plan: chosenPlan, comparison: { ...planComparison, decision }, reason: planProvenance.source === 'model' ? 'initial model-backed plan with release-native formalization' : 'initial deterministic plan with scientific method comparison', actor: input.actor ?? 'user', planner: planProvenance });
    saveDecisionRecord({ workspaceId: input.workspaceId, missionId, kind: 'initial', comparison: decision, reason: decision.reason, actor: input.actor ?? 'user' });
    saveDecisionRecord({
      workspaceId: input.workspaceId, missionId, kind: 'adaptive-method-comparison',
      comparison: adaptive, reason: adaptive.rationale, actor: input.actor ?? 'user',
    });
    const branchGaps = adaptive.branches.filter((branch) => !branch.selected && (branch.candidates.length > 0 || branch.research));
    if (branchGaps.length) {
      saveDecisionRecord({
        workspaceId: input.workspaceId, missionId, kind: 'adaptive-branch-gap',
        comparison: {
          branches: branchGaps.map((branch) => ({
            index: branch.index, shapeKind: branch.shapeKind, rationale: branch.rationale,
            missingInformation: branch.missingInformation, research: branch.research,
          })),
          selectedBranches: adaptive.branches.filter((branch) => branch.selected).map((branch) => ({ index: branch.index, tool: branch.selected?.toolId, kind: branch.selected?.kind })),
        },
        reason: `${branchGaps.length} independent branch(es) have no executable method; supported branches continue and the gap is reported rather than silently discarded.`,
        actor: input.actor ?? 'user',
      });
    }
    if (adaptive.research && adaptive.research.status !== 'not-needed') {
      saveDecisionRecord({
        workspaceId: input.workspaceId, missionId, kind: 'method-research',
        comparison: adaptive.research, reason: adaptive.research.status === 'research-required'
          ? `No implemented method satisfies the stated requirement; ${adaptive.research.candidates.length} candidate(s) recorded without registration.`
          : `Method research status: ${adaptive.research.status}.`,
        actor: input.actor ?? 'user',
      });
    }
    if (composed) {
      saveComposition(input.workspaceId, missionId, composed);
      saveDecisionRecord({
        workspaceId: input.workspaceId, missionId, kind: 'composition-strategy',
        comparison: { selected: composed.strategy.selected, candidates: composed.strategy.candidates, rejected: composed.strategy.rejected, graph: composed.graph },
        reason: composed.strategy.explanation, actor: input.actor ?? 'user',
      });
    }
    try {
      persistTeamPlan({ workspaceId: input.workspaceId, missionId, plan, taskIds, problem, actor: input.actor ?? 'user' });
    } catch (err) {
      logger.warn({ err, missionId }, 'dynamic team selection failed; mission remains executable by capability resolution');
      audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'user', action: 'team.plan.failed', subject: missionId, detail: { reason: err instanceof Error ? err.message.slice(0, 300) : 'unknown' } });
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'user', action: 'mission.create', subject: missionId, detail: { objective: objective.slice(0, 300), tasks: plan.length, domain: problem.domain, algorithmStatus: problem.algorithmSelection.status, clarifications: clarifications.length } });
  return missionId;
}

/**
 * Resolve a plan through the optional model planner, then use the release
 * mission builder unchanged. A rejected/unavailable model never replaces the
 * deterministic plan with a partial model artifact.
 */
/**
 * Source paths a plan hands code.repair that are not files in the copy the mission runs against.
 *
 * A path is checked the way the objective's frame is checked: resolved inside the mission's
 * repository copy, refused when it leaves it, and refused when nothing is there. A plan that
 * names no sourcePath is not a violation - the objective tells it to locate the module first.
 */
export function missingSourcePaths(
  tasks: Array<{ tool?: string | null; toolInput?: Record<string, unknown> | null }>,
  workspaceId: string,
): Array<{ path: string; reason: string }> {
  const missing: Array<{ path: string; reason: string }> = [];
  for (const task of tasks) {
    if (task.tool !== 'code.repair') continue;
    const sourcePath = typeof task.toolInput?.['sourcePath'] === 'string' ? String(task.toolInput['sourcePath']).trim() : '';
    if (!sourcePath) continue;
    const repoPath = typeof task.toolInput?.['repoPath'] === 'string' ? String(task.toolInput['repoPath']).trim() : '';
    const root = path.resolve(workspacePath(workspaceId), repoPath);
    const absolute = path.resolve(root, sourcePath);
    if (absolute !== root && !absolute.startsWith(root + path.sep)) {
      missing.push({ path: sourcePath, reason: 'it resolves outside the repository copy' });
      continue;
    }
    let isFile = false;
    try { isFile = statSync(absolute).isFile(); } catch { isFile = false; }
    if (!isFile) missing.push({ path: sourcePath, reason: 'no such file in the repository copy' });
  }
  return missing;
}

/**
 * Why a plan was refused, and where the plan came from.
 *
 * Block 51 refused twelve repair items on the deterministic planner's plan and the reason named
 * only the plan, not the fact that no model had been asked or that the provider had failed: the
 * same shape as a timeout with no command in it, one layer up. The provenance is part of the
 * refusal now - source, fallback reason, validation errors and the provider chain - so the next
 * reader does not have to guess whether the model was consulted.
 */
export function planRefusalMessage(
  violations: Array<{ message: string }>,
  provenance?: { source?: string; provider?: string | null; model?: string | null; fallbackReason?: string | null; validationErrors?: string[]; providerChain?: Array<{ provider: string; model: string; error: string }> } | null,
): string {
  const body = violations.map((violation) => violation.message).join(' ');
  if (!provenance) return `plan refused: ${body}`;
  const source = provenance.source === 'model' ? 'the model' : 'the deterministic planner';
  const fallback = provenance.fallbackReason ? `, fallback ${provenance.fallbackReason}` : '';
  const errors = provenance.validationErrors?.length ? `: ${provenance.validationErrors.slice(0, 3).join('; ')}` : '';
  const via = provenance.provider ? ` via ${provenance.provider}/${provenance.model ?? 'unknown'}` : '';
  const chain = provenance.providerChain?.length
    ? ` (provider chain: ${provenance.providerChain.map((step) => `${step.provider}/${step.model}: ${step.error}`).join('; ')})` : '';
  return `plan refused: ${body} [plan came from ${source}${via}${fallback}${errors}${chain}]`;
}

export async function createPlannedMission(input: {
  workspaceId: string; objective: string; actor?: string; track?: string; requestedBy?: string; correlationId?: string;
  /** The line of work this mission serves, for the chain cap. Carried through to the mission. */
  chainId?: string | null;
  memoryScopes?: MemoryScope[]; memoryScopeIds?: Partial<Record<MemoryScope, string[]>>;
  clarifications?: ClarificationAnswer[]; plannerMode?: 'auto' | 'deterministic';
  /* Carried through to createMission: the model built where the route was chosen, and the id minted there. */
  problemModel?: UnifiedProblem; missionId?: string;
  belief?: { signature: string; decisionSource: 'measured' | 'default'; beliefHash: string | null };
  /**
   * What the caller knows the failing command prints, handed to the planner as a field.
   *
   * A repair plan may assert a printed line, and this is the only way it may know one: the
   * caller that ran or wrote the failing command says what it prints. It travels into the
   * objective as a labelled field rather than as a sentence, so the guard compares against a
   * value and not against prose.
   */
  observable?: { printedLine?: string };
}): Promise<{ missionId: string; planner: PlannerRecord }> {
  const objective = input.objective.trim().slice(0, 4000);
  if (!objective) throw new Error('Objective is required');
  const clarifications = (input.clarifications ?? [])
    .map((entry) => ({ questionId: entry.questionId.trim().slice(0, 120), answer: entry.answer.trim().slice(0, 2000) }))
    .filter((entry) => entry.questionId && entry.answer)
    .slice(0, 12);
  const printedLine = (input.observable?.printedLine ?? '').trim();
  const baseObjective = clarifications.length
    ? `${objective}

Clarifications supplied by the user:
${clarifications.map((entry) => `- ${entry.questionId}: ${entry.answer}`).join('\n')}`
    : objective;
  /* A field, not a sentence: the guard compares the plan's literal against this value, so a
     phrase that merely appears in the prose above can never pass as an observable. */
  const planningObjective = printedLine
    ? `${baseObjective}

OBSERVABLE (a field, not prose: the failing command is known to print this exact line):
printedLine: ${printedLine}`
    : baseObjective;
  const deterministic = () => buildPlan(planningObjective, input.track, input.workspaceId, input.actor ?? 'system');
  const deterministicOutcome = (fallbackReason: PlannerOutcome['fallbackReason']): PlannerOutcome => ({
    source: 'deterministic', tasks: deterministic(), provider: null, model: null, latencyMs: 0,
    fallbackReason, validationErrors: [], promptHash: null, modelPlanAccepted: false, usage: null,
  });
  let outcome: PlannerOutcome;
  if (input.plannerMode === 'deterministic') outcome = deterministicOutcome('deterministic_requested');
  else if (input.track === 'composite' || input.track === 'generic') outcome = deterministicOutcome('not_applicable');
  else outcome = await runModelPlanner({ objective: planningObjective, workspaceId: input.workspaceId, track: input.track, deterministic });

  /* A model plan for a repair is checked here, at planning time, before it can become a
     mission: a plan that asserts a literal it was never shown fails on a predicate nobody
     could satisfy, which reads exactly like a task that failed on the work. The check lives
     at this boundary rather than in createMission because a plan written by a caller or a
     fixture is not a model guessing, and the reproduce-a-defect step those plans contain
     depends on being able to declare a marker it knows. */
  /* A model plan that failed validation is refused here, with the model's own errors, rather
     than falling through to the deterministic plan: for a repair objective that plan can only be
     refused as "nothing in this plan can change source", which tells the reader nothing about
     what the model got wrong and spends the attempt learning it. */
  if (!outcome.modelPlanAccepted && isRepairObjective(planningObjective) && outcome.fallbackReason === 'unsafe_plan_rejected' && outcome.validationErrors.length) {
    const refusal = new Error(`plan refused: the model's plan was rejected: ${outcome.validationErrors.slice(0, 6).join('; ')}`) as Error & { code?: string };
    refusal.code = 'repair_plan_refused';
    throw refusal;
  }
  if (outcome.modelPlanAccepted && isRepairObjective(planningObjective)) {
    const invented = inventedAcceptanceViolations(planningObjective, outcome.tasks as never, { ...(printedLine ? { printedLine } : {}) });
    if (invented.length) {
      const refusal = new Error(`plan refused: ${invented.map((violation) => violation.message).join(' ')}`) as Error & { code?: string };
      refusal.code = 'repair_plan_refused';
      throw refusal;
    }
  }
  /* A plan that names a source file which is not in the mission's repository copy is refused
     here, before the mission exists. On 16 December one plan handed code.repair
     "REPAIR_NOTE.txt", a file that exists nowhere: the repair would have spent the mission and
     been refused at apply with nothing to show. The check is against the copy the mission gets,
     with the same containment rule as the objective's: a path that leaves it is not a file in it. */
  if (outcome.modelPlanAccepted) {
    const missing = missingSourcePaths(outcome.tasks as Array<{ tool?: string | null; toolInput?: Record<string, unknown> | null }>, input.workspaceId);
    if (missing.length) {
      const refusal = new Error(`plan refused: code.repair was handed ${missing.map((entry) => `${entry.path} (${entry.reason})`).join(', ')}`) as Error & { code?: string };
      refusal.code = 'repair_plan_refused';
      throw refusal;
    }
  }
  /* Why the model's plan is not the one being used, when it is not.
     A repair objective takes the model route, so a refusal here means the model was asked and
     did not produce an accepted plan - and the plan that follows is the deterministic one, which
     for a repair can only be refused as "nothing in this plan can change source". That sentence
     describes the fallback and hides the reason for it: block 52 refused four model-routed items
     with it and could not say whether the model answered badly, timed out, or was never reached.
     The note names the fallback and the model's own errors, and changes nothing else about what
     the mission does. */
  let missionId: string;
  try {
  missionId = createMission({
    ...input,
    plan: outcome.modelPlanAccepted ? outcome.tasks : undefined,
    planProvenance: {
      source: outcome.source,
      provider: outcome.provider,
      model: outcome.model,
      latencyMs: outcome.latencyMs,
      fallbackReason: outcome.fallbackReason,
      validationErrors: outcome.validationErrors,
      promptHash: outcome.promptHash,
      modelPlanAccepted: outcome.modelPlanAccepted,
      assumptions: outcome.assumptions,
      risks: outcome.risks,
      ...(input.belief ? {
        beliefSignature: input.belief.signature, beliefHash: input.belief.beliefHash,
        decisionSource: input.belief.decisionSource,
      } : {}),
    },
  });
  } catch (error) {
    const refusal = error as Error & { code?: string };
    if (refusal.code === 'repair_plan_refused' && !outcome.modelPlanAccepted) {
      const why = outcome.fallbackReason ?? 'no reason recorded';
      const errors = outcome.validationErrors.slice(0, 4).join('; ');
      /* First, not last. The drain slices a tick's reason to 160 characters for its log line,
         and the note appended at the end was cut off in every refusal of block 53 - the cause
         was recorded where nothing could read it. A cause that only exists past the truncation
         point is the same defect as no cause at all. */
      refusal.message = `the model plan was not used: ${why}${errors ? `: ${errors}` : ''} - ${refusal.message}`;
    }
    throw refusal;
  }
  return { missionId, planner: plannerRecord(outcome) };
}

interface TaskRow {
  id: string; mission_id: string; workspace_id: string; order_index: number; title: string; objective: string;
  specialization: string; status: string; agent_id: string | null; depends_on: string; acceptance: string;
  tool: string | null; tool_input: string; fallback_tools: string; input_bindings: string; detail: string; created_at: string; updated_at: string;
}

function reviewRun(task: TaskRow, input: Record<string, unknown> | null, toolOk: boolean, output: unknown, error: string | null): { passed: boolean; issues: string[] } {
  const issues: string[] = [];
  const semantics = assessToolResult(task.tool, toolOk, output, error);
  issues.push(...semantics.issues);
  const out = (output ?? {}) as Record<string, unknown>;
  switch (task.tool) {
    case 'routing.tsp':
      if (toolOk && out['exact'] !== true && out['status'] !== 'approximate') issues.push('A heuristic TSP result must be labelled approximate');
      break;
    case 'decision.pareto':
      if (toolOk && !Array.isArray(out['frontier'])) issues.push('Pareto analysis returned no frontier');
      break;
    case 'stats.bayes_update':
      if (toolOk && !out['credibleInterval']) issues.push('Bayesian update returned no credible interval');
      break;
    case 'sim.monte_carlo':
      if (toolOk && !(Number(out['p10']) <= Number(out['p50']) && Number(out['p50']) <= Number(out['p90']))) issues.push('Simulated quantiles are not ordered');
      break;
    case 'forecast.linear':
      if (toolOk && !Array.isArray(out['projections'])) issues.push('Forecast returned no projections');
      if (toolOk && !Number.isFinite(Number(out['holdoutMae']))) issues.push('Forecast did not report a holdout MAE');
      break;
    case 'decision.weighted_matrix':
      if (toolOk && !Array.isArray(out['ranking'])) issues.push('Decision matrix returned no ranking');
      if (toolOk && typeof out['robust'] !== 'boolean') issues.push('Decision matrix did not report robustness');
      break;
    case 'scaffold.webapp':
      if (toolOk && out['testPassed'] !== true) issues.push('Generated application did not pass its node:test suite');
      break;
    case 'host.exec':
      if (toolOk && out['passed'] !== true) issues.push('Allowlisted test command did not exit green');
      break;
    case 'security.scan':
      if (toolOk && Number(out['criticalSecrets'] ?? 0) > 0) issues.push('Critical hardcoded secrets found in the artifact');
      break;
    case 'web.fetch_read':
      if (toolOk && Number(out['status'] ?? 500) >= 400) issues.push(`Source responded with HTTP ${String(out['status'])}`);
      break;
    case 'browser.open':
      if (toolOk && !(typeof out['title'] === 'string' && out['title'].trim())) issues.push('Browser opened no identifiable page title');
      if (toolOk && Number(out['status'] ?? 500) >= 400) issues.push(`Browser page responded with HTTP ${String(out['status'])}`);
      break;
    case 'browser.inspect':
      if (toolOk && !(typeof out['markdown'] === 'string' && out['markdown'].trim().length > 40)) issues.push('Browser inspection produced no substantive content');
      break;
    case 'browser.screenshot':
      if (toolOk && !(typeof out['artifactId'] === 'string' && Number(out['bytes'] ?? 0) > 0)) issues.push('Browser screenshot was not recorded as a non-empty artifact');
      break;
    case 'browser.research':
      if (toolOk && !(typeof out['documentArtifactId'] === 'string' && typeof out['screenshotArtifactId'] === 'string')) issues.push('Browser research did not record both document and screenshot artifacts');
      if (toolOk && !(typeof out['markdown'] === 'string' && out['markdown'].trim().length > 40)) issues.push('Browser research produced no substantive Markdown');
      break;
    case 'cloud.write_file':
      if (toolOk && Number(out['bytes'] ?? 0) <= 0) issues.push('Cloud file write produced an empty file');
      break;
    case 'code.repair':
      // code.repair reports its own failure in the output, not by throwing: a
      // repair that never got past validation still returns a result object.
      // Without this the task completed and the mission only noticed later.
      if (toolOk && out['ok'] !== true) {
        issues.push(`Repair did not complete${typeof out['stage'] === 'string' ? ` (stage: ${out['stage']})` : ''}${typeof out['error'] === 'string' ? `: ${out['error'].slice(0, 200)}` : ''}`);
      }
      break;
    case 'cloud.exec': {
      // A task that reproduces a defect declares the failure it expects; that
      // declaration is checked against the observed exit code and output, so an
      // expected failure passes and an unexpected one still fails.
      const expected = readExpectedFailure(input);
      if (!toolOk) break;
      if (expected) {
        const check = assessExpectedFailure(expected, out);
        issues.push(...check.issues);
      } else if (out['exitCode'] !== 0) {
        issues.push(`Cloud command exited with ${String(out['exitCode'] ?? 'unknown')}`);
      }
      /* Whatever the verdict, the record carries what ran: a failure line with no command in it
         cannot be diagnosed, and two blocks have now died on a timeout nobody could name. */
      if (issues.length) issues.push(describeCommandRun(input, out));
      break;
    }
    case 'org.build':
      if (toolOk && !out['organizationId']) issues.push('Organization record was not created');
      break;
    case 'agents.create':
      if (toolOk && !out['id']) issues.push('Agent record was not created');
      break;
    default:
      break;
  }
  return { passed: issues.length === 0, issues };
}

function maybeTestStage(stage: string): void {
  if (process.env['NODE_ENV'] !== 'test') return;
  try { process.stdout.write(`WORA_TEST_STAGE:${stage}\n`); } catch { /* stdout may be closed */ }
  if (process.env['WORA_TEST_KILL_AT'] === stage) process.kill(process.pid, 'SIGKILL');
}

function resolveInputBindings(workspaceId: string, missionId: string, task: TaskRow, input: Record<string, unknown>): { input: Record<string, unknown>; error: string | null } {
  const bindings = parseJson<InputBinding[]>(task.input_bindings ?? '[]', []);
  if (!bindings.length) return { input, error: null };
  const db = getOsDb();
  const resolved = { ...input };
  for (const binding of bindings) {
    if (!binding.key || !Number.isInteger(binding.taskIndex) || binding.taskIndex < 0) return { input, error: `invalid input binding for ${binding.key ?? 'unknown'}` };
    const upstream = db.prepare('SELECT id, status FROM os_tasks WHERE mission_id = ? AND order_index = ?').get(missionId, binding.taskIndex) as { id?: string; status?: string } | undefined;
    if (!upstream?.id || upstream.status !== 'completed') return { input, error: `upstream task ${binding.taskIndex} is not completed` };
    const run = db.prepare("SELECT evidence FROM os_runs WHERE task_id = ? AND status = 'completed' ORDER BY finished_at DESC LIMIT 1").get(upstream.id) as { evidence?: string } | undefined;
    if (!run?.evidence) return { input, error: `upstream task ${binding.taskIndex} has no completed evidence` };
    const evidence = parseJson<Array<Record<string, unknown>>>(run.evidence, []);
    const output = evidence.find((entry) => entry['output'] !== undefined)?.['output'];
    let value: unknown = output;
    for (const segment of binding.path ?? []) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) { value = undefined; break; }
      value = (value as Record<string, unknown>)[segment];
    }
    if (value === undefined || value === null) return { input, error: `upstream output has no value at ${binding.path?.join('.') ?? '<root>'}` };
    resolved[binding.key] = value;
  }
  return { input: resolved, error: null };
}

const digest = (value: unknown, cap = 6000): string => {
  try { const s = JSON.stringify(value); return s.length > cap ? `${s.slice(0, cap)}…[truncated ${s.length - cap} chars]` : s; } catch { return '[unserializable]'; }
};

/**
 * A stale writer's rejection, recorded without rewriting an outcome that already happened.
 *
 * The run row is the record of what a task actually did. Two workers can reach it: the one
 * that owns the lease and commits, and one whose lease moved underneath it. When the late
 * writer overwrote the row, a completed task and a mission reporting "completed with
 * evidence" carried a run that said "Result rejected: lease was lost before commit" - the
 * record contradicted itself on the one question this phase has to answer. So the late
 * writer marks a run failed only while it is still open, and otherwise appends its reason to
 * that run's issues: the work was done and the commit was lost is a different statement from
 * the work never happened, and the row keeps both.
 */
export function recordStaleCommitRejection(input: { runId: string; reason: string; evidence: unknown }): { rewritten: boolean } {
  const result = recordRunOutcome({
    runId: input.runId, status: 'failed',
    summary: 'Result rejected: lease was lost before commit',
    evidence: input.evidence, issues: [input.reason],
  });
  return { rewritten: result.written };
}

export async function executeMission(missionId: string, actor = 'orchestrator', options: { workerId?: string; leaseTtlMs?: number; maxAttempts?: number; concurrency?: number; workerMode?: boolean; missionLeaseOwner?: string; missionLeaseTtlMs?: number; skipMissionLease?: boolean } = {}): Promise<void> {
  const db = getOsDb();
  const mission = db.prepare('SELECT id, workspace_id, status FROM os_missions WHERE id = ?').get(missionId) as { id: string; workspace_id: string; status: string } | undefined;
  if (!mission) throw new Error(`Mission ${missionId} not found`);
  if (['completed', 'paused', 'cancelled'].includes(mission.status)) return;
  const workerId = options.missionLeaseOwner ?? options.workerId ?? `wora-worker:${os.hostname()}:${process.pid}`;
  const missionTtlMs = options.missionLeaseTtlMs ?? options.leaseTtlMs ?? getExecutionLimits(mission.workspace_id).leaseTtlMs;
  const ownsMissionLease = !options.skipMissionLease;
  if (ownsMissionLease) {
    const lease = claimMissionLease({ workspaceId: mission.workspace_id, missionId, ownerId: workerId, ttlMs: missionTtlMs });
    if (!lease) return;
  }
  const missionHeartbeat = setInterval(() => {
    try {
      heartbeatMissionLease({ workspaceId: mission.workspace_id, missionId, ownerId: workerId, ttlMs: missionTtlMs });
    } catch { /* lease expiry is handled by the next worker */ }
  }, Math.max(250, Math.floor(missionTtlMs / 3)));
  missionHeartbeat.unref?.();
  try {
    await executeMissionInner(missionId, actor, { ...options, missionLeaseOwner: workerId, skipMissionLease: true });
  } finally {
    clearInterval(missionHeartbeat);
    if (ownsMissionLease) releaseMissionLease({ workspaceId: mission.workspace_id, missionId, ownerId: workerId });
    const finalStatus = (db.prepare('SELECT status FROM os_missions WHERE id = ?').get(missionId) as { status?: string } | undefined)?.status;
    if (finalStatus && ['completed', 'failed', 'cancelled'].includes(finalStatus)) {
      await cleanupMissionSessions(mission.workspace_id, missionId, actor).catch(() => undefined);
      for (const session of listBrowserSessions(mission.workspace_id, missionId, 'system', true)) {
        if (['starting', 'running'].includes(session.status)) await closeBrowserSession({ workspaceId: mission.workspace_id, sessionId: session.id, actor, reason: 'mission finalized', internal: true }).catch(() => undefined);
      }
    }
  }
}

async function executeMissionInner(missionId: string, actor = 'orchestrator', options: { workerId?: string; leaseTtlMs?: number; maxAttempts?: number; concurrency?: number; workerMode?: boolean; missionLeaseOwner?: string; missionLeaseTtlMs?: number; skipMissionLease?: boolean } = {}): Promise<void> {
  const db = getOsDb();
  const mission = db.prepare('SELECT * FROM os_missions WHERE id = ?').get(missionId) as { id: string; workspace_id: string; objective: string; status: string; requested_by: string; correlation_id?: string | null } | undefined;
  if (!mission) throw new Error(`Mission ${missionId} not found`);
  // Completed, paused and cancelled missions never run. Failed/awaiting missions
  // re-enter: completed tasks are skipped and the failed/blocked ones retry.
  if (mission.status === 'completed' || mission.status === 'paused' || mission.status === 'cancelled') return;
  const workerId = options.workerId ?? `wora-worker:${os.hostname()}:${process.pid}`;
  const limits = getExecutionLimits(mission.workspace_id);
  const leaseTtlMs = Math.min(Math.max(options.leaseTtlMs ?? limits.leaseTtlMs, 1_000), 10 * 60_000);
  const maxAttempts = Math.min(Math.max(options.maxAttempts ?? limits.maxAttempts, 1), 5);
  const concurrency = Math.min(Math.max(options.concurrency ?? 1, 1), limits.maxConcurrentTasks, 8);
  if (concurrency > 1 && !options.workerMode) {
    recoverExpiredTaskLeases(mission.workspace_id);
    const workers = Array.from({ length: concurrency }, (_, index) => `${workerId}:${index}`);
    const rounds = Math.max(2, (db.prepare('SELECT COUNT(*) AS c FROM os_tasks WHERE mission_id = ?').get(missionId) as { c: number }).c + 1);
    for (let round = 0; round < rounds; round += 1) {
      await Promise.all(workers.map((owner) => executeMission(missionId, actor, {
        ...options, concurrency: 1, workerMode: true, workerId: `${owner}:r${round}`,
        missionLeaseOwner: options.missionLeaseOwner ?? workerId, skipMissionLease: true,
      })));
      const status = db.prepare('SELECT status FROM os_missions WHERE id = ?').get(missionId) as { status?: string } | undefined;
      if (!status || ['completed', 'failed', 'cancelled', 'awaiting_approval'].includes(status.status ?? '')) break;
    }
    await afterMission(missionId, actor, mission);
    return;
  }
  db.prepare('UPDATE os_missions SET status = ?, updated_at = ? WHERE id = ?').run('running', nowIso(), missionId);

  const tasks = db.prepare('SELECT * FROM os_tasks WHERE mission_id = ? ORDER BY order_index ASC').all(missionId) as unknown as TaskRow[];
  const completed = new Set<string>();
  let failed = false;

  for (const task of tasks) {
    const liveMission = db.prepare('SELECT status FROM os_missions WHERE id = ?').get(missionId) as { status?: string } | undefined;
    if (!liveMission || liveMission.status === 'paused' || liveMission.status === 'cancelled' || liveMission.status === 'completed') return;
    const deps = parseJson<string[]>(task.depends_on, []);
    const liveTasks = db.prepare('SELECT id, status, detail FROM os_tasks WHERE mission_id = ?').all(missionId) as Array<{ id: string; status: string; detail: string }>;
    const byId = new Map(liveTasks.map((entry) => [entry.id, entry]));
    const blockedBy = deps.filter((id) => byId.get(id)?.status !== 'completed');
    const depRows = deps.map((id) => byId.get(id));
    const depFailed = depRows.some((entry) => entry?.status === 'failed' || entry?.status === 'blocked' || entry?.status === 'cancelled');
    if ((!options.workerMode && failed) || depFailed) {
      if (task.status !== 'completed') db.prepare('UPDATE os_tasks SET status = ?, updated_at = ? WHERE id = ?').run('blocked', nowIso(), task.id);
      continue;
    }
    if (blockedBy.length > 0) {
      if (!options.workerMode && task.status !== 'completed') db.prepare('UPDATE os_tasks SET status = ?, updated_at = ? WHERE id = ?').run('blocked', nowIso(), task.id);
      continue;
    }
    if (task.status === 'completed') { completed.add(task.id); continue; }
    if (task.status === 'cancelled') continue;
    const recoveredCheckpoint = latestTaskCheckpoint(mission.workspace_id, task.id);
    if (recoveredCheckpoint?.status === 'completed' && task.status !== 'completed') {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
          .run('completed', 'recovered_from_completed_checkpoint — verification completed before interruption', nowIso(), task.id);
        const handoff = db.prepare('SELECT 1 FROM os_handoffs WHERE mission_id = ? AND task_id = ? LIMIT 1').get(missionId, task.id);
        if (!handoff) {
          const contract = {
            taskId: task.id, taskState: 'completed_verified', recovered: true,
            objective: task.objective, evidenceReferences: [],
            workPerformed: 'Recovered from a durable completed checkpoint after a process interruption.',
            recommendedNextAction: 'Dependents may proceed; inspect the verification record for evidence.',
          };
          db.prepare('INSERT INTO os_handoffs (id, mission_id, task_id, from_specialization, to_specialization, contract, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(newId('hof'), missionId, task.id, task.specialization, 'review', JSON.stringify(contract), nowIso());
        }
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch { /* preserve original */ }
        throw error;
      }
      audit(db, { workspaceId: mission.workspace_id, actor: 'orchestrator', action: 'task.recovered', subject: task.id, detail: { missionId, checkpointId: recoveredCheckpoint.id } });
      completed.add(task.id);
      continue;
    }
    if (options.workerMode && task.status === 'failed') continue;
    if (options.workerMode && task.status === 'blocked' && /side_effect_uncertain/i.test(task.detail)) continue;

    const selection = resolveTaskAgent(mission.workspace_id, {
      id: task.id, title: task.title, objective: task.objective, specialization: task.specialization,
      tool: task.tool, acceptance: parseJson<string[]>(task.acceptance, []), dependsOn: [], agentId: task.agent_id,
    }, missionId);
    let agent = selection.agent;
    if (!agent && task.agent_id) {
      // Keep the persisted assignee for an authorization-denial audit when a
      // capability was revoked after planning. Execution still re-resolves the
      // profile and refuses the tool; this is not a permission bypass.
      const persisted = getAgent(mission.workspace_id, task.agent_id);
      const persistedCandidate = selection.decision.candidates.find((candidate) => candidate.agentId === task.agent_id);
      const revokedCapability = persistedCandidate?.rejectionReasons.some((reason) => /missing (tool|permission)/iu.test(reason));
      if (persisted?.status === 'active' && revokedCapability) agent = persisted;
    }
    if (!agent) {
      db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
        .run('failed', `capability_gap: ${selection.decision.gap ?? 'no eligible agent'}`, nowIso(), task.id);
      failed = true;
      continue;
    }
    db.prepare('UPDATE os_tasks SET status = ?, agent_id = ?, updated_at = ? WHERE id = ?').run('assigned', agent.id, nowIso(), task.id);

    /* Governance: classify the action, bind any approval to the exact payload,
       scope and expiry, and fail closed on uncertainty. High-risk actions
       always require approval; autopilot cannot bypass class C. */
    const toolDef = task.tool ? getTool(task.tool, mission.workspace_id) : null;
    let taskInput = openTaskToolInput<Record<string, unknown>>(mission.workspace_id, task.id, task.tool_input, {});
    const bound = resolveInputBindings(mission.workspace_id, missionId, task, taskInput);
    if (bound.error) {
      db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
        .run('blocked', `input_binding_failed: ${bound.error}`.slice(0, 500), nowIso(), task.id);
      failed = true;
      continue;
    }
    taskInput = bound.input;
    if (task.tool === 'code.push' && typeof taskInput['checkoutId'] === 'string' && typeof taskInput['patchDigest'] !== 'string') {
      // Bind the approval to the patch content, not just to the mission. The
      // fingerprint becomes part of the payload the approval digests, and the
      // tool recomputes it at execution, so an approval for one patch cannot
      // push a different one.
      try {
        taskInput = { ...taskInput, patchDigest: patchFingerprint(mission.workspace_id, String(taskInput['checkoutId'])).patchDigest };
      } catch (error) {
        db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
          .run('failed', `checkout_unavailable: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500), nowIso(), task.id);
        failed = true;
        continue;
      }
    }
    const scope = toolDef ? actionScope(missionId, task.id, toolDef.id) : actionScope(missionId, task.id, null);
    const amountUsd = extractAmount(taskInput);
    /* One decision point, shared with the structural test: a tool the registry
       cannot classify is refused here rather than falling through to execution. */
    const gateDecision = decideToolGate({
      tool: toolDef, toolId: task.tool, payload: taskInput, workspaceId: mission.workspace_id,
      action: task.title, scope, amountUsd: amountUsd ?? null,
    });
    if (gateDecision.decision === 'refuse') {
      db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
        .run('failed', `gate_refused: ${gateDecision.reason}`.slice(0, 500), nowIso(), task.id);
      audit(db, { workspaceId: mission.workspace_id, actor: agent.name, action: 'gate.refused', subject: task.id, detail: { missionId, tool: task.tool, reason: gateDecision.reason } });
      failed = true;
      continue;
    }
    const effectiveRisk = gateDecision.risk;
    const riskRefinement = toolDef ? effectiveToolRisk(toolDef, taskInput) : null;
    const actionClass = classifyAction({ action: task.title, risk: effectiveRisk, reversible: effectiveRisk !== 'high', scope, amountUsd: amountUsd ?? riskRefinement?.amountUsd, spendsMoney: riskRefinement?.spendsMoney === true });
    const approvalRequired = gateDecision.decision === 'approval';
    let approvedAction: ToolContext['approvedAction'] | undefined;
    if (approvalRequired && toolDef && effectiveRisk) {
      const previous = getTaskApproval(mission.workspace_id, task.id);
      const currentDigest = payloadDigest(taskInput);
      // An approval covers one exact payload. If the action changed since it was
      // requested (a different patch, a different command), it can no longer
      // authorize what the task would do now, so a fresh one is requested
      // instead of blocking behind an approval that can never match.
      const staleApproval = Boolean(previous && previous.payloadDigest !== currentDigest && previous.status !== 'denied' && !previous.consumedAt);
      if (staleApproval && previous) {
        audit(db, { workspaceId: mission.workspace_id, actor: agent.name, action: 'approval.superseded', subject: previous.id, detail: { missionId, taskId: task.id, previousDigest: previous.payloadDigest, currentDigest } });
      }
      const existing = staleApproval ? null : previous;
      if (existing && isApprovalExpired(existing.expiresAt)) {
        db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
          .run('failed', 'Approval expired before execution — request a new approval', nowIso(), task.id);
        failed = true;
        continue;
      }
      if (!existing || existing.status === 'pending') {
        let approval;
        try {
          approval = existing ?? createApproval({
            workspaceId: mission.workspace_id,
            missionId,
            taskId: task.id,
            toolId: toolDef.id,
            actionSummary: `${agent.name} يطلب تنفيذ ${toolDef.id} من نوع "${task.title}" قبل المتابعة${riskRefinement?.reason ? ` — ${riskRefinement.reason}` : ''}`,
            toolDescription: toolDef.description,
            toolPermissions: [toolDef.permission, ...(toolDef.permissions ?? [])].filter((permission): permission is string => Boolean(permission)),
            risk: effectiveRisk,
            toolInput: taskInput,
            requestedBy: agent.name,
            actionClass: actionClass?.class ?? 'C',
            scope,
            amountUsd,
          });
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Approval could not be created';
          db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
            .run('failed', `Approval blocked: ${reason}`.slice(0, 500), nowIso(), task.id);
          audit(db, { workspaceId: mission.workspace_id, actor: agent.name, action: 'approval.blocked', subject: task.id, detail: { missionId, reason, scope, payloadDigest: currentDigest } });
          failed = true;
          continue;
        }
        db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
          .run('blocked', `awaiting_approval:${approval.id}`, nowIso(), task.id);
        /* The gate's own record of stopping this task: the task id it held and the
           payload digest the pending approval binds to, so a reader of the audit
           trail can see the block without joining the approval row. */
        if (!existing) audit(db, { workspaceId: mission.workspace_id, actor: agent.name, action: 'approval.blocked', subject: task.id, detail: { missionId, approvalId: approval.id, tool: task.tool, scope, payloadDigest: currentDigest } });
        maybeTestStage('after-approval-wait');
        continue;
      }
      if (existing.status === 'denied') {
        db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
          .run('failed', `أُوقف التنفيذ بقرار بشري: ${(existing.decisionNote || 'مرفوض').slice(0, 300)}`, nowIso(), task.id);
        failed = true;
        continue;
      }
      if (existing.consumedAt) {
        db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
          .run('failed', 'Approval was already consumed by another attempt; request a new approval', nowIso(), task.id);
        failed = true;
        continue;
      }
      if (existing.status !== 'approved') {
        db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
          .run('failed', 'Approval is not active; request a new approval', nowIso(), task.id);
        failed = true;
        continue;
      }
      if (existing.actionClass !== 'C') {
        db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
          .run('failed', 'Approval is not a class C approval', nowIso(), task.id);
        failed = true;
        continue;
      }
      // The tool boundary consumes the approval atomically after schema validation.
      approvedAction = { approvalId: existing.id, payloadDigest: existing.payloadDigest, scope: existing.scope };
    }

    const lease = claimTask({ workspaceId: mission.workspace_id, taskId: task.id, missionId, ownerId: workerId, ttlMs: leaseTtlMs });
    if (!lease) continue;
    const heartbeat = setInterval(() => {
      try { heartbeatTask({ workspaceId: mission.workspace_id, taskId: task.id, ownerId: workerId, ttlMs: leaseTtlMs }); } catch { /* lease recovery handles failure */ }
    }, Math.max(1_000, Math.floor(leaseTtlMs / 3)));
    heartbeat.unref?.();
    try {
      const priorCheckpoint = latestTaskCheckpoint(mission.workspace_id, task.id);
      if (priorCheckpoint?.status === 'started' && !isIdempotentTool(task.tool, mission.workspace_id)) {
        db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ?')
          .run('blocked', 'side_effect_uncertain — a prior attempt started but did not record completion; manual review is required', nowIso(), task.id);
        failed = true;
        continue;
      }
      if (priorCheckpoint?.status === 'started') {
        db.prepare("UPDATE os_runs SET status = 'interrupted', finished_at = ?, summary = 'Interrupted before completion; safe retry because the tool is idempotent' WHERE task_id = ? AND status = 'running' AND EXISTS (SELECT 1 FROM os_tasks t WHERE t.id = os_runs.task_id AND t.status NOT IN ('completed', 'cancelled'))")
          .run(nowIso(), task.id);
        audit(db, { workspaceId: mission.workspace_id, actor: 'orchestrator', action: 'task.safe_retry', subject: task.id, detail: { missionId, tool: task.tool, priorCheckpoint: priorCheckpoint.id } });
      }

    let attempt = 1;
    let reassignments = 0;
    let adaptiveReplans = 0;
    let fallbackAttempts = 0;
    let fallbackTools = parseJson<string[]>(task.fallback_tools ?? '[]', []);
    let reviewPassed = false;
    let lastOutput: unknown = null;
    let lastIssues: string[] = [];
    let lastSemantics: ReturnType<typeof assessToolResult> | null = null;
    let lastEvidence: Array<Record<string, unknown>> = [];
    let lastDuration = 0;
    let lastProfile: ReturnType<typeof resolveAndSnapshot> | null = null;
    let cancelledMidRun = false;

    while (attempt <= maxAttempts && !reviewPassed) {
      const startedAt = nowIso();
      const runId = newId('run');
      checkpointTask({ workspaceId: mission.workspace_id, taskId: task.id, missionId, runId, attempt, status: 'started', checkpoint: { tool: task.tool, attempt } });
      maybeTestStage('after-start-checkpoint');
      db.prepare('UPDATE os_tasks SET status = ?, updated_at = ? WHERE id = ?').run('running', nowIso(), task.id);
      db.prepare('INSERT INTO os_runs (id, task_id, mission_id, workspace_id, agent_id, status, started_at, attempt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(runId, task.id, missionId, mission.workspace_id, agent.id, 'running', startedAt, attempt);

      // Resolve on every attempt: disabling a plugin or revoking a permission
      // takes effect immediately, including for an already-running mission.
      const profile = resolveAndSnapshot(mission.workspace_id, agent.id, { missionId, taskId: task.id, actor: agent.name });
      lastProfile = profile;
      if (task.tool) {
        const decision = authorizeTool(mission.workspace_id, profile, task.tool);
        if (!decision.allowed) {
          const reason = decision.reason ?? 'Capability is not available to this agent';
          lastIssues = [reason];
          lastEvidence = [{ capabilityDenied: reason, digest: profile.digest }];
          recordRunOutcome({ runId, status: 'failed', summary: `Capability denied: ${reason}`, evidence: lastEvidence, issues: lastIssues });
          audit(db, { workspaceId: mission.workspace_id, actor: agent.name, action: 'capability.denied', subject: task.tool, detail: { missionId, taskId: task.id, reason, digest: profile.digest } });
          checkpointTask({ workspaceId: mission.workspace_id, taskId: task.id, missionId, runId, attempt, status: 'blocked', evidence: lastEvidence, checkpoint: { reason } });
          recordVerification({
            workspaceId: mission.workspace_id, missionId, taskId: task.id, runId,
            objective: task.objective, acceptanceCriteria: parseJson<string[]>(task.acceptance, []),
            expectedOutput: `A successful ${task.tool ?? 'task'} result satisfying the acceptance criteria`,
            actualOutput: null, evidence: lastEvidence,
            checks: [{ id: 'capability-authorization', kind: 'authorization', description: 'The agent is authorized for the assigned tool', status: 'failed', evidence: reason }],
            result: 'blocked', failureReason: reason, verifier: 'wora.orchestrator/capability-check',
          });
          if (reassignments < 1) {
            const replacement = selectReplacement(mission.workspace_id, {
              id: task.id, title: task.title, objective: task.objective, specialization: task.specialization,
              tool: task.tool, acceptance: parseJson<string[]>(task.acceptance, []), dependsOn: [], agentId: agent.id,
            }, missionId, agent.id);
            if (replacement.agent) {
              audit(db, { workspaceId: mission.workspace_id, actor: 'orchestrator', action: 'task.reassign', subject: task.id, detail: { missionId, from: agent.id, to: replacement.agent.id, reason: `authorization: ${reason}`.slice(0, 300) } });
              saveDecisionRecord({
                workspaceId: mission.workspace_id, missionId, kind: 'authorization-reassignment',
                comparison: { from: agent.id, to: replacement.agent.id, reason, selectedBy: 'dynamic-selection' },
                reason: 'Authorization failed; a qualified alternate agent was available.', actor: 'orchestrator',
              });
              agent = replacement.agent;
              task.agent_id = agent.id;
              db.prepare('UPDATE os_tasks SET agent_id = ?, updated_at = ? WHERE id = ?').run(agent.id, nowIso(), task.id);
              reassignments += 1;
              attempt = 1;
              continue;
            }
          }
          break;
        }
      }
      // Select only task-relevant, approved and auto-loadable skills. The
      // context is untrusted data with a strict token budget and is recorded
      // with versions/digests before the tool runs. Revocation is re-evaluated
      // on every attempt because the profile is resolved above.
      const skillSelection = selectSkillsForTask(profile, task, { missionId, taskId: task.id });
      const policyResult = applySkillPolicy(task, taskInput, skillSelection);
      const skillContextId = persistSkillContext(skillSelection, agent.name);
      // Only a class C approval for a financial input may unlock the browser
      // financial boundary. A high-risk approval for an unrelated action must
      // not become a generic purchase token.
      const financialApproved = actionClass?.class === 'C' && Boolean(approvedAction) && riskRefinement?.spendsMoney === true;
      const ctx: ToolContext = {
        workspaceId: mission.workspace_id,
        actor: agent.name,
        requestedBy: mission.requested_by || actor,
        permissions: new Set(profile.permissions),
        toolAllowlist: new Set(profile.tools),
        missionId,
        taskId: task.id,
        actionClass: actionClass?.class,
        requiresApproval: approvalRequired,
        approvedAction,
        financialApproved,
        correlationId: mission.correlation_id ?? undefined,
        skillContext: skillSelection.selected.length ? skillContextForTool(skillSelection) : undefined,
      };
      const plannedInput = policyResult.input as Record<string, unknown>;
      // One plan is one draw. For a repair, draw several, keep the one that
      // proves itself, and record why each loser lost. The mission's own review
      // and independent verification below still run on whichever result wins.
      /* A repair can be run as a wave: the drawn candidates go to their own runners and the
         one that proved itself is the one this mission runs. The failing test's title comes
         from the finding the producer filed for this mission's backlog item, never from the
         model, and it is used only to compare two runs of the same file. Everything about
         this is optional: no finding, no token, or the wave switched off leaves the
         in-process fan-out exactly as it was. */
      const waveTarget = ((): string | null => {
        try {
          const item = db.prepare('SELECT id FROM os_master_mission_backlog WHERE mission_id = ? LIMIT 1').get(missionId) as { id?: string } | undefined;
          return item?.id ? findingTestForBacklogItem(mission.workspace_id, item.id) : null;
        } catch {
          return null;
        }
      })();
      const waveRunner = waveTarget && shouldWave(process.env, { candidates: candidateCount(), approvalRequired }) === null
        ? (bundle: WaveBundle) => dispatchWave({ bundle, repository: String(process.env['GITHUB_REPOSITORY'] ?? ''), token: String(process.env['GITHUB_TOKEN'] ?? '') })
        : undefined;
      const candidates = task.tool
        ? await runMissionCandidates({
            workspaceId: mission.workspace_id, objective: task.objective, tool: task.tool,
            baseInput: plannedInput, approvalRequired,
            ...(waveTarget ? { targetTest: waveTarget } : {}),
            ...(waveRunner ? { wave: waveRunner } : {}),
            runTool: (input) => runTool(task.tool as string, input, ctx),
          }).catch((error): MissionCandidateOutcome => ({
            used: false, result: null, input: null, verified: false,
            record: { considered: 0, error: `candidate fan-out threw: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}` },
          }))
        : { used: false, result: null, input: null, verified: false, record: null } as MissionCandidateOutcome;
      // Additive: print what the fan-out did, so a loser, a skip and a task that never
      // reached the fan-out are all readable from the block log.
      if (task.tool) {
        try { for (const line of candidateLogLines({ missionId: mission.id, taskId: task.id, tool: task.tool, record: candidates.record })) console.log(line); }
        catch { /* logging never changes the mission */ }
      }
      const result = candidates.result
        ?? (task.tool
          ? await runTool(task.tool, plannedInput, ctx)
          : { ok: false, tool: 'none', error: 'No tool assigned to task', durationMs: 0 } as Awaited<ReturnType<typeof runTool>>);
      const toolInput = candidates.input ?? plannedInput;

      lastOutput = result.output ?? null;
      lastDuration = result.durationMs;
      const review = reviewRun(task, taskInput as Record<string, unknown> | null, result.ok, result.output, result.error ?? null);
      const resultSemantics = assessToolResult(task.tool, result.ok, result.output, result.error ?? null);
      lastSemantics = resultSemantics;
      const independent = verifyIndependently({ tool: task.tool, toolInput, toolOk: result.ok, output: result.output, error: result.error ?? null, evidence: lastEvidence });
      reviewPassed = review.passed && independent.passed;
      // The winner proved itself in its own copy. If its diff never reached the
      // mission's tree, the mission is not fixed, however clean the copy's checks
      // were: the proof is about the copy, and the mission reports on the tree.
      const landingProblem = landingGap(candidates);
      if (landingProblem) {
        reviewPassed = false;
        lastIssues = redactSecrets([...lastIssues, landingProblem]).value;
      }
      lastOutput = redactSecrets(result.output ?? null).value;
      const safeError = redactSecrets(result.error ?? '').value;
      lastIssues = redactSecrets([...review.issues, ...independent.failures]).value;
      lastEvidence = [{
        // The output is kept for a failed run too: it is the only place a failed
        // code.repair's own evidence (the test path it was given, the pre-patch exit
        // code and what that run printed) survives, and without it a failure reads as
        // one sentence and nothing else.
        tool: result.tool, ok: result.ok, durationMs: result.durationMs, output: lastOutput,
        error: safeError, reviewAttempt: attempt,
        artifactDigest: independent.artifactDigest,
        independentChecks: redactSecrets(independent.checks).value,
        capabilityDigest: lastProfile?.digest ?? null,
        resultSemantics,
        candidates: candidates.record,
        skills: skillSelection.selected.map((entry) => `${entry.skill.key}@${entry.skill.version}`),
        plugins: lastProfile?.plugins.map((plugin) => `${plugin.key}@${plugin.version}`) ?? [],
        skillContext: skillSelection.selected.length ? {
          id: skillContextId, digest: skillSelection.digest, tokensUsed: skillSelection.tokensUsed,
          tokenBudget: skillSelection.tokenBudget, appliedPolicy: policyResult.applied,
          selected: skillSelection.selected.map((entry) => ({
            key: entry.skill.key, version: entry.skill.version,
            instructionDigest: entry.skill.instructionDigest, score: entry.score,
          })),
          omitted: skillSelection.omitted,
        } : null,
      }];

      const liveAfterRun = db.prepare('SELECT status FROM os_missions WHERE id = ?').get(missionId) as { status?: string } | undefined;
      if (liveAfterRun?.status === 'cancelled') {
        recordRunOutcome({ runId, status: 'cancelled', summary: 'Mission cancelled during execution; result not accepted', evidence: lastEvidence, issues: ['Mission cancelled'] });
        db.prepare('UPDATE os_tasks SET status = ?, updated_at = ? WHERE id = ?').run('cancelled', nowIso(), task.id);
        checkpointTask({ workspaceId: mission.workspace_id, taskId: task.id, missionId, runId, attempt, status: 'blocked', output: lastOutput, evidence: lastEvidence, checkpoint: { cancelled: true } });
        audit(db, { workspaceId: mission.workspace_id, actor: agent.name, action: 'mission.cancel.observed', subject: task.id, detail: { missionId, runId } });
        cancelledMidRun = true;
        break;
      }
      // A result is only committed by the worker that still owns the lease.
      // If the lease expired or was taken over, the stale result is recorded as
      // failed evidence and never promoted to a completed task.
      const commitLease = getTaskLease(mission.workspace_id, task.id);
      if (!commitLease || commitLease.ownerId !== workerId || commitLease.expiresAt <= Date.now()) {
        const staleReason = 'lease_lost_before_commit — the task lease expired or was reassigned before the result could be committed';
        /* A stale writer does not get to rewrite an outcome that already happened.
           On 16 December the resumed worker completed this task and the mission reported
           "1 task(s) completed with evidence", while the run row for the same work said
           "Result rejected: lease was lost before commit" - two writers on one row, and the
           late one won. The row is the record of what happened, so the guard is in the
           WHERE: a run that is already completed or cancelled keeps its status, and this
           rejection is appended to its issues instead of replacing its result. A run that
           is still open is marked failed exactly as before. */
        recordStaleCommitRejection({ runId, reason: staleReason, evidence: lastEvidence });
        db.prepare("UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ? AND status NOT IN ('completed', 'cancelled')")
          .run('blocked', staleReason, nowIso(), task.id);
        checkpointTask({ workspaceId: mission.workspace_id, taskId: task.id, missionId, runId, attempt, status: 'blocked', output: lastOutput, evidence: lastEvidence, checkpoint: { reason: 'lease_lost_before_commit' } });
        audit(db, { workspaceId: mission.workspace_id, actor: 'orchestrator', action: 'task.lease.commit_rejected', subject: task.id, detail: { missionId, runId, ownerId: workerId } });
        failed = true;
        break;
      }
      recordRunOutcome({
        runId,
        status: reviewPassed ? 'completed' : attempt === maxAttempts ? 'failed' : 'retrying',
        summary: reviewPassed ? `Completed by ${agent.name}${attempt > 1 ? ` (after ${attempt} attempts)` : ''}` : `Review failed: ${review.issues.join('; ')}`,
        evidence: lastEvidence,
        issues: redactSecrets(review.issues).value,
      });
      if (!reviewPassed) {
        checkpointTask({
          workspaceId: mission.workspace_id, taskId: task.id, missionId, runId, attempt,
          status: 'failed', output: lastOutput, evidence: lastEvidence,
          checkpoint: { tool: result.tool, ok: result.ok, reviewPassed, issues: review.issues },
        });
      }

      // Every attempt goes into the durable ledger, converged ones included: the
      // pass rate per defect type is only readable if the successes are there
      // next to the failures. The ledger has no foreign key to the mission, so a
      // later block can still read this failure after the mission row is gone.
      try {
        const patch = toolInput['patch'];
        const repo = toolInput['repoPath'];
        recordAttempt(db, {
          workspaceId: mission.workspace_id, missionId, taskId: task.id,
          block: process.env['WORA_BLOCK_INDEX'] ?? '', attempt, tool: task.tool ?? '',
          rawFailureReason: reviewPassed ? null : lastIssues.join('; '),
          diff: typeof patch === 'string' ? patch : null,
          verdict: reviewPassed ? 'converged' : attempt >= maxAttempts ? 'stalled' : 'failed',
          repo: typeof repo === 'string' ? repo : null,
          provider: lastProfile?.model?.provider ?? null,
          model: lastProfile?.model?.model ?? null,
        });
      } catch (error) {
        // A ledger that cannot write is the memory property failing, so it is
        // recorded where it will be seen; it still must not fail a mission that
        // actually ran, or the missing row becomes a missing mission too.
        const reason = `attempt ledger write failed: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`;
        audit(db, { workspaceId: mission.workspace_id, actor: 'orchestrator', action: 'attempt.ledger_write_failed', subject: task.id, detail: { missionId, attempt, reason } });
        lastEvidence.push({ ledgerWriteFailed: reason });
      }

      // A retry with byte-identical input can only fail the same way. Between
      // attempts, ask once for a corrected input with the failure attached, and
      // accept it only when it is valid for the tool and actually different.
      if (!reviewPassed && attempt < maxAttempts) {
        const failedInput = { ...toolInput };
        // What this kind of defect already cost in other missions and blocks. The
        // re-plan is handed the earlier reasons and the patches that already lost,
        // so a retry is not a second guess at the same wall.
        let priorBrief: string[] = [];
        try {
          priorBrief = priorAttemptBrief(db, {
            workspaceId: mission.workspace_id, failureReason: lastIssues.join('; '), verdict: 'failed',
            excludeMission: missionId, limit: 3,
          });
        } catch { priorBrief = []; }
        const failure = [...lastIssues, ...priorBrief];
        let replan: { applied: boolean; input?: Record<string, unknown>; rationale?: string; provider?: string | null; model?: string | null; gap?: string | null };
        try {
          replan = await replanTaskInput({
            workspaceId: mission.workspace_id, missionId, taskId: task.id,
            tool: task.tool ?? 'none', objective: task.objective,
            previousInput: failedInput, failure,
          });
        } catch (error) {
          replan = { applied: false, gap: `replanner_threw:${error instanceof Error ? error.message.slice(0, 120) : String(error)}` };
        }
        if (replan.applied && replan.input) {
          // The re-planned input gets the same anchoring as the plan: a model that
          // names the artifact or the command relative to the repository is not
          // corrected by the retry, and the tool then looks in the wrong place.
          const anchoredInput = anchorTaskInput(workspacePath(mission.workspace_id), mission.objective, task.tool, replan.input).input;
          replan = { ...replan, input: anchoredInput };
          taskInput = anchoredInput;
          db.prepare('UPDATE os_tasks SET tool_input = ?, detail = ?, updated_at = ? WHERE id = ?')
            .run(sealTaskToolInput(mission.workspace_id, task.id, anchoredInput), `input_replan: ${replan.rationale ?? 'model supplied a corrected input'}`.slice(0, 500), nowIso(), task.id);
          saveDecisionRecord({
            workspaceId: mission.workspace_id, missionId, kind: 'task-input-replan',
            comparison: {
              taskId: task.id, tool: task.tool, previousInput: failedInput, input: replan.input,
              previousFailure: failure, provider: replan.provider ?? null, model: replan.model ?? null, rationale: replan.rationale ?? null,
            },
            reason: (replan.rationale ?? 'the failed input was re-planned before the retry').slice(0, 500), actor: 'orchestrator',
          });
          audit(db, { workspaceId: mission.workspace_id, actor: 'orchestrator', action: 'task.input_replan', subject: task.id, detail: { missionId, attempt, provider: replan.provider ?? null } });
        } else {
          saveDecisionRecord({
            workspaceId: mission.workspace_id, missionId, kind: 'task-input-replan-skipped',
            comparison: { taskId: task.id, tool: task.tool, gap: replan.gap ?? 'unknown', previousFailure: failure },
            reason: `the retry keeps the failed input: ${replan.gap ?? 'the re-plan did not apply'}`.slice(0, 500), actor: 'orchestrator',
          });
        }
      }

      recordVerification({
        workspaceId: mission.workspace_id, missionId, taskId: task.id, runId,
        objective: task.objective,
        acceptanceCriteria: parseJson<string[]>(task.acceptance, []),
        expectedOutput: task.tool ? `A successful ${task.tool} result satisfying the task acceptance criteria` : 'Task output satisfying the acceptance criteria',
        actualOutput: lastOutput,
        evidence: lastEvidence,
        checks: [
          { id: 'tool-execution', kind: 'runtime', description: 'The assigned tool completed without an execution error', status: result.ok ? 'passed' : 'failed', evidence: result.ok ? `${result.tool} returned in ${result.durationMs} ms` : (result.error ?? 'unknown tool error') },
          { id: 'acceptance-review', kind: 'acceptance', description: 'Deterministic acceptance review over the actual output and evidence', status: review.passed ? 'passed' : 'failed', evidence: review.issues.join('; ') || 'All deterministic acceptance checks passed.' },
          { id: 'result-semantics', kind: 'acceptance', description: 'Result status is explicit and never promotes feasible or approximate output to optimal', status: resultSemantics.acceptable ? 'passed' : 'failed', evidence: resultSemantics.evidence },
          { id: 'dependency-satisfaction', kind: 'planning', description: 'Every dependency was completed before this task ran', status: deps.every((id) => (db.prepare('SELECT status FROM os_tasks WHERE id = ?').get(id) as { status?: string } | undefined)?.status === 'completed') ? 'passed' : 'failed', evidence: deps.length ? deps.join(', ') : 'No dependencies declared.' },
          { id: 'lease-ownership', kind: 'concurrency', description: 'The executing worker held the durable lease for this task', status: getTaskLease(mission.workspace_id, task.id)?.ownerId === workerId ? 'passed' : 'failed', evidence: `worker ${workerId}` },
          { id: 'checkpoint-continuity', kind: 'recovery', description: 'The run did not silently continue an uncertain prior side effect', status: 'passed', evidence: priorCheckpoint ? `prior checkpoint ${priorCheckpoint.status}` : 'no prior checkpoint' },
          {
            id: 'skill-context-provenance', kind: 'provenance',
            description: 'Approved skill knowledge was selected with version and instruction digest, within the token budget',
            status: skillSelection.selected.length ? 'passed' : 'not_run',
            evidence: skillSelection.selected.length
              ? `${skillSelection.selected.map((entry) => `${entry.skill.key}@${entry.skill.version}:${entry.skill.instructionDigest}`).join(', ')} (${skillSelection.tokensUsed}/${skillSelection.tokenBudget} tokens)`
              : 'No task-relevant auto-load skill was selected.',
          },
          ...independent.checks,
        ],
        result: reviewPassed ? 'passed' : 'failed',
        failureReason: reviewPassed ? '' : lastIssues.join('; '),
        verifier: 'wora.verifier/independent',
      });
      maybeTestStage('after-verification');
      if (reviewPassed) {
        checkpointTask({
          workspaceId: mission.workspace_id, taskId: task.id, missionId, runId, attempt,
          status: 'completed', output: lastOutput, evidence: lastEvidence,
          checkpoint: { tool: result.tool, ok: result.ok, reviewPassed, issues: review.issues },
        });
        maybeTestStage('after-completed-checkpoint');
      }

      // Research is fed back only from an actual retrieval tool output. Failed
      // fetches are recorded as weak evidence and never become claims.
      if (result.ok && (task.tool === 'web.fetch_read' || task.tool === 'browser.research')) {
        try {
          const current = getReasoningModel(mission.workspace_id, missionId);
          if (current) {
            const plan = current.research?.plan ?? planResearch({
              objective: current.objective, reasoning: current, problem: current.baseProblem, urls: extractUrls(current.objective),
            });
            const finding = findingFromToolOutput({ taskId: task.id, runId, tool: task.tool, output: lastOutput, plan });
            const findings = [...(current.research?.findings ?? [])];
            if (finding && !findings.some((item) => item.id === finding.id)) {
              findings.push(finding);
              const synthesis = synthesizeResearch({ plan, findings });
              const next = synthesis.evidence.length
                ? updateReasoningWithEvidence(current, synthesis.evidence, agent.name).model
                : current;
              next.research = { plan, findings, synthesis, updatedAt: nowIso() };
              saveReasoningModel({ ...next, missionId });
              audit(db, {
                workspaceId: mission.workspace_id, actor: agent.name, action: 'research.evidence', subject: task.id,
                detail: {
                  missionId, runId, tool: task.tool, url: finding.url, status: finding.status,
                  digest: finding.digest.slice(0, 16), questionIds: finding.questionIds,
                  synthesisStatus: synthesis.status, unanswered: synthesis.unansweredQuestionIds.length,
                  conflicts: synthesis.conflicts.length,
                },
              });
            }
          }
        } catch (err) {
          logger.warn({ err, missionId, taskId: task.id }, 'research evidence could not be attached to the reasoning model');
        }
      }

      recordAgentPerformance({
        workspaceId: mission.workspace_id, agentId: agent.id, taskCategory: task.specialization,
        result: reviewPassed ? 'passed' : 'failed', durationMs: lastDuration,
      });
      if (task.tool) {
        const failureCategory = reviewPassed ? null : classifyFailure(lastIssues);
        let evidence: ReturnType<typeof recordMethodEvidence> | null = null;
        try {
          evidence = recordMethodEvidence({
            workspaceId: mission.workspace_id, missionId, taskId: task.id, runId,
            toolId: task.tool, objective: mission.objective,
            profile: getProblemProfile(mission.workspace_id, missionId),
            toolInput: taskInput, resultStatus: resultSemantics.status,
            reviewPassed, independentChecks: independent.checks,
            durationMs: lastDuration, failureCategory, issues: lastIssues,
            actor: 'orchestrator',
          });
        } catch (error) {
          logger.warn({ err: error, missionId, taskId: task.id, tool: task.tool }, 'method evidence could not be recorded');
        }
        saveDecisionRecord({
          workspaceId: mission.workspace_id, missionId, kind: 'method-outcome',
          comparison: {
            tool: task.tool, taskId: task.id, status: resultSemantics.status,
            verificationPassed: reviewPassed, reviewPassed,
            durationMs: lastDuration, failureCategory,
            issues: lastIssues.slice(0, 8),
            evidenceId: evidence?.id ?? null, contextDigest: evidence?.contextDigest ?? null,
            evidenceOutcome: evidence?.outcome ?? null, evidenceTrusted: evidence?.trusted ?? false,
            evidenceConfidence: evidence?.confidence ?? null,
          },
          reason: `${task.tool} outcome: ${resultSemantics.status}; verification ${reviewPassed ? 'passed' : 'failed'}.`,
          actor: 'orchestrator',
        });
      }
      // Capability replacement: only a schema-compatible, already-authorized
      // alternative may replace a failed capability. Completed tasks are not
      // touched, the original failure stays in the decision record, and the
      // replacement still runs through authorization and independent review.
      if (!reviewPassed && attempt >= maxAttempts && fallbackAttempts < fallbackTools.length) {
        const failedTool = task.tool;
        const failureCategory = classifyFailure(lastIssues);
        let replacement: { tool: string; remaining: string[] } | null = null;
        let replacementSemantic: ReturnType<typeof evaluateSemanticCompatibility> | null = null;
        let rejection = 'No schema-compatible fallback was available.';
        while (fallbackAttempts < fallbackTools.length) {
          const candidateTool = fallbackTools[fallbackAttempts]!;
          fallbackAttempts += 1;
          const currentDef = failedTool ? getTool(failedTool, mission.workspace_id) : null;
          const candidateDef = getTool(candidateTool, mission.workspace_id);
          const registered = new Map(listRegisteredTools(mission.workspace_id).map((tool) => [tool.toolId, tool]));
          const outputEquivalent = JSON.stringify(registered.get(failedTool ?? '')?.outputSchema ?? null)
            === JSON.stringify(registered.get(candidateTool)?.outputSchema ?? null);
          const structural = Boolean(currentDef && candidateDef && outputEquivalent
            && JSON.stringify(currentDef.inputSchema ?? {}) === JSON.stringify(candidateDef.inputSchema ?? {}));
          const semantic = failedTool && candidateDef
            ? evaluateSemanticCompatibility({ primaryTool: failedTool, fallbackTool: candidateTool, workspaceId: mission.workspace_id, risk: candidateDef.risk })
            : null;
          const authorized = Boolean(lastProfile && authorizeTool(mission.workspace_id, lastProfile, candidateTool).allowed);
          if (structural && semantic?.compatible && authorized) {
            replacement = { tool: candidateTool, remaining: fallbackTools.slice(fallbackAttempts) };
            replacementSemantic = semantic;
            break;
          }
          rejection = !candidateDef ? `Fallback ${candidateTool} is not registered.`
            : !structural ? `Fallback ${candidateTool} has a different input/output contract; substitution refused.`
              : !semantic?.compatible ? `Fallback ${candidateTool} failed semantic compatibility: ${semantic?.reasons.slice(0, 3).join('; ') ?? 'no contract'}.`
                : `Fallback ${candidateTool} is not authorized for ${agent.name}.`;
        }
        if (replacement) {
          db.exec('BEGIN IMMEDIATE');
          try {
            db.prepare("UPDATE os_tasks SET tool = ?, fallback_tools = ?, status = 'planned', detail = ?, updated_at = ? WHERE id = ?")
              .run(replacement.tool, JSON.stringify(replacement.remaining),
                `capability_replacement: ${failedTool ?? 'none'} -> ${replacement.tool}; input schema verified equivalent and agent authorized`.slice(0, 500),
                nowIso(), task.id);
            db.exec('COMMIT');
          } catch (error) {
            try { db.exec('ROLLBACK'); } catch { /* preserve original */ }
            throw error;
          }
          saveDecisionRecord({
            workspaceId: mission.workspace_id, missionId, kind: 'capability-replacement',
            comparison: {
              taskId: task.id, fromTool: failedTool, toTool: replacement.tool,
              failureCategory, previousFailure: lastIssues.slice(0, 12), inputSchemaEquivalent: true, outputSchemaEquivalent: true, semanticCompatible: true, semanticChecks: replacementSemantic?.checks ?? [],
              authorizedForAgent: agent.id, remainingFallbacks: replacement.remaining,
            },
            reason: `Compatible capability replacement ${failedTool ?? 'none'} -> ${replacement.tool}; original failure preserved.`,
            actor: 'orchestrator',
          });
          audit(db, { workspaceId: mission.workspace_id, actor: 'orchestrator', action: 'task.capability_replacement', subject: task.id, detail: { missionId, from: failedTool, to: replacement.tool, failureCategory } });
          try { replanMission(mission.workspace_id, missionId, `capability replacement ${failedTool ?? 'none'} -> ${replacement.tool}`, 'orchestrator'); } catch { /* plan version is best-effort; execution graph is already persisted */ }
          task.tool = replacement.tool;
          task.fallback_tools = JSON.stringify(replacement.remaining);
          taskInput = openTaskToolInput<Record<string, unknown>>(mission.workspace_id, task.id, task.tool_input, {});
          attempt = 1;
          reassignments = 0;
          lastOutput = null;
          lastIssues = [];
          lastEvidence = [];
          fallbackTools = replacement.remaining;
          fallbackAttempts = 0;
          continue;
        }
        saveDecisionRecord({
          workspaceId: mission.workspace_id, missionId, kind: 'capability-replacement-gap',
          comparison: { taskId: task.id, fromTool: failedTool, rejection, fallbackTools },
          reason: rejection, actor: 'orchestrator',
        });
      }
      if (!reviewPassed && attempt >= maxAttempts && reassignments < 1) {
        const replacement = selectReplacement(mission.workspace_id, {
          id: task.id, title: task.title, objective: task.objective, specialization: task.specialization,
          tool: task.tool, acceptance: parseJson<string[]>(task.acceptance, []), dependsOn: [], agentId: agent.id,
        }, missionId, agent.id);
        if (replacement.agent) {
          audit(db, { workspaceId: mission.workspace_id, actor: 'orchestrator', action: 'task.reassign', subject: task.id, detail: { missionId, from: agent.id, to: replacement.agent.id, reason: lastIssues.join('; ').slice(0, 300) } });
          agent = replacement.agent;
          task.agent_id = agent.id;
          db.prepare('UPDATE os_tasks SET agent_id = ?, updated_at = ? WHERE id = ?').run(agent.id, nowIso(), task.id);
          reassignments += 1;
          attempt = 1;
          continue;
        }
      }
      if (!reviewPassed) {
        const failureCategory = classifyFailure(lastIssues);
        const adaptation = planAdaptation({
          tool: task.tool, toolInput, failureCategory, issues: lastIssues,
          semantics: resultSemantics, previousAdaptations: adaptiveReplans,
        });
        const adaptiveCandidate = adaptation.alternative ?? alternativeForTask({ tool: task.tool, toolInput: taskInput });
        const assessment = assessReplan({
          failureCategory,
          methodFailed: true,
          alternativesAvailable: Boolean(adaptiveCandidate),
          previousReplans: adaptiveReplans,
        });
        saveDecisionRecord({
          workspaceId: mission.workspace_id, missionId, kind: 'failure-assessment',
          comparison: { ...assessment, candidate: adaptiveCandidate?.tool ?? null, adaptation },
          reason: `${assessment.reason} Adaptation: ${adaptation.action} — ${adaptation.reason}`.slice(0, 1_900),
          actor: 'orchestrator',
        });
        if (adaptation.action === 'switch_method' && adaptiveReplans < 1) {
          db.prepare('UPDATE os_tasks SET status = ?, updated_at = ? WHERE id = ?').run('failed', nowIso(), task.id);
          const transition = applyAdaptiveReplan({
            workspaceId: mission.workspace_id, missionId, taskId: task.id,
            reason: `method ${task.tool ?? 'none'} failed: ${lastIssues.join('; ').slice(0, 300)}`,
            actor: 'orchestrator', toolInput,
          });
          if (transition.applied) {
            const fresh = db.prepare('SELECT tool, tool_input FROM os_tasks WHERE id = ?').get(task.id) as { tool: string | null; tool_input: string };
            task.tool = fresh.tool;
            task.tool_input = fresh.tool_input;
            taskInput = openTaskToolInput<Record<string, unknown>>(mission.workspace_id, task.id, fresh.tool_input, {});
            adaptiveReplans += 1;
            attempt = 1;
            reassignments = 0;
            lastOutput = null;
            lastIssues = [];
            lastEvidence = [];
            maybeTestStage('after-adaptive-replan');
            continue;
          }
          saveDecisionRecord({
            workspaceId: mission.workspace_id, missionId, kind: 'adaptive-replan-gap',
            comparison: { transition, adaptation }, reason: transition.reason, actor: 'orchestrator',
          });
        } else {
          saveDecisionRecord({
            workspaceId: mission.workspace_id, missionId, kind: 'adaptation-gap',
            comparison: { adaptation, semantics: resultSemantics.status, issues: lastIssues.slice(0, 8) },
            reason: adaptation.reason, actor: 'orchestrator',
          });
        }
        attempt += 1;
      }
    }
    if (cancelledMidRun) continue;
    const liveBeforeHandoff = db.prepare('SELECT status FROM os_missions WHERE id = ?').get(missionId) as { status?: string } | undefined;
    if (liveBeforeHandoff?.status === 'cancelled') {
      db.prepare('UPDATE os_tasks SET status = ?, updated_at = ? WHERE id = ?').run('cancelled', nowIso(), task.id);
      continue;
    }

    // Mandatory handoff contract
    const failureCategory = reviewPassed ? null : classifyFailure(lastIssues);
    const contract = {
      taskId: task.id,
      fromAgent: { id: agent.id, name: agent.name, specialization: agent.specialization },
      taskState: reviewPassed ? 'completed_verified' : 'failed_review',
      failureCategory,
      reassignmentCount: reassignments,
      objective: task.objective,
      inputContext: { tool: task.tool, toolInput: openTaskToolInput(mission.workspace_id, task.id, task.tool_input, {}), mission: missionId },
      workPerformed: reviewPassed
        ? `${agent.name} executed ${task.tool} and passed review after ${attempt - 1 || 1} attempt(s).`
        : `${agent.name} executed ${task.tool}; review rejected the output: ${lastIssues.join('; ')}`,
      deliverables: reviewPassed ? summarizeDeliverables(task.tool, lastOutput) : [],
      evidence: lastEvidence,
      acceptanceCriteria: parseJson<string[]>(task.acceptance, []),
      acceptanceMet: reviewPassed,
      remainingIssues: lastIssues,
      capabilities: {
        digest: lastProfile?.digest ?? null,
        skills: lastProfile?.skills.map((skill) => `${skill.key}@${skill.version}`) ?? [],
        plugins: lastProfile?.plugins.map((plugin) => `${plugin.key}@${plugin.version}`) ?? [],
        tools: lastProfile?.tools ?? [],
        permissions: lastProfile?.permissions ?? [],
      },
      dependencies: deps,
      evidenceReferences: lastEvidence.map((entry) => entry['artifactDigest']).filter(Boolean),
      recommendedNextAction: reviewPassed
        ? (tasks.some((t) => parseJson<string[]>(t.depends_on, []).includes(task.id)) ? 'Hand off to dependent specialists; they will validate this contract before proceeding.' : 'Include in the mission deliverable for user review.')
        : 'Return to the authoring agent for correction or escalate — do not build on this output.',
    };
    db.prepare('INSERT INTO os_handoffs (id, mission_id, task_id, from_specialization, to_specialization, contract, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId('hof'), missionId, task.id, task.specialization, 'review', JSON.stringify(contract), nowIso());
    maybeTestStage('after-handoff');

    if (reviewPassed) {
      db.prepare('UPDATE os_tasks SET status = ?, updated_at = ? WHERE id = ?').run('completed', nowIso(), task.id);
      maybeTestStage('after-task-completed');
      completed.add(task.id);
      addMemory({ workspaceId: mission.workspace_id, scope: 'execution', scopeId: missionId, content: redactSecrets(`Task "${task.title}" completed by ${agent.name}. ${contract.deliverables.join(' ')}`).value, tags: ['execution', task.specialization], provenance: `mission:${missionId}`, agentId: agent.id, actor });
    } else {
      db.prepare('UPDATE os_tasks SET status = ?, updated_at = ? WHERE id = ?').run('failed', nowIso(), task.id);
      failed = true;
    }
    if (adaptiveReplans > 0) {
      const transition = (db.prepare('SELECT detail FROM os_tasks WHERE id = ?').get(task.id) as { detail?: string } | undefined)?.detail ?? task.detail;
      saveDecisionRecord({
        workspaceId: mission.workspace_id, missionId, kind: 'adaptive-replan-outcome',
        comparison: {
          taskId: task.id, transition: transition.slice(0, 500), result: reviewPassed ? 'completed' : 'failed',
          semantics: lastSemantics?.status ?? 'not_verified', durationMs: lastDuration,
          issues: lastIssues.slice(0, 8),
        },
        reason: `Adaptive transition ${reviewPassed ? 'produced a verified result' : 'did not produce a verified result'}.`,
        actor: 'orchestrator',
      });
    }
    } finally {
      clearInterval(heartbeat);
      releaseTaskLease({ workspaceId: mission.workspace_id, taskId: task.id, ownerId: workerId });
    }
  }

  if (options.workerMode) return;
  await afterMission(missionId, actor, mission);
}

async function afterMission(missionId: string, actor: string, mission: { workspace_id: string; objective: string }): Promise<void> {
  recoverExpiredTaskLeases(mission.workspace_id);
  // Never finalize over work that is still going on, but read that from the tasks
  // rather than from the lease rows. A lease row outlives the process that took it:
  // when a worker loses its lease mid-task the row stays behind, and the execution
  // that could write the verdict then bails out here for ever. That left missions
  // sitting in running with every task completed. A task that is not completed,
  // failed, cancelled or blocked is still being worked, and only then is there
  // nothing to say yet; a blocked task is terminal and finalizeMission is what
  // turns a blocked-for-approval mission into awaiting_approval.
  const db = getOsDb();
  const openTasks = db.prepare("SELECT COUNT(*) AS c FROM os_tasks WHERE mission_id = ? AND status NOT IN ('completed', 'failed', 'cancelled', 'blocked')").get(missionId) as { c: number };
  if (Number(openTasks.c) > 0) return;
  finalizeMission(missionId, actor);
  try {
    await maybeDistillPlaybook({ workspaceId: mission.workspace_id, missionId, objective: mission.objective, actor });
    if (getMissionDetail(mission.workspace_id, missionId)?.status === 'completed') {
      collectCandidateLessons(mission.workspace_id, missionId, actor);
    }
  } catch (err) {
    logger.warn({ err, missionId }, 'playbook or lesson collection failed (mission unaffected)');
  }
}

function classifyFailure(issues: string[]): string {
  const text = issues.join('; ').toLowerCase();
  if (/permission|not enabled|not assigned|not available|authoriz|denied/u.test(text)) return 'authorization';
  if (/timed out|timeout/u.test(text)) return 'timeout';
  if (/invalid input|schema/u.test(text)) return 'invalid_input';
  if (/no output|empty/u.test(text)) return 'empty_output';
  if (/infeasible|solver|status:/u.test(text)) return 'solver_failure';
  return 'verification_failed';
}

function summarizeDeliverables(tool: string | null, output: unknown): string[] {
  const out = (output ?? {}) as Record<string, unknown>;
  switch (tool) {
    case 'scaffold.webapp':
      return [`Working app generated at workspace path "${String(out['appPath'] ?? 'apps/')}" (${Array.isArray(out['files']) ? out['files'].length : 0} files); tests ${out['testPassed'] ? 'PASSED' : 'FAILED'}.`];
    case 'or.employee_schedule':
      return [`Optimal schedule found: total cost ${String(out['totalCost'] ?? 'n/a')} across ${Array.isArray(out['assignments']) ? out['assignments'].length : 0} assignments.`];
    case 'or.assignment':
      return [`Optimal assignment, total cost ${String(out['totalCost'] ?? 'n/a')}.`];
    case 'or.solve_lp':
      return [`LP/MIP ${String(out['status'] ?? 'unknown')}, objective ${String(out['objectiveValue'] ?? 'n/a')}; independent verification ${((out['verification'] as { passed?: boolean } | undefined)?.passed ? 'PASSED' : 'FAILED')}.`];
    case 'graph.shortest_path':
      return [`Shortest path ${String(out['status'] ?? 'unknown')}, cost ${String(out['totalCost'] ?? 'n/a')} via ${String((out['path'] as string[] | undefined)?.join(' → ') ?? 'n/a')}; independent verification ${((out['verification'] as { passed?: boolean } | undefined)?.passed ? 'PASSED' : 'FAILED')}.`];
    case 'graph.max_flow':
      return [`Max flow ${String(out['maxFlow'] ?? 'n/a')}; min-cut ${String((out['minCut'] as { capacity?: number } | undefined)?.capacity ?? 'n/a')}; verification ${((out['verification'] as { passed?: boolean } | undefined)?.passed ? 'PASSED' : 'FAILED')}.`];
    case 'graph.min_cost_flow':
      return [`Min-cost flow ${String(out['flow'] ?? 'n/a')} at cost ${String(out['totalCost'] ?? 'n/a')}; verification ${((out['verification'] as { passed?: boolean } | undefined)?.passed ? 'PASSED' : 'FAILED')}.`];
    case 'graph.bipartite_matching':
      return [`Bipartite matching size ${String(out['size'] ?? 'n/a')}; verification ${((out['verification'] as { passed?: boolean } | undefined)?.passed ? 'PASSED' : 'FAILED')}.`];
    case 'routing.tsp':
      return [`TSP ${String(out['status'] ?? 'unknown')} (${String(out['method'] ?? 'n/a')}), cost ${String(out['cost'] ?? 'n/a')}; tour ${String((out['tour'] as string[] | undefined)?.join(' → ') ?? 'n/a')}.`];
    case 'routing.vrp':
      return [`VRP ${String(out['status'] ?? 'unknown')}, ${Array.isArray(out['routes']) ? out['routes'].length : 0} route(s), distance ${String(out['totalDistance'] ?? 'n/a')}; verification ${((out['verification'] as { passed?: boolean } | undefined)?.passed ? 'PASSED' : 'FAILED')}.`];
    case 'decision.pareto':
      return [`Pareto frontier ${Array.isArray(out['frontier']) ? out['frontier'].length : 0} point(s); weighted winner ${String((out['ranking'] as Array<{ name?: string }> | undefined)?.[0]?.name ?? 'n/a')}; robust=${String((out['sensitivity'] as { robust?: boolean } | undefined)?.robust)}.`];
    case 'stats.bayes_update':
      return [`Bayesian ${String(out['modelType'] ?? 'update')} posterior mean ${String((out['posterior'] as { mean?: number } | undefined)?.mean ?? 'n/a')}; credible interval ${JSON.stringify(out['credibleInterval'] ?? null)}.`];
    case 'sim.queue':
      return [`Simulated queue: mean wait ${String(out['meanWait'] ?? 'n/a')}, p90 ${String(out['p90Wait'] ?? 'n/a')}, utilization ${String(out['utilization'] ?? 'n/a')}, seed ${String(out['seed'] ?? 'n/a')}.`];
    case 'sim.scenario_compare':
      return [`Scenario comparison: ${Array.isArray(out['scenarios']) ? out['scenarios'].length : 0} scenario(s), median winner ${String((out['ranking'] as Array<{ name?: string }> | undefined)?.[0]?.name ?? 'n/a')}.`];
    case 'meta.formulate_scientific_problem':
      return [`Scientific formulation ${String(out['kind'] ?? 'unknown')} (${String(out['solver'] ?? 'no solver')}), executable=${String(out['executable'])}.`];
    case 'sim.monte_carlo':
      return [`Simulated ${String(out['method'] ?? 'Monte Carlo')}: p50=${String(out['p50'] ?? 'n/a')}, p90=${String(out['p90'] ?? 'n/a')}, seed=${String(out['seed'] ?? 'n/a')}.`];
    case 'forecast.linear':
      return [`Forecast produced ${Array.isArray(out['projections']) ? out['projections'].length : 0} projection(s); holdout MAE=${String(out['holdoutMae'] ?? 'n/a')}.`];
    case 'decision.weighted_matrix':
      return [`Decision ranking winner=${String(out['winner'] ?? 'n/a')}; robust=${String(out['robust'])}.`];
    case 'system.diagnostics':
      return [`Host diagnostics report (${typeof out['verdict'] === 'string' ? out['verdict'] : 'collected'}).`];
    case 'org.build':
      return [`Organization "${String(out['name'] ?? '')}" persisted with id ${String(out['organizationId'] ?? '')}.`];
    case 'agents.create':
      return [`Agent "${String(out['name'] ?? '')}" persisted with id ${String(out['id'] ?? '')}.`];
    case 'web.fetch_read':
      return [`Read "${String(out['title'] ?? out['url'] ?? 'source')}" (HTTP ${String(out['status'] ?? '?')}).`];
    default:
      return ['Deliverable recorded in the run evidence.'];
  }
}


/** Why a mission's plan is degraded: the provider failed and the fallback planned it. */
function planDegradation(workspaceId: string, missionId: string): string | null {
  try {
    const row = getOsDb().prepare('SELECT planner FROM os_plan_versions WHERE workspace_id = ? AND mission_id = ? ORDER BY version DESC LIMIT 1')
      .get(workspaceId, missionId) as { planner?: string | null } | undefined;
    if (!row?.planner) return null;
    const planner = JSON.parse(row.planner) as {
      source?: string; fallbackReason?: string | null; provider?: string | null; model?: string | null; validationErrors?: string[];
    };
    if (planner.source !== 'deterministic') return null;
    if (planner.fallbackReason !== 'provider_error' && planner.fallbackReason !== 'provider_timeout') return null;
    // A chain entry reads "google gemini-2.5-flash: HTTP 503: ...", so the
    // status is found anywhere in the entry, not only at its start.
    const errors = planner.validationErrors ?? [];
    const detail = errors.find((entry) => /HTTP \d{3}/u.test(entry)) ?? errors[0] ?? '';
    const http = /HTTP (\d{3})/u.exec(detail)?.[1];
    const parts = [
      planner.fallbackReason,
      [planner.provider ?? 'unknown-provider', planner.model ?? 'unknown-model'].join(' '),
      http ? `HTTP ${http}` : 'no HTTP status',
    ];
    return `the plan came from the deterministic fallback after the provider failed (${parts.join('; ')})`;
  } catch { return null; }
}

/**
 * Did this mission's plan come from the deterministic planner?
 *
 * A deterministic plan is honest work for a deterministic item. It is a lie for an item
 * that asked for a model: on 14 December a mission to "propose how Wora Global works and
 * how its interface is shaped" reached completed after one text.extract_summary task,
 * because the item required a model, the model was configured, and the plan that actually
 * ran was the fallback. The count said work; the record said nothing.
 */
function deterministicPlanFor(workspaceId: string, missionId: string): { deterministic: boolean; reason: string } {
  try {
    const row = getOsDb().prepare('SELECT planner FROM os_plan_versions WHERE workspace_id = ? AND mission_id = ? ORDER BY version DESC LIMIT 1')
      .get(workspaceId, missionId) as { planner?: string | null } | undefined;
    if (!row?.planner) return { deterministic: false, reason: '' };
    const planner = JSON.parse(row.planner) as { source?: string; fallbackReason?: string | null; provider?: string | null; model?: string | null };
    if (planner.source !== 'deterministic') return { deterministic: false, reason: '' };
    const why = planner.fallbackReason ? String(planner.fallbackReason) : 'no model plan was requested for this track';
    return { deterministic: true, reason: `${why}${planner.provider ? ` (${planner.provider} ${planner.model ?? 'unknown-model'})` : ''}` };
  } catch { return { deterministic: false, reason: '' }; }
}

/** The item this mission came from, when it came from the queue, and whether it required a model. */
/**
 * The signature the drain's decision applied to, when this mission had a route decision.
 *
 * A follow-up mission created inside execution has none: it was never the subject of a choice, so its outcome is
 * not evidence about the choice. Reading it from the plan row that already exists means nothing new is stored.
 */
function beliefSignatureFor(workspaceId: string, missionId: string): string | null {
  try {
    const row = getOsDb().prepare('SELECT planner FROM os_plan_versions WHERE workspace_id = ? AND mission_id = ? ORDER BY version DESC LIMIT 1')
      .get(workspaceId, missionId) as { planner?: string | null } | undefined;
    if (!row?.planner) return null;
    const planner = JSON.parse(row.planner) as { beliefSignature?: string | null };
    return planner.beliefSignature ? String(planner.beliefSignature) : null;
  } catch { return null; }
}

function backlogRequiresModel(workspaceId: string, missionId: string): boolean {
  try {
    const row = getOsDb().prepare('SELECT requires_model FROM os_master_mission_backlog WHERE workspace_id = ? AND mission_id = ? LIMIT 1')
      .get(workspaceId, missionId) as { requires_model?: number | null } | undefined;
    return Number(row?.requires_model ?? 0) === 1;
  } catch { return false; }
}

/**
 * The kind of backlog item this mission answers, if it answers one. A recovery item's whole
 * purpose is to recover a failed item, which is why it is read separately from the objective
 * text: "Diagnose and recover: make the failing check pass" does not contain the word repair.
 */
function backlogItemKind(workspaceId: string, missionId: string): string | null {
  try {
    const row = getOsDb().prepare('SELECT kind FROM os_master_mission_backlog WHERE workspace_id = ? AND mission_id = ? LIMIT 1')
      .get(workspaceId, missionId) as { kind?: string | null } | undefined;
    return row?.kind ? String(row.kind) : null;
  } catch { return null; }
}

function finalizeMission(missionId: string, actor: string): void {
  const db = getOsDb();
  const mission = db.prepare('SELECT * FROM os_missions WHERE id = ?').get(missionId) as { id: string; workspace_id: string; objective: string; status: string; created_at: string };
  if (mission.status === 'cancelled' || mission.status === 'paused' || mission.status === 'completed') return;
  const tasks = db.prepare('SELECT * FROM os_tasks WHERE mission_id = ? ORDER BY order_index').all(missionId) as unknown as TaskRow[];
  const pending = tasks.filter((t) => ['planned', 'created', 'assigned', 'running'].includes(t.status));
  if (pending.length) {
    if (listTaskLeases(mission.workspace_id, missionId).length > 0) return;
    for (const task of pending) {
      db.prepare('UPDATE os_tasks SET status = ?, detail = ?, updated_at = ? WHERE id = ? AND status IN (?, ?, ?, ?)')
        .run('blocked', 'orphaned_assignment — no worker held a lease for this task', nowIso(), task.id, 'planned', 'created', 'assigned', 'running');
      task.status = 'blocked';
      task.detail = 'orphaned_assignment — no worker held a lease for this task';
    }
  }
  const allDone = tasks.every((t) => t.status === 'completed');
  const anyFailed = tasks.some((t) => t.status === 'failed' || t.status === 'blocked');
  const anyAwaiting = tasks.some((t) => t.status === 'blocked' && t.detail.startsWith('awaiting_approval:'));
  let status: MissionStatus = allDone ? 'completed' : anyAwaiting ? 'awaiting_approval' : 'failed';
  if (!allDone && !anyFailed) {
    for (const t of tasks) if (t.status !== 'completed') db.prepare('UPDATE os_tasks SET status = ?, updated_at = ? WHERE id = ?').run('blocked', nowIso(), t.id);
  }
  const lines: string[] = [
    `# WORA Mission Deliverable`,
    ``,
    `- Mission: ${mission.id}`,
    `- Objective: ${mission.objective}`,
    `- Status: ${status}`,
    `- Generated: ${new Date().toISOString()}`,
    `- Sample-data missions (optimization without embedded rosters) use clearly labeled sample inputs.`,
    ``,
    `## Tasks`,
    ...tasks.map((t, i) => `${i + 1}. [${t.status}] ${t.title} — ${t.specialization}`),
    ``,
    `## Handoffs`,
    `See the "Handoff Contract" section per run in the Execution view; full contracts are stored in os_handoffs.`,
    ``,
    `## Honest notes`,
    `- Completion reflects passing deterministic acceptance checks on attached evidence, not agent self-report.`,
    `- No external side effects were performed beyond sandboxed file writes and allowlisted node --test executions.`,
  ];
  const content = redactSecrets(lines.join('\n')).value;
  let artifactId: string | null = null;
  try {
    const dir = path.join(workspacePath(mission.workspace_id), 'reports');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `mission-${mission.id}.md`), content, 'utf8');
    artifactId = newId('art');
    db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(artifactId, missionId, mission.workspace_id, `mission-${mission.id}.md`, 'report', content, nowIso());
  } catch {
    // Deliverable still recorded in DB even if the workspace file cannot be written.
    artifactId = newId('art');
    db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(artifactId, missionId, mission.workspace_id, `mission-${mission.id}.md`, 'report', content, nowIso());
  }
  const outcome = verifyMissionOutcome(mission.workspace_id, missionId);
  // Convergence is the stricter meaning of done: a runnable artifact plus a test
  // that failed before the change and passed after it. It can only downgrade.
  const convergence = assessConvergence(mission.workspace_id, missionId);
  const gatedOutcome = applyConvergenceRequirement(outcome, convergence);
  // A mission that fell back to the deterministic plan because the provider
  // failed did not get a plan a model chose. It must never be reported as
  // verified or converged on the strength of that plan.
  const degradation = planDegradation(mission.workspace_id, missionId);
  let outcomeStatus = degradation ? 'degraded' : gatedOutcome.status;
  /* The truth condition: an item that required a model cannot complete on a plan the
     deterministic planner wrote. It fails, the record names the fallback, and no count of
     completed missions includes it. What a model-required mission should do instead - wait,
     or plan with the model at execution time - is a product decision; this only stops the
     record from claiming work that did not happen. */
  const planSource = deterministicPlanFor(mission.workspace_id, missionId);
  const requiresModelPlan = backlogRequiresModel(mission.workspace_id, missionId);
  const deterministicPlanLie = requiresModelPlan && planSource.deterministic;
  /* A mission whose job is to change source and whose plan has no task able to change any
     has produced nothing about its objective, whatever its tasks reported. Block 35
     recorded three recovery missions completed on a one-task text.extract_summary plan:
     the createMission guard refuses that plan for an objective that says "repair", and a
     recovery item says "diagnose and recover", which the guard's reading does not match -
     so the record claimed work that changed nothing. The rule is the outcome, not the
     wording: no task in the plan can write, so the mission cannot be complete. */
  const changeObjective = isRepairObjective(String(mission.objective ?? '')) || backlogItemKind(mission.workspace_id, missionId) === 'recovery';
  const planCanChangeSource = tasks.some((task) => typeof task.tool === 'string' && task.tool && toolCanChangeSource(task.tool));
  const emptyChangeMission = changeObjective && !planCanChangeSource;
  // Completed work without retained verification is reported as an unverified
  // outcome, not silently upgraded to verified. Missing evidence does not make
  // already-completed work disappear; the outcome field carries that caveat.
  if (allDone && !['verified', 'partially_verified', 'unverified', 'degraded'].includes(outcomeStatus)) status = 'failed';
  // A source that could not be read is a citation gap, not a dead mission, when at
  // least one sibling source read: the mission keeps the work it did, the gap
  // travels in the outcome, and the mission is not counted as a failure by the
  // workspace backstop. It never converges on a partial dossier, so the chain
  // counter still counts it (see chainBudgetStatus and chainDistance).
  const citationGap = gatedOutcome.checks.some((check) => check.id === 'citation-gap' && check.status === 'not_run');
  const onlyUnreadableSourcesFailed = tasks.every((task) => task.status === 'completed' || (task.tool === 'web.fetch_read' && task.status === 'failed'));
  if (citationGap && onlyUnreadableSourcesFailed && status === 'failed') status = 'partial';
  if (deterministicPlanLie || emptyChangeMission) {
    status = 'failed';
    outcomeStatus = 'degraded';
  }
  const outcomeNote = deterministicPlanLie
    ? `Failed: this item requires a model, and the plan came from the deterministic planner (${planSource.reason}). A deterministic plan cannot complete a model-required mission.`
    : emptyChangeMission
    ? `Failed: this mission exists to change source, and no task in its plan could write to a file (${planSource.deterministic ? `the plan came from the deterministic planner: ${planSource.reason}` : 'the plan named no writing tool'}). Nothing about its objective was produced.`
    : outcomeStatus === 'degraded'
    ? `Outcome degraded: ${degradation}`
    : gatedOutcome.status === 'verified'
    ? 'Outcome independently verified.'
    : gatedOutcome.status === 'partially_verified'
      ? `Partially verified: ${gatedOutcome.reasons.join(' ') || 'some outcome evidence is not externally observable.'}`
      : `Outcome not verified: ${gatedOutcome.status}. ${gatedOutcome.reasons.join(' ')}`.trim();
  // A terminal mission must not retain a lease. Clear it before publishing the
  // terminal status so an observer cannot see `completed` with a live lease.
  clearMissionLeases(mission.workspace_id, missionId);
  clearMissionLease(mission.workspace_id, missionId);
  /* The verdict is written with the outcome it is compared against, in the same statement, so a
     reader can never see a mission with an outcome and a stale verdict between them. It compares
     the value recorded before the mission ran with the value the record now holds: 'disagreed' is
     a prediction that did not survive contact with the run, not a second opinion on the outcome. */
  const expectedRow = db.prepare('SELECT expected_outcome FROM os_missions WHERE id = ?').get(missionId) as { expected_outcome?: string | null } | undefined;
  const expectationVerdict = verdictFor(expectedRow?.expected_outcome ?? null, outcomeStatus);
  db.prepare('UPDATE os_missions SET status = ?, summary = ?, artifact_id = ?, outcome_status = ?, outcome_evidence = ?, commit_sha = ?, expectation_verdict = ?, updated_at = ? WHERE id = ?')
    .run(status, allDone ? `${tasks.length} task(s) completed with evidence. ${outcomeNote}` : `Finished with unresolved tasks — see failed/blocked below. ${outcomeNote}`, artifactId, outcomeStatus, JSON.stringify(outcome).slice(0, 120_000), currentCommit(), expectationVerdict, nowIso(), missionId);
  /* The measured belief moves here and nowhere else, from this mission's own terminal status and its own
     verification result - not from a planner summary, not from a model verdict, not from the plan's rationale.
     A mission with no route decision carries no signature, so it writes nothing: a follow-up created inside
     execution was never the subject of a choice, and its outcome is not evidence about one. */
  try {
    const decidedSignature = beliefSignatureFor(mission.workspace_id, missionId);
    /* The outcome is read from the world, not from the verdict: every task row completed, and the verification
       not failed. A task finalisation itself marked blocked is a task whose work did not happen, so it fails
       "every task row completed" - which is the true statement about the world, not an artefact to be excluded.
       Do not add an exclusion for blocked tasks thinking it is a fix.
       A mission the deterministic-plan rule judged is skipped rather than counted: its terminal status is the
       rule's opinion, and a belief taught by it would learn the rule. It is counted in beliefExclusions instead,
       so the exclusion is visible rather than silent. */
    const ruleJudged = deterministicPlanLie || emptyChangeMission;
    if (decidedSignature && !ruleJudged) {
      const worldCompleted = tasks.every((task) => task.status === 'completed') && outcomeStatus !== 'failed';
      writeMeasuredBelief({
        workspaceId: mission.workspace_id, signature: decidedSignature, missionId,
        supported: worldCompleted,
      });
    }
  } catch (err) {
    logger.warn({ err, missionId }, 'measured belief not updated');
  }
    // Only convergence components go in this column. Degradation is a separate
    // fact and lives in outcome_status; mixing it in here made "missing" lie.
    db.prepare('UPDATE os_missions SET convergence_components_missing = ? WHERE id = ?')
      .run(convergenceMissingComponents(convergence).join(','), missionId);
  try {
    recordOutcomeReasoningEvidence({ workspaceId: mission.workspace_id, missionId, status: gatedOutcome.status, taskEvidence: gatedOutcome.taskEvidence });
  } catch (err) {
    logger.warn({ err, missionId }, 'outcome evidence could not be attached to the reasoning model');
  }
  audit(db, { workspaceId: mission.workspace_id, actor, action: 'mission.finalize', subject: missionId, detail: { status, tasks: tasks.length, reasoning: getReasoningModel(mission.workspace_id, missionId)?.version ?? null } });
}

/**
 * Restart recovery: a mission that was mid-flight when the process died can
 * never finish on its own — nothing is executing it. Mark it and its running
 * tasks honestly so operators can resume via POST /missions/:id/execute
 * (re-entry is idempotent: completed tasks are skipped).
 */
export function markInterruptedMissions(workspaceId?: string): number {
  const db = getOsDb();
  recoverExpiredTaskLeases();
  recoverExpiredMissionLeases(workspaceId);
  const stale = (workspaceId
    ? db.prepare("SELECT id, workspace_id FROM os_missions WHERE workspace_id = ? AND status IN ('running', 'planning')").all(workspaceId)
    : db.prepare("SELECT id, workspace_id FROM os_missions WHERE status IN ('running', 'planning')").all()) as Array<{ id: string; workspace_id: string }>;
  for (const mission of stale) {
    // A live mission lease means another process is actively executing it.
    // Boot recovery must never mark a worker's mission interrupted.
    if (getMissionLease(mission.workspace_id, mission.id)) continue;
    clearMissionLeases(mission.workspace_id, mission.id);
    db.prepare("UPDATE os_tasks SET status = 'blocked', detail = 'interrupted_by_restart — resume the mission to re-execute this task', updated_at = ? WHERE mission_id = ? AND status IN ('running', 'assigned', 'reviewing', 'planned', 'created')")
      .run(nowIso(), mission.id);
    db.prepare("UPDATE os_runs SET status = 'interrupted', finished_at = ?, summary = 'Interrupted by process restart' WHERE mission_id = ? AND status = 'running' AND EXISTS (SELECT 1 FROM os_tasks t WHERE t.id = os_runs.task_id AND t.status NOT IN ('completed', 'cancelled'))")
      .run(nowIso(), mission.id);
    db.prepare("UPDATE os_missions SET status = 'failed', summary = 'Interrupted by a process restart — resume the mission to continue from completed tasks.', commit_sha = ?, updated_at = ? WHERE id = ?")
      .run(currentCommit(), nowIso(), mission.id);
    audit(db, { workspaceId: mission.workspace_id, actor: 'system', action: 'mission.interrupted', subject: mission.id, detail: { reason: 'process restart' } });
    // The mission will never reach finalizeMission, so without this it would be
    // the one kind of mission that leaves no artifact and no outcome evidence.
    recordTerminalEvidence({ workspaceId: mission.workspace_id, missionId: mission.id, reason: 'interrupted_by_process_restart', actor: 'system' });
  }
  return stale.length;
}

/** Pause before the next task boundary. Running tool calls are not aborted. */
export function pauseMission(workspaceId: string, missionId: string, actor: string): boolean {
  const db = getOsDb();
  const result = db.prepare("UPDATE os_missions SET status = 'paused', updated_at = ? WHERE workspace_id = ? AND id = ? AND status NOT IN ('completed', 'cancelled')")
    .run(nowIso(), workspaceId, missionId);
  if (Number(result.changes) > 0) audit(db, { workspaceId, actor, action: 'mission.pause', subject: missionId, detail: {} });
  return Number(result.changes) > 0;
}

/** Resume a paused or failed mission; the caller then invokes executeMission. */
export function resumeMission(workspaceId: string, missionId: string, actor: string): boolean {
  const db = getOsDb();
  const result = db.prepare("UPDATE os_missions SET status = 'running', updated_at = ? WHERE workspace_id = ? AND id = ? AND status IN ('paused', 'failed', 'awaiting_approval')")
    .run(nowIso(), workspaceId, missionId);
  if (Number(result.changes) > 0) audit(db, { workspaceId, actor, action: 'mission.resume', subject: missionId, detail: {} });
  return Number(result.changes) > 0;
}

/** Cancel a mission and invalidate any task leases so no worker can continue it. */
export function cancelMission(workspaceId: string, missionId: string, actor: string): boolean {
  const db = getOsDb();
  const result = db.prepare("UPDATE os_missions SET status = 'cancelled', summary = 'Cancelled by an operator.', updated_at = ? WHERE workspace_id = ? AND id = ? AND status NOT IN ('completed', 'cancelled')")
    .run(nowIso(), workspaceId, missionId);
  if (Number(result.changes) > 0) {
    clearMissionLeases(workspaceId, missionId);
    db.prepare("UPDATE os_tasks SET status = 'cancelled', updated_at = ? WHERE mission_id = ? AND status NOT IN ('completed', 'cancelled')").run(nowIso(), missionId);
    audit(db, { workspaceId, actor, action: 'mission.cancel', subject: missionId, detail: {} });
    // A cancelled mission keeps whatever it produced, and gets a closing record
    // when it produced nothing.
    recordTerminalEvidence({ workspaceId, missionId, reason: 'cancelled_by_owner', actor });
  }
  return Number(result.changes) > 0;
}

/* ─── Read models ───────────────────────────────────────── */
const taskView = (row: TaskRow) => ({
  id: row.id,
  orderIndex: row.order_index,
  title: row.title,
  objective: row.objective,
  specialization: row.specialization,
  status: row.status,
  agentId: row.agent_id,
  dependsOn: parseJson<string[]>(row.depends_on, []),
  acceptance: parseJson<string[]>(row.acceptance, []),
  tool: row.tool,
  toolInput: openTaskToolInput(String(row.workspace_id), String(row.id), row.tool_input, {}),
  fallbackTools: parseJson<string[]>(row.fallback_tools ?? '[]', []),
  inputBindings: parseJson<InputBinding[]>(row.input_bindings ?? '[]', []),
  detail: row.detail,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export function listMissions(workspaceId: string, limit = 30) {
  const db = getOsDb();
  const missions = db.prepare('SELECT * FROM os_missions WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, Math.min(limit, 100)) as Array<Record<string, string>>;
  return redactSecrets(missions.map((m) => ({
    id: m['id'], objective: m['objective'], status: m['status'], outcomeStatus: m['outcome_status'] ?? 'unverified', summary: m['summary'], requestedBy: m['requested_by'], correlationId: m['correlation_id'] ?? null, artifactId: m['artifact_id'], createdAt: m['created_at'], updatedAt: m['updated_at'],
  }))).value;
}

export function getMissionDetail(workspaceId: string, missionId: string, actor?: string) {
  const db = getOsDb();
  const mission = db.prepare('SELECT * FROM os_missions WHERE workspace_id = ? AND id = ?').get(workspaceId, missionId) as
    | { id: string; workspace_id: string; objective: string; status: string; summary: string; requested_by: string; correlation_id?: string | null; artifact_id: string | null; outcome_status?: string; outcome_evidence?: string; created_at: string; updated_at: string }
    | undefined;
  if (!mission) return null;
  const tasks = db.prepare('SELECT * FROM os_tasks WHERE mission_id = ? ORDER BY order_index').all(missionId) as unknown as TaskRow[];
  const agents = new Map(listAgents(workspaceId).map((a: AgentRecord) => [a.id, a]));
  const runs = db.prepare('SELECT * FROM os_runs WHERE mission_id = ? ORDER BY started_at ASC').all(missionId) as Array<Record<string, string | number>>;
  const handoffs = db.prepare('SELECT * FROM os_handoffs WHERE mission_id = ? ORDER BY created_at ASC').all(missionId) as Array<Record<string, string>>;
  const artifacts = db.prepare('SELECT id, name, kind, created_at FROM os_artifacts WHERE mission_id = ?').all(missionId) as Array<Record<string, string>>;
  const approvals = listMissionApprovals(workspaceId, missionId);
  const rawProblemModel = getProblemModel(workspaceId, missionId);
  const rawReasoning = getReasoningModel(workspaceId, missionId);
  const expectationRow = readExpectation(missionId);
  const visibleProblemModel = rawProblemModel && actor && actor !== 'system'
    ? filterProblemForActor(rawProblemModel, workspaceId, actor) : rawProblemModel;
  const visibleReasoning = rawReasoning && actor && actor !== 'system'
    ? filterReasoningForActor(rawReasoning, workspaceId, actor) : rawReasoning;
  return redactSecrets({
    approvals,
    problemProfile: getProblemProfile(workspaceId, missionId),
    planVersions: listPlanVersions(workspaceId, missionId),
    planVerification: verifyPlanExecution(tasks.map((task) => ({ id: task.id, status: task.status, dependsOn: parseJson<string[]>(task.depends_on, []) }))),
    teamPlan: getTeamPlan(workspaceId, missionId),
    selectionDecisions: listSelectionDecisions(workspaceId, missionId),
    decisions: listDecisionRecords(workspaceId, missionId),
    verifications: listVerifications(workspaceId, { missionId, limit: 100 }),
    capabilitySnapshots: listCapabilitySnapshots(workspaceId, { missionId, limit: 100 }),
    skillContexts: listSkillContexts(workspaceId, { missionId, limit: 100 }),
    problemModel: visibleProblemModel,
    composition: getComposition(workspaceId, missionId),
    outcomeStatus: mission.outcome_status ?? 'unverified',
    /* The prediction and the outcome side by side, which is the only reason to record either:
       a reader sees what was expected before the run, what the record says now, and whether the
       two agreed. The verdict is 'unknown' when nothing was predicted or nobody verified. */
    expectation: expectationRow ? {
      text: expectationRow.expectation, expectedOutcome: expectationRow.expectedOutcome,
      at: expectationRow.expectationAt, verdict: expectationRow.verdict,
      outcomeStatus: expectationRow.outcomeStatus,
    } : null,
    outcomeVerification: getMissionOutcome(workspaceId, missionId),
    reasoning: visibleReasoning,
    id: mission.id,
    objective: mission.objective,
    status: mission.status,
    summary: mission.summary,
    requestedBy: mission.requested_by,
    correlationId: mission.correlation_id ?? null,
    artifactId: mission.artifact_id,
    createdAt: mission.created_at,
    updatedAt: mission.updated_at,
    tasks: tasks.map((t) => ({
      ...taskView(t),
      agent: t.agent_id && agents.get(t.agent_id) ? { id: t.agent_id, name: agents.get(t.agent_id)!.name, specialization: agents.get(t.agent_id)!.specialization } : null,
      runs: runs.filter((r) => r['task_id'] === t.id).map((r) => ({
        id: r['id'], status: r['status'], attempt: r['attempt'], startedAt: r['started_at'], finishedAt: r['finished_at'],
        summary: r['summary'], evidence: parseJson(r['evidence'] as string, []), issues: parseJson(r['issues'] as string, []),
      })),
    })),
    handoffs: handoffs.map((h) => ({ id: h['id'], taskId: h['task_id'], from: h['from_specialization'], to: h['to_specialization'], contract: parseJson(h['contract'] as string, {}), createdAt: h['created_at'] })),
    artifacts,
  }).value;
}

export function getOsState(workspaceId: string) {
  ensureSeedAgents(workspaceId);
  const db = getOsDb();
  const count = (sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { c: number }).c;
  return {
    agents: count('SELECT COUNT(*) c FROM os_agents WHERE workspace_id = ?', workspaceId),
    missions: {
      total: count('SELECT COUNT(*) c FROM os_missions WHERE workspace_id = ?', workspaceId),
      running: count("SELECT COUNT(*) c FROM os_missions WHERE workspace_id = ? AND status = 'running'", workspaceId),
      awaitingApproval: count("SELECT COUNT(*) c FROM os_missions WHERE workspace_id = ? AND status = 'awaiting_approval'", workspaceId),
      completed: count("SELECT COUNT(*) c FROM os_missions WHERE workspace_id = ? AND status = 'completed'", workspaceId),
      // Partial work is its own state: a mission that read some sources and missed
      // others is not a success and is not counted as one here.
      partial: count("SELECT COUNT(*) c FROM os_missions WHERE workspace_id = ? AND status = 'partial'", workspaceId),
      failed: count("SELECT COUNT(*) c FROM os_missions WHERE workspace_id = ? AND status = 'failed'", workspaceId),
    },
    approvals: {
      pending: count("SELECT COUNT(*) c FROM os_approvals WHERE workspace_id = ? AND status = 'pending'", workspaceId),
    },
    devices: {
      pending: count("SELECT COUNT(*) c FROM os_devices WHERE workspace_id = ? AND status = 'pending'", workspaceId),
      paired: count("SELECT COUNT(*) c FROM os_devices WHERE workspace_id = ? AND status = 'paired'", workspaceId),
    },
    tasks: {
      completed: count("SELECT COUNT(*) c FROM os_tasks WHERE workspace_id = ? AND status = 'completed'", workspaceId),
      failed: count("SELECT COUNT(*) c FROM os_tasks WHERE workspace_id = ? AND status = 'failed'", workspaceId),
      blocked: count("SELECT COUNT(*) c FROM os_tasks WHERE workspace_id = ? AND status = 'blocked'", workspaceId),
    },
    memory: count('SELECT COUNT(*) c FROM os_memory WHERE workspace_id = ?', workspaceId),
    organizations: count('SELECT COUNT(*) c FROM os_organizations WHERE workspace_id = ?', workspaceId),
    projects: count('SELECT COUNT(*) c FROM os_projects WHERE workspace_id = ?', workspaceId),
    artifacts: count('SELECT COUNT(*) c FROM os_artifacts WHERE workspace_id = ?', workspaceId),
  };
}
