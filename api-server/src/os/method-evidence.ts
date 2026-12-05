/**
 * WORA OS — contextual method evidence.
 *
 * A method outcome is not a global verdict on the method. This ledger records
 * what was attempted, on which problem structure, with which inputs, how the
 * result was verified, and whether the failure belongs to the method, the
 * model, the input or the runtime. Adaptive scoring reads only active,
 * trusted evidence and weights it by relevance to the current context.
 */
import { createHash } from 'node:crypto';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { redactSecrets } from './secrets.js';
import { scientificKindForTool, structuredScientificKind } from './scientific-routing.js';
import type { ProblemProfile } from './problem.js';

export const METHOD_EVIDENCE_SCHEMA_VERSION = '1.0';

export type MethodEvidenceOutcome =
  | 'verified_optimal'
  | 'verified_feasible'
  | 'verified_approximate'
  | 'invalid_result'
  | 'input_incompatibility'
  | 'model_infeasible'
  | 'runtime_failure'
  | 'runtime_timeout'
  | 'authorization_denied'
  | 'untrusted_failure'
  | 'untrusted_success';

export type MethodEvidenceStatus = 'active' | 'superseded' | 'revoked';

export interface MethodEvidenceInputTraits {
  kind: string;
  rows: number | null;
  cols: number | null;
  employees: number | null;
  shifts: number | null;
  variables: number | null;
  constraints: number | null;
  hasForbidden: boolean;
  hasCapacity: boolean;
  hasTimeWindows: boolean;
  hasBounds: boolean;
  hasIntegerVars: boolean;
  numericScale: 'unknown' | 'small' | 'medium' | 'large' | 'extreme';
  numericCount: number;
}

export interface MethodEvidenceContext {
  schemaVersion: typeof METHOD_EVIDENCE_SCHEMA_VERSION;
  domain: string | null;
  problemType: string | null;
  structureKind: string | null;
  shapeKind: string | null;
  input: MethodEvidenceInputTraits;
  constraintsCount: number;
  variableCount: number;
  uncertaintyLevel: string | null;
  precision: string | null;
  objectiveDigest: string;
  contextDigest: string;
}

export interface MethodEvidenceRecord {
  id: string;
  workspaceId: string;
  missionId: string;
  taskId: string | null;
  runId: string | null;
  toolId: string;
  algorithmId: string | null;
  context: MethodEvidenceContext;
  contextDigest: string;
  outcome: MethodEvidenceOutcome;
  resultStatus: string;
  failureCategory: string | null;
  trusted: boolean;
  lessonEligible: boolean;
  methodRelevant: boolean;
  operational: boolean;
  verificationStrength: number;
  quality: number;
  confidence: number;
  durationMs: number | null;
  provenance: string;
  status: MethodEvidenceStatus;
  supersededBy: string | null;
  revokedBy: string | null;
  revokedAt: string | null;
  revocationReason: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContextualMethodHistory {
  toolId: string;
  contextDigest: string | null;
  attempts: number;
  verified: number;
  failed: number;
  neutral: number;
  successRate: number;
  averageDurationMs: number | null;
  trustedAttempts: number;
  untrustedAttempts: number;
  operationalAttempts: number;
  matchingAttempts: number;
  matchingVerified: number;
  matchingFailed: number;
  successWeight: number;
  failureWeight: number;
  smoothedSuccess: number;
  evidenceConfidence: number;
  historyFit: number;
  failureBreakdown: Record<string, number>;
  explanation: string[];
  recent: Array<{
    id: string; outcome: MethodEvidenceOutcome; trusted: boolean; confidence: number;
    contextDigest: string; createdAt: string; status: MethodEvidenceStatus;
  }>;
}

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 32);
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function modelOf(input: unknown): Record<string, unknown> | null {
  if (!isRecord(input)) return null;
  return isRecord(input['model']) ? input['model'] : input;
}

function finiteNumbers(value: unknown, found: number[], depth = 0): void {
  if (found.length >= 5_000 || depth > 8) return;
  if (typeof value === 'number' && Number.isFinite(value)) { found.push(value); return; }
  if (Array.isArray(value)) { for (const item of value) finiteNumbers(item, found, depth + 1); return; }
  if (!isRecord(value)) return;
  for (const item of Object.values(value)) finiteNumbers(item, found, depth + 1);
}

