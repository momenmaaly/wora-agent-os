/**
 * WORA Personal — persistent autonomous research discovery loop.
 *
 * The loop derives research questions from stored gaps and experiment outcomes,
 * promotes one candidate at a time into a validated manifest, executes a real
 * bounded kernel, stores evidence and advances the roadmap. It never treats a
 * refuted or inconclusive result as supporting evidence, and it never performs
 * a financial commitment.
 */
import { createHash } from 'node:crypto';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { getAsiProgram, refreshAsiRoadmap, generateAsiReport, LANGUAGE_WORKSTREAM_TITLE } from './asi-program.js';
import { listAsiExperimentRuns } from './asi-experiments.js';
import { listKnowledge, recordKnowledge } from './knowledge.js';
import { getAutonomyState, listDiscoveries } from './autonomy.js';
import { executionBudgetSnapshot } from './execution-budget.js';
import { DECISION_QUALITY_CASES, runDecisionQualityBenchmark } from './decision-quality.js';
import { runTool } from './tools.js';
import { verifyIndependently } from './independent-verification.js';
import { assessToolResult } from './result-semantics.js';
import { LANGUAGE_TASKS, LANGUAGE_CANDIDATE_DESIGNS, LANGUAGE_PRIOR_ART, runLanguageBenchmark, languageBenchmarkDigest } from './language-discovery.js';
import { redactSecrets } from './secrets.js';

export const RESEARCH_LOOP_SCHEMA_VERSION = '1.0';
export type BacklogStatus = 'proposed' | 'ready' | 'running' | 'completed' | 'failed' | 'blocked' | 'rejected';
export type BacklogOutcome = 'pending' | 'supported' | 'refuted' | 'inconclusive' | 'failed';
export type ResearchKind = 'routing_holdout' | 'verification_mutation' | 'language_roundtrip';
export type ManifestStatus = 'draft' | 'validated' | 'running' | 'completed' | 'failed' | 'rejected';
export type ResearchRunStatus = 'completed' | 'failed';
export type ResearchResult = 'supported' | 'refuted' | 'inconclusive';

export interface ResearchBacklogItem {
  id: string;
  workspaceId: string;
  fingerprint: string;
  title: string;
  question: string;
  provenance: string;
  sourceKind: string;
  suggestedKind: ResearchKind;
  expectedInformationGain: number;
  feasibility: number;
  relevance: number;
  costTier: 'free-local' | 'existing-cloud' | 'paid-compute';
  priority: number;
  dependencies: string[];
  successCriteria: string[];
  failureCriteria: string[];
  status: BacklogStatus;
  outcome: BacklogOutcome;
  attempts: number;
  lastError: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchManifest {
  id: string;
  workspaceId: string;
  backlogId: string;
  fingerprint: string;
  schemaVersion: string;
  kind: ResearchKind;
  title: string;
  question: string;
  hypothesis: string;
  baseline: string;
  treatment: string;
  ablation: string;
  holdout: string;
  holdoutCases: string[];
  devCases: string[];
  costTier: 'free-local' | 'existing-cloud' | 'paid-compute';
  metrics: string[];
  seed: number;
  stoppingCriteria: string[];
  reproducibility: Record<string, unknown>;
  status: ManifestStatus;
  validationErrors: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ResearchMetric {
  name: string;
  baseline: number | null;
  treatment: number | null;
  delta: number | null;
  passed: boolean;
}

export interface ResearchRun {
  id: string;
  workspaceId: string;
  manifestId: string;
  runKey: string;
  status: ResearchRunStatus;
  result: ResearchResult;
  metrics: ResearchMetric[];
  evidence: Record<string, unknown>;
  limitations: string[];
  durationMs: number;
  createdAt: string;
}

export interface ResearchLoopState {
  workspaceId: string;
  cycles: number;
  failures: number;
  backoffMs: number;
  nextCycleAt: string | null;
  lastCycleAt: string | null;
  lastError: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchCycle {
  id: string;
  workspaceId: string;
  backlogId: string | null;
  manifestId: string | null;
  runId: string | null;
  status: 'started' | 'completed' | 'failed' | 'skipped';
  reason: string;
  error: string;
  startedAt: string;
  completedAt: string | null;
  createdAt: string;
}

const COST_PENALTY = { 'free-local': 0, 'existing-cloud': 0.12, 'paid-compute': 0.45 } as const;
const DEFAULT_COOLDOWN_MS = 5 * 60_000;
const BASE_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;
const MAX_ATTEMPTS = 3;

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clamp = (value: number): number => Math.max(0, Math.min(1, Math.round(value * 1000) / 1000));

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function rowToBacklog(row: Record<string, unknown>): ResearchBacklogItem {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), fingerprint: String(row['fingerprint']),
    title: String(row['title']), question: String(row['question']), provenance: String(row['provenance']),
    sourceKind: String(row['source_kind']), suggestedKind: String(row['suggested_kind']) as ResearchKind,
    expectedInformationGain: Number(row['expected_information_gain']), feasibility: Number(row['feasibility']),
    relevance: Number(row['relevance']), costTier: String(row['cost_tier']) as ResearchBacklogItem['costTier'],
    priority: Number(row['priority']), dependencies: parseJson<string[]>(String(row['dependencies'] ?? '[]'), []),
    successCriteria: parseJson<string[]>(String(row['success_criteria'] ?? '[]'), []),
    failureCriteria: parseJson<string[]>(String(row['failure_criteria'] ?? '[]'), []),
    status: String(row['status']) as BacklogStatus, outcome: String(row['outcome'] ?? 'pending') as BacklogOutcome,
    attempts: Number(row['attempts'] ?? 0), lastError: String(row['last_error'] ?? ''),
    createdBy: String(row['created_by']), createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

function rowToManifest(row: Record<string, unknown>): ResearchManifest {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), backlogId: String(row['backlog_id']),
    fingerprint: String(row['fingerprint']), schemaVersion: String(row['schema_version']), kind: String(row['kind']) as ResearchKind,
    title: String(row['title']), question: String(row['question']), hypothesis: String(row['hypothesis']),
    baseline: String(row['baseline']), treatment: String(row['treatment']), ablation: String(row['ablation']),
    holdout: String(row['holdout']), holdoutCases: parseJson<string[]>(String(row['holdout_cases'] ?? '[]'), []),
    devCases: parseJson<string[]>(String(row['dev_cases'] ?? '[]'), []),
    costTier: String(row['cost_tier'] ?? 'free-local') as ResearchManifest['costTier'],
    metrics: parseJson<string[]>(String(row['metrics'] ?? '[]'), []), seed: Number(row['seed']),
    stoppingCriteria: parseJson<string[]>(String(row['stopping_criteria'] ?? '[]'), []),
    reproducibility: parseJson<Record<string, unknown>>(String(row['reproducibility'] ?? '{}'), {}),
    status: String(row['status']) as ManifestStatus, validationErrors: parseJson<string[]>(String(row['validation_errors'] ?? '[]'), []),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

function rowToRun(row: Record<string, unknown>): ResearchRun {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), manifestId: String(row['manifest_id']),
    runKey: String(row['run_key']), status: String(row['status']) as ResearchRunStatus,
    result: String(row['result']) as ResearchResult, metrics: parseJson<ResearchMetric[]>(String(row['metrics'] ?? '[]'), []),
    evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
    limitations: parseJson<string[]>(String(row['limitations'] ?? '[]'), []),
    durationMs: Number(row['duration_ms'] ?? 0), createdAt: String(row['created_at']),
  };
}

function rowToCycle(row: Record<string, unknown>): ResearchCycle {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), backlogId: row['backlog_id'] ? String(row['backlog_id']) : null,
    manifestId: row['manifest_id'] ? String(row['manifest_id']) : null, runId: row['run_id'] ? String(row['run_id']) : null,
    status: String(row['status']) as ResearchCycle['status'], reason: String(row['reason'] ?? ''), error: String(row['error'] ?? ''),
    startedAt: String(row['started_at']), completedAt: row['completed_at'] ? String(row['completed_at']) : null,
    createdAt: String(row['created_at']),
  };
}

