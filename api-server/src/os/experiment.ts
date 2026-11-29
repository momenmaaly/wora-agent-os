/**
 * WORA Personal — research-to-experiment cycle.
 *
 * The first executable experiment is a deterministic ablation over the
 * evidence already captured in a dossier: does using every cited source cover
 * more research questions than the single highest-credibility source?
 *
 * This is deliberately not presented as a new external study. It is a
 * reproducible post-hoc analysis with stored inputs, tool evidence, metrics,
 * result and limitations. Additional experiment kinds can be added without
 * changing the dossier format.
 */
import { createHash } from 'node:crypto';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { getResearchDossier, type ResearchDossier } from './research-engine.js';
import { recordExperimentKnowledge } from './knowledge.js';
import { runTool } from './tools.js';
import { redactSecrets } from './secrets.js';

export const EXPERIMENT_SCHEMA_VERSION = '1.0';
export type ExperimentKind = 'citation_coverage_ablation';
export type ExperimentResult = 'supported' | 'rejected' | 'inconclusive';
export type ExperimentStatus = 'completed' | 'failed';

export interface ExperimentMetric {
  name: string;
  definition: string;
  direction: 'increase' | 'decrease';
  baseline: number;
  treatment: number;
  delta: number;
  passed: boolean;
}

export interface ResearchExperiment {
  schemaVersion: typeof EXPERIMENT_SCHEMA_VERSION;
  id: string;
  workspaceId: string;
  dossierId: string;
  missionId: string | null;
  kind: ExperimentKind;
  status: ExperimentStatus;
  question: string;
  hypothesis: string;
  design: Record<string, unknown>;
  metrics: ExperimentMetric[];
  result: ExperimentResult;
  evidence: Record<string, unknown>;
  reproducible: Record<string, unknown>;
  limitations: string[];
  createdAt: string;
  updatedAt: string;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function clamp(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function coverage(dossier: ResearchDossier, claims: ResearchDossier['claims']): number {
  if (!dossier.questions.length) return 0;
  return clamp(new Set(claims.map((claim) => claim.questionId).filter(Boolean)).size / dossier.questions.length);
}

function view(row: Record<string, unknown>): ResearchExperiment {
  return {
    schemaVersion: EXPERIMENT_SCHEMA_VERSION,
    id: String(row['id']), workspaceId: String(row['workspace_id']), dossierId: String(row['dossier_id']),
    missionId: row['mission_id'] ? String(row['mission_id']) : null,
    kind: String(row['kind']) as ExperimentKind, status: String(row['status']) as ExperimentStatus,
    question: String(row['question'] ?? ''), hypothesis: String(row['hypothesis'] ?? ''),
    design: parseJson<Record<string, unknown>>(String(row['design'] ?? '{}'), {}),
    metrics: parseJson<ExperimentMetric[]>(String(row['metrics'] ?? '[]'), []),
    result: String(row['result'] ?? 'inconclusive') as ExperimentResult,
    evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
    reproducible: parseJson<Record<string, unknown>>(String(row['reproducible'] ?? '{}'), {}),
    limitations: parseJson<string[]>(String(row['limitations'] ?? '[]'), []),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

export function getExperiment(workspaceId: string, id: string): ResearchExperiment | null {
  const row = getOsDb().prepare('SELECT * FROM os_research_experiments WHERE workspace_id = ? AND id = ?').get(workspaceId, id) as Record<string, unknown> | undefined;
  return row ? view(row) : null;
}

export function listExperiments(workspaceId: string, limit = 50, dossierId?: string): ResearchExperiment[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
  const rows = dossierId
    ? getOsDb().prepare('SELECT * FROM os_research_experiments WHERE workspace_id = ? AND dossier_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, dossierId, bounded)
    : getOsDb().prepare('SELECT * FROM os_research_experiments WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, bounded);
  return (rows as Array<Record<string, unknown>>).map(view);
}

/** Run the first real research experiment: a source-set ablation on captured evidence. */
export async function runDossierExperiment(input: {
  workspaceId: string; dossierId: string; actor?: string; force?: boolean; kind?: ExperimentKind;
}): Promise<ResearchExperiment> {
  const dossier = getResearchDossier(input.workspaceId, input.dossierId);
  if (!dossier) throw new Error('Research dossier not found in this workspace');
  const kind = input.kind ?? 'citation_coverage_ablation';
  if (kind !== 'citation_coverage_ablation') throw new Error(`Unsupported experiment kind: ${kind}`);
  const existing = listExperiments(input.workspaceId, 1, dossier.id)[0];
  if (existing && !input.force) return existing;

  const claims = dossier.claims;
  const sourceWithClaims = dossier.sources
    .map((source) => ({ source, claims: claims.filter((claim) => claim.sourceUrl === source.url) }))
    .filter((entry) => entry.claims.length > 0)
    .sort((left, right) => right.source.credibility.score - left.source.credibility.score);
  const baselineClaims = sourceWithClaims[0]?.claims ?? [];
  const baselineCoverage = coverage(dossier, baselineClaims);
  const treatmentCoverage = coverage(dossier, claims);
  const baselineClaimsPerQuestion = dossier.questions.length ? baselineClaims.length / dossier.questions.length : 0;
  const treatmentClaimsPerQuestion = dossier.questions.length ? claims.length / dossier.questions.length : 0;
  const metrics: ExperimentMetric[] = [
    {
      name: 'question_coverage', definition: 'Fraction of research questions with at least one cited claim.',
      direction: 'increase', baseline: baselineCoverage, treatment: treatmentCoverage,
      delta: treatmentCoverage - baselineCoverage, passed: treatmentCoverage > baselineCoverage,
    },
    {
      name: 'claims_per_question', definition: 'Cited claims divided by research questions (descriptive, not a quality score).',
      direction: 'increase', baseline: baselineClaimsPerQuestion, treatment: treatmentClaimsPerQuestion,
      delta: treatmentClaimsPerQuestion - baselineClaimsPerQuestion, passed: treatmentClaimsPerQuestion >= baselineClaimsPerQuestion,
    },
  ];
  const result: ExperimentResult = !dossier.questions.length || !claims.length
    ? 'inconclusive' : treatmentCoverage > baselineCoverage ? 'supported' : 'rejected';
  const inputDigest = digest(JSON.stringify({
    dossierId: dossier.id, sourceDigests: dossier.sources.map((source) => source.digest),
    claimIds: claims.map((claim) => claim.id), questions: dossier.questions.map((question) => question.id),
  }));
  const tool = await runTool('stats.describe', { series: [baselineCoverage, treatmentCoverage] }, {
    workspaceId: input.workspaceId, actor: input.actor ?? 'experiment-engine', permissions: new Set(['*']),
  });
  const now = nowIso();
  const experiment: ResearchExperiment = {
    schemaVersion: EXPERIMENT_SCHEMA_VERSION, id: newId('exp'), workspaceId: input.workspaceId,
    dossierId: dossier.id, missionId: dossier.missionId, kind, status: 'completed',
    question: 'Does the complete cited source set cover more research questions than the single highest-credibility source?',
    hypothesis: 'Using every captured source increases question coverage compared with the single highest-credibility source.',
    design: {
      type: 'post-hoc ablation on captured evidence', baseline: sourceWithClaims[0]?.source.url ?? null,
      treatment: 'all sources in the dossier', questions: dossier.questions.length,
      sources: dossier.sources.length, claims: claims.length, tool: 'stats.describe',
      execution: 'deterministic computation over stored evidence; no new web retrieval',
    },
    metrics, result,
    evidence: {
      baselineSource: sourceWithClaims[0]?.source.url ?? null,
      baselineClaimIds: baselineClaims.map((claim) => claim.id),
      treatmentClaimIds: claims.map((claim) => claim.id),
      sourceDigests: dossier.sources.map((source) => ({ url: source.url, digest: source.digest, status: source.status, credibility: source.credibility.tier })),
      tool: { ok: tool.ok, output: tool.output, error: tool.error ?? null },
    },
    reproducible: {
      method: 'citation_coverage_ablation/v1', inputDigest, seed: null,
      inputs: { dossierId: dossier.id, sourceDigests: dossier.sources.map((source) => source.digest), claimIds: claims.map((claim) => claim.id) },
    },
    limitations: [
      'This is a post-hoc ablation over evidence already captured by the dossier, not a new external experiment or a causal claim.',
      'Coverage counts questions with a cited claim; it does not prove that a claim is correct.',
      'The highest-credibility source is selected by a deterministic host/transport heuristic, not by an independent expert.',
    ],
    createdAt: now, updatedAt: now,
  };
  const stored = redactSecrets(experiment).value;
  const db = getOsDb();
  db.prepare(`INSERT INTO os_research_experiments (id, workspace_id, dossier_id, mission_id, kind, status, question, hypothesis, result, metrics, design, evidence, reproducible, limitations, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(stored.id, stored.workspaceId, stored.dossierId, stored.missionId, stored.kind, stored.status, stored.question,
      stored.hypothesis, stored.result, JSON.stringify(stored.metrics), JSON.stringify(stored.design), JSON.stringify(stored.evidence),
      JSON.stringify(stored.reproducible), JSON.stringify(stored.limitations), stored.createdAt, stored.updatedAt);
  db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
    VALUES (?, ?, ?, ?, 'research-experiment', ?, ?)`)
    .run(newId('rta'), dossier.missionId, input.workspaceId, `experiment:${stored.id}:v1`, JSON.stringify(stored), stored.createdAt);
  audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'experiment-engine', action: 'research.experiment.completed', subject: stored.id, detail: { dossierId: dossier.id, result: stored.result, metrics: stored.metrics.map((metric) => `${metric.name}:${metric.baseline}->${metric.treatment}`) } });
  recordExperimentKnowledge({
    workspaceId: input.workspaceId, experimentId: stored.id, dossierId: dossier.id, result: stored.result,
    hypothesis: stored.hypothesis, metrics: stored.metrics, limitations: stored.limitations, actor: input.actor,
  });
  return stored;
}

/** Pick the newest dossier without an experiment and run it. Used by the durable worker. */
export async function experimentTick(input: { workspaceId: string; actor?: string }): Promise<{ acted: boolean; experiment?: ResearchExperiment; reason: string }> {
  const artifacts = getOsDb().prepare("SELECT content FROM os_artifacts WHERE workspace_id = ? AND kind = 'research-dossier' ORDER BY created_at DESC LIMIT 50")
    .all(input.workspaceId) as Array<{ content: string }>;
  const done = new Set(listExperiments(input.workspaceId, 100).map((experiment) => experiment.dossierId));
  for (const artifact of artifacts) {
    const parsed = parseJson<{ id?: string }>(artifact.content, {});
    if (!parsed.id || done.has(parsed.id)) continue;
    try {
      const experiment = await runDossierExperiment({ workspaceId: input.workspaceId, dossierId: parsed.id, actor: input.actor ?? 'experiment-engine' });
      return { acted: true, experiment, reason: 'experiment completed' };
    } catch (error) {
      return { acted: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
  return { acted: false, reason: 'no dossier without an experiment' };
}