function scaleOf(numbers: number[]): MethodEvidenceInputTraits['numericScale'] {
  if (!numbers.length) return 'unknown';
  const max = Math.max(...numbers.map((value) => Math.abs(value)));
  if (!Number.isFinite(max)) return 'extreme';
  if (max <= 10) return 'small';
  if (max <= 1_000) return 'medium';
  if (max <= 1_000_000) return 'large';
  return 'extreme';
}

function inputTraits(model: Record<string, unknown> | null, objective: string): MethodEvidenceInputTraits {
  const numbers: number[] = [];
  finiteNumbers(model ?? {}, numbers);
  const matrix = Array.isArray(model?.['costMatrix']) ? model!['costMatrix'] as unknown[] : null;
  const employees = Array.isArray(model?.['employees']) ? model!['employees'] as unknown[] : null;
  const shifts = Array.isArray(model?.['shifts']) ? model!['shifts'] as unknown[] : null;
  const constraints = Array.isArray(model?.['constraints']) ? model!['constraints'] as unknown[] : null;
  const objectiveTerms = Array.isArray(model?.['objective']) ? model!['objective'] as unknown[] : null;
  const binaryVars = Array.isArray(model?.['binaryVars']) ? model!['binaryVars'] as unknown[] : null;
  const integerVars = Array.isArray(model?.['integerVars']) ? model!['integerVars'] as unknown[] : null;
  const bounds = model?.['bounds'];
  const boundsPresent = Array.isArray(bounds) ? bounds.length > 0 : isRecord(bounds) && Object.keys(bounds).length > 0;
  return {
    kind: String(model?.['kind'] ?? model?.['type'] ?? 'structured'),
    rows: matrix?.length ?? null,
    cols: matrix && Array.isArray(matrix[0]) ? (matrix[0] as unknown[]).length : null,
    employees: employees?.length ?? null,
    shifts: shifts?.length ?? null,
    variables: binaryVars?.length ?? integerVars?.length ?? objectiveTerms?.length ?? null,
    constraints: constraints?.length ?? null,
    hasForbidden: Boolean(Array.isArray(model?.['forbidden']) && (model!['forbidden'] as unknown[]).length) || /forbidden|side[- ]constraint|ممنوع|قيد\s*جانبي/iu.test(objective),
    hasCapacity: Boolean(Array.isArray(model?.['vehicles']) && (model!['vehicles'] as Array<Record<string, unknown>>).some((vehicle) => vehicle?.['capacity'] !== undefined)) || /capacity|سعة/iu.test(objective),
    hasTimeWindows: /time\s*window|delivery\s*window|نافذة\s*زمنية/iu.test(objective),
    hasBounds: boundsPresent,
    hasIntegerVars: Boolean(binaryVars?.length || integerVars?.length || model?.['integerVars'] === true || model?.['binaryVars'] === true),
    numericScale: scaleOf(numbers),
    numericCount: numbers.length,
  };
}

export function buildMethodEvidenceContext(input: {
  objective: string;
  profile?: ProblemProfile | null;
  toolInput?: unknown;
}): MethodEvidenceContext {
  const objective = input.objective.slice(0, 4_000);
  const model = modelOf(input.toolInput);
  const shapeKind = structuredScientificKind(model);
  const profile = input.profile ?? null;
  const problemType = profile?.features.problemType ?? null;
  const structureKind = shapeKind
    ?? scientificKindForTool(profile?.scientific.method?.toolId ?? null)
    ?? problemType;
  const traits = inputTraits(model, objective);
  const contextBase = {
    domain: profile?.domain ?? null,
    problemType,
    structureKind,
    shapeKind,
    input: traits,
    constraintsCount: profile?.features.constraintsCount ?? traits.constraints ?? 0,
    variableCount: profile?.features.variableCount ?? traits.variables ?? 0,
    uncertaintyLevel: profile?.features.uncertaintyLevel ?? null,
    precision: profile?.features.precision ?? null,
    objectiveDigest: digest(objective.replace(/\s+/gu, ' ').trim().toLowerCase()),
  };
  return {
    schemaVersion: METHOD_EVIDENCE_SCHEMA_VERSION,
    ...contextBase,
    contextDigest: digest(contextBase),
  };
}

