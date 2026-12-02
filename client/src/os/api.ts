/**
 * WORA OS — typed client for the OS core (/api/os).
 * Same-origin by default (vite dev proxy / reverse proxy). `VITE_API_URL` is
 * the shared API origin; `VITE_OS_API` can override it for split deployments.
 * Never handles secrets — session/bearer flows are owned by the existing
 * workspace session module.
 */
import { readSessionToken } from '../lib/session.js';
import { resolveApiBase } from '../lib/apiBase.js';

const BASE = resolveApiBase(import.meta.env.VITE_OS_API, import.meta.env.VITE_API_URL);

export class OsApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'OsApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const session = readSessionToken() ?? '';
  const response = await fetch(`${BASE}/api/os${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(session ? { authorization: `Bearer ${session}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    let message = `Request failed (HTTP ${response.status})`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch { /* keep default */ }
    throw new OsApiError(message, response.status);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/* ─── Types ─────────────────────────────────────────────── */
export interface OsState {
  agents: number;
  missions: { total: number; running: number; awaitingApproval: number; completed: number; failed: number };
  tasks: { completed: number; failed: number; blocked: number };
  approvals: { pending: number };
  devices: { pending: number; paired: number };
  memory: number;
  organizations: number;
  projects: number;
  artifacts: number;
}

export interface ApprovalRecord {
  id: string; kind: string; missionId: string | null; taskId: string | null; toolId: string | null;
  actionSummary: string; target?: string; consequences?: string; resourceImpact?: string;
  summaryVersion?: string; reviewDigest?: string; risk: string; actionClass?: 'A' | 'B' | 'C'; scope?: string; payloadDigest?: string;
  expiresAt?: string | null; amountUsd?: number | null;
  toolInput: Record<string, unknown>; requestedBy: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  decisionNote: string; decidedBy: string | null; decidedAt: string | null;
  consumedAt?: string | null; consumedBy?: string | null; createdAt: string;
}

export interface Playbook {
  id: string; name: string; toolId: string; keywords: string[];
  validation: { ok: boolean; detail: string };
  status: 'validated'; successRuns: number; reuseCount?: number; createdFromMission: string | null; createdAt: string; updatedAt: string;
}

export interface AiUsageSummary {
  since: string; days: number; pricingNote: string;
  totals: { calls: number; inputTokens: number; outputTokens: number; costUsd: number };
  byProvider: Array<Record<string, unknown>>;
}

export interface DeviceRecord {
  id: string; name: string; platform: string; status: 'pending' | 'paired' | 'revoked';
  fingerprint: string; permissions: string[];
  grantedCapabilities: string[]; reportedCapabilities: string[];
  resources: Record<string, unknown>; protocolVersion: number;
  online: boolean; capabilitiesAt: string | null;
  createdAt: string; pairedAt: string | null; revokedAt: string | null; lastSeenAt: string | null;
}

export interface Specialization {
  id: string; label: string; description: string;
  skills: string[]; tools: string[]; permissions: string[]; modelTier: string;
}

export interface ToolInfo {
  id: string; name: string; description: string;
  inputSchema: Record<string, unknown>;
  permission: string | null;
  risk: 'low' | 'medium' | 'high';
  environment: string; timeoutMs: number;
}

export interface Agent {
  id: string; name: string; role: string; specialization: string;
  skills: string[]; tools: string[]; permissions: string[];
  status: 'active' | 'paused' | 'archived';
  source: string; instructions: string;
  model: { provider?: string; model?: string };
  limits: { maxTokens?: number; timeoutMs?: number };
  evaluation: string[];
  createdAt: string; updatedAt: string;
}

export interface OsRun {
  id: string; status: string; attempt: number;
  startedAt: string; finishedAt: string | null;
  summary: string;
  evidence: Array<Record<string, unknown>>;
  issues: string[];
}

export interface OsTask {
  id: string; orderIndex: number; title: string; objective: string;
  specialization: string; status: 'created' | 'planned' | 'assigned' | 'running' | 'reviewing' | 'completed' | 'failed' | 'blocked' | 'cancelled';
  agentId: string | null;
  agent: { id: string; name: string; specialization: string } | null;
  dependsOn: string[]; acceptance: string[];
  tool: string | null; toolInput: Record<string, unknown>; fallbackTools?: string[]; detail: string;
  runs: OsRun[]; createdAt: string; updatedAt: string;
}

export interface Handoff {
  id: string; taskId: string; from: string; to: string;
  contract: Record<string, unknown>; createdAt: string;
}

export interface MissionSummary {
  id: string; objective: string;
  status: 'planning' | 'running' | 'paused' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
  summary: string; requestedBy: string; artifactId: string | null;
  outcomeStatus?: OutcomeStatus;
  createdAt: string; updatedAt: string;
}

export type OutcomeStatus = 'verified' | 'partially_verified' | 'unverified' | 'failed' | 'blocked' | 'requires_human_review';

export interface OutcomeVerification {
  missionId: string; workspaceId: string; status: OutcomeStatus;
  checks: Array<{ id: string; kind: string; status: 'passed' | 'failed' | 'not_run'; description: string; evidence: string }>;
  reasons: string[];
  taskEvidence: Array<{ taskId: string; tool: string | null; status: string; verification: string | null; outcome: string }>;
  artifactId: string | null; generatedAt: string;
}

export interface MissionDetail extends MissionSummary {
  tasks: OsTask[];
  handoffs: Handoff[];
  approvals: ApprovalRecord[];
  artifacts: Array<{ id: string; name: string; kind: string; created_at?: string; createdAt?: string }>;
  problemProfile?: ProblemProfile | null;
  problemModel?: UnifiedProblem | null;
  composition?: CompositionRecord | null;
  planVersions?: PlanVersion[];
  planVerification?: { passed: boolean; checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }> };
  verifications?: VerificationRecord[];
  outcomeStatus?: OutcomeStatus;
  outcomeVerification?: OutcomeVerification | null;
  reasoning?: ReasoningModel | null;
}


export type ReasoningMode = 'deterministic' | 'model-assisted' | 'deterministic-fallback';
export interface ReasoningClaim {
  id: string; statement: string; kind: string; active: boolean;
  provenance: { kind: string; sourceId: string; source: string; trust: string; observedAt: string | null; digest: string | null };
  confidence: { value: number; kind: string; note: string }; evidenceIds: string[];
}
export interface ReasoningHypothesis {
  id: string; claimId: string; statement: string; cause: string; status: 'candidate' | 'supported' | 'rejected' | 'undetermined';
  rank: number; score: number; scoreKind: string; assumptions: string[]; evidenceFor: string[]; evidenceAgainst: string[];
  distinguishingTests: string[]; rejectionReason: string | null; revision: number; updatedAt: string;
}
export interface ReasoningCausalEdge {
  id: string; cause: string; effect: string; relation: string; evidenceKind: string; identified: boolean;
  evidenceIds: string[]; confounders: string[]; limitation: string; claimId: string | null;
}
export interface ReasoningInformationNeed {
  id: string; question: string; unknownClaimId: string | null; materiality: string; expectedInformationGain: number;
  cost: { timeMinutes: number; costUsd: number | null; risk: string; reversible: boolean };
  canSelfGather: boolean; recommendedAction: string; rationale: string; status: string;
}
export interface ReasoningMethod {
  id: string; name: string; domain: string; status: string; applies: boolean; reason: string;
  requiredInputs: string[]; assumptions: string[]; expectedOutputs: string[]; limitations: string[];
  evidenceRequirements: string[]; implemented: boolean; externalCapabilityRequired: boolean; gap: string | null; selected: boolean;
}
export interface ProblemStructureForecast {
  intent: boolean; targetVariable: string | null; horizon: { text: string; steps: number | null; unit: string; assumption: string | null } | null;
  observations: number[]; seriesSource: string | null; seriesMalformed: boolean; conflictingRecords: boolean;
  basis: string; requirements: Array<{ id: string; label: string; present: boolean; reason: string }>;
  missingInputs: string[]; canExecute: boolean; assumptions: string[]; extractionNotes: string[];
}
export interface ProblemStructure {
  schemaVersion: string; objectiveDigest: string; kind: string; confidence: number;
  signals: { projection: string[]; temporal: string[]; historical: string[]; target: string[]; negative: string[]; forecast: string[] };
  forecasting: ProblemStructureForecast | null;
  provenance: { kind: string; source: string; trust: string; digest: string };
}

