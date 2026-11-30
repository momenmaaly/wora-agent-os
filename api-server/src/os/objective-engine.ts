/**
 * WORA Personal — autonomous objective generation and ranking.
 *
 * Objectives are derived from persisted evidence: public discoveries, open
 * hypotheses, failed approaches and evaluated capability candidates. The owner
 * sets constraints; this engine proposes and ranks the next bounded mission.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { listDiscoveries, type DiscoveryRecord } from './autonomy.js';
import { listKnowledge } from './knowledge.js';
import { listCapabilityCandidates } from './capability-discovery.js';
import { listObjectiveDecisions, scoreDiscovery } from './objective-selection.js';

export const OBJECTIVE_ENGINE_SCHEMA_VERSION = '1.0';

export type ObjectiveSource = 'discovery' | 'knowledge_gap' | 'failed_approach' | 'capability';
export type ObjectiveStatus = 'proposed' | 'selected' | 'mission_created' | 'abandoned';

export interface AutonomousObjective {
  schemaVersion: typeof OBJECTIVE_ENGINE_SCHEMA_VERSION;
  id: string;
  workspaceId: string;
  source: ObjectiveSource;
  sourceRef: string;
  title: string;
  objective: string;
  rationale: string;
  status: ObjectiveStatus;
  impact: number;
  tractability: number;
  novelty: number;
  urgency: number;
  evidenceQuality: number;
  riskPenalty: number;
  score: number;
  evidence: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ObjectiveSnapshot {
  schemaVersion: typeof OBJECTIVE_ENGINE_SCHEMA_VERSION;
  generatedAt: string;
  workspaceId: string;
  objectives: AutonomousObjective[];
  selected: AutonomousObjective | null;
  counts: Record<string, number>;
  recentDecisions: ReturnType<typeof listObjectiveDecisions>;
  limitations: string[];
}

function bounded(value: number): number { return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)); }
function view(row: Record<string, unknown>): AutonomousObjective {
  return {
    schemaVersion: OBJECTIVE_ENGINE_SCHEMA_VERSION, id: String(row['id']), workspaceId: String(row['workspace_id']),
    source: String(row['source']) as ObjectiveSource, sourceRef: String(row['source_ref'] ?? ''),
    title: String(row['title']), objective: String(row['objective']), rationale: String(row['rationale'] ?? ''),
    status: String(row['status']) as ObjectiveStatus,
    impact: Number(row['impact'] ?? 0), tractability: Number(row['tractability'] ?? 0), novelty: Number(row['novelty'] ?? 0),
    urgency: Number(row['urgency'] ?? 0), evidenceQuality: Number(row['evidence_quality'] ?? 0), riskPenalty: Number(row['risk_penalty'] ?? 0),
    score: Number(row['score'] ?? 0), evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

function score(input: { objective: string; rationale: string; evidenceCount: number; source: ObjectiveSource; publishedAt?: string | null; workspaceId: string }): Omit<AutonomousObjective, 'id' | 'schemaVersion' | 'workspaceId' | 'source' | 'sourceRef' | 'title' | 'objective' | 'rationale' | 'status' | 'evidence' | 'createdAt' | 'updatedAt'> {
  const text = `${input.objective} ${input.rationale}`;
  const signals = (text.match(/problem|challenge|gap|missing|fail|slow|expensive|risk|unreliable|need|opportunit|benchmark|survey|study|issue|limitation|unknown/giu) ?? []).length;
  const impact = bounded(0.3 + Math.min(0.6, signals * 0.08));
  const tractability = bounded(0.2 + Math.min(0.6, input.evidenceCount * 0.12));
  const db = getOsDb();
  const prior = db.prepare('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND objective LIKE ?').get(input.workspaceId, `%${input.objective.slice(0, 100)}%`) as { n: number };
  const novelty = bounded(1 - Math.min(1, Number(prior.n) / 3));
  const ageDays = input.publishedAt ? Math.max(0, (Date.now() - Date.parse(input.publishedAt)) / 86_400_000) : 90;
  const urgency = bounded(1 - Math.min(1, Number.isFinite(ageDays) ? ageDays / 365 : 0.25));
  const evidenceQuality = bounded(Math.min(1, input.evidenceCount / 4));
  const riskPenalty = input.source === 'failed_approach' ? 0.1 : 0;
  const total = bounded(impact * 0.35 + tractability * 0.25 + novelty * 0.2 + urgency * 0.1 + evidenceQuality * 0.1 - riskPenalty);
  return { impact, tractability, novelty, urgency, evidenceQuality, riskPenalty, score: Number(total.toFixed(4)) };
}

function candidateFromDiscovery(discovery: DiscoveryRecord): { source: ObjectiveSource; sourceRef: string; title: string; objective: string; rationale: string; evidence: Record<string, unknown>; evidenceCount: number; publishedAt: string | null } {
  const objectiveScore = scoreDiscovery(discovery.workspaceId, discovery);
  return {
    source: 'discovery', sourceRef: discovery.id, title: discovery.objective.slice(0, 240), objective: discovery.objective,
    rationale: `Public-source discovery ${discovery.id}; deterministic selection score ${objectiveScore.total}. ${discovery.rationale}`,
    evidence: { discoveryId: discovery.id, sources: discovery.sources.map((source) => ({ providerId: source.providerId, title: source.title, url: source.url, publishedAt: source.publishedAt })), selection: objectiveScore },
    evidenceCount: discovery.sources.length, publishedAt: discovery.sources.map((source) => source.publishedAt).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null,
  };
}

export function generateObjectives(workspaceId: string, actor = 'objective-engine'): AutonomousObjective[] {
  const db = getOsDb();
  const existing = new Set((db.prepare('SELECT objective FROM os_autonomous_objectives WHERE workspace_id = ?').all(workspaceId) as Array<{ objective: string }>).map((row) => row.objective));
  const candidates: Array<ReturnType<typeof candidateFromDiscovery>> = [];
  for (const discovery of listDiscoveries(workspaceId, 50, 'proposed')) candidates.push(candidateFromDiscovery(discovery));
  for (const gap of listKnowledge(workspaceId, { kind: 'hypothesis', status: 'candidate', limit: 50 })) {
    const objective = `Resolve the open research gap: ${gap.title}`;
    candidates.push({
      source: 'knowledge_gap', sourceRef: gap.id, title: objective.slice(0, 240), objective,
      rationale: `Knowledge gap recorded by ${gap.provenance}. ${gap.content.slice(0, 500)}`,
      evidence: { knowledgeId: gap.id, provenance: gap.provenance, confidence: gap.confidence, sourceUrl: gap.sourceUrl },
      evidenceCount: 1, publishedAt: gap.createdAt,
    });
  }
  for (const failure of listKnowledge(workspaceId, { kind: 'failed_approach', status: 'candidate', limit: 30 })) {
    const objective = `Design a different approach that avoids the known failure: ${failure.title}`;
    candidates.push({
      source: 'failed_approach', sourceRef: failure.id, title: objective.slice(0, 240), objective,
      rationale: `Prior failure: ${failure.content.slice(0, 500)} A new attempt must differ from the failed approach and define new evidence.`,
      evidence: { knowledgeId: failure.id, provenance: failure.provenance, confidence: failure.confidence },
      evidenceCount: 1, publishedAt: failure.createdAt,
    });
  }
  for (const capability of listCapabilityCandidates(workspaceId, 30)) {
    if (capability.status === 'rejected') continue;
    const objective = `Evaluate the capability "${capability.name}" against a measurable WORA need`;
    candidates.push({
      source: 'capability', sourceRef: capability.id, title: objective.slice(0, 240), objective,
      rationale: `Capability candidate ${capability.id}; relevance ${capability.relevance}. ${capability.decisionReason || JSON.stringify(capability.evidence).slice(0, 500)}`,
      evidence: { candidateId: capability.id, sourceUrl: capability.sourceUrl, kind: capability.kind, status: capability.status, securityNotes: capability.securityNotes },
      evidenceCount: 1, publishedAt: null,
    });
  }
  const created: AutonomousObjective[] = [];
  const now = nowIso();
  for (const candidate of candidates) {
    if (existing.has(candidate.objective)) continue;
    const scores = score({ ...candidate, workspaceId });
    const id = newId('obj');
    db.prepare(`INSERT INTO os_autonomous_objectives
      (id, workspace_id, source, source_ref, title, objective, rationale, status, impact, tractability, novelty, urgency, evidence_quality, risk_penalty, score, evidence, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, workspaceId, candidate.source, candidate.sourceRef, candidate.title, candidate.objective, candidate.rationale,
        scores.impact, scores.tractability, scores.novelty, scores.urgency, scores.evidenceQuality, scores.riskPenalty, scores.score,
        JSON.stringify(candidate.evidence), now, now);
    existing.add(candidate.objective);
    created.push(view(db.prepare('SELECT * FROM os_autonomous_objectives WHERE id = ?').get(id) as Record<string, unknown>));
  }
  audit(db, { workspaceId, actor, action: 'objectives.generated', subject: workspaceId, detail: { created: created.length, considered: candidates.length } });
  return created;
}

export function listAutonomousObjectives(workspaceId: string, limit = 50, status?: ObjectiveStatus): AutonomousObjective[] {
  const rows = status
    ? getOsDb().prepare('SELECT * FROM os_autonomous_objectives WHERE workspace_id = ? AND status = ? ORDER BY score DESC, created_at DESC LIMIT ?').all(workspaceId, status, limit)
    : getOsDb().prepare('SELECT * FROM os_autonomous_objectives WHERE workspace_id = ? ORDER BY score DESC, created_at DESC LIMIT ?').all(workspaceId, limit);
  return (rows as Array<Record<string, unknown>>).map(view);
}

export function selectNextObjective(workspaceId: string, actor = 'objective-engine'): { selected: AutonomousObjective | null; ranked: AutonomousObjective[]; reason: string } {
  const db = getOsDb();
  const proposed = listAutonomousObjectives(workspaceId, 100, 'proposed');
  const ranked = [...proposed].sort((left, right) => right.score - left.score || left.createdAt.localeCompare(right.createdAt));
  const selected = ranked[0] ?? null;
  if (!selected) return { selected: null, ranked, reason: 'No proposed autonomous objective exists; generate objectives from persisted evidence first.' };
  const now = nowIso();
  db.prepare("UPDATE os_autonomous_objectives SET status = 'selected', updated_at = ? WHERE workspace_id = ? AND id = ?").run(now, workspaceId, selected.id);
  audit(db, { workspaceId, actor, action: 'objectives.selected', subject: selected.id, detail: { score: selected.score, source: selected.source } });
  return { selected: { ...selected, status: 'selected', updatedAt: now }, ranked, reason: `Selected "${selected.objective}" with score ${selected.score}; source ${selected.source}.` };
}

export function objectiveSnapshot(workspaceId: string): ObjectiveSnapshot {
  const objectives = listAutonomousObjectives(workspaceId, 50);
  const counts = objectives.reduce<Record<string, number>>((result, objective) => { result[objective.status] = (result[objective.status] ?? 0) + 1; return result; }, {});
  return {
    schemaVersion: OBJECTIVE_ENGINE_SCHEMA_VERSION, generatedAt: nowIso(), workspaceId, objectives,
    selected: objectives.find((objective) => objective.status === 'selected') ?? null, counts,
    recentDecisions: listObjectiveDecisions(workspaceId, 10),
    limitations: [
      'Scores are deterministic prioritisation heuristics over persisted evidence; they are not claims of scientific importance.',
      'Generation does not execute a mission. Selection is a separate owner-controlled step.',
      'A failed approach is not automatically retried; a new approach must define different evidence.',
    ],
  };
}
