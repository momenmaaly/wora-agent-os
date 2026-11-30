/**
 * WORA Personal — explicit objective scoring and selection.
 *
 * The owner sets direction; this module selects the next bounded objective from
 * persisted public-source discoveries. Scores are deterministic and inspectable.
 * They are prioritisation heuristics, not claims of scientific importance.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import type { DiscoveryRecord } from './autonomy.js';

export const OBJECTIVE_SELECTION_SCHEMA_VERSION = '1.0';

export interface ObjectiveScore {
  discoveryId: string;
  objective: string;
  impact: number;
  tractability: number;
  novelty: number;
  urgency: number;
  evidenceQuality: number;
  riskPenalty: number;
  total: number;
  rationale: string[];
}

export interface ObjectiveDecision {
  schemaVersion: typeof OBJECTIVE_SELECTION_SCHEMA_VERSION;
  id: string;
  workspaceId: string;
  selectedDiscoveryId: string | null;
  candidates: ObjectiveScore[];
  policy: Record<string, number>;
  rationale: string;
  createdAt: string;
}

const POLICY = { impact: 0.35, tractability: 0.25, novelty: 0.2, urgency: 0.1, evidenceQuality: 0.1 } as const;

function bounded(value: number): number { return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)); }

function impactScore(discovery: DiscoveryRecord): number {
  const text = `${discovery.objective} ${discovery.rationale} ${discovery.sources.map((source) => `${source.title} ${source.snippet}`).join(' ')}`;
  const signals = (text.match(/problem|challenge|gap|missing|fail|slow|expensive|risk|unreliable|need|opportunit|benchmark|survey|study|issue|limitation/giu) ?? []).length;
  return bounded(Math.min(1, 0.25 + signals * 0.1));
}

function tractabilityScore(discovery: DiscoveryRecord): number {
  if (!discovery.sources.length) return 0;
  const readable = discovery.sources.filter((source) => {
    try {
      const host = new URL(source.url).hostname.toLowerCase();
      return !host.endsWith('doi.org') && !host.includes('researchgate') && !host.includes('linkedin');
    } catch { return false; }
  }).length;
  return bounded(0.2 + (readable / Math.max(1, discovery.sources.length)) * 0.5 + Math.min(0.3, discovery.sources.length * 0.1));
}

function noveltyScore(workspaceId: string, discovery: DiscoveryRecord): number {
  const db = getOsDb();
  const token = discovery.objective.slice(0, 120);
  const priorMissions = db.prepare('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND objective LIKE ?').get(workspaceId, `%${token}%`) as { n: number };
  const priorDiscoveries = db.prepare("SELECT COUNT(*) AS n FROM os_discoveries WHERE workspace_id = ? AND objective = ? AND status = 'mission_created'").get(workspaceId, discovery.objective) as { n: number };
  return bounded(1 - Math.min(1, (Number(priorMissions.n) + Number(priorDiscoveries.n)) / 3));
}

function urgencyScore(discovery: DiscoveryRecord): number {
  const published = discovery.sources.map((source) => source.publishedAt).filter((value): value is string => Boolean(value))
    .map((value) => Date.parse(value)).filter((value) => Number.isFinite(value));
  if (!published.length) return 0.4;
  const ageDays = (Date.now() - Math.max(...published)) / 86_400_000;
  return bounded(1 - Math.min(1, Math.max(0, ageDays) / 365));
}

function evidenceScore(discovery: DiscoveryRecord): number {
  return bounded(Math.min(1, discovery.sources.length / 3));
}

function riskPenalty(discovery: DiscoveryRecord): number {
  let penalty = 0;
  for (const source of discovery.sources) {
    try {
      const url = new URL(source.url);
      if (url.protocol !== 'https:') penalty += 0.1;
      if (url.username || url.password) penalty += 0.5;
      if (/token|key|secret|password|signature|sig/iu.test(url.search)) penalty += 0.5;
    } catch { penalty += 0.3; }
  }
  return bounded(penalty);
}

export function scoreDiscovery(workspaceId: string, discovery: DiscoveryRecord): ObjectiveScore {
  const followUp = discovery.createdBy === 'research-follow-up';
  const impact = bounded(impactScore(discovery) + (followUp ? 0.2 : 0));
  const tractability = tractabilityScore(discovery);
  const novelty = noveltyScore(workspaceId, discovery);
  const urgency = bounded(urgencyScore(discovery) + (followUp ? 0.2 : 0));
  const evidenceQuality = evidenceScore(discovery);
  const risk = riskPenalty(discovery);
  const total = bounded(impact * POLICY.impact + tractability * POLICY.tractability + novelty * POLICY.novelty + urgency * POLICY.urgency + evidenceQuality * POLICY.evidenceQuality - risk);
  return {
    discoveryId: discovery.id, objective: discovery.objective, impact, tractability, novelty, urgency, evidenceQuality,
    riskPenalty: risk, total: Number(total.toFixed(4)),
    rationale: [
      `impact ${impact.toFixed(2)} from public problem/gap signals`,
      `tractability ${tractability.toFixed(2)} from readable source count`,
      `novelty ${novelty.toFixed(2)} from prior missions/discoveries`,
      `urgency ${urgency.toFixed(2)} from publication recency`,
      `evidence ${evidenceQuality.toFixed(2)} from source count`,
      followUp ? 'follow-up bonus from a verified experiment result' : 'no follow-up bonus',
      risk ? `risk penalty ${risk.toFixed(2)}` : 'no source risk penalty',
    ],
  };
}

export function selectObjective(input: { workspaceId: string; discoveries: DiscoveryRecord[]; actor?: string }): { decision: ObjectiveDecision; selected: DiscoveryRecord | null } {
  const candidates = input.discoveries.map((discovery) => scoreDiscovery(input.workspaceId, discovery)).sort((left, right) => right.total - left.total);
  const selectedId = candidates[0]?.discoveryId ?? null;
  const selected = input.discoveries.find((discovery) => discovery.id === selectedId) ?? null;
  const decision: ObjectiveDecision = {
    schemaVersion: OBJECTIVE_SELECTION_SCHEMA_VERSION, id: newId('odc'), workspaceId: input.workspaceId,
    selectedDiscoveryId: selectedId, candidates, policy: { ...POLICY },
    rationale: selected ? `Selected "${selected.objective}" with score ${candidates[0]?.total ?? 0}; ${candidates[0]?.rationale.join('; ') ?? ''}` : 'No proposed discovery had a usable public source.',
    createdAt: nowIso(),
  };
  const db = getOsDb();
  db.prepare(`INSERT INTO os_objective_decisions (id, workspace_id, selected_discovery_id, candidates, policy, rationale, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(decision.id, decision.workspaceId, decision.selectedDiscoveryId, JSON.stringify(decision.candidates), JSON.stringify(decision.policy), decision.rationale, decision.createdAt);
  audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'autonomy', action: 'objective.selected', subject: selectedId ?? 'none', detail: { decisionId: decision.id, score: candidates[0]?.total ?? null, candidates: candidates.length } });
  return { decision, selected };
}

export function listObjectiveDecisions(workspaceId: string, limit = 20): ObjectiveDecision[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 20, 1), 100);
  const rows = getOsDb().prepare('SELECT * FROM os_objective_decisions WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, bounded) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    schemaVersion: OBJECTIVE_SELECTION_SCHEMA_VERSION, id: String(row['id']), workspaceId: String(row['workspace_id']),
    selectedDiscoveryId: row['selected_discovery_id'] ? String(row['selected_discovery_id']) : null,
    candidates: parseJson<ObjectiveScore[]>(String(row['candidates'] ?? '[]'), []),
    policy: parseJson<Record<string, number>>(String(row['policy'] ?? '{}'), {}),
    rationale: String(row['rationale'] ?? ''), createdAt: String(row['created_at']),
  }));
}