export interface ReasoningModel {
  schemaVersion: string; workspaceId: string | null; missionId: string | null; version: number; parentVersion: number | null;
  mode: ReasoningMode; provider: { name: string; model: string | null; status: string; notice: string };
  objective: string; desiredOutcome: string; problemType: string; domain: string;
  claims: ReasoningClaim[]; hypotheses: ReasoningHypothesis[]; causalGraph: ReasoningCausalEdge[];
  informationNeeds: ReasoningInformationNeed[]; methods: ReasoningMethod[]; contradictions: string[];
  unknowns: string[]; assumptions: string[]; sufficientToProceed: boolean; clarificationQuestion: string | null;
  confidence: { value: number; kind: string; note: string }; limitations: string[];
  changes: Array<{ version: number; kind: string; description: string; invalidatedAssumptionIds: string[]; replanRecommended: boolean; createdAt: string }>;
  baseProblem?: UnifiedProblem | null; problemStructure?: ProblemStructure | null;
  research?: ResearchState;
  createdAt: string;
}
export interface ReasoningSummary {
  schemaVersion: string; mode: ReasoningMode; providerStatus: string; problemType: string; sufficientToProceed: boolean;
  claimCounts: Record<string, number>; hypothesisCount: number; rejectedHypothesisCount: number; causalEdgeCount: number;
  informationNeedCount: number; criticalInformationNeedCount: number; selectedMethod: string | null; gapMethods: string[];
  research?: { needed: boolean; status: ResearchStatus; questionCount: number; sourceCount: number; findingCount: number; unansweredCount: number; conflictCount: number; questions: Array<{ id: string; question: string; materiality: string }>; sources: Array<{ kind: string; locator: string; tool: string }>; limitations: string[] } | null;
  clarificationQuestion: string | null; confidence: { value: number; kind: string; note: string }; limitations: string[];
}

export interface UnifiedProblem {
  schemaVersion: string; objective: string; desiredOutcome: string; successCriteria: string[];
  domain: string; subdomains: string[]; problemTypes: string[];
  facts: Array<{ id: string; statement: string; provenance: string; source: string; confidence: number | null }>;
  evidence: Array<{ id: string; statement: string; provenance: string; source: string; confidence: number | null; memoryId?: string; score?: number }>;
  assumptions: Array<{ id: string; statement: string; provenance: string; source: string; confidence: number | null }>;
  unknowns: string[]; constraints: string[]; dependencies: string[]; resources: string[];
  limits: { timeMs: number | null; costUsd: number | null; note: string };
  risk: string; reversibility: string; uncertainty: string; deterministic: boolean; stochastic: boolean; precision: string;
  approvals: string[]; needs: string[];
  methods: { selected: { name: string; toolId: string | null; guarantee: string } | null; rejected: Array<{ name: string; reason: string; status: string }>; missing: string[]; rationale: string[]; assumptions: string[] };
  confidence: number; provenance: string[]; reasoning?: ReasoningSummary; structure?: ProblemStructure | null; createdAt: string;
}

export interface CompositionNode {
  id: string; title: string; objective: string; role: string; capabilityKind: string; tool: string;
  skillKeys: string[]; agentId: string | null; specialization: string; dependsOn: string[];
  inputs: string[]; outputs: string[]; preconditions: string[]; postconditions: string[];
  permissions: string[]; permissionsApproved: string[]; available: boolean; risk: string;
  costClass: string; latencyClass: string; verification: string[]; fallbackTools: string[]; reason: string;
}

export interface CompositionRecord {
  id: string; workspaceId: string; missionId: string; selectedStrategy: string;
  graph: { schemaVersion: string; objective: string; nodes: CompositionNode[]; edges: Array<{ from: string; to: string; kind: string }>; gaps: Array<{ node: string | null; message: string; missing: string[] }>; explanation: string; createdAt: string };
  strategies: Array<{ id: string; name: string; description: string; nodeIds: string[]; score: number; feasible: boolean; rejectionReason: string | null; assumptions: string[]; metrics: Record<string, number> }>;
  gaps: Array<{ node: string | null; message: string; missing: string[] }>;
  explanation: string; createdAt: string; updatedAt: string;
}

export interface ProblemProfile {
  schemaVersion: string; objective: string; domain: string; plannerTrack: string | null; confidence: number;
  constraints: string[]; dependencies: string[]; resources: string[]; uncertainty: string[];
  successCriteria: string[]; missingInformation: string[]; ambiguity: string[];
  features: Record<string, boolean | number | undefined>;
  algorithmSelection: { status: string; problemKind: string; confidence: number; rationale: string[]; primary: { name: string; toolId: string | null; guarantee: string; limitations: string[] } | null; alternatives: Array<{ name: string; toolId: string | null }>; missingInformation: string[]; warnings: string[] };
  scientific?: ScientificSelection;
  fallback: { strategy: string; reason: string }; source: string;
}

export interface ScientificSelection {
  schemaVersion: string; catalogVersion: string; domain: string | null; domainName: string | null;
  status: string; confidence: number; rationale: string[]; assumptions: string[]; missingInformation: string[];
  method: { algorithmId: string; name: string; toolId: string | null; status: string; guarantee: string; requiredInputs: string[]; outputs: string[]; limitations: string[]; verification: string[] } | null;
  rejectedAlternatives: Array<{ name: string; reason: string; status: string }>;
  gap: { requiredCapability: string; reason: string; suggestedNextStep: string } | null;
}

export interface ApproachTask {
  title: string; objective: string; specialization: string; tool: string | null;
  dependsOn: number[]; acceptance: string[]; detail: string;
}

export type ResearchStatus = 'not-needed' | 'planned' | 'partial' | 'answered' | 'unanswered';

export interface ResearchQuestion {
  id: string;
  question: string;
  parentNeedId: string | null;
  materiality: 'critical' | 'high' | 'medium' | 'low';
  rationale: string;
  searchable: boolean;
}

export interface ResearchSource {
  id: string;
  kind: 'web' | 'memory' | 'tool';
  locator: string;
  tool: string;
  title: string;
  questionIds: string[];
  excerpt?: string;
  retrievedAt?: string | null;
}

export interface ResearchPlan {
  schemaVersion: string;
  needed: boolean;
  status: ResearchStatus;
  objective: string;
  questions: ResearchQuestion[];
  sources: ResearchSource[];
  reason: string;
  limitations: string[];
  maxSources: number;
}

export interface ResearchFinding {
  id: string;
  questionIds: string[];
  sourceId: string | null;
  tool: string;
  url: string | null;
  title: string | null;
  retrievedAt: string;
  status: number | null;
  excerpt: string;
  digest: string;
  truncated: boolean;
  stance: 'supports' | 'contradicts' | 'neutral' | 'unclear';
  strength: 'strong' | 'moderate' | 'weak' | 'none';
  note: string;
}

export interface ResearchSynthesis {
  schemaVersion: string;
  status: ResearchStatus;
  questions: ResearchQuestion[];
  findings: ResearchFinding[];
  answeredQuestionIds: string[];
  unansweredQuestionIds: string[];
  conflicts: Array<{ questionId: string; findingIds: string[]; note: string }>;
  weakEvidence: string[];
  sourcesUsed: string[];
  limitations: string[];
  evidence: Array<{ id?: string; statement: string; kind: string; source: string; confidence?: number; observedAt?: string | null }>;
}

export interface ResearchState {
  plan: ResearchPlan;
  findings: ResearchFinding[];
  synthesis: ResearchSynthesis;
  updatedAt: string;
}

