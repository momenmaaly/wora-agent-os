/**
 * WORA Personal — evidence-backed WORA Global research roadmap.
 *
 * This module records research and engineering questions that can inform WORA
 * Global. It never claims Global is built; items remain researching, experimented,
 * engineering-verified or blocked until independent evidence exists.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { listResearchDossiers } from './research-engine.js';
import { listExperiments } from './experiment.js';
import { listEngineeringCycles } from './engineering.js';
import { listCapabilityCandidates } from './capability-discovery.js';

export const GLOBAL_ROADMAP_SCHEMA_VERSION = '1.0';
export type GlobalRoadmapStatus = 'researching' | 'experimented' | 'engineering-verified' | 'engineering-blocked' | 'capability-candidate';

export const GLOBAL_RESEARCH_TOPICS = [
  'unmet user needs and usability problems in AI research and development platforms',
  'competing AI agent platforms capabilities, limitations and public benchmarks',
  'open standards and interoperability requirements for private AI workspaces',
] as const;

export interface GlobalRoadmapItem {
  id: string;
  area: string;
  title: string;
  need: string;
  status: GlobalRoadmapStatus;
  priority: number;
  evidence: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface GlobalRoadmapSnapshot {
  schemaVersion: typeof GLOBAL_ROADMAP_SCHEMA_VERSION;
  generatedAt: string;
  workspaceId: string;
  items: GlobalRoadmapItem[];
  counts: Record<string, number>;
  limitations: string[];
}

function areaFor(text: string): string {
  const value = text.toLowerCase();
  if (/model|llm|reason|agent|prompt|inference|benchmark/u.test(value)) return 'AI models and agents';
  if (/research|science|experiment|paper|evidence/u.test(value)) return 'Research and science';
  if (/browser|runtime|terminal|cloud|execution|infrastructure/u.test(value)) return 'Runtime and infrastructure';
  if (/memory|knowledge|retrieval|database/u.test(value)) return 'Knowledge and memory';
  if (/security|privacy|auth|permission/u.test(value)) return 'Security and privacy';
  if (/engineering|code|test|patch|repository|pr/u.test(value)) return 'Software engineering';
  return 'Product and platform';
}

function view(row: Record<string, unknown>): GlobalRoadmapItem {
  return {
    id: String(row['id']), area: String(row['area']), title: String(row['title']), need: String(row['need'] ?? ''),
    status: String(row['status']) as GlobalRoadmapStatus, priority: Number(row['priority'] ?? 0),
    evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

function upsert(input: { workspaceId: string; title: string; area: string; need: string; status: GlobalRoadmapStatus; priority: number; evidence: Record<string, unknown>; actor: string }): GlobalRoadmapItem {
  const db = getOsDb();
  const existing = db.prepare('SELECT * FROM os_global_roadmap WHERE workspace_id = ? AND title = ?').get(input.workspaceId, input.title) as Record<string, unknown> | undefined;
  const stamp = nowIso();
  if (existing) {
    const merged = { ...parseJson<Record<string, unknown>>(String(existing['evidence'] ?? '{}'), {}), ...input.evidence };
    db.prepare('UPDATE os_global_roadmap SET area = ?, need = ?, status = ?, priority = ?, evidence = ?, updated_at = ? WHERE id = ?')
      .run(input.area, input.need, input.status, input.priority, JSON.stringify(merged), stamp, String(existing['id']));
    return view(db.prepare('SELECT * FROM os_global_roadmap WHERE id = ?').get(String(existing['id'])) as Record<string, unknown>);
  }
  const id = newId('grd');
  db.prepare(`INSERT INTO os_global_roadmap (id, workspace_id, area, title, need, status, priority, evidence, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, input.workspaceId, input.area, input.title, input.need, input.status, input.priority, JSON.stringify(input.evidence), stamp, stamp);
  audit(db, { workspaceId: input.workspaceId, actor: input.actor, action: 'global.roadmap.item', subject: id, detail: { area: input.area, status: input.status } });
  return view(db.prepare('SELECT * FROM os_global_roadmap WHERE id = ?').get(id) as Record<string, unknown>);
}

/** Rebuild roadmap items from persisted dossiers, experiments, engineering cycles and capability candidates. */
export function refreshGlobalRoadmap(workspaceId: string, actor = 'global-research'): GlobalRoadmapSnapshot {
  const dossiers = listResearchDossiers(workspaceId, 100);
  const experiments = listExperiments(workspaceId, 100);
  const cycles = listEngineeringCycles(workspaceId, 100);
  const candidates = listCapabilityCandidates(workspaceId, 100);
  const experimentByDossier = new Map(experiments.map((experiment) => [experiment.dossierId, experiment]));
  for (const dossier of dossiers) {
    const experiment = experimentByDossier.get(dossier.id);
    upsert({
      workspaceId, title: dossier.objective, area: areaFor(dossier.objective),
      need: experiment ? `Experiment result: ${experiment.result}. Review the dossier and reproduce the experiment before product decisions.` : `Review ${dossier.sourceCount} source(s), ${dossier.claimCount} claim(s) and ${dossier.contradictionCount} contradiction candidate(s).`,
      status: experiment ? 'experimented' : 'researching',
      priority: Math.min(1, 0.2 + dossier.claimCount * 0.05 + dossier.sourceCount * 0.05 + (experiment ? 0.15 : 0)),
      evidence: { dossierId: dossier.id, missionId: dossier.missionId, experimentId: experiment?.id ?? null, result: experiment?.result ?? null, sourceCount: dossier.sourceCount, claimCount: dossier.claimCount, contradictionCount: dossier.contradictionCount },
      actor,
    });
  }
  for (const cycle of cycles) {
    upsert({
      workspaceId, title: cycle.objective, area: areaFor(cycle.objective),
      need: cycle.status === 'failed' ? 'Engineering candidate was rejected; inspect the failed checks and retry only with new evidence.' : 'Engineering candidate passed isolated tests; review the diff and benchmark before any release decision.',
      status: cycle.status === 'failed' ? 'engineering-blocked' : 'engineering-verified',
      priority: cycle.status === 'failed' ? 0.35 : 0.7,
      evidence: { cycleId: cycle.id, status: cycle.status, branch: cycle.branch, prUrl: cycle.prUrl, checks: cycle.checks, benchmark: cycle.benchmark },
      actor,
    });
  }
  for (const candidate of candidates) {
    upsert({
      workspaceId, title: candidate.name, area: 'Capability discovery',
      need: candidate.decisionReason || 'Evaluate licensing, security and benchmark evidence before adoption.',
      status: 'capability-candidate', priority: Math.min(1, 0.2 + candidate.relevance * 0.5),
      evidence: { candidateId: candidate.id, sourceUrl: candidate.sourceUrl, kind: candidate.kind, decision: candidate.status, securityNotes: candidate.securityNotes },
      actor,
    });
  }
  return globalRoadmap(workspaceId);
}

export function globalRoadmap(workspaceId: string): GlobalRoadmapSnapshot {
  const rows = getOsDb().prepare('SELECT * FROM os_global_roadmap WHERE workspace_id = ? ORDER BY priority DESC, updated_at DESC LIMIT 200').all(workspaceId) as Array<Record<string, unknown>>;
  const items = rows.map(view);
  const counts = items.reduce<Record<string, number>>((acc, item) => { acc[item.status] = (acc[item.status] ?? 0) + 1; return acc; }, {});
  return {
    schemaVersion: GLOBAL_ROADMAP_SCHEMA_VERSION, generatedAt: nowIso(), workspaceId, items, counts,
    limitations: [
      'Roadmap items are derived from persisted evidence; they are not proof that a Global capability is built.',
      'Priority is a deterministic review heuristic, not market validation or a scientific importance score.',
      'No competing system is benchmarked until a reproducible evaluation with public evidence is run.',
      'Global product decisions still require owner review and, for spending, explicit financial approval.',
    ],
  };
}