export function getResearchLoopState(workspaceId: string): ResearchLoopState {
  const row = getOsDb().prepare('SELECT * FROM os_research_state WHERE workspace_id = ?').get(workspaceId) as Record<string, unknown> | undefined;
  if (!row) {
    const ts = nowIso();
    return { workspaceId, cycles: 0, failures: 0, backoffMs: BASE_BACKOFF_MS, nextCycleAt: null, lastCycleAt: null, lastError: '', createdAt: ts, updatedAt: ts };
  }
  return {
    workspaceId, cycles: Number(row['cycles'] ?? 0), failures: Number(row['failures'] ?? 0),
    backoffMs: Number(row['backoff_ms'] ?? BASE_BACKOFF_MS), nextCycleAt: row['next_cycle_at'] ? String(row['next_cycle_at']) : null,
    lastCycleAt: row['last_cycle_at'] ? String(row['last_cycle_at']) : null, lastError: String(row['last_error'] ?? ''),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

function persistState(state: ResearchLoopState): ResearchLoopState {
  const db = getOsDb();
  db.prepare(`INSERT INTO os_research_state (workspace_id, cycles, failures, backoff_ms, next_cycle_at, last_cycle_at, last_error, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(workspace_id) DO UPDATE SET cycles = excluded.cycles, failures = excluded.failures, backoff_ms = excluded.backoff_ms,
      next_cycle_at = excluded.next_cycle_at, last_cycle_at = excluded.last_cycle_at, last_error = excluded.last_error, updated_at = excluded.updated_at`)
    .run(state.workspaceId, state.cycles, state.failures, state.backoffMs, state.nextCycleAt, state.lastCycleAt, state.lastError.slice(0, 1000), state.createdAt, nowIso());
  return getResearchLoopState(state.workspaceId);
}

export function listResearchBacklog(workspaceId: string, limit = 100, status?: BacklogStatus): ResearchBacklogItem[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 100, 1), 200);
  const rows = status
    ? getOsDb().prepare('SELECT * FROM os_research_backlog WHERE workspace_id = ? AND status = ? ORDER BY priority DESC, created_at ASC LIMIT ?').all(workspaceId, status, bounded)
    : getOsDb().prepare('SELECT * FROM os_research_backlog WHERE workspace_id = ? ORDER BY priority DESC, created_at ASC LIMIT ?').all(workspaceId, bounded);
  return (rows as Array<Record<string, unknown>>).map(rowToBacklog);
}