export interface ClarificationQuestion {
  id: string;
  code: 'information' | 'clarification' | 'forecast_data' | 'optimization_data' | 'method_gap' | 'problem_class' | 'capability_gap' | 'risk_approval' | 'domain' | 'research_sources';
  prompt: string;
  rationale: string;
  materiality: 'critical' | 'high' | 'medium' | 'low';
  blocking: boolean;
  fields: string[];
  source: 'reasoning' | 'planner' | 'method-catalog';
}

export interface ClarificationPlan {
  schemaVersion: string;
  questions: ClarificationQuestion[];
  criticalCount: number;
  requiresAnswers: boolean;
  canProceed: boolean;
  summary: string;
}

export interface ClarificationAnswer { questionId: string; answer: string }


export interface AdaptiveMethodHistory {
  attempts: number; verified: number; failed: number; neutral?: number; successRate: number; averageDurationMs: number | null;
  trustedAttempts?: number; untrustedAttempts?: number; operationalAttempts?: number;
  matchingAttempts?: number; matchingVerified?: number; matchingFailed?: number;
  successWeight?: number; failureWeight?: number; smoothedSuccess?: number;
  evidenceConfidence?: number; historyFit?: number;
  failureBreakdown?: Record<string, number>; explanation?: string[];
  recent?: Array<{ id: string; outcome: string; trusted: boolean; confidence: number; contextDigest: string; createdAt: string; status: string }>;
}
export interface AdaptiveMethodCandidate {
  toolId: string; algorithmId: string; kind: string; name: string; eligible: boolean; executablePlan: boolean;
  score: number; structureFit: number; inputFit: number; dataQuality: number; verificationFit: number;
  textFit: number; historyFit: number; costFit: number;
  history: AdaptiveMethodHistory;
  evidenceConfidence: number; selectionConfidence: number; inputCompatibility: number; historicalInfluence: string | null;
  reasons: string[]; rejectionReason: string | null; requiredInputs: string[]; verification: string[];
  guarantee: string; limitations: string[];
}
export interface AdaptiveMethodDecision {
  schemaVersion: string; objectiveDigest: string; scientificRequired: boolean; structureKinds: string[];
  branches: Array<{ index: number; modelDigest: string | null; shapeKind: string | null; candidates: AdaptiveMethodCandidate[]; selected: AdaptiveMethodCandidate | null; rejected: AdaptiveMethodCandidate[]; rationale: string; missingInformation: string[]; research: unknown | null }>;
  candidates: AdaptiveMethodCandidate[]; selected: AdaptiveMethodCandidate | null; rejected: AdaptiveMethodCandidate[];
  rationale: string; assumptions: string[]; missingInformation: string[]; research: { status: string; requirement: string | null; candidates: Array<{ name: string; implementation: string; theoreticalFit: number; rationale: string; limitations: string[]; evidenceNeeded: string[]; benchmarkBaseline: string }>; benchmarkPlan: string[]; limitations: string[]; inventedAlgorithmClaim: false } | null;
  confidence: number; evidenceConfidence: number; policy: string;
}

export interface ApproachPreview {
  problem: ProblemProfile;
  plan: ApproachTask[];
  requirements: Array<{ id: string; capability: string; label: string; taskTitle: string; requiredTools: string[]; requiredPermissions: string[]; risk: string }>;
  team: {
    strategy: string; explanation: string;
    team: Array<{ agentId: string; name: string; specialization: string; capabilities: string[]; confidence: number }>;
    gaps: Array<{ taskIndex: number; taskTitle: string; capability: string; reason: string }>;
  };
  clarifications?: ClarificationPlan;
  research?: ResearchPlan;
  adaptive?: AdaptiveMethodDecision;
}

export interface FormalTask {
  index: number; title: string; goal: string; subgoals: string[]; preconditions: string[]; effects: string[];
  constraints: string[]; resources: { tool: string | null; permissions: string[]; agentSpecialization: string };
  uncertainty: { risk: 'low' | 'medium' | 'high'; note: string }; estimatedCost: number; dependsOn: number[];
}

export interface PlanProvenance {
  source: 'model' | 'deterministic';
  provider: string | null; model: string | null; latencyMs: number; fallbackReason: string | null;
  validationErrors: string[]; promptHash: string | null; modelPlanAccepted: boolean;
  assumptions?: string[]; risks?: string[];
}
export interface PlannerStatus { configured: boolean; provider: string | null; model: string | null; baseUrlHost: string | null; reason: string | null }
export interface PlanVersion {
  id: string; workspaceId: string; missionId: string; version: number; strategy: string;
  plan: { schemaVersion: string; strategy: string; tasks: FormalTask[]; order: number[]; criticalPath: number[]; metrics: { totalCost: number; maxRisk: string; uncertaintyCount: number; taskCount: number; depth: number }; assumptions: string[]; limitations: string[] };
  comparison: unknown; reason: string; actor: string; planner?: PlanProvenance | null; createdAt: string;
}

export interface TaskLease { taskId: string; missionId: string; workspaceId: string; ownerId: string; acquiredAt: string; heartbeatAt: string; expiresAt: number; updatedAt: string }
export interface TaskCheckpoint { id: string; taskId: string; missionId: string; workspaceId: string; runId: string; attempt: number; status: string; outputDigest: string; evidenceDigest: string; checkpoint: unknown; createdAt: string; updatedAt: string }
export interface VerificationRecord { id: string; missionId: string; taskId: string; runId: string; result: string; independence: string; verifier: string; failureReason: string; checks: Array<{ id: string; kind: string; description: string; status: string; evidence?: string }>; createdAt: string }
export interface ExecutionLimits { maxConcurrentTasks: number; leaseTtlMs: number; maxAttempts: number }

export interface Lesson {
  id: string; workspaceId: string; missionId: string | null; taskId: string | null; title: string; content: string;
  evidence: unknown[]; status: 'candidate' | 'tested' | 'promoted' | 'rejected' | 'revoked'; confidence: number; version: number;
  provenance: string; createdBy: string; promotedBy: string | null; promotedAt: string | null; memoryId: string | null;
  revokedBy: string | null; revokedAt: string | null; revocationReason: string; outcomeCount: number; successCount: number; effectiveness: number;
  createdAt: string; updatedAt: string;
}
export interface LessonEvent { id: string; workspaceId: string; lessonId: string; action: string; actor: string; detail: unknown; createdAt: string }
export interface BenchmarkResult { id: string; name: string; toolId: string; problemClass: string; correctness: boolean; quality: number | null; timeMs: number; toolCalls: number; reference: string; alternatives: string[]; limitations: string[]; evidence: Record<string, unknown> }
export interface BenchmarkRun { id: string; workspaceId: string; suiteVersion: string; results: BenchmarkResult[]; summary: { total: number; passed: number; failed: number; totalMs: number; deterministicFixtures: number }; createdAt: string }

export interface ScheduleRequest {
  employees: Array<{ id: string; name: string; hourlyCost: number; availability: string[]; maxAssignments?: number }>;
  shifts: Array<{ id: string; name: string; demand: number }>;
}

export interface ScheduleResult {
  status: string; feasible: boolean; totalCost: number | null;
  assignments: Array<{ employeeId: string; employeeName: string; shiftId: string; shiftName: string; hourlyCost: number }>;
  perShift: Array<{ shiftId: string; shiftName: string; demand: number; assigned: number; meetsDemand: boolean; employees: string[] }>;
  unassignedEmployees: string[];
  validation: string[];
  lp: string;
}

export interface MonteCarloResult {
  simulated: boolean; method: string; trials: number; seed: number;
  mean: number; stddev: number; p10: number; p50: number; p90: number; min: number; max: number;
  histogram: Array<{ from: number; to: number; count: number }>;
  disclaimer: string;
}