function classifyOutcome(input: {
  reviewPassed: boolean;
  resultStatus: string;
  failureCategory?: string | null;
  issues?: string[];
}): MethodEvidenceOutcome {
  if (input.reviewPassed) {
    if (input.resultStatus === 'optimal') return 'verified_optimal';
    if (input.resultStatus === 'feasible') return 'verified_feasible';
    if (input.resultStatus === 'approximate') return 'verified_approximate';
    return 'untrusted_success';
  }
  const category = (input.failureCategory ?? '').toLowerCase();
  const issues = (input.issues ?? []).join('; ').toLowerCase();
  if (/authoriz|permission|not enabled|not assigned|denied/u.test(category) || /permission|authoriz|not enabled|denied/u.test(issues)) return 'authorization_denied';
  if (/timeout|timed out/u.test(category) || /timed out|timeout/u.test(issues)) return 'runtime_timeout';
  if (/invalid_input|input_incompatibility|schema|malformed/u.test(category) || /invalid input|schema|malformed/u.test(issues)) return 'input_incompatibility';
  if (/empty_output|no output|invalid_result/u.test(category) || /no output|empty/u.test(issues)) return 'invalid_result';
  if (/solver_failure/u.test(category)) {
    if (/infeasible|no feasible/u.test(issues)) return 'model_infeasible';
    return 'runtime_failure';
  }
  if (/verification_failed/u.test(category) || /verification|objective|constraint|invalid/u.test(issues)) return 'invalid_result';
  return 'untrusted_failure';
}

function outcomeFacts(outcome: MethodEvidenceOutcome, reviewPassed: boolean, verificationStrength: number): {
  trusted: boolean; lessonEligible: boolean; methodRelevant: boolean; operational: boolean; quality: number;
} {
  const success = outcome === 'verified_optimal' || outcome === 'verified_feasible' || outcome === 'verified_approximate';
  const operational = outcome === 'runtime_failure' || outcome === 'runtime_timeout' || outcome === 'authorization_denied';
  const methodRelevant = success || outcome === 'invalid_result' || outcome === 'input_incompatibility';
  const trusted = reviewPassed || (!operational && verificationStrength > 0 && outcome !== 'untrusted_failure' && outcome !== 'untrusted_success');
  const quality = outcome === 'verified_optimal' ? 1
    : outcome === 'verified_feasible' ? 0.9
      : outcome === 'verified_approximate' ? 0.75
        : outcome === 'model_infeasible' ? 0.2
          : 0;
  return { trusted, lessonEligible: success && trusted, methodRelevant, operational, quality };
}

function verificationStrengthOf(checks: Array<{ id?: string; status?: string }> | undefined): number {
  if (!checks?.length) return 0;
  const passed = checks.filter((check) => check.status === 'passed').length;
  return Math.max(0, Math.min(1, passed / checks.length));
}

export function recordMethodEvidence(input: {
  workspaceId: string;
  missionId: string;
  taskId?: string | null;
  runId?: string | null;
  toolId: string;
  algorithmId?: string | null;
  objective: string;
  profile?: ProblemProfile | null;
  toolInput?: unknown;
  resultStatus: string;
  reviewPassed: boolean;
  independentChecks?: Array<{ id?: string; status?: string }>;
  durationMs?: number | null;
  failureCategory?: string | null;
  issues?: string[];
  actor: string;
}): MethodEvidenceRecord {
  const context = buildMethodEvidenceContext({ objective: input.objective, profile: input.profile, toolInput: input.toolInput });
  const outcome = classifyOutcome({
    reviewPassed: input.reviewPassed, resultStatus: input.resultStatus,
    failureCategory: input.failureCategory, issues: input.issues,
  });
  const verificationStrength = input.reviewPassed ? 1 : verificationStrengthOf(input.independentChecks);
  const facts = outcomeFacts(outcome, input.reviewPassed, verificationStrength);
  const confidence = facts.trusted ? Math.round((0.35 + 0.65 * verificationStrength) * 1000) / 1000 : 0.15;
  const id = newId('mev');
  const ts = nowIso();
  const provenance = `mission:${input.missionId}/task:${input.taskId ?? 'none'}/run:${input.runId ?? 'none'}`;
  const db = getOsDb();
  db.prepare(`INSERT INTO os_method_evidence
    (id, workspace_id, mission_id, task_id, run_id, tool_id, algorithm_id, context, context_digest,
     outcome, result_status, failure_category, trusted, lesson_eligible, method_relevant, operational,
     verification_strength, quality, confidence, duration_ms, provenance, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`)
    .run(
      id, input.workspaceId, input.missionId, input.taskId ?? null, input.runId ?? null, input.toolId, input.algorithmId ?? null,
      JSON.stringify(redactSecrets(context).value).slice(0, 20_000), context.contextDigest,
      outcome, input.resultStatus.slice(0, 80), (input.failureCategory ?? '').slice(0, 120) || null,
      facts.trusted ? 1 : 0, facts.lessonEligible ? 1 : 0, facts.methodRelevant ? 1 : 0, facts.operational ? 1 : 0,
      verificationStrength, facts.quality, confidence,
      typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) ? Math.max(0, Math.round(input.durationMs)) : null,
      provenance, ts, ts,
    );
  audit(db, {
    workspaceId: input.workspaceId, actor: input.actor, action: 'method-evidence.recorded', subject: id,
    detail: { missionId: input.missionId, taskId: input.taskId ?? null, toolId: input.toolId, outcome, trusted: facts.trusted, contextDigest: context.contextDigest },
  });
  return getMethodEvidence(input.workspaceId, id)!;
}