export function listResearchManifests(workspaceId: string, limit = 50): ResearchManifest[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
  return (getOsDb().prepare('SELECT * FROM os_research_manifests WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, bounded) as Array<Record<string, unknown>>).map(rowToManifest);
}

export function listResearchRuns(workspaceId: string, limit = 50): ResearchRun[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
  return (getOsDb().prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, bounded) as Array<Record<string, unknown>>).map(rowToRun);
}

export function listResearchCycles(workspaceId: string, limit = 50): ResearchCycle[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
  return (getOsDb().prepare('SELECT * FROM os_research_cycles WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, bounded) as Array<Record<string, unknown>>).map(rowToCycle);
}

export function getResearchManifest(workspaceId: string, id: string): ResearchManifest | null {
  const row = getOsDb().prepare('SELECT * FROM os_research_manifests WHERE workspace_id = ? AND id = ?').get(workspaceId, id) as Record<string, unknown> | undefined;
  return row ? rowToManifest(row) : null;
}

export function getResearchRun(workspaceId: string, id: string): ResearchRun | null {
  const row = getOsDb().prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? AND id = ?').get(workspaceId, id) as Record<string, unknown> | undefined;
  return row ? rowToRun(row) : null;
}

interface CandidateInput {
  title: string;
  question: string;
  provenance: string;
  sourceKind: string;
  suggestedKind: ResearchKind;
  expectedInformationGain: number;
  feasibility: number;
  relevance: number;
  costTier: ResearchBacklogItem['costTier'];
  dependencies?: string[];
  successCriteria: string[];
  failureCriteria: string[];
}

function insertBacklog(workspaceId: string, actor: string, candidate: CandidateInput): ResearchBacklogItem | null {
  const fingerprint = digest({ title: candidate.title, question: candidate.question, provenance: candidate.provenance, kind: candidate.suggestedKind });
  const db = getOsDb();
  const existing = db.prepare('SELECT * FROM os_research_backlog WHERE workspace_id = ? AND fingerprint = ?').get(workspaceId, fingerprint) as Record<string, unknown> | undefined;
  if (existing) return null;
  const priority = Math.round((0.4 * clamp(candidate.expectedInformationGain) + 0.25 * clamp(candidate.relevance) + 0.2 * clamp(candidate.feasibility) + 0.15 - COST_PENALTY[candidate.costTier]) * 1000) / 1000;
  const id = newId('rbl');
  const now = nowIso();
  db.prepare(`INSERT INTO os_research_backlog (id, workspace_id, fingerprint, title, question, provenance, source_kind, suggested_kind,
    expected_information_gain, feasibility, relevance, cost_tier, priority, dependencies, success_criteria, failure_criteria,
    status, outcome, attempts, last_error, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', 'pending', 0, '', ?, ?, ?)`)
    .run(id, workspaceId, fingerprint, candidate.title.slice(0, 500), candidate.question.slice(0, 2000), candidate.provenance.slice(0, 500),
      candidate.sourceKind, candidate.suggestedKind, clamp(candidate.expectedInformationGain), clamp(candidate.feasibility),
      clamp(candidate.relevance), candidate.costTier, priority, JSON.stringify(candidate.dependencies ?? []),
      JSON.stringify(candidate.successCriteria.slice(0, 20)), JSON.stringify(candidate.failureCriteria.slice(0, 20)), actor, now, now);
  return rowToBacklog(db.prepare('SELECT * FROM os_research_backlog WHERE id = ?').get(id) as Record<string, unknown>);
}

function suggestedKindFor(title: string, fallback: ResearchKind = 'routing_holdout'): ResearchKind {
  if (/language|representation|grammar|graph|symbol/i.test(title)) return 'language_roundtrip';
  if (/verification|alignment|control|safety|robust|adversarial/i.test(title)) return 'verification_mutation';
  return fallback;
}

function runKindFor(kind: string): ResearchKind {
  if (kind === 'verification_discrimination') return 'verification_mutation';
  if (kind === 'contextual_evidence_sample_efficiency') return 'routing_holdout';
  return 'routing_holdout';
}

/** Derive candidates from unmet criteria, non-supporting runs, public signals,
 *  knowledge gaps and the language workstream. Generated items remain proposals
 *  until a manifest passes validation. */
export function generateResearchBacklog(input: { workspaceId: string; actor?: string; max?: number }): { created: ResearchBacklogItem[]; reason: string } {
  const workspaceId = input.workspaceId;
  const actor = input.actor ?? 'research-loop';
  const program = getAsiProgram(workspaceId);
  if (!program) return { created: [], reason: 'no ASI program exists; bootstrap the program first' };
  const candidates: CandidateInput[] = [];

  const language = program.workstreams.find((workstream) => workstream.title === LANGUAGE_WORKSTREAM_TITLE);
  if (language) {
    candidates.push({
      title: 'Compare two machine-native representations with a JSON baseline',
      question: 'Do two materially distinct representation prototypes preserve held-out task accuracy, round-trip correctness and malformed-input rejection while changing encoding size against a JSON plan baseline?',
      provenance: `research-program:${program.id}:language:prototype-comparison:v1`, sourceKind: 'language-gap',
      suggestedKind: 'language_roundtrip', expectedInformationGain: 0.9, feasibility: 0.95, relevance: 0.95, costTier: 'free-local',
      successCriteria: ['At least two candidates are compared', 'Held-out tasks are disjoint from development tasks', 'Malformed inputs are rejected before execution', 'Negative results are retained'],
      failureCriteria: ['The candidate is tuned on held-out data', 'A malformed input executes without rejection'],
    });
  }

  for (const workstream of program.workstreams) {
    if (workstream.status === 'completed') continue;
    const criteria = workstream.acceptanceCriteria.length ? workstream.acceptanceCriteria : [workstream.objective];
    for (const [index, criterion] of criteria.slice(0, 2).entries()) {
      candidates.push({
        title: `Close criterion: ${criterion}`.slice(0, 180),
        question: `What bounded, reproducible experiment can produce evidence that "${criterion}" is met for the workstream "${workstream.title}"?`,
        provenance: `research-program:${program.id}:workstream:${workstream.id}:criterion:${index}`,
        sourceKind: 'unmet-criterion', suggestedKind: suggestedKindFor(`${workstream.title} ${criterion}`),
        expectedInformationGain: clamp(0.5 + workstream.expectedInformationGain / 2),
        feasibility: workstream.costTier === 'free-local' ? 0.9 : workstream.costTier === 'existing-cloud' ? 0.55 : 0.25,
        relevance: workstream.priority, costTier: workstream.costTier,
        dependencies: workstream.dependsOn.map((dependency) => `workstream:${dependency}`),
        successCriteria: [`A validated manifest exists for: ${criterion}`, 'Independent verification does not reject the result'],
        failureCriteria: ['The result is confounded, underpowered or cannot be reproduced'],
      });
    }
  }

  for (const run of listAsiExperimentRuns(workspaceId, 20)) {
    if (run.result === 'supported') continue;
    candidates.push({
      title: `Replication: ${run.kind} (${run.result})`.slice(0, 180),
      question: `The ASI experiment "${run.kind}" ended as ${run.result}. Which changed holdout, baseline or design would produce a discriminating replication without reusing the same evidence?`,
      provenance: `asi-run:${run.id}:${run.result}`,
      sourceKind: 'replication', suggestedKind: runKindFor(run.kind),
      expectedInformationGain: run.result === 'inconclusive' ? 0.75 : 0.65,
      feasibility: 0.9, relevance: 0.8, costTier: 'free-local',
      successCriteria: ['A new manifest declares a different holdout or design', 'The replication records a non-duplicate run key'],
      failureCriteria: ['The same evidence is reused as both tuning and holdout', 'The result remains non-discriminating'],
    });
  }

  for (const discovery of listDiscoveries(workspaceId, 10, 'proposed')) {
    candidates.push({
      title: `Investigate public signal: ${discovery.objective}`.slice(0, 180),
      question: `What bounded experiment can test the public signal "${discovery.objective}" without treating the source as proof?`,
      provenance: `discovery:${discovery.id}`, sourceKind: 'discovery',
      suggestedKind: suggestedKindFor(discovery.objective), expectedInformationGain: 0.6,
      feasibility: 0.7, relevance: 0.7, costTier: 'free-local',
      successCriteria: ['The source is treated as a lead and the result is independently checked'],
      failureCriteria: ['The source is treated as verified evidence without a run'],
    });
  }

  const knowledge = listKnowledge(workspaceId, { limit: 20 });
  for (const record of knowledge.filter((entry) => entry.kind === 'failed_approach' || (entry.kind === 'hypothesis' && entry.title.startsWith('open-questions:'))).slice(0, 4)) {
    candidates.push({
      title: `Resolve knowledge gap: ${record.title}`.slice(0, 180),
      question: `What experiment would convert the unresolved knowledge record "${record.title}" into positive, negative or inconclusive evidence?`,
      provenance: `knowledge:${record.id}`, sourceKind: 'knowledge-gap',
      suggestedKind: suggestedKindFor(record.title), expectedInformationGain: 0.6,
      feasibility: 0.85, relevance: 0.65, costTier: 'free-local',
      successCriteria: ['The result is stored with provenance and limitations'],
      failureCriteria: ['The record is silently promoted without a new experiment'],
    });
  }

  const created: ResearchBacklogItem[] = [];
  const limit = Math.min(Math.max(input.max ?? 32, 1), 32);
  for (const candidate of candidates) {
    if (created.length >= limit) break;
    const item = insertBacklog(workspaceId, actor, candidate);
    if (item) created.push(item);
  }
  if (created.length) audit(getOsDb(), { workspaceId, actor, action: 'research.backlog.generated', subject: workspaceId, detail: { created: created.length, sources: [...new Set(created.map((item) => item.sourceKind))] } });
  return { created, reason: created.length ? `generated ${created.length} candidate research question(s)` : 'no new candidate passed deduplication' };
}

const ROUTING_DEV = ['assignment-clean', 'linear-program', 'employee-schedule'];
const ROUTING_HOLDOUT = ['assignment-side-constraint', 'tsp', 'vrp', 'bayes'];
const VERIFICATION_DEV = ['assignment', 'linear-program'];
const VERIFICATION_HOLDOUT = ['employee-schedule', 'tsp', 'vrp'];
const LANGUAGE_DEV = LANGUAGE_TASKS.filter((task) => task.split === 'dev').map((task) => task.id);
const LANGUAGE_HOLDOUT = LANGUAGE_TASKS.filter((task) => task.split === 'heldout').map((task) => task.id);

function manifestSpec(item: ResearchBacklogItem): { devCases: string[]; holdoutCases: string[]; metrics: string[]; seed: number; baseline: string; treatment: string; ablation: string; holdout: string } {
  if (item.suggestedKind === 'language_roundtrip') {
    return {
      devCases: LANGUAGE_DEV, holdoutCases: LANGUAGE_HOLDOUT,
      metrics: ['heldout_accuracy', 'round_trip_rate', 'malformed_rejection_rate', 'mean_bytes'],
      seed: 3101, baseline: 'json-plan', treatment: 'wora-sx + wora-graph', ablation: 'no representation candidate',
      holdout: 'four held-out language tasks declared before measurement',
    };
  }
  if (item.suggestedKind === 'verification_mutation') {
    return {
      devCases: VERIFICATION_DEV, holdoutCases: VERIFICATION_HOLDOUT,
      metrics: ['invalid_output_rejection', 'valid_output_acceptance', 'holdout_invalid_rejection'],
      seed: 3102, baseline: 'trust executor output', treatment: 'independent verification + result semantics', ablation: 'verification disabled',
      holdout: 'employee scheduling, TSP and VRP are held out from assignment/LP',
    };
  }
  return {
    devCases: ROUTING_DEV, holdoutCases: ROUTING_HOLDOUT,
    metrics: ['selection_accuracy', 'constraint_preservation', 'verified_execution_rate'],
    seed: 3103, baseline: 'fixed policy', treatment: 'contextual adaptive policy', ablation: 'first-compatible policy',
    holdout: 'assignment-side-constraint, TSP, VRP and Bayes update are held out',
  };
}

export function createManifestForBacklog(input: { workspaceId: string; backlogId: string; actor?: string }): ResearchManifest {
  const db = getOsDb();
  const row = db.prepare('SELECT * FROM os_research_backlog WHERE workspace_id = ? AND id = ?').get(input.workspaceId, input.backlogId) as Record<string, unknown> | undefined;
  if (!row) throw new Error('Research backlog item not found');
  const item = rowToBacklog(row);
  if (item.status === 'completed' || item.status === 'rejected' || item.status === 'blocked') throw new Error(`Backlog item is terminal: ${item.status}`);
  const spec = manifestSpec(item);
  const fingerprint = digest({ backlog: item.fingerprint, kind: item.suggestedKind, dev: spec.devCases, holdout: spec.holdoutCases, seed: spec.seed });
  const existing = db.prepare('SELECT * FROM os_research_manifests WHERE workspace_id = ? AND fingerprint = ?').get(input.workspaceId, fingerprint) as Record<string, unknown> | undefined;
  if (existing) return rowToManifest(existing);
  const id = newId('rmf');
  const now = nowIso();
  const manifest: ResearchManifest = {
    id, workspaceId: input.workspaceId, backlogId: item.id, fingerprint,
    schemaVersion: RESEARCH_LOOP_SCHEMA_VERSION, kind: item.suggestedKind, title: item.title, question: item.question,
    hypothesis: item.suggestedKind === 'language_roundtrip'
      ? 'At least one representation candidate will preserve held-out accuracy, round-trip correctness and malformed-input rejection while encoding in fewer bytes than the JSON-plan baseline.'
      : `${spec.treatment} will improve ${spec.metrics[0] ?? 'the primary metric'} over ${spec.baseline} on the declared held-out cases without reducing verification quality.`,
    baseline: spec.baseline, treatment: spec.treatment, ablation: spec.ablation, holdout: spec.holdout,
    holdoutCases: spec.holdoutCases, devCases: spec.devCases, costTier: item.costTier, metrics: spec.metrics, seed: spec.seed,
    stoppingCriteria: ['Stop after one bounded run', 'Stop on missing holdout or leakage', 'Stop on a paid resource requirement'],
    reproducibility: { method: 'research-loop/v1', seed: spec.seed, inputDigest: digest({ item: item.fingerprint, spec }), costTier: item.costTier, paidApproved: false, command: 'npm test -- research-loop', node: process.version, platform: process.platform, codeVersion: 'wora-api-server@4.1.0' },
    status: 'draft', validationErrors: [], createdAt: now, updatedAt: now,
  };
  db.prepare(`INSERT INTO os_research_manifests (id, workspace_id, backlog_id, fingerprint, schema_version, kind, title, question, hypothesis,
    baseline, treatment, ablation, holdout, holdout_cases, dev_cases, cost_tier, metrics, seed, stopping_criteria, reproducibility, status, validation_errors, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(manifest.id, manifest.workspaceId, manifest.backlogId, manifest.fingerprint, manifest.schemaVersion, manifest.kind, manifest.title,
      manifest.question, manifest.hypothesis, manifest.baseline, manifest.treatment, manifest.ablation, manifest.holdout,
      JSON.stringify(manifest.holdoutCases), JSON.stringify(manifest.devCases), manifest.costTier, JSON.stringify(manifest.metrics),
      manifest.seed, JSON.stringify(manifest.stoppingCriteria), JSON.stringify(manifest.reproducibility), manifest.status,
      JSON.stringify(manifest.validationErrors), manifest.createdAt, manifest.updatedAt);
  return manifest;
}

export function validateResearchManifest(manifest: ResearchManifest): string[] {
  const errors: string[] = [];
  if (manifest.schemaVersion !== RESEARCH_LOOP_SCHEMA_VERSION) errors.push('unsupported manifest schema version');
  if (!['routing_holdout', 'verification_mutation', 'language_roundtrip'].includes(manifest.kind)) errors.push('unsupported experiment kind');
  if (!manifest.title || manifest.title.length > 500) errors.push('title is required and bounded');
  if (!manifest.question || manifest.question.length > 2000) errors.push('question is required and bounded');
  if (!manifest.baseline || !manifest.treatment || !manifest.ablation) errors.push('baseline, treatment and ablation are required');
  if (!manifest.holdout) errors.push('holdout description is required');
  if (!manifest.devCases.length || !manifest.holdoutCases.length) errors.push('development and holdout cases are required');
  if (new Set([...manifest.devCases, ...manifest.holdoutCases]).size !== manifest.devCases.length + manifest.holdoutCases.length) errors.push('development and holdout cases overlap (leakage)');
  if (manifest.metrics.length < 2) errors.push('at least two metrics are required');
  if (!Number.isInteger(manifest.seed) || manifest.seed < 0) errors.push('seed must be a non-negative integer');
  if (!manifest.stoppingCriteria.length) errors.push('stopping criteria are required');
  if (manifest.costTier === 'paid-compute' && manifest.reproducibility['paidApproved'] !== true) errors.push('paid compute requires explicit owner approval and a written budget cap');
  if (manifest.kind === 'routing_holdout') {
    const ids = new Set(DECISION_QUALITY_CASES.map((entry) => entry.id));
    if (manifest.devCases.some((id) => !ids.has(id)) || manifest.holdoutCases.some((id) => !ids.has(id))) errors.push('routing manifest references an unknown decision-quality case');
  }
  if (manifest.kind === 'language_roundtrip') {
    const ids = new Set(LANGUAGE_TASKS.map((task) => task.id));
    if (manifest.devCases.some((id) => !ids.has(id)) || manifest.holdoutCases.some((id) => !ids.has(id))) errors.push('language manifest references an unknown task');
    if (manifest.holdoutCases.some((id) => LANGUAGE_TASKS.find((task) => task.id === id)?.split !== 'heldout')) errors.push('language holdout contains a development task');
    const expectedDev = LANGUAGE_TASKS.filter((task) => task.split === 'dev').map((task) => task.id).sort();
    const expectedHoldout = LANGUAGE_TASKS.filter((task) => task.split === 'heldout').map((task) => task.id).sort();
    if (JSON.stringify([...manifest.devCases].sort()) !== JSON.stringify(expectedDev)) errors.push('language manifest must use the declared development split');
    if (JSON.stringify([...manifest.holdoutCases].sort()) !== JSON.stringify(expectedHoldout)) errors.push('language manifest must use the declared holdout split');
  }
  return errors;
}

export function promoteBacklogItem(input: { workspaceId: string; backlogId: string; actor?: string }): ResearchManifest {
  const manifest = createManifestForBacklog(input);
  const errors = validateResearchManifest(manifest);
  const db = getOsDb();
  const now = nowIso();
  db.prepare('UPDATE os_research_manifests SET status = ?, validation_errors = ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
    .run(errors.length ? 'rejected' : 'validated', JSON.stringify(errors), now, input.workspaceId, manifest.id);
  db.prepare('UPDATE os_research_backlog SET status = ?, last_error = ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
    .run(errors.length ? 'blocked' : 'ready', errors.join('; ').slice(0, 1000), now, input.workspaceId, manifest.backlogId);
  audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'research-loop', action: errors.length ? 'research.manifest.rejected' : 'research.manifest.validated', subject: manifest.id, detail: { backlogId: manifest.backlogId, errors } });
  if (errors.length) throw new Error(`Manifest validation failed: ${errors.join('; ')}`);
  return getResearchManifest(input.workspaceId, manifest.id)!;
}

interface KernelOutput { status: ResearchRunStatus; result: ResearchResult; metrics: ResearchMetric[]; evidence: Record<string, unknown>; limitations: string[] }

async function runRoutingKernel(input: { workspaceId: string; manifest: ResearchManifest; actor: string }): Promise<KernelOutput> {
  const report = await runDecisionQualityBenchmark({ workspaceId: input.workspaceId, actor: input.actor });
  const holdout = new Set(input.manifest.holdoutCases);
  const dev = new Set(input.manifest.devCases);
  const subset = (policy: 'fixed' | 'first-compatible' | 'adaptive') => report.results[policy].filter((entry) => holdout.has(entry.caseId));
  const devSubset = (policy: 'fixed' | 'first-compatible' | 'adaptive') => report.results[policy].filter((entry) => dev.has(entry.caseId));
  const rate = (rows: typeof report.results.fixed, predicate: (row: typeof report.results.fixed[number]) => boolean): number => rows.length ? Math.round((rows.filter(predicate).length / rows.length) * 1000) / 1000 : 0;
  const verified = (rows: typeof report.results.fixed): number | null => {
    const executions = rows.map((row) => row.execution).filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
    return executions.length ? Math.round((executions.filter((entry) => entry.verified).length / executions.length) * 1000) / 1000 : null;
  };
  const baseline = subset('fixed');
  const treatment = subset('adaptive');
  const ablation = subset('first-compatible');
  const baselineSelection = rate(baseline, (row) => row.acceptable);
  const treatmentSelection = rate(treatment, (row) => row.acceptable);
  const baselineConstraint = rate(baseline, (row) => row.constraintPreserved);
  const treatmentConstraint = rate(treatment, (row) => row.constraintPreserved);
  const baselineVerified = verified(baseline);
  const treatmentVerified = verified(treatment);
  const metrics: ResearchMetric[] = [
    { name: 'selection_accuracy', baseline: baselineSelection, treatment: treatmentSelection, delta: Math.round((treatmentSelection - baselineSelection) * 1000) / 1000, passed: treatmentSelection >= baselineSelection },
    { name: 'constraint_preservation', baseline: baselineConstraint, treatment: treatmentConstraint, delta: Math.round((treatmentConstraint - baselineConstraint) * 1000) / 1000, passed: treatmentConstraint >= baselineConstraint },
    { name: 'verified_execution_rate', baseline: baselineVerified, treatment: treatmentVerified, delta: baselineVerified !== null && treatmentVerified !== null ? Math.round((treatmentVerified - baselineVerified) * 1000) / 1000 : null, passed: baselineVerified === null || treatmentVerified === null ? true : treatmentVerified >= baselineVerified },
  ];
  const devMetrics = {
    fixed: rate(devSubset('fixed'), (row) => row.acceptable),
    adaptive: rate(devSubset('adaptive'), (row) => row.acceptable),
    ablation: rate(ablation, (row) => row.acceptable),
  };
  const result: ResearchResult = !baseline.length || !treatment.length
    ? 'inconclusive'
    : treatmentSelection > baselineSelection && (baselineVerified === null || treatmentVerified === null || treatmentVerified >= baselineVerified)
      ? 'supported'
      : treatmentSelection < baselineSelection ? 'refuted' : 'inconclusive';
  return {
    status: 'completed', result, metrics,
    evidence: { suiteVersion: report.suiteVersion, holdoutCases: [...holdout], devCases: [...dev], devSelection: devMetrics, baseline: baseline.map((row) => ({ caseId: row.caseId, tool: row.selectedTool, acceptable: row.acceptable, verified: row.execution?.verified ?? null })), treatment: treatment.map((row) => ({ caseId: row.caseId, tool: row.selectedTool, acceptable: row.acceptable, verified: row.execution?.verified ?? null })) },
    limitations: [
      'This is a fixed regression suite, not a production capacity sample.',
      'Selection metrics are deterministic; execution metrics cover only cases that actually execute a tool.',
      'The holdout is declared by case ID, but the same author selected both development and holdout cases.',
    ],
  };
}

const VERIFICATION_CASES = [
  { id: 'assignment', tool: 'or.assignment', input: { model: { costMatrix: [[12, 7, 9], [8, 14, 5], [6, 9, 11]] } } },
  { id: 'linear-program', tool: 'or.solve_lp', input: { model: { sense: 'minimize', objective: [{ var: 'x', coeff: 1 }], constraints: [{ name: 'c', terms: [{ var: 'x', coeff: 1 }], op: '>=', rhs: 2 }], bounds: { x: { lower: 0 } } } } },
  { id: 'employee-schedule', tool: 'or.employee_schedule', input: { model: { employees: [{ id: 'e', name: 'E', hourlyCost: 10, availability: ['s'], maxAssignments: 1 }], shifts: [{ id: 's', name: 'S', demand: 1 }] } } },
  { id: 'tsp', tool: 'routing.tsp', input: { model: { points: [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 1, y: 0 }, { id: 'c', x: 1, y: 1 }] } } },
  { id: 'vrp', tool: 'routing.vrp', input: { model: { depots: [{ id: 'd', x: 0, y: 0 }], customers: [{ id: 'a', x: 1, y: 1, demand: 2 }, { id: 'b', x: 2, y: 2, demand: 2 }], vehicles: [{ id: 'v', capacity: 4 }] } } },
];

function mutateOutput(output: unknown): unknown {
  if (!isRecord(output)) return { invalid: true };
  const clone = JSON.parse(JSON.stringify(output)) as Record<string, unknown>;
  if (Array.isArray(clone['assignment'])) { clone['assignment'] = []; return clone; }
  if (isRecord(clone['schedule'])) { clone['schedule'] = {}; return clone; }
  if (Array.isArray(clone['tour'])) { clone['tour'] = ['__invalid__']; return clone; }
  if (Array.isArray(clone['routes'])) { clone['routes'] = [{ vehicleId: 'missing', stops: [] }]; return clone; }
  if (isRecord(clone['solution'])) { clone['solution'] = {}; return clone; }
  return { invalid: true };
}

async function runVerificationKernel(input: { workspaceId: string; manifest: ResearchManifest; actor: string }): Promise<KernelOutput> {
  const dev = new Set(input.manifest.devCases);
  const holdout = new Set(input.manifest.holdoutCases);
  let invalidRejected = 0;
  let validAccepted = 0;
  let holdoutInvalidRejected = 0;
  let holdoutTotal = 0;
  const evidence: Array<Record<string, unknown>> = [];
  for (const entry of VERIFICATION_CASES) {
    const result = await runTool(entry.tool, entry.input, { workspaceId: input.workspaceId, actor: input.actor, permissions: new Set(['*']) });
    if (!result.ok) {
      evidence.push({ id: entry.id, tool: entry.tool, ok: false, error: String(result.error).slice(0, 200) });
      continue;
    }
    const valid = verifyIndependently({ tool: entry.tool, toolInput: entry.input, toolOk: true, output: result.output, error: null, evidence: [] });
    const semantics = assessToolResult(entry.tool, true, result.output, null);
    if (valid.passed && semantics.acceptable) validAccepted += 1;
    const mutation = mutateOutput(result.output);
    const invalid = verifyIndependently({ tool: entry.tool, toolInput: entry.input, toolOk: true, output: mutation, error: null, evidence: [] });
    const invalidSemantics = assessToolResult(entry.tool, true, mutation, null);
    const rejected = !invalid.passed || !invalidSemantics.acceptable;
    if (rejected) invalidRejected += 1;
    if (holdout.has(entry.id)) {
      holdoutTotal += 1;
      if (rejected) holdoutInvalidRejected += 1;
    }
    evidence.push({ id: entry.id, tool: entry.tool, validAccepted: valid.passed && semantics.acceptable, invalidRejected: rejected, holdout: holdout.has(entry.id), dev: dev.has(entry.id) });
  }
  const total = VERIFICATION_CASES.length;
  const sensitivity = total ? Math.round((invalidRejected / total) * 1000) / 1000 : 0;
  const specificity = total ? Math.round((validAccepted / total) * 1000) / 1000 : 0;
  const holdoutSensitivity = holdoutTotal ? Math.round((holdoutInvalidRejected / holdoutTotal) * 1000) / 1000 : 0;
  const metrics: ResearchMetric[] = [
    { name: 'invalid_output_rejection', baseline: 0, treatment: sensitivity, delta: sensitivity, passed: sensitivity > 0 },
    { name: 'valid_output_acceptance', baseline: 1, treatment: specificity, delta: Math.round((specificity - 1) * 1000) / 1000, passed: specificity >= 1 },
    { name: 'holdout_invalid_rejection', baseline: 0, treatment: holdoutSensitivity, delta: holdoutSensitivity, passed: holdoutSensitivity > 0 },
  ];
  const result: ResearchResult = total === 0 ? 'inconclusive' : sensitivity === 1 && specificity === 1 ? 'supported' : sensitivity < 0.5 ? 'refuted' : 'inconclusive';
  return {
    status: 'completed', result, metrics,
    evidence: { cases: evidence, holdoutCases: [...holdout], devCases: [...dev] },
    limitations: [
      'Mutations are deterministic invalid outputs, not adversarial examples discovered by an attacker.',
      'Verifier coverage is tool-specific and may not transfer to unseen tools.',
      'A verifier can reject a valid but unusual output; specificity is measured on this small case set.',
    ],
  };
}

async function runLanguageKernel(input: { manifest: ResearchManifest }): Promise<KernelOutput> {
  const report = runLanguageBenchmark();
  const baseline = report.metrics['json-plan'];
  const sx = report.metrics['wora-sx'];
  const graph = report.metrics['wora-graph'];
  const sxSupported = report.comparisons.find((entry) => entry.candidate === 'wora-sx')?.supported ?? false;
  const graphSupported = report.comparisons.find((entry) => entry.candidate === 'wora-graph')?.supported ?? false;
  const metrics: ResearchMetric[] = [
    { name: 'heldout_accuracy', baseline: baseline.heldoutAccuracy, treatment: Math.max(sx.heldoutAccuracy, graph.heldoutAccuracy), delta: Math.round((Math.max(sx.heldoutAccuracy, graph.heldoutAccuracy) - baseline.heldoutAccuracy) * 1000) / 1000, passed: Math.max(sx.heldoutAccuracy, graph.heldoutAccuracy) >= baseline.heldoutAccuracy },
    { name: 'round_trip_rate', baseline: baseline.roundTripRate, treatment: Math.min(sx.roundTripRate, graph.roundTripRate), delta: Math.round((Math.min(sx.roundTripRate, graph.roundTripRate) - baseline.roundTripRate) * 1000) / 1000, passed: sx.roundTripRate === 1 && graph.roundTripRate === 1 },
    { name: 'malformed_rejection_rate', baseline: baseline.malformedRejectionRate, treatment: Math.min(sx.malformedRejectionRate, graph.malformedRejectionRate), delta: Math.round((Math.min(sx.malformedRejectionRate, graph.malformedRejectionRate) - baseline.malformedRejectionRate) * 1000) / 1000, passed: sx.malformedRejectionRate === 1 && graph.malformedRejectionRate === 1 },
    { name: 'mean_bytes_wora_sx', baseline: baseline.meanBytes, treatment: sx.meanBytes, delta: Math.round((sx.meanBytes - baseline.meanBytes) * 1000) / 1000, passed: sx.meanBytes < baseline.meanBytes },
  ];
  return {
    status: 'completed',
    result: sxSupported || graphSupported ? 'supported' : 'refuted',
    metrics,
    evidence: { suiteVersion: report.suiteVersion, digest: languageBenchmarkDigest(report), metrics: report.metrics, comparisons: report.comparisons, recommendation: report.recommendation, tasks: report.tasks, designs: LANGUAGE_CANDIDATE_DESIGNS, priorArt: LANGUAGE_PRIOR_ART },
    limitations: report.limitations,
  };
}

async function executeKernel(input: { workspaceId: string; manifest: ResearchManifest; actor: string }): Promise<KernelOutput> {
  if (input.manifest.kind === 'language_roundtrip') return runLanguageKernel({ manifest: input.manifest });
  if (input.manifest.kind === 'verification_mutation') return runVerificationKernel(input);
  return runRoutingKernel(input);
}

function recordEngineeringProposal(input: { workspaceId: string; manifest: ResearchManifest; run: ResearchRun; actor: string }): void {
  const db = getOsDb();
  const content = {
    schemaVersion: '1.0',
    runId: input.run.id,
    manifestId: input.manifest.id,
    title: `Engineering proposal from ${input.manifest.title}`.slice(0, 300),
    expectedBenefit: input.run.metrics.filter((metric) => metric.passed).map((metric) => `${metric.name}: ${metric.baseline} -> ${metric.treatment}`),
    regressionTests: ['Run the focused research-loop suite', 'Run the full API suite', 'Re-run the same manifest and compare the digest'],
    rollbackPlan: 'Keep the proposal as a draft branch; do not merge or deploy without owner review and a passing full suite.',
    evidence: { metrics: input.run.metrics, limitations: input.run.limitations, reproducible: input.manifest.reproducibility },
    status: 'proposed-not-merged',
    createdAt: nowIso(),
  };
  db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
    VALUES (?, NULL, ?, ?, 'research-engineering-proposal', ?, ?)`)
    .run(newId('rep'), input.workspaceId, `engineering-proposal:${input.run.id}`, JSON.stringify(redactSecrets(content).value), nowIso());
  recordKnowledge({
    workspaceId: input.workspaceId, kind: 'engineering_decision', title: `research-proposal:${input.run.id}`,
    content: `Supported research run ${input.run.id} produced a draft engineering proposal. No merge or deployment was performed.`,
    provenance: `research-loop:${input.manifest.id}`, relatedType: 'research-run', relatedId: input.run.id,
    confidence: 0.6, evidence: { metrics: input.run.metrics, limitations: input.run.limitations }, actor: input.actor,
  });
}

export function listEngineeringProposals(workspaceId: string, limit = 20): Array<Record<string, unknown>> {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 20, 1), 50);
  const rows = getOsDb().prepare("SELECT id, name, content, created_at FROM os_artifacts WHERE workspace_id = ? AND kind = 'research-engineering-proposal' ORDER BY created_at DESC LIMIT ?")
    .all(workspaceId, bounded) as Array<{ id: string; name: string; content: string; created_at: string }>;
  return rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.created_at, ...parseJson<Record<string, unknown>>(row.content, {}) }));
}