export interface GraphEdgeInput { from: string; to: string; weight: number; id?: string }
export interface ShortestPathRequest {
  nodes?: string[];
  edges: GraphEdgeInput[];
  start: string;
  goal: string;
  directed?: boolean;
  heuristic?: Record<string, number>;
  algorithm?: 'auto' | 'dijkstra' | 'a_star';
}
export interface ScientificVerificationCheck { id: string; description: string; status: 'passed' | 'failed'; evidence: string }
export interface ScientificVerificationResult { passed: boolean; checks: ScientificVerificationCheck[]; failures: string[]; tolerance?: number }
export interface ShortestPathResult {
  schemaVersion: string;
  status: 'optimal' | 'no_path' | 'not_verified';
  algorithm: 'dijkstra' | 'a_star';
  path: string[];
  edgeIds: string[];
  totalCost: number | null;
  baselineCost: number | null;
  expanded: number;
  visited: string[];
  heuristicUsed: boolean;
  verification: ScientificVerificationResult;
  limitations: string[];
}
export interface ScientificFormulationResult {
  schemaVersion: string;
  kind: string;
  problemClass: string;
  decisionVariables: string[];
  inputData: string[];
  objective: string;
  constraints: string[];
  assumptions: string[];
  feasibilityConditions: string[];
  uncertainty: string;
  solver: string;
  expectedOutputs: string[];
  verification: string[];
  missingInputs: string[];
  executable: boolean;
  model: unknown;
  digest: string;
  limitations: string[];
}

export type AdvancedProblemKind =
  | 'max_flow' | 'min_cost_flow' | 'bipartite_matching' | 'tsp' | 'vrp'
  | 'pareto_multi_objective' | 'bayesian_inference' | 'queue_simulation' | 'scenario_comparison';

export interface AdvancedSolverResult {
  status: string;
  verification: ScientificVerificationResult;
  limitations?: string[];
  [key: string]: unknown;
}

export interface DecisionResult {
  ranking: Array<{ name: string; score: number }>;
  winner: string;
  robust: boolean;
  perturbationNotes: string[];
  methodology: string;
}

export interface Organization {
  id: string; name: string; objective: string; template: string;
  departments: Array<{ id: string; name: string; mission: string; managerRole: string; kpis: string[] }>;
  leadership: Array<{ title: string; agentId: string | null }>;
  createdAt: string;
}

export interface OrgBuildResult {
  organizationId: string; name: string; template: string;
  projectId: string; kickoffMissionId: string;
  departments: Organization['departments'];
  agentsCreated: number; agentsReused: number;
  reporting: Array<{ from: string; to: string }>;
}
export interface RecoveryReport {
  workspaceId: string; interruptedMissions: number; blockedTasks: number;
  activeLeases: number; expiredLeases: number; startedCheckpoints: number;
  pendingApprovals: number; resumable: boolean;
}

export interface RuntimeStatus {
  mode: string; durableStore: boolean; missionLease: boolean; taskLeases: boolean;
  checkpoints: boolean; independentWorkers: string; limitations: string[];
  limits: ExecutionLimits; recovery: RecoveryReport; activeLeases: number;
  activeMissionLeases: number; runnableMissions: Array<{ id: string; status: string }>;
  cloud?: {
    operational: boolean; isolated: boolean; selected: string | null;
    activeSessions: number; failedSessions: number;
    providers: Array<{ id: string; label: string; operational: boolean; isolated: boolean; reason: string }>;
  };
  browser?: { available: boolean; executable: string | null; reason: string };
}

export interface MigrationStatus {
  version: number;
  applied: Array<{ version: number; name: string; appliedAt: string; rolledBackAt: string | null }>;
  pending: number[];
}

export interface MetricsSnapshot { counters: Record<string, number>; gauges: Record<string, number>; histograms?: Record<string, unknown> }

/* ─── Endpoints ─────────────────────────────────────────── */

export interface ResearchDossierSource {
  id: string; citation: string; url: string; title: string; host: string;
  status: number | null; retrievedAt: string | null; digest: string | null;
  credibility: { score: number; tier: 'high' | 'medium' | 'low' | 'untrusted'; reasons: string[] };
  error: string | null;
}
export interface ResearchDossierClaim {
  id: string; questionId: string | null; statement: string; citation: string;
  sourceUrl: string; stance: string; confidence: number; digest: string;
}
export interface ResearchDossierContradiction {
  id: string; questionId: string; citationIds: string[]; note: string;
  kind: 'stance' | 'numeric'; severity: string;
}
export interface SearchProviderStatus { id: string; label: string; kind: string; configured: boolean; requiresKey: boolean; limitations: string[] }
export interface SearchHit { providerId: string; title: string; url: string; snippet: string; publishedAt: string | null; score: number }
export interface DiscoveredSource extends SearchHit { id: string; digest: string }
export interface SourceDiscovery {
  schemaVersion: string; objective: string; queries: string[];
  providers: SearchProviderStatus[];
  attempts: Array<{ providerId: string; query: string; status: 'ok' | 'failed'; resultCount: number; error: string | null }>;
  results: SearchHit[]; selected: DiscoveredSource[]; limitations: string[]; generatedAt: string;
}
export interface DiscoveryRecord {
  id: string; workspaceId: string; objective: string; status: 'proposed' | 'mission_created' | 'failed' | 'abandoned';
  score: number; rationale: string; evidence: Array<Record<string, unknown>>; sources: DiscoveredSource[];
  missionId: string | null; createdBy: string; createdAt: string; updatedAt: string;
}
export interface PersonalAutonomyState {
  workspaceId: string; enabled: boolean; reason: string; cycles: number; failures: number;
  lastTickAt: string | null; nextTickAt: string | null;
  settings: { maxDaily: number; cooldownMs: number; maxActive: number }; createdAt: string; updatedAt: string;
}
export interface AutonomySnapshot {
  schemaVersion: string; state: PersonalAutonomyState; discoveries: DiscoveryRecord[]; activeMissions: number;
  limits: { dailyCreated: number; cooldownMs: number; maxDaily: number; maxActive: number }; limitations: string[];
}
export interface EngineeringBenchmarkComparison {
  spec: { script: string; metric: string; direction?: 'increase' | 'decrease'; minDelta?: number; args?: string[] };
  baseline: number | null; candidate: number | null; delta: number | null; passed: boolean; evidence: string;
}
export interface EngineeringCycle {
  id: string; workspaceId: string; objective: string; hypothesis: string;
  status: 'verified-candidate' | 'pr-opened' | 'failed'; branch: string | null; candidatePath: string | null;
  prUrl: string | null; diff: string; changedFiles: string[];
  checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }>;
  benchmark: null | { before: { summary: { total: number; passed: number; failed: number } } | null; after: unknown; comparison?: EngineeringBenchmarkComparison | null };
  evidence: Record<string, unknown>; createdAt: string; updatedAt: string;
}
export interface ExperimentMetric {
  name: string; definition: string; direction: 'increase' | 'decrease';
  baseline: number; treatment: number; delta: number; passed: boolean;
}
export interface ResearchExperiment {
  schemaVersion: string; id: string; workspaceId: string; dossierId: string; missionId: string | null;
  kind: 'citation_coverage_ablation'; status: 'completed' | 'failed'; question: string; hypothesis: string;
  design: Record<string, unknown>; metrics: ExperimentMetric[]; result: 'supported' | 'rejected' | 'inconclusive';
  evidence: Record<string, unknown>; reproducible: Record<string, unknown>; limitations: string[];
  createdAt: string; updatedAt: string;
}
export interface KnowledgeRecord {
  id: string; workspaceId: string; kind: string; title: string; content: string; provenance: string;
  sourceUrl: string | null; sourceDigest: string | null; confidence: number;
  status: 'candidate' | 'active' | 'revoked'; relatedType: string; relatedId: string;
  evidence: Record<string, unknown>; createdAt: string; updatedAt: string;
}
export interface GlobalRoadmapItem {
  id: string; area: string; title: string; need: string; status: string; priority: number;
  evidence: Record<string, unknown>; createdAt: string; updatedAt: string;
}
export interface GlobalRoadmap {
  schemaVersion: string; generatedAt: string; workspaceId: string; items: GlobalRoadmapItem[];
  counts: Record<string, number>; limitations: string[];
}
export interface ResearchDossier {
  schemaVersion: string; id: string; workspaceId: string; version: number; objective: string;
  status: 'completed' | 'partial' | 'failed'; missionId: string; missionStatus: string; createdAt: string;
  plan: ResearchPlan; questions: ResearchQuestion[]; sources: ResearchDossierSource[]; claims: ResearchDossierClaim[];
  contradictions: ResearchDossierContradiction[]; answeredQuestionIds: string[]; unansweredQuestionIds: string[];
  limitations: string[]; reportMarkdown: string;
  sourceDiscovery?: SourceDiscovery | null;
  provenance: { missionId: string; taskIds: string[]; sourceUrls: string[]; generatedAt: string };
}
export interface ResearchDossierSummary {
  id: string; objective: string; status: 'completed' | 'partial' | 'failed'; version: number;
  sourceCount: number; claimCount: number; contradictionCount: number; createdAt: string; missionId: string;
}
export interface AlphaDemoTaskResult { id: string; title: string; tool: string | null; status: string }
export interface AlphaDemoResult {
  ok: boolean; workspaceId: string; missionId: string; status: string; tasks: AlphaDemoTaskResult[];
  research: { title: string; url: string; documentArtifactId: string; screenshotArtifactId: string; markdownBytes: number };
  implementation: { bytes: number; artifactId: string | null };
  tests: { exitCode: number; stdout: string; artifactIds: string[] };
  verifications: Array<{ id: string; taskId: string; result: string; checks: string[] }>;
}
export type ResearchProgramStatus = 'draft' | 'active' | 'paused' | 'completed' | 'cancelled';
export type ResearchWorkstreamStatus = 'planned' | 'active' | 'blocked' | 'completed';
export interface ResearchWorkstream {
  id: string; title: string; objective: string; specialization: string;
  dependsOn: string[]; missionIds: string[];
  status: ResearchWorkstreamStatus;
  deliverables: string[]; createdAt: string; updatedAt: string;
}
export interface ResearchProgram {
  schemaVersion: '1.0'; id: string; workspaceId: string; title: string; objective: string;
  successCriteria: string[]; status: ResearchProgramStatus; workstreams: ResearchWorkstream[];
  version: number; createdAt: string; updatedAt: string;
}