function view(row: Record<string, string | number | null>): MethodEvidenceRecord {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), missionId: String(row['mission_id']),
    taskId: row['task_id'] == null ? null : String(row['task_id']), runId: row['run_id'] == null ? null : String(row['run_id']),
    toolId: String(row['tool_id']), algorithmId: row['algorithm_id'] == null ? null : String(row['algorithm_id']),
    context: redactSecrets(parseJson<MethodEvidenceContext>(String(row['context'] ?? '{}'), {} as MethodEvidenceContext)).value,
    contextDigest: String(row['context_digest']), outcome: String(row['outcome']) as MethodEvidenceOutcome,
    resultStatus: String(row['result_status']), failureCategory: row['failure_category'] == null ? null : String(row['failure_category']),
    trusted: Number(row['trusted']) === 1, lessonEligible: Number(row['lesson_eligible']) === 1,
    methodRelevant: Number(row['method_relevant']) === 1, operational: Number(row['operational']) === 1,
    verificationStrength: Number(row['verification_strength']), quality: Number(row['quality']), confidence: Number(row['confidence']),
    durationMs: row['duration_ms'] == null ? null : Number(row['duration_ms']), provenance: String(row['provenance']),
    status: String(row['status']) as MethodEvidenceStatus, supersededBy: row['superseded_by'] == null ? null : String(row['superseded_by']),
    revokedBy: row['revoked_by'] == null ? null : String(row['revoked_by']), revokedAt: row['revoked_at'] == null ? null : String(row['revoked_at']),
    revocationReason: String(row['revocation_reason'] ?? ''), createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

export function getMethodEvidence(workspaceId: string, id: string): MethodEvidenceRecord | null {
  const row = getOsDb().prepare('SELECT * FROM os_method_evidence WHERE workspace_id = ? AND id = ?').get(workspaceId, id) as Record<string, string | number | null> | undefined;
  return row ? view(row) : null;
}

export function listMethodEvidence(workspaceId: string, opts: { toolId?: string; status?: MethodEvidenceStatus | 'all'; limit?: number } = {}): MethodEvidenceRecord[] {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const db = getOsDb();
  const clauses = ['workspace_id = ?'];
  const values: Array<string | number> = [workspaceId];
  if (opts.toolId) { clauses.push('tool_id = ?'); values.push(opts.toolId); }
  if (opts.status && opts.status !== 'all') { clauses.push('status = ?'); values.push(opts.status); }
  values.push(limit);
  const rows = db.prepare(`SELECT * FROM os_method_evidence WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`).all(...values) as Array<Record<string, string | number | null>>;
  return rows.map(view);
}

export function revokeMethodEvidence(workspaceId: string, id: string, actor: string, reason: string): MethodEvidenceRecord {
  const db = getOsDb();
  const evidence = getMethodEvidence(workspaceId, id);
  if (!evidence) throw new Error('Method evidence not found');
  if (evidence.status === 'revoked') return evidence;
  db.prepare("UPDATE os_method_evidence SET status = 'revoked', revoked_by = ?, revoked_at = ?, revocation_reason = ?, updated_at = ? WHERE workspace_id = ? AND id = ?")
    .run(actor.slice(0, 200), nowIso(), reason.slice(0, 500), nowIso(), workspaceId, id);
  audit(db, { workspaceId, actor, action: 'method-evidence.revoked', subject: id, detail: { reason: reason.slice(0, 300), toolId: evidence.toolId, contextDigest: evidence.contextDigest } });
  return getMethodEvidence(workspaceId, id)!;
}