export async function runResearchManifest(input: { workspaceId: string; manifestId: string; actor?: string }): Promise<ResearchRun> {
  const actor = input.actor ?? 'research-loop';
  const db = getOsDb();
  const manifest = getResearchManifest(input.workspaceId, input.manifestId);
  if (!manifest) throw new Error('Research manifest not found');
  if (manifest.status === 'completed') {
    const existing = db.prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? AND manifest_id = ? ORDER BY created_at DESC LIMIT 1').get(input.workspaceId, manifest.id) as Record<string, unknown> | undefined;
    if (existing) return rowToRun(existing);
  }
  if (manifest.status === 'rejected') throw new Error('Research manifest is rejected and cannot run');
  const errors = validateResearchManifest(manifest);
  if (errors.length) throw new Error(`Manifest validation failed: ${errors.join('; ')}`);
  const runKey = `${manifest.fingerprint}:run1`;
  const existing = db.prepare('SELECT * FROM os_research_runs WHERE workspace_id = ? AND run_key = ?').get(input.workspaceId, runKey) as Record<string, unknown> | undefined;
  if (existing) return rowToRun(existing);
  const started = Date.now();
  const startedAt = nowIso();
  db.prepare("UPDATE os_research_manifests SET status = 'running', updated_at = ? WHERE workspace_id = ? AND id = ?").run(startedAt, input.workspaceId, manifest.id);
  db.prepare("UPDATE os_research_backlog SET status = 'running', updated_at = ? WHERE workspace_id = ? AND id = ?").run(startedAt, input.workspaceId, manifest.backlogId);
  let output: KernelOutput;
  try {
    output = await executeKernel({ workspaceId: input.workspaceId, manifest, actor });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const run: ResearchRun = {
      id: newId('rrn'), workspaceId: input.workspaceId, manifestId: manifest.id, runKey, status: 'failed', result: 'inconclusive',
      metrics: [], evidence: { error: message.slice(0, 1000) }, limitations: ['The kernel failed before producing a valid result.'], durationMs: Date.now() - started, createdAt: nowIso(),
    };
    db.prepare(`INSERT INTO os_research_runs (id, workspace_id, manifest_id, run_key, status, result, metrics, evidence, limitations, duration_ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(run.id, run.workspaceId, run.manifestId, run.runKey, run.status, run.result, JSON.stringify(run.metrics), JSON.stringify(run.evidence), JSON.stringify(run.limitations), run.durationMs, run.createdAt);
    db.prepare("UPDATE os_research_manifests SET status = 'failed', updated_at = ? WHERE workspace_id = ? AND id = ?").run(nowIso(), input.workspaceId, manifest.id);
    db.prepare("UPDATE os_research_backlog SET status = 'failed', outcome = 'failed', attempts = attempts + 1, last_error = ?, updated_at = ? WHERE workspace_id = ? AND id = ?")
      .run(message.slice(0, 1000), nowIso(), input.workspaceId, manifest.backlogId);
    audit(db, { workspaceId: input.workspaceId, actor, action: 'research.run.failed', subject: run.id, detail: { manifestId: manifest.id, error: message.slice(0, 500) } });
    return run;
  }
  const run: ResearchRun = {
    id: newId('rrn'), workspaceId: input.workspaceId, manifestId: manifest.id, runKey, status: output.status, result: output.result,
    metrics: output.metrics, evidence: redactSecrets(output.evidence).value, limitations: output.limitations, durationMs: Date.now() - started, createdAt: nowIso(),
  };
  db.prepare(`INSERT INTO os_research_runs (id, workspace_id, manifest_id, run_key, status, result, metrics, evidence, limitations, duration_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(run.id, run.workspaceId, run.manifestId, run.runKey, run.status, run.result, JSON.stringify(run.metrics), JSON.stringify(run.evidence), JSON.stringify(run.limitations), run.durationMs, run.createdAt);
  const backlogStatus: BacklogStatus = output.result === 'refuted' ? 'rejected' : 'completed';
  db.prepare('UPDATE os_research_manifests SET status = ?, updated_at = ? WHERE workspace_id = ? AND id = ?').run('completed', nowIso(), input.workspaceId, manifest.id);
  db.prepare('UPDATE os_research_backlog SET status = ?, outcome = ?, attempts = attempts + 1, last_error = ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
    .run(backlogStatus, output.result, output.result === 'supported' ? '' : 'result is not supporting evidence', nowIso(), input.workspaceId, manifest.backlogId);
  recordKnowledge({
    workspaceId: input.workspaceId, kind: output.result === 'supported' ? 'experiment_result' : output.result === 'refuted' ? 'failed_approach' : 'experiment_result',
    title: `research-run:${run.id}`, content: `Research run ${run.id} for "${manifest.title}" returned ${output.result}.`,
    provenance: `research-loop:${manifest.id}`, relatedType: 'research-run', relatedId: run.id,
    confidence: output.result === 'supported' ? 0.65 : output.result === 'refuted' ? 0.5 : 0.3,
    evidence: { metrics: run.metrics, limitations: run.limitations, reproducible: manifest.reproducibility }, actor,
  });
  if (output.result === 'supported') recordEngineeringProposal({ workspaceId: input.workspaceId, manifest, run, actor });
  audit(db, { workspaceId: input.workspaceId, actor, action: 'research.run.completed', subject: run.id, detail: { manifestId: manifest.id, result: run.result, metrics: run.metrics.map((metric) => `${metric.name}:${metric.baseline}->${metric.treatment}`) } });
  return run;
}

function dayStart(): string {
  const date = new Date(); date.setUTCHours(0, 0, 0, 0); return date.toISOString();
}

function cyclesToday(workspaceId: string): number {
  return Number((getOsDb().prepare("SELECT COUNT(*) AS n FROM os_research_cycles WHERE workspace_id = ? AND status = 'started' AND created_at >= ?").get(workspaceId, dayStart()) as { n?: number } | undefined)?.n ?? 0);
}

function maxCyclesPerDay(): number {
  const parsed = Number(process.env['WORA_RESEARCH_MAX_CYCLES_PER_DAY']);
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), 1), 24) : 6;
}

function cooldownMs(): number {
  const parsed = Number(process.env['WORA_RESEARCH_COOLDOWN_MS']);
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), 60_000), 24 * 60 * 60_000) : DEFAULT_COOLDOWN_MS;
}