export interface SchedulerTickView {
  id: string; workspaceId: string; schedulerId: string; workerBootId: string; pid: number;
  startedAt: string; completedAt: string | null; status: 'running' | 'completed' | 'failed';
  outcome: string; attempted: number; completed: number; failed: number; skipped: number;
  budgetStopped: number; resourceStopped: number; researchActed: boolean; autonomyActed: boolean;
  briefingActed: boolean; experimentActed: boolean; asiExperimentActed: boolean; error: string;
  durationMs: number | null;
  resource: {
    capturedAt: string; cpuUserMs: number | null; cpuSystemMs: number | null; uptimeMs: number | null;
    rssBytes: number | null; heapUsedBytes: number | null; heapTotalBytes: number | null; externalBytes: number | null;
    constrainedMemoryBytes: number | null; diskTotalBytes: number | null; diskFreeBytes: number | null; diskUsedBytes: number | null;
    dbBytes: number | null; researchActiveCycles: number | null; researchActiveRuns: number | null;
    researchRuntimeMinutesToday: number | null; aiRequestsToday: number | null; aiTokensToday: number | null;
    aiCostUsdToday: number | null; unavailable: Array<{ field: string; reason: string }>;
  };
}
export interface SchedulerTickStatusView {
  schemaVersion: '1.0'; generatedAt: string; workspaceId: string; configured: boolean;
  liveness: 'not_started' | 'alive' | 'executing' | 'stale'; intervalMs: number; staleAfterMs: number;
  latest: SchedulerTickView | null; latestStartedAt: string | null; latestCompletedAt: string | null;
  latestAgeMs: number | null; currentGapMs: number | null; longestGapMs: number; restartCount: number;
  completedTicks: number; failedTicks: number; runningTicks: number;
  recentTicks: Array<Pick<SchedulerTickView, 'id' | 'startedAt' | 'completedAt' | 'status' | 'outcome' | 'attempted' | 'completed' | 'failed' | 'researchActed' | 'resourceStopped'>>;
  notes: string[];
}
export interface ResourceTrendView {
  windowStart: string; windowEnd: string; sampleCount: number; elapsedMs: number;
  cpuMsDelta: number | null; cpuPercent: number | null;
  rssBytesStart: number | null; rssBytesEnd: number | null; rssGrowthBytes: number | null;
  diskUsedBytesStart: number | null; diskUsedBytesEnd: number | null; diskGrowthBytes: number | null;
  dbBytesStart: number | null; dbBytesEnd: number | null; dbGrowthBytes: number | null;
}
export interface ResourceObservabilityView {
  schemaVersion: '1.0'; generatedAt: string; workspaceId: string;
  source: 'latest-scheduler-tick' | 'api-process-fallback';
  liveness: 'not_started' | 'alive' | 'executing' | 'stale';
  worker: SchedulerTickView['resource'] | null;
  apiProcess: SchedulerTickView['resource'];
  latestTick: SchedulerTickView | null;
  trend: ResourceTrendView | null;
  pressure: { blocked: boolean; reasons: string[]; thresholds: { minFreeDiskMb: number; maxRssMb: number | null } };
  restartCount: number; unavailable: Array<{ field: string; reason: string }>;
}
export interface OperationsSnapshot {
  schemaVersion: '1.0'; generatedAt: string; workspaceId: string; control: 'running' | 'paused' | 'stopped';
  autonomy: PersonalAutonomyState;
  scheduler: { executor: string; durableStore: boolean; missionLeases: boolean; taskLeases: boolean; checkpoints: boolean; activeMissionLeases: number; activeTaskLeases: number; limits: ExecutionLimits; ticks: SchedulerTickStatusView; resources: ResourceObservabilityView };
  queue: { missions: Record<string, number>; tasks: Record<string, number>; pendingObjectives: number; activeMissionIds: string[] };
  objectives: Array<{ id: string; objective: string; score: number; status: string; sourceCount: number }>;
  recovery: RecoveryReport;
  continuous: {
    id: string | null; startedAt: string | null; lastHeartbeatAt: string | null;
    longestGapMs: number; durationMs: number; cycles: number;
    status: 'running' | 'stale' | 'stopped' | 'not_started';
    health: 'healthy' | 'delayed' | 'stale' | 'stopped' | 'not_started';
    healthy: boolean; heartbeatAgeMs: number | null; expectedIntervalMs: number; staleAfterMs: number;
    notes: string;
  };
  persistence: { durableStore: boolean; databasePath: string; backupDirectoryExists: boolean };
  blockers: Array<{ source: string; detail: string; at: string }>;
  limitations: string[];
}

export type ReadinessStatus = 'verified' | 'configured-but-unverified' | 'unavailable' | 'disabled';
export interface ReadinessItem {
  id: string; label: string; required: boolean; status: ReadinessStatus;
  summary: string; evidence: string[]; blockers: string[]; details?: Record<string, unknown>;
}
export interface OperationalReadinessReport {
  schemaVersion: '1.0'; generatedAt: string; workspaceId: string;
  overall: 'ready' | 'degraded' | 'blocked'; control: 'running' | 'paused' | 'stopped';
  counts: Record<ReadinessStatus, number>; items: ReadinessItem[];
  ownerActions: string[]; limitations: string[];
}

export interface ModelRegistrySnapshot {
  schemaVersion: '1.0'; generatedAt: string;
  providers: Array<{ id: string; label: string; kind: 'cloud' | 'local'; configured: boolean; reachable: boolean; modelCount: number; reason: string; discovery: string }>;
  models: Array<{ id: string; provider: string; label: string; capabilities: string[]; status: 'verified' | 'configured_unverified' | 'blocked' | 'not_configured'; detail: string }>;
  planner: { configured: boolean; provider: string | null; model: string | null; reason: string | null };
  deterministicFallback: boolean; limitations: string[];
}

export interface BriefingRecord {
  id: string; scheduledFor: string; timezone: string; status: string; summary: string;
  sections: { accomplishments: string[]; research: string[]; models: string[]; engineering: string[]; missions: string[]; health: string[]; failures: string[]; priorities: string[]; ownerActions: string[] };
  deliveryStatus: string; deliveryError: string | null; attempts: number; deliveredAt: string | null; createdAt: string;
}