export function supersedeMethodEvidence(workspaceId: string, id: string, supersededBy: string, actor: string, reason: string): MethodEvidenceRecord {
  const db = getOsDb();
  const evidence = getMethodEvidence(workspaceId, id);
  const replacement = getMethodEvidence(workspaceId, supersededBy);
  if (!evidence) throw new Error('Method evidence not found');
  if (!replacement) throw new Error('Replacement method evidence not found');
  if (replacement.status !== 'active') throw new Error('Replacement method evidence must be active');
  if (evidence.toolId !== replacement.toolId) throw new Error('Only evidence for the same method can supersede it');
  db.prepare("UPDATE os_method_evidence SET status = 'superseded', superseded_by = ?, updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'active'")
    .run(supersededBy, nowIso(), workspaceId, id);
  audit(db, { workspaceId, actor, action: 'method-evidence.superseded', subject: id, detail: { supersededBy, reason: reason.slice(0, 300), toolId: evidence.toolId } });
  return getMethodEvidence(workspaceId, id)!;
}

function relevance(context: MethodEvidenceContext | null, target: MethodEvidenceContext | null): number {
  if (!context || !target) return 0.1;
  if (context.contextDigest === target.contextDigest) return 1;
  if (context.structureKind && context.structureKind === target.structureKind) return 0.55;
  if (context.problemType && context.problemType === target.problemType) return 0.3;
  return 0.08;
}

function legacyEvidence(workspaceId: string, toolId: string): Array<{
  id: string; outcome: MethodEvidenceOutcome; trusted: boolean; confidence: number; context: MethodEvidenceContext | null;
  contextDigest: string; createdAt: string; status: MethodEvidenceStatus; durationMs: number | null;
}> {
  const rows = getOsDb().prepare("SELECT id, payload, created_at FROM os_decision_records WHERE workspace_id = ? AND kind = 'method-outcome' ORDER BY created_at DESC LIMIT 500")
    .all(workspaceId) as Array<{ id: string; payload?: string; created_at: string }>;
  const result: Array<{
    id: string; outcome: MethodEvidenceOutcome; trusted: boolean; confidence: number; context: MethodEvidenceContext | null;
    contextDigest: string; createdAt: string; status: MethodEvidenceStatus; durationMs: number | null;
  }> = [];
  for (const row of rows) {
    const payload = parseJson<Record<string, unknown> | null>(row.payload ?? '{}', null);
    if (!payload || payload['tool'] !== toolId || typeof payload['verificationPassed'] !== 'boolean') continue;
    const resultStatus = String(payload['status'] ?? (payload['verificationPassed'] ? 'feasible' : 'not_verified'));
    const outcome = classifyOutcome({
      reviewPassed: payload['verificationPassed'] === true,
      resultStatus,
      failureCategory: typeof payload['failureCategory'] === 'string'
        ? payload['failureCategory']
        : payload['verificationPassed'] === false ? 'verification_failed' : null,
      issues: Array.isArray(payload['issues']) ? payload['issues'].map(String) : [],
    });
    const context = isRecord(payload['context']) ? payload['context'] as unknown as MethodEvidenceContext : null;
    result.push({
      id: row.id, outcome, trusted: true, confidence: 0.5,
      context, contextDigest: context?.contextDigest ?? 'legacy-global',
      createdAt: row.created_at, status: 'active',
      durationMs: typeof payload['durationMs'] === 'number' ? payload['durationMs'] : null,
    });
  }
  return result;
}

