/**
 * WORA Personal — durable knowledge ledger.
 *
 * The ledger keeps observations, documents, hypotheses, experiment results and
 * engineering decisions separate. New records are candidates by default; a
 * caller cannot promote a claim to verified merely by writing a label.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { redactSecrets } from './secrets.js';

export const KNOWLEDGE_SCHEMA_VERSION = '1.0';

export type KnowledgeKind =
  | 'observation' | 'document' | 'verified_fact' | 'hypothesis'
  | 'experiment_result' | 'engineering_decision' | 'failed_approach' | 'proven_improvement'
  // Accepted on a bounded subset of the pre-registered design: real evidence,
  // explicitly not a proven improvement until the full criteria run.
  | 'unverified_improvement';
export type KnowledgeStatus = 'candidate' | 'active' | 'revoked';

export interface KnowledgeRecord {
  id: string;
  workspaceId: string;
  kind: KnowledgeKind;
  title: string;
  content: string;
  provenance: string;
  sourceUrl: string | null;
  sourceDigest: string | null;
  confidence: number;
  status: KnowledgeStatus;
  relatedType: string;
  relatedId: string;
  evidence: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeInput {
  workspaceId: string;
  kind: KnowledgeKind;
  title: string;
  content: string;
  provenance?: string;
  sourceUrl?: string | null;
  sourceDigest?: string | null;
  confidence?: number;
  relatedType?: string;
  relatedId?: string;
  evidence?: Record<string, unknown>;
  actor?: string;
}

const KINDS: KnowledgeKind[] = ['observation', 'document', 'verified_fact', 'hypothesis', 'experiment_result', 'engineering_decision', 'failed_approach', 'proven_improvement', 'unverified_improvement'];
const MAX_TEXT = 20_000;

function clean(value: unknown, label: string, max = MAX_TEXT): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`);
  const result = value.trim();
  if (result.length > max) throw new Error(`${label} exceeds ${max} characters`);
  return result;
}

function view(row: Record<string, unknown>): KnowledgeRecord {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), kind: String(row['kind']) as KnowledgeKind,
    title: String(row['title']), content: String(row['content']), provenance: String(row['provenance'] ?? ''),
    sourceUrl: row['source_url'] ? String(row['source_url']) : null,
    sourceDigest: row['source_digest'] ? String(row['source_digest']) : null,
    confidence: Number(row['confidence'] ?? 0.5), status: String(row['status'] ?? 'candidate') as KnowledgeStatus,
    relatedType: String(row['related_type'] ?? ''), relatedId: String(row['related_id'] ?? ''),
    evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

export function recordKnowledge(input: KnowledgeInput): KnowledgeRecord {
  if (!KINDS.includes(input.kind)) throw new Error(`Unknown knowledge kind "${input.kind}"`);
  const workspaceId = clean(input.workspaceId, 'workspaceId', 200);
  const title = redactSecrets(clean(input.title, 'title', 500)).value;
  const content = redactSecrets(clean(input.content, 'content')).value;
  const provenance = redactSecrets(input.provenance ?? 'system').value.slice(0, 1_000);
  const confidence = Math.min(1, Math.max(0, Number.isFinite(input.confidence) ? Number(input.confidence) : 0.5));
  const db = getOsDb();
  const existing = db.prepare('SELECT * FROM os_knowledge WHERE workspace_id = ? AND kind = ? AND related_type = ? AND related_id = ? AND title = ?')
    .get(workspaceId, input.kind, input.relatedType ?? '', input.relatedId ?? '', title) as Record<string, unknown> | undefined;
  const id = existing ? String(existing['id']) : newId('knw');
  const stamp = nowIso();
  if (existing) {
    db.prepare(`UPDATE os_knowledge SET content = ?, provenance = ?, source_url = ?, source_digest = ?, confidence = ?, evidence = ?, updated_at = ? WHERE id = ?`)
      .run(content, provenance, input.sourceUrl ?? null, input.sourceDigest ?? null, confidence, JSON.stringify(input.evidence ?? {}), stamp, id);
  } else {
    db.prepare(`INSERT INTO os_knowledge (id, workspace_id, kind, title, content, provenance, source_url, source_digest, confidence, status, related_type, related_id, evidence, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'candidate', ?, ?, ?, ?, ?)`)
      .run(id, workspaceId, input.kind, title, content, provenance, input.sourceUrl ?? null, input.sourceDigest ?? null,
        confidence, input.relatedType ?? '', input.relatedId ?? '', JSON.stringify(input.evidence ?? {}), stamp, stamp);
  }
  audit(db, { workspaceId, actor: input.actor ?? 'system', action: existing ? 'knowledge.updated' : 'knowledge.recorded', subject: id, detail: { kind: input.kind, status: 'candidate', relatedType: input.relatedType ?? '', relatedId: input.relatedId ?? '' } });
  return view(db.prepare('SELECT * FROM os_knowledge WHERE id = ?').get(id) as Record<string, unknown>);
}

export function listKnowledge(workspaceId: string, options: { kind?: KnowledgeKind; query?: string; status?: KnowledgeStatus; limit?: number } = {}): KnowledgeRecord[] {
  const clauses = ['workspace_id = ?'];
  const values: string[] = [workspaceId];
  if (options.kind) { clauses.push('kind = ?'); values.push(options.kind); }
  if (options.status) { clauses.push('status = ?'); values.push(options.status); }
  if (options.query?.trim()) {
    clauses.push('(title LIKE ? OR content LIKE ? OR provenance LIKE ?)');
    const like = `%${options.query.trim()}%`;
    values.push(like, like, like);
  }
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 100) || 100, 1), 500);
  const rows = getOsDb().prepare(`SELECT * FROM os_knowledge WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`)
    .all(...values, limit) as Array<Record<string, unknown>>;
  return rows.map(view);
}

export function knowledgeSnapshot(workspaceId: string): { schemaVersion: '1.0'; counts: Record<string, number>; statuses: Record<string, number>; recent: KnowledgeRecord[] } {
  const db = getOsDb();
  const counts = Object.fromEntries((db.prepare('SELECT kind, COUNT(*) AS n FROM os_knowledge WHERE workspace_id = ? GROUP BY kind').all(workspaceId) as Array<{ kind: string; n: number }>).map((row) => [row.kind, Number(row.n)]));
  const statuses = Object.fromEntries((db.prepare('SELECT status, COUNT(*) AS n FROM os_knowledge WHERE workspace_id = ? GROUP BY status').all(workspaceId) as Array<{ status: string; n: number }>).map((row) => [row.status, Number(row.n)]));
  return { schemaVersion: KNOWLEDGE_SCHEMA_VERSION, counts, statuses, recent: listKnowledge(workspaceId, { limit: 20 }) };
}

export function recordDossierKnowledge(input: {
  workspaceId: string; dossierId: string; objective: string; sourceCount: number; claimCount: number; unansweredCount: number; sourceUrls: string[]; actor?: string;
}): KnowledgeRecord[] {
  const records: KnowledgeRecord[] = [recordKnowledge({
    workspaceId: input.workspaceId, kind: 'document', title: `research-dossier:${input.dossierId}`,
    content: `Research dossier for "${input.objective}" captured ${input.sourceCount} source(s) and ${input.claimCount} cited claim(s); ${input.unansweredCount} question(s) remain unanswered.`,
    provenance: `research-engine:${input.dossierId}`, relatedType: 'research-dossier', relatedId: input.dossierId,
    confidence: input.claimCount > 0 ? 0.6 : 0.2, evidence: { sourceUrls: input.sourceUrls, claimCount: input.claimCount, unansweredCount: input.unansweredCount },
    actor: input.actor,
  })];
  if (input.unansweredCount > 0) {
    records.push(recordKnowledge({
      workspaceId: input.workspaceId, kind: 'hypothesis', title: `open-questions:${input.dossierId}`,
      content: `${input.unansweredCount} research question(s) in dossier ${input.dossierId} lack a supported claim and require further evidence.`,
      provenance: `research-engine:${input.dossierId}`, relatedType: 'research-dossier', relatedId: input.dossierId,
      confidence: 0.4, evidence: { unansweredCount: input.unansweredCount }, actor: input.actor,
    }));
  }
  return records;
}

export function recordExperimentKnowledge(input: {
  workspaceId: string; experimentId: string; dossierId: string; result: string; hypothesis: string; metrics: unknown; limitations: string[]; actor?: string;
}): KnowledgeRecord {
  return recordKnowledge({
    workspaceId: input.workspaceId, kind: 'experiment_result', title: `experiment:${input.experimentId}`,
    content: `Experiment ${input.experimentId} tested: ${input.hypothesis} Result: ${input.result}.`,
    provenance: `experiment-engine:${input.dossierId}`, relatedType: 'research-experiment', relatedId: input.experimentId,
    confidence: input.result === 'supported' ? 0.65 : input.result === 'rejected' ? 0.5 : 0.25,
    evidence: { dossierId: input.dossierId, result: input.result, metrics: input.metrics, limitations: input.limitations }, actor: input.actor,
  });
}

export function recordEngineeringKnowledge(input: {
  workspaceId: string; cycleId: string; status: string; objective: string; hypothesis: string; checks: Array<{ id: string; status: string }>; benchmark: unknown; actor?: string;
}): KnowledgeRecord {
  return recordKnowledge({
    workspaceId: input.workspaceId,
    kind: input.status === 'failed' ? 'failed_approach' : 'proven_improvement',
    title: `engineering-cycle:${input.cycleId}`,
    content: `Engineering cycle ${input.cycleId} (${input.status}) for "${input.objective}" tested: ${input.hypothesis}`,
    provenance: `engineering-engine:${input.cycleId}`, relatedType: 'engineering-cycle', relatedId: input.cycleId,
    confidence: input.status === 'verified-candidate' || input.status === 'pr-opened' ? 0.65 : 0.25,
    evidence: { status: input.status, checks: input.checks, benchmark: input.benchmark }, actor: input.actor,
  });
}