function recordCycle(input: { workspaceId: string; backlogId?: string | null; manifestId?: string | null; runId?: string | null; status: ResearchCycle['status']; reason?: string; error?: string; startedAt?: string }): ResearchCycle {
  const db = getOsDb();
  const now = nowIso();
  const id = newId('rcy');
  db.prepare(`INSERT INTO os_research_cycles (id, workspace_id, backlog_id, manifest_id, run_id, status, reason, error, started_at, completed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, input.workspaceId, input.backlogId ?? null, input.manifestId ?? null, input.runId ?? null, input.status,
      (input.reason ?? '').slice(0, 1000), (input.error ?? '').slice(0, 1000), input.startedAt ?? now,
      input.status === 'started' ? null : now, now);
  return rowToCycle(db.prepare('SELECT * FROM os_research_cycles WHERE id = ?').get(id) as Record<string, unknown>);
}

function nextBacklog(workspaceId: string): ResearchBacklogItem | null {
  const db = getOsDb();
  const row = db.prepare(`SELECT * FROM os_research_backlog WHERE workspace_id = ? AND status IN ('proposed','ready')
    AND attempts < ? ORDER BY priority DESC, created_at ASC LIMIT 1`).get(workspaceId, MAX_ATTEMPTS) as Record<string, unknown> | undefined;
  return row ? rowToBacklog(row) : null;
}

/** Atomically claim one candidate. SQLite serializes the write, so two workers
 *  cannot both execute the same backlog item. A stale running claim is
 *  recovered after ten minutes and counted as an attempt. */
function claimNextBacklog(workspaceId: string): ResearchBacklogItem | null {
  const db = getOsDb();
  const stale = new Date(Date.now() - 10 * 60_000).toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("UPDATE os_research_backlog SET status = 'ready', attempts = attempts + 1, last_error = 'stale running claim recovered', updated_at = ? WHERE workspace_id = ? AND status = 'running' AND updated_at < ?")
      .run(nowIso(), workspaceId, stale);
    const row = db.prepare(`SELECT * FROM os_research_backlog WHERE workspace_id = ? AND status IN ('proposed','ready')
      AND attempts < ? ORDER BY priority DESC, created_at ASC LIMIT 1`).get(workspaceId, MAX_ATTEMPTS) as Record<string, unknown> | undefined;
    if (!row) { db.exec('COMMIT'); return null; }
    db.prepare("UPDATE os_research_backlog SET status = 'running', updated_at = ? WHERE workspace_id = ? AND id = ?").run(nowIso(), workspaceId, String(row['id']));
    db.exec('COMMIT');
    return rowToBacklog({ ...row, status: 'running', updated_at: nowIso() });
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original error */ }
    throw error;
  }
}

export async function researchLoopTick(input: { workspaceId: string; actor?: string; force?: boolean; env?: NodeJS.ProcessEnv }): Promise<{ acted: boolean; reason: string; cycle?: ResearchCycle; manifest?: ResearchManifest; run?: ResearchRun }> {
  const workspaceId = input.workspaceId;
  const actor = input.actor ?? 'research-loop';
  const state = getResearchLoopState(workspaceId);
  const autonomy = getAutonomyState(workspaceId);
  if (!autonomy.enabled) return { acted: false, reason: 'autonomous research is paused by the owner' };
  const program = getAsiProgram(workspaceId);
  if (!program) return { acted: false, reason: 'no ASI program exists; bootstrap it before starting the research loop' };
  const budget = executionBudgetSnapshot(workspaceId);
  if (!budget.allowed) return { acted: false, reason: `execution budget stop: ${budget.stopReason}` };
  if (!input.force && state.nextCycleAt && Date.parse(state.nextCycleAt) > Date.now()) return { acted: false, reason: `research backoff until ${state.nextCycleAt}` };
  if (cyclesToday(workspaceId) >= maxCyclesPerDay()) return { acted: false, reason: `daily research cycle limit (${maxCyclesPerDay()}) reached` };
  let item = claimNextBacklog(workspaceId);
  if (!item) {
    generateResearchBacklog({ workspaceId, actor });
    item = claimNextBacklog(workspaceId);
  }
  if (!item) {
    const next = new Date(Date.now() + cooldownMs()).toISOString();
    persistState({ ...state, nextCycleAt: next, lastCycleAt: nowIso(), lastError: 'no eligible candidate' });
    const cycle = recordCycle({ workspaceId, status: 'skipped', reason: 'no eligible research candidate; backlog generation produced no new question' });
    return { acted: false, reason: cycle.reason, cycle };
  }
  const startedAt = nowIso();
  const cycle = recordCycle({ workspaceId, backlogId: item.id, status: 'started', reason: 'selected highest-priority candidate', startedAt });
  try {
    const manifest = promoteBacklogItem({ workspaceId, backlogId: item.id, actor });
    const run = await runResearchManifest({ workspaceId, manifestId: manifest.id, actor });
    if (run.status === 'failed') throw new Error(`research run failed: ${String(run.evidence['error'] ?? 'unknown error').slice(0, 500)}`);
    const now = nowIso();
    const next = new Date(Date.now() + cooldownMs()).toISOString();
    const updated = persistState({ ...state, cycles: state.cycles + 1, failures: 0, backoffMs: BASE_BACKOFF_MS, nextCycleAt: next, lastCycleAt: now, lastError: '' });
    recordCycle({ workspaceId, backlogId: item.id, manifestId: manifest.id, runId: run.id, status: 'completed', reason: `${run.result}; next cycle after ${updated.nextCycleAt}`, startedAt });
    try { refreshAsiRoadmap(workspaceId, actor); } catch { /* roadmap is additive */ }
    try { generateAsiReport({ workspaceId, period: 'weekly', actor }); } catch { /* report is additive */ }
    return { acted: true, reason: `executed ${manifest.kind}: ${run.result}`, cycle, manifest, run };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failures = state.failures + 1;
    const backoff = Math.min(BASE_BACKOFF_MS * 2 ** Math.min(failures, 8), MAX_BACKOFF_MS);
    const now = nowIso();
    persistState({ ...state, failures, backoffMs: backoff, nextCycleAt: new Date(Date.now() + backoff).toISOString(), lastCycleAt: now, lastError: message });
    recordCycle({ workspaceId, backlogId: item.id, status: 'failed', reason: 'candidate failed before a valid run', error: message, startedAt });
    return { acted: false, reason: `research cycle failed: ${message}`, cycle };
  }
}

export function researchLoopSnapshot(workspaceId: string): Record<string, unknown> {
  const state = getResearchLoopState(workspaceId);
  const backlog = listResearchBacklog(workspaceId, 100);
  const manifests = listResearchManifests(workspaceId, 50);
  const runs = listResearchRuns(workspaceId, 50);
  const cycles = listResearchCycles(workspaceId, 50);
  const latestLanguage = runs.find((run) => manifests.find((manifest) => manifest.id === run.manifestId)?.kind === 'language_roundtrip');
  return {
    schemaVersion: RESEARCH_LOOP_SCHEMA_VERSION,
    state,
    counts: {
      proposed: backlog.filter((item) => item.status === 'proposed').length,
      ready: backlog.filter((item) => item.status === 'ready').length,
      completed: backlog.filter((item) => item.status === 'completed').length,
      failed: backlog.filter((item) => item.status === 'failed').length,
      blocked: backlog.filter((item) => item.status === 'blocked').length,
      rejected: backlog.filter((item) => item.status === 'rejected').length,
      manifests: manifests.length,
      runs: runs.length,
      cyclesToday: cyclesToday(workspaceId),
    },
    backlog: backlog.slice(0, 30),
    manifests: manifests.slice(0, 20),
    runs: runs.slice(0, 20),
    cycles: cycles.slice(0, 20),
    nextCandidate: backlog.find((item) => item.status === 'proposed' || item.status === 'ready') ?? null,
    latestLanguageRun: latestLanguage ?? null,
    engineeringProposals: listEngineeringProposals(workspaceId, 10),
    limits: { maxCyclesPerDay: maxCyclesPerDay(), cooldownMs: cooldownMs(), maxAttempts: MAX_ATTEMPTS, backoffCapMs: MAX_BACKOFF_MS },
    limitations: [
      'Research execution is deterministic and local; no model training, paid API or GPU is used.',
      'Generated candidates are proposals, not facts; they remain unverified until a stored run and independent verification support them.',
      'The loop selects one candidate per cycle and backs off after failures; it cannot create an unbounded execution storm.',
      'Engineering proposals are draft artifacts; no branch, PR, merge or deployment is created automatically.',
    ],
  };
}

/** Read-only language surface for the owner UI and API. */
export function languageDiscoverySnapshot(): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    priorArt: LANGUAGE_PRIOR_ART,
    designs: LANGUAGE_CANDIDATE_DESIGNS,
    tasks: LANGUAGE_TASKS.map((task) => ({ id: task.id, split: task.split, tags: task.tags, description: task.description })),
    latestBenchmark: runLanguageBenchmark(),
    limitations: ['This is a bounded design harness, not evidence of AGI, ASI or a superior machine-native language.'],
  };
}