export function contextualHistoryFor(workspaceId: string, toolId: string, target: MethodEvidenceContext | null): ContextualMethodHistory {
  const rows = listMethodEvidence(workspaceId, { toolId, status: 'active', limit: 500 }).map((entry) => ({
    id: entry.id, outcome: entry.outcome, trusted: entry.trusted, confidence: entry.confidence,
    context: entry.context ?? null, contextDigest: entry.contextDigest, createdAt: entry.createdAt,
    status: entry.status, durationMs: entry.durationMs,
  }));
  // The ledger is authoritative once it has entries for this tool. Legacy
  // method-outcome decision records are read only for workspaces that have not
  // migrated yet, so an outcome is never counted twice.
  const all = rows.length ? rows : legacyEvidence(workspaceId, toolId);
  let verified = 0;
  let failed = 0;
  let neutral = 0;
  let trustedAttempts = 0;
  let untrustedAttempts = 0;
  let operationalAttempts = 0;
  let matchingAttempts = 0;
  let matchingVerified = 0;
  let matchingFailed = 0;
  let successWeight = 0;
  let failureWeight = 0;
  let durationSum = 0;
  let durationCount = 0;
  const failureBreakdown: Record<string, number> = {};
  for (const entry of all) {
    const match = relevance(entry.context, target);
    const isMatching = Boolean(target && entry.context?.contextDigest === target.contextDigest);
    if (isMatching) matchingAttempts += 1;
    const operational = entry.outcome === 'runtime_failure' || entry.outcome === 'runtime_timeout' || entry.outcome === 'authorization_denied';
    if (operational) { operationalAttempts += 1; continue; }
    if (!entry.trusted) { untrustedAttempts += 1; continue; }
    trustedAttempts += 1;
    const success = entry.outcome === 'verified_optimal' || entry.outcome === 'verified_feasible' || entry.outcome === 'verified_approximate';
    const failure = entry.outcome === 'invalid_result' || entry.outcome === 'input_incompatibility';
    if (entry.outcome === 'model_infeasible') { neutral += 1; continue; }
    if (!success && !failure) continue;
    const quality = entry.outcome === 'verified_optimal' ? 1 : entry.outcome === 'verified_feasible' ? 0.9 : entry.outcome === 'verified_approximate' ? 0.75 : 1;
    const weight = Math.max(0.02, match * entry.confidence * quality);
    if (success) {
      verified += 1; successWeight += weight;
      if (isMatching) matchingVerified += 1;
    } else {
      failed += 1; failureWeight += weight;
      failureBreakdown[entry.outcome] = (failureBreakdown[entry.outcome] ?? 0) + 1;
      if (isMatching) matchingFailed += 1;
    }
    if (entry.durationMs !== null) { durationSum += entry.durationMs; durationCount += 1; }
  }
  const attempts = verified + failed;
  const totalWeight = successWeight + failureWeight;
  const smoothedSuccess = totalWeight > 0 ? (successWeight + 2) / (totalWeight + 4) : 0.5;
  const evidenceConfidence = totalWeight > 0 ? totalWeight / (totalWeight + 4) : 0;
  const historyFit = 0.5 + (smoothedSuccess - 0.5) * evidenceConfidence;
  const explanation: string[] = [];
  if (!trustedAttempts) explanation.push('No trusted method evidence exists for this workspace.');
  else if (!attempts) explanation.push(`No method-relevant trusted outcome for ${toolId}; ${operationalAttempts} operational failure(s) and ${untrustedAttempts} untrusted outcome(s) were excluded.`);
  else explanation.push(`${verified} verified and ${failed} method-relevant failure(s) in scope; smoothed success ${smoothedSuccess.toFixed(3)} with evidence confidence ${evidenceConfidence.toFixed(3)}.`);
  if (operationalAttempts) explanation.push(`${operationalAttempts} runtime/authorization failure(s) excluded from method suitability.`);
  if (untrustedAttempts) explanation.push(`${untrustedAttempts} untrusted outcome(s) excluded.`);
  if (matchingAttempts) explanation.push(`${matchingAttempts} outcome(s) match this exact problem/input context.`);
  return {
    toolId, contextDigest: target?.contextDigest ?? null,
    attempts, verified, failed, neutral, successRate: attempts ? verified / attempts : 0.5,
    averageDurationMs: durationCount ? Math.round(durationSum / durationCount) : null,
    trustedAttempts, untrustedAttempts, operationalAttempts,
    matchingAttempts, matchingVerified, matchingFailed,
    successWeight: Math.round(successWeight * 1000) / 1000, failureWeight: Math.round(failureWeight * 1000) / 1000,
    smoothedSuccess: Math.round(smoothedSuccess * 1000) / 1000,
    evidenceConfidence: Math.round(evidenceConfidence * 1000) / 1000,
    historyFit: Math.round(historyFit * 1000) / 1000,
    failureBreakdown,
    explanation,
    recent: all.slice(0, 5).map((entry) => ({
      id: entry.id, outcome: entry.outcome, trusted: entry.trusted, confidence: entry.confidence,
      contextDigest: entry.contextDigest, createdAt: entry.createdAt, status: entry.status,
    })),
  };
}