export interface VoiceStatus {
  provider: string | null; configured: boolean; delivery: 'ready' | 'blocked'; missing: string[];
  publicWebhookConfigured: boolean; ownerPhoneConfigured: boolean;
  lastCall: Record<string, unknown> | null; limitations: string[]; timezone?: string; scheduleHour?: number; next?: { iso: string; local: string };
}

export interface CapabilityCandidate {
  id: string; name: string; sourceUrl: string; kind: string; status: string; relevance: number;
  securityNotes: string[]; decisionReason: string; createdAt: string;
}

export const osApi = {
  state: () => request<OsState>('/state'),
  runtimeStatus: () => request<RuntimeStatus>('/runtime/status'),
  recovery: () => request<RecoveryReport>('/recovery'),
  migrations: () => request<MigrationStatus>('/migrations'),
  metrics: () => request<MetricsSnapshot>('/metrics'),
  specializations: () => request<Specialization[]>('/specializations'),
  tools: () => request<ToolInfo[]>('/tools'),
  sampleEmployeeSchedule: () => request<{ sample: boolean; employees: ScheduleRequest['employees']; shifts: ScheduleRequest['shifts']; note: string }>('/sample/employee-schedule'),

  agents: (query = '') => request<Agent[]>(`/agents${query ? `?query=${encodeURIComponent(query)}` : ''}`),
  createAgent: (body: { name: string; role: string; specialization: string; skills?: string[]; instructions?: string }) =>
    request<Agent>('/agents', { method: 'POST', body: JSON.stringify(body) }),
  updateAgent: (id: string, body: Partial<Pick<Agent, 'status' | 'name' | 'role' | 'skills' | 'instructions'>>) =>
    request<Agent>(`/agents/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteAgent: (id: string) => request<void>(`/agents/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  researchDossiers: (limit = 50) => request<{ dossiers: ResearchDossierSummary[] }>(`/research/dossiers?limit=${limit}`),
  researchDossier: (id: string) => request<ResearchDossier>(`/research/dossiers/${encodeURIComponent(id)}`),
  createResearchDossier: (body: { objective: string; urls?: string[]; autoDiscover?: boolean }) =>
    request<ResearchDossier>('/research/dossiers', { method: 'POST', body: JSON.stringify(body) }),
  searchProviders: () => request<{ providers: SearchProviderStatus[]; queryRefinement: string[] }>('/research/providers'),
  discoverSources: (objective: string, maxSources = 5) =>
    request<SourceDiscovery>(`/research/search?objective=${encodeURIComponent(objective)}&maxSources=${maxSources}`),
  autonomyState: () => request<AutonomySnapshot>('/autonomy'),
  engineeringCycles: (limit = 20) => request<{ cycles: EngineeringCycle[] }>(`/improvement/cycles?limit=${limit}`),
  researchExperiments: (limit = 50, dossierId?: string) => request<{ experiments: ResearchExperiment[] }>(`/research/experiments?limit=${limit}${dossierId ? `&dossierId=${encodeURIComponent(dossierId)}` : ''}`),
  runDossierExperiment: (id: string, force = false) => request<ResearchExperiment>(`/research/dossiers/${encodeURIComponent(id)}/experiment`, { method: 'POST', body: JSON.stringify({ force }) }),
  knowledge: (query = '', kind?: string) => request<{ knowledge: KnowledgeRecord[]; snapshot: { counts: Record<string, number>; statuses: Record<string, number> } }>(`/knowledge?limit=100${query ? `&q=${encodeURIComponent(query)}` : ''}${kind ? `&kind=${encodeURIComponent(kind)}` : ''}`),
  globalRoadmap: () => request<GlobalRoadmap>('/global/roadmap'),
  refreshGlobalRoadmap: () => request<GlobalRoadmap>('/global/roadmap/refresh', { method: 'POST', body: '{}' }),
  runGlobalResearch: (topics?: string[]) => request<{ cycle: { id: string; topics: string[]; discoveries: DiscoveryRecord[]; failures: string[] }; roadmap: GlobalRoadmap }>('/global/research', { method: 'POST', body: JSON.stringify(topics?.length ? { topics } : {}) }),
  testLocalModel: (provider: 'ollama' | 'local-openai', model: string, prompt: string) => request<{ configured: boolean; reachable: boolean; latencyMs: number | null; responseExcerpt: string | null; error: string | null; responseDigest: string | null }>('/models/inference-test', { method: 'POST', body: JSON.stringify({ provider, model, prompt }) }),
  enableAutonomy: (settings?: Partial<{ maxDaily: number; cooldownMs: number; maxActive: number }>) =>
    request<PersonalAutonomyState>('/autonomy/enable', { method: 'POST', body: JSON.stringify(settings ?? {}) }),
  pauseAutonomy: (reason?: string) =>
    request<PersonalAutonomyState>('/autonomy/pause', { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) }),
  runDiscoveryCycle: (topics?: string[]) =>
    request<{ id: string; topics: string[]; discoveries: DiscoveryRecord[]; failures: string[]; createdAt: string }>('/autonomy/discover', { method: 'POST', body: JSON.stringify(topics?.length ? { topics } : {}) }),
  runAutonomyTick: (force = false) =>
    request<{ acted: boolean; reason: string; discovery?: DiscoveryRecord; missionId?: string; dossierStatus?: string; experimentId?: string; experimentResult?: string }>('/autonomy/tick', { method: 'POST', body: JSON.stringify({ force }) }),
  abandonDiscovery: (id: string, reason?: string) =>
    request<DiscoveryRecord>(`/autonomy/discoveries/${encodeURIComponent(id)}/abandon`, { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) }),
  operations: () => request<OperationsSnapshot>('/operations'),
  operationsReadiness: () => request<OperationalReadinessReport>('/operations/readiness'),
  pauseOperations: (reason?: string) => request<{ control: string; state: PersonalAutonomyState }>('/operations/pause', { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) }),
  resumeOperations: (reason?: string) => request<{ control: string; state: PersonalAutonomyState }>('/operations/resume', { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) }),
  stopOperations: (reason?: string) => request<{ control: string; state: PersonalAutonomyState; cancelled: string[]; researchCycle?: { cancelled: boolean; cycleId: string | null; releasedFencing: number | null; runLeasesClosed: number; backlogReleased: number; reason: string } }>('/operations/stop', { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) }),
  modelRegistry: () => request<ModelRegistrySnapshot>('/models/registry'),
  probeModels: () => request<ModelRegistrySnapshot>('/models/probe', { method: 'POST', body: '{}' }),
  voiceStatus: () => request<VoiceStatus>('/voice/status'),
  briefings: (limit = 20) => request<{ briefings: BriefingRecord[]; latest: BriefingRecord | null }>(`/briefings?limit=${limit}`),
  runBriefing: (deliver = false) => request<{ briefing: BriefingRecord; delivery: Record<string, unknown> | null }>('/briefings/run', { method: 'POST', body: JSON.stringify({ deliver }) }),
  capabilityCandidates: (limit = 50) => request<{ candidates: CapabilityCandidate[] }>(`/capabilities/candidates?limit=${limit}`),
  discoverCapabilities: (topics?: string[]) => request<{ candidates: CapabilityCandidate[]; failures: string[] }>('/capabilities/discover', { method: 'POST', body: JSON.stringify(topics?.length ? { topics } : {}) }),
  evaluateCapability: (id: string) => request<CapabilityCandidate>(`/capabilities/candidates/${encodeURIComponent(id)}/evaluate`, { method: 'POST', body: '{}' }),
  decideCapability: (id: string, decision: 'adopt' | 'reject' | 'monitor', reason: string) => request<CapabilityCandidate>(`/capabilities/candidates/${encodeURIComponent(id)}/decision`, { method: 'POST', body: JSON.stringify({ decision, reason }) }),
  runAlphaDemo: () => request<AlphaDemoResult>('/system/alpha-demo', { method: 'POST', body: '{}' }),
  researchPrograms: (limit = 50) => request<{ programs: ResearchProgram[] }>(`/research-programs?limit=${limit}`),
  researchProgram: (id: string) => request<ResearchProgram>(`/research-programs/${encodeURIComponent(id)}`),
  createResearchProgram: (body: { title: string; objective: string; successCriteria?: string[] }) =>
    request<ResearchProgram>('/research-programs', { method: 'POST', body: JSON.stringify(body) }),
  updateResearchProgram: (id: string, expectedVersion: number, patch: { title?: string; objective?: string; successCriteria?: string[]; status?: ResearchProgramStatus }) =>
    request<ResearchProgram>(`/research-programs/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ expectedVersion, ...patch }) }),
  addResearchWorkstream: (id: string, expectedVersion: number, workstream: { title: string; objective: string; specialization: string; dependsOn?: string[]; deliverables?: string[] }) =>
    request<ResearchProgram>(`/research-programs/${encodeURIComponent(id)}/workstreams`, { method: 'POST', body: JSON.stringify({ expectedVersion, workstream }) }),
  updateResearchWorkstream: (id: string, workstreamId: string, expectedVersion: number, status: ResearchWorkstream['status']) =>
    request<ResearchProgram>(`/research-programs/${encodeURIComponent(id)}/workstreams/${encodeURIComponent(workstreamId)}`, { method: 'PATCH', body: JSON.stringify({ expectedVersion, status }) }),
  linkResearchMission: (id: string, workstreamId: string, expectedVersion: number, missionId: string) =>
    request<ResearchProgram>(`/research-programs/${encodeURIComponent(id)}/workstreams/${encodeURIComponent(workstreamId)}/missions`, { method: 'POST', body: JSON.stringify({ expectedVersion, missionId }) }),

  planner: () => request<PlannerStatus>('/planner'),
  missions: () => request<MissionSummary[]>('/missions'),
  mission: (id: string) => request<MissionDetail>(`/missions/${encodeURIComponent(id)}`),
  executeMission: (id: string, concurrency?: number) => request<MissionDetail>(`/missions/${encodeURIComponent(id)}/execute`, { method: 'POST', body: JSON.stringify(concurrency ? { concurrency } : {}) }),
  resumeMission: (id: string) => request<MissionDetail>(`/missions/${encodeURIComponent(id)}/resume`, { method: 'POST', body: '{}' }),
  pauseMission: (id: string) => request<MissionDetail>(`/missions/${encodeURIComponent(id)}/pause`, { method: 'POST', body: '{}' }),
  cancelMission: (id: string) => request<MissionDetail>(`/missions/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' }),
  missionLeases: (id: string) => request<TaskLease[]>(`/missions/${encodeURIComponent(id)}/leases`),
  taskCheckpoints: (id: string) => request<TaskCheckpoint[]>(`/tasks/${encodeURIComponent(id)}/checkpoints`),
  missionPlans: (id: string) => request<PlanVersion[]>(`/missions/${encodeURIComponent(id)}/plans`),
  replanMission: (id: string, reason: string) => request<PlanVersion>(`/missions/${encodeURIComponent(id)}/replan`, { method: 'POST', body: JSON.stringify({ reason }) }),
  missionVerifications: (id: string) => request<VerificationRecord[]>(`/missions/${encodeURIComponent(id)}/verifications`),
  missionOutcome: (id: string) => request<OutcomeVerification>(`/missions/${encodeURIComponent(id)}/outcome`),
  missionReasoning: (id: string) => request<ReasoningModel>(`/missions/${encodeURIComponent(id)}/reasoning`),
  missionReasoningVersions: (id: string) => request<Array<{ id: string; version: number; parentVersion: number | null; mode: string; createdAt: string; model: ReasoningModel }>>(`/missions/${encodeURIComponent(id)}/reasoning/versions`),
  addReasoningEvidence: (id: string, evidence: Array<{ statement: string; kind?: 'user-fact' | 'assumption'; source?: string }>) => request<{ model: ReasoningModel; change: Record<string, unknown> }>(`/missions/${encodeURIComponent(id)}/reasoning/evidence`, { method: 'POST', body: JSON.stringify({ evidence }) }),
  reasonProblem: (body: { objective: string; track?: string; useModel?: boolean; evidence?: Array<{ statement: string; kind?: 'user-fact' | 'assumption' }> }) => request<ReasoningModel>('/problems/reason', { method: 'POST', body: JSON.stringify(body) }),
  understandProblem: (objective: string, track?: string) => request<ProblemProfile>('/problems/understand', { method: 'POST', body: JSON.stringify({ objective, ...(track ? { track } : {}) }) }),
  previewApproach: (objective: string, track?: string) =>
    request<ApproachPreview>('/capabilities/analyze', { method: 'POST', body: JSON.stringify({ objective, ...(track ? { track } : {}) }) }),
  clarifyProblem: (objective: string, track?: string, answers?: Record<string, string>) =>
    request<ClarificationPlan>('/problems/clarify', { method: 'POST', body: JSON.stringify({ objective, ...(track ? { track } : {}), ...(answers && Object.keys(answers).length ? { answers } : {}) }) }),
  planResearch: (objective: string, track?: string, urls?: string[]) =>
    request<ResearchPlan>('/problems/research', { method: 'POST', body: JSON.stringify({ objective, ...(track ? { track } : {}), ...(urls?.length ? { urls } : {}) }) }),
  launchMission: (objective: string, track?: string, clarifications?: ClarificationAnswer[]) =>
    request<MissionDetail>('/missions', {
      method: 'POST',
      body: JSON.stringify({ objective, ...(track ? { track } : {}), ...(clarifications?.length ? { clarifications } : {}) }),
    }),
  artifact: (id: string) => request<{ id: string; name: string; kind: string; content: string }>(`/artifacts/${encodeURIComponent(id)}`),

  employeeSchedule: (body: ScheduleRequest) =>
    request<ScheduleResult>('/optimize/employee-schedule', { method: 'POST', body: JSON.stringify(body) }),
  monteCarlo: (body: { trials: number; seed: number; items: Array<{ name: string; optimistic: number; likely: number; pessimistic: number }> }) =>
    request<{ ok: boolean; output?: MonteCarloResult; error?: string }>('/simulate/monte-carlo', { method: 'POST', body: JSON.stringify(body) }),
  decisionMatrix: (body: { criteria: Array<{ id: string; label: string; weight: number }>; alternatives: Array<{ name: string; scores: Record<string, number> }> }) =>
    request<{ ok: boolean; output?: DecisionResult; error?: string }>('/decision/matrix', { method: 'POST', body: JSON.stringify(body) }),
  shortestPath: (body: ShortestPathRequest) =>
    request<ShortestPathResult>('/optimize/shortest-path', { method: 'POST', body: JSON.stringify(body) }),
  formulateScientific: (body: { kind: 'linear_programming' | 'integer_programming' | 'shortest_path' | 'assignment' | 'employee_scheduling' | 'monte_carlo_simulation' | 'forecasting' | 'multi_criteria_decision' | AdvancedProblemKind; model?: unknown; objective?: string }) =>
    request<ScientificFormulationResult>('/science/formulate', { method: 'POST', body: JSON.stringify(body) }),
  maxFlow: (body: unknown) => request<AdvancedSolverResult>('/network/max-flow', { method: 'POST', body: JSON.stringify(body) }),
  minCostFlow: (body: unknown) => request<AdvancedSolverResult>('/network/min-cost-flow', { method: 'POST', body: JSON.stringify(body) }),
  bipartiteMatching: (body: unknown) => request<AdvancedSolverResult>('/network/bipartite-matching', { method: 'POST', body: JSON.stringify(body) }),
  tsp: (body: unknown) => request<AdvancedSolverResult>('/routing/tsp', { method: 'POST', body: JSON.stringify(body) }),
  vrp: (body: unknown) => request<AdvancedSolverResult>('/routing/vrp', { method: 'POST', body: JSON.stringify(body) }),
  pareto: (body: unknown) => request<AdvancedSolverResult>('/decision/pareto', { method: 'POST', body: JSON.stringify(body) }),
  bayes: (body: unknown) => request<AdvancedSolverResult>('/stats/bayes', { method: 'POST', body: JSON.stringify(body) }),
  queue: (body: unknown) => request<AdvancedSolverResult>('/simulate/queue', { method: 'POST', body: JSON.stringify(body) }),
  scenarios: (body: unknown) => request<AdvancedSolverResult>('/simulate/scenarios', { method: 'POST', body: JSON.stringify(body) }),

  organizations: () => request<Organization[]>('/organizations'),
  buildOrganization: (body: { objective: string; name?: string }) =>
    request<OrgBuildResult>('/organizations', { method: 'POST', body: JSON.stringify(body) }),

  memory: (query = '') => request<Array<Record<string, unknown>>>(`/memory${query ? `?q=${encodeURIComponent(query)}` : ''}`),
  addMemory: (body: { scope: string; scopeId?: string; content: string; tags?: string[]; visibility?: 'workspace' | 'owner'; ttlDays?: number | null }) =>
    request<Record<string, unknown>>('/memory', { method: 'POST', body: JSON.stringify(body) }),
  deleteMemory: (id: string) => request<void>(`/memory/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  audit: (limit = 50) => request<Array<{ id: string; actor: string; action: string; subject: string; detail: Record<string, unknown>; createdAt: string }>>(`/audit?limit=${limit}`),

  approvals: (status: 'pending' | 'approved' | 'denied' | 'expired' | 'all' = 'pending') =>
    request<ApprovalRecord[]>(`/approvals?status=${status}`),
  decideApproval: (id: string, decision: 'approved' | 'denied', note = '') =>
    request<ApprovalRecord>(`/approvals/${encodeURIComponent(id)}/decide`, { method: 'POST', body: JSON.stringify({ decision, note }) }),

  executionLimits: () => request<ExecutionLimits>('/settings/execution-limits'),
  setExecutionLimits: (body: Partial<ExecutionLimits>) => request<ExecutionLimits>('/settings/execution-limits', { method: 'POST', body: JSON.stringify(body) }),

  autonomy: () => request<{ policy: 'balanced' | 'autopilot' }>('/settings/autonomy'),
  setAutonomy: (policy: 'balanced' | 'autopilot') =>
    request<{ policy: 'balanced' | 'autopilot' }>('/settings/autonomy', { method: 'POST', body: JSON.stringify({ policy }) }),

  lessons: (status: Lesson['status'] | 'all' = 'all') => request<Lesson[]>(`/lessons?status=${status}`),
  lesson: (id: string) => request<Lesson>(`/lessons/${encodeURIComponent(id)}`),
  lessonHistory: (id: string) => request<LessonEvent[]>(`/lessons/${encodeURIComponent(id)}/history`),
  collectLessons: (missionId: string) => request<Lesson[]>('/lessons/collect', { method: 'POST', body: JSON.stringify({ missionId }) }),
  evaluateLesson: (id: string) => request<Lesson>(`/lessons/${encodeURIComponent(id)}/evaluate`, { method: 'POST', body: '{}' }),
  promoteLesson: (id: string) => request<Lesson>(`/lessons/${encodeURIComponent(id)}/promote`, { method: 'POST', body: '{}' }),
  rejectLesson: (id: string, reason: string) => request<Lesson>(`/lessons/${encodeURIComponent(id)}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
  revokeLesson: (id: string, reason: string) => request<Lesson>(`/lessons/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: JSON.stringify({ reason }) }),
  recordLessonOutcome: (id: string, success: boolean, missionId?: string) => request<Lesson>(`/lessons/${encodeURIComponent(id)}/outcomes`, { method: 'POST', body: JSON.stringify({ success, ...(missionId ? { missionId } : {}) }) }),
  benchmarks: () => request<BenchmarkRun[]>('/benchmarks/runs'),
  benchmarkDomains: () => request<Array<{ domain: string; implemented: string[]; partial: string[]; missing: string[] }>>('/benchmarks/domains'),
  runBenchmarks: () => request<BenchmarkRun>('/benchmarks/run', { method: 'POST', body: '{}' }),

  playbooks: () => request<Playbook[]>('/playbooks'),
  deletePlaybook: (id: string) => request<void>(`/playbooks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  usage: (days = 30) => request<AiUsageSummary>(`/usage?days=${days}`),

  board: () => request<{ state: Record<string, unknown> | null; updatedAt: string | null; sizeBytes?: number }>('/board'),
  saveBoard: (state: Record<string, unknown>) => request<{ updatedAt: string; sizeBytes: number }>('/board', { method: 'PUT', body: JSON.stringify({ state }) }),
  clearBoard: () => request<void>('/board', { method: 'DELETE' }),

  roles: () => request<{ me: { userId: string; role: 'owner' | 'admin' | 'member' | 'viewer' }; members: Array<{ userId: string; role: string; grantedBy: string }> }>('/roles'),
  setRole: (userId: string, role: 'owner' | 'admin' | 'member' | 'viewer') =>
    request<{ userId: string; role: string }>('/roles', { method: 'POST', body: JSON.stringify({ userId, role }) }),
  removeRole: (userId: string) => request<void>(`/roles/${encodeURIComponent(userId)}`, { method: 'DELETE' }),

  agentVersions: (id: string) => request<Array<{ id: string; version: number; changedBy: string; createdAt: string; snapshot: Record<string, unknown> }>>(`/agents/${encodeURIComponent(id)}/versions`),
  memoryVersions: (id: string) => request<Array<{ id: string; action: string; actor: string; createdAt: string; content: string; tags: string[] }>>(`/memory/${encodeURIComponent(id)}/versions`),

  twins: () => request<TwinRecord[]>('/twins'),
  createTwin: (body: { name: string; entityType?: string; drivers: TwinDriverInput[]; kpis?: TwinKpiInput[]; notes?: string }) =>
    request<TwinRecord>('/twins', { method: 'POST', body: JSON.stringify(body) }),
  twin: (id: string) => request<TwinRecord>(`/twins/${encodeURIComponent(id)}`),
  deleteTwin: (id: string) => request<void>(`/twins/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  recordTwinObservation: (id: string, payload: Record<string, unknown>) =>
    request<{ id: string; type: string; createdAt: string }>(`/twins/${encodeURIComponent(id)}/observations`, { method: 'POST', body: JSON.stringify({ payload }) }),
  runTwinScenario: (id: string, body: { name: string; adjustments: Array<{ driver: string; op: 'mul' | 'add'; value: number }>; trials?: number; seed?: number }) =>
    request<TwinScenarioResult>(`/twins/${encodeURIComponent(id)}/scenario`, { method: 'POST', body: JSON.stringify(body) }),

  devices: () => request<DeviceRecord[]>('/devices'),
  pairDevice: (body: { name: string; platform: string; capabilities?: string[] }) =>
    request<DeviceRecord & { pairingCode: string; note: string }>('/devices/pair', { method: 'POST', body: JSON.stringify(body) }),
  redeemDevice: (id: string, body: { code: string; fingerprint: string }) =>
    request<DeviceRecord>(`/devices/${encodeURIComponent(id)}/redeem`, { method: 'POST', body: JSON.stringify(body) }),
  revokeDevice: (id: string) =>
    request<DeviceRecord>(`/devices/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: '{}' }),
};

export interface TwinDriverInput { name: string; optimistic: number; likely: number; pessimistic: number }
export interface TwinKpiInput { id: string; label: string; unit?: string; target?: number }
export interface TwinEvent { id: string; type: 'observation' | 'scenario' | 'note'; payload: Record<string, unknown>; createdAt: string }
export interface TwinRecord {
  id: string; workspaceId: string; name: string; entityType: string;
  params: { drivers: TwinDriverInput[]; notes: string };
  kpis: TwinKpiInput[]; events: TwinEvent[]; createdAt: string; updatedAt: string;
}
export interface TwinScenarioResult {
  simulated: true;
  baseline: { p10: number; p50: number; p90: number; mean: number };
  scenario: { p10: number; p50: number; p90: number; mean: number };
  deltaP50: number; deltaP90: number; deltaMeanPct: number;
  adjustments: Array<{ driver: string; op: 'mul' | 'add'; value: number }>;
  trials: number; seed: number;
}
