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
import { chainForDossier } from './chain-distance.js';
import { getResearchDossier, type ResearchDossier } from './research-engine.js';
import { recordExperimentKnowledge } from './knowledge.js';
import { runTool } from './tools.js';
import { redactSecrets } from './secrets.js';
import { recordFollowUpDiscovery } from './research-followup.js';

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
  verification: ExperimentVerification | null;
  followUp: ResearchFollowUp | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExperimentVerificationCheck {
  id: string;
  status: 'passed' | 'failed';
  evidence: string;
}

export interface ExperimentVerification {
  schemaVersion: '1.0';
  independent: true;
  status: 'passed' | 'failed';
  checks: ExperimentVerificationCheck[];
  method: string;
  originalResult: ExperimentResult;
  finalResult: ExperimentResult;
  verifiedAt: string;
}

export interface ResearchFollowUp {
  question: string;
  rationale: string;
  derivedFrom: { experimentResult: ExperimentResult; verificationStatus: 'passed' | 'failed' };
  createdAt: string;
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

function closeTo(left: number, right: number): boolean {
  return Math.abs(left - right) <= 1e-9;
}

/**
 * Recompute the experiment from stored evidence through a separate code path.
 * It does not trust the experiment's metrics or result; it derives them again
 * from the dossier claims and rejects a mismatch.
 */
export function verifyDossierExperiment(input: {
  dossier: ResearchDossier;
  treatmentClaims: ResearchDossier['claims'];
  baselineClaims: ResearchDossier['claims'];
  baselineSourceUrl: string | null;
  metrics: ExperimentMetric[];
  result: ExperimentResult;
  inputDigest: string;
}): ExperimentVerification {
  const { dossier, treatmentClaims, baselineClaims } = input;
  const checks: ExperimentVerificationCheck[] = [];
  const add = (id: string, passed: boolean, evidence: string): void => {
    checks.push({ id, status: passed ? 'passed' : 'failed', evidence });
  };

  const sourceByUrl = new Map(dossier.sources.map((source) => [source.url, source]));
  const citationPattern = /^\[S\d+\]$/u;
  const badCitations = treatmentClaims.filter((claim) => !citationPattern.test(claim.citation) || !sourceByUrl.has(claim.sourceUrl));
  add('claim-citation-integrity', badCitations.length === 0,
    badCitations.length ? `${badCitations.length} claim(s) have an invalid citation or unknown source URL` : `${treatmentClaims.length} claim(s) resolve to a recorded source label`);

  const duplicateIds = treatmentClaims.length - new Set(treatmentClaims.map((claim) => claim.id)).size;
  add('claim-uniqueness', duplicateIds === 0, duplicateIds ? `${duplicateIds} duplicate claim id(s)` : 'claim ids are unique');

  const untraceable = treatmentClaims.filter((claim) => {
    const source = sourceByUrl.get(claim.sourceUrl);
    return !source || source.status === null || source.status >= 400 || !source.digest || !/^[a-f0-9]{64}$/u.test(source.digest);
  });
  add('source-traceability', untraceable.length === 0,
    untraceable.length ? `${untraceable.length} claim(s) come from a failed or digest-less source` : 'every claim has a retrieved source with a SHA-256 digest');

  const sourcesWithClaims = dossier.sources.filter((source) => treatmentClaims.some((claim) => claim.sourceUrl === source.url));
  const maxCredibility = sourcesWithClaims.length ? Math.max(...sourcesWithClaims.map((source) => source.credibility.score)) : null;
  const baselineScores = input.baselineSourceUrl
    ? dossier.sources.filter((source) => source.url === input.baselineSourceUrl).map((source) => source.credibility.score)
    : [];
  const baselineIsTop = !sourcesWithClaims.length || baselineScores.includes(maxCredibility ?? -1);
  add('baseline-selection', baselineIsTop,
    baselineIsTop ? 'the baseline is the highest-credibility source with claims' : 'the recorded baseline is not the highest-credibility source with claims');

  const treatmentIds = new Set(treatmentClaims.map((claim) => claim.id));
  const baselineSubset = baselineClaims.every((claim) => treatmentIds.has(claim.id));
  add('treatment-superset', baselineSubset, baselineSubset ? 'the treatment claim set contains the baseline claims' : 'the treatment claim set omits a baseline claim');

  const recomputedBaseline = coverage(dossier, baselineClaims);
  const recomputedTreatment = coverage(dossier, treatmentClaims);
  const recomputedClaimsPerQuestion = dossier.questions.length ? treatmentClaims.length / dossier.questions.length : 0;
  const coverageMetric = input.metrics.find((metric) => metric.name === 'question_coverage');
  const claimsMetric = input.metrics.find((metric) => metric.name === 'claims_per_question');
  const metricsMatch = Boolean(coverageMetric && claimsMetric
    && closeTo(coverageMetric.baseline, recomputedBaseline)
    && closeTo(coverageMetric.treatment, recomputedTreatment)
    && closeTo(claimsMetric.treatment, recomputedClaimsPerQuestion));
  add('metric-recomputation', metricsMatch,
    metricsMatch ? 'coverage and claims-per-question recompute exactly from stored claims' : 'stored metrics do not match recomputation');

  const expectedResult: ExperimentResult = !dossier.questions.length || !treatmentClaims.length
    ? 'inconclusive' : recomputedTreatment > recomputedBaseline ? 'supported' : 'rejected';
  add('result-consistency', expectedResult === input.result,
    expectedResult === input.result ? `result ${input.result} follows from the recomputed metrics` : `stored result ${input.result} disagrees with recomputed result ${expectedResult}`);

  const recomputedDigest = digest(JSON.stringify({
    dossierId: dossier.id,
    sourceDigests: dossier.sources.map((source) => source.digest),
    claimIds: treatmentClaims.map((claim) => claim.id),
    questions: dossier.questions.map((question) => question.id),
  }));
  add('reproducibility-digest', recomputedDigest === input.inputDigest,
    recomputedDigest === input.inputDigest ? 'the reproducibility digest recomputes exactly' : 'the reproducibility digest does not match stored inputs');

  const status = checks.every((check) => check.status === 'passed') ? 'passed' : 'failed';
  return {
    schemaVersion: '1.0', independent: true, status, checks,
    method: 'verifyDossierExperiment/v1: independent recomputation from stored dossier claims, source digests and metrics',
    originalResult: input.result, finalResult: status === 'passed' ? input.result : 'inconclusive', verifiedAt: nowIso(),
  };
}

function rootObjective(value: string): string {
  let text = value.replace(/\s+/gu, ' ').trim();
  for (let index = 0; index < 6; index += 1) {
    const previous = text;
    text = text.replace(/^Follow-up experiment:\s*/iu, '').trim();
    const quoted = /for the objective\s+"([\s\S]+)"(?:\s+\(evidence set [^)]+\))?\?$/iu.exec(text)?.[1];
    if (quoted) text = quoted.trim();
    if (text === previous) break;
  }
  return text.slice(0, 180);
}

export function deriveFollowUpQuestion(input: {
  objective: string;
  result: ExperimentResult;
  metrics: ExperimentMetric[];
  verification: ExperimentVerification;
  evidenceKey?: string;
}): ResearchFollowUp {
  const objective = rootObjective(input.objective);
  const evidenceKey = input.evidenceKey?.slice(0, 12) ?? '';
  const suffix = evidenceKey ? ` (evidence set ${evidenceKey})` : '';
  const coverageMetric = input.metrics.find((metric) => metric.name === 'question_coverage');
  const comparison = coverageMetric
    ? `baseline ${coverageMetric.baseline.toFixed(3)} vs treatment ${coverageMetric.treatment.toFixed(3)}`
    : 'no coverage metric was available';
  const question = input.result === 'supported'
    ? `Does the measured coverage advantage persist on a new, independently discovered source set for the objective "${objective}"${suffix}?`
    : input.result === 'rejected'
      ? `Which independent source set or retrieval strategy can increase question coverage beyond the single highest-credibility source for the objective "${objective}"${suffix}?`
      : `What additional primary evidence would make the coverage ablation conclusive for the objective "${objective}"${suffix}?`;
  const rationale = input.result === 'supported'
    ? `The first source-set ablation was supported (${comparison}) and independently verified (${input.verification.status}). Replicating it on a new source set tests whether the effect survives a different sample.`
    : input.result === 'rejected'
      ? `The first source-set ablation was rejected (${comparison}) and independently verified (${input.verification.status}). Repeating the same source set would not add information; the next cycle must change retrieval or source selection.`
      : `The first source-set ablation was inconclusive (${comparison}) and verification was ${input.verification.status}. The next cycle needs additional primary evidence rather than a restatement of the same claims.`;
  return {
    question,
    rationale: rationale.slice(0, 1_000),
    derivedFrom: { experimentResult: input.result, verificationStatus: input.verification.status },
    createdAt: nowIso(),
  };
}

function view(row: Record<string, unknown>): ResearchExperiment {
  const evidence = parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {});
  const verification = evidence['verification'];
  const followUp = evidence['followUp'];
  return {
    schemaVersion: EXPERIMENT_SCHEMA_VERSION,
    id: String(row['id']), workspaceId: String(row['workspace_id']), dossierId: String(row['dossier_id']),
    missionId: row['mission_id'] ? String(row['mission_id']) : null,
    kind: String(row['kind']) as ExperimentKind, status: String(row['status']) as ExperimentStatus,
    question: String(row['question'] ?? ''), hypothesis: String(row['hypothesis'] ?? ''),
    design: parseJson<Record<string, unknown>>(String(row['design'] ?? '{}'), {}),
    metrics: parseJson<ExperimentMetric[]>(String(row['metrics'] ?? '[]'), []),
    result: String(row['result'] ?? 'inconclusive') as ExperimentResult,
    evidence,
    reproducible: parseJson<Record<string, unknown>>(String(row['reproducible'] ?? '{}'), {}),
    limitations: parseJson<string[]>(String(row['limitations'] ?? '[]'), []),
    verification: verification && typeof verification === 'object' && !Array.isArray(verification)
      ? verification as ExperimentVerification : null,
    followUp: followUp && typeof followUp === 'object' && !Array.isArray(followUp)
      ? followUp as ResearchFollowUp : null,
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
  const verification = verifyDossierExperiment({
    dossier, treatmentClaims: claims, baselineClaims,
    baselineSourceUrl: sourceWithClaims[0]?.source.url ?? null,
    metrics, result, inputDigest,
  });
  const finalResult = verification.finalResult;
  const followUp = deriveFollowUpQuestion({ objective: dossier.objective, result: finalResult, metrics, verification, evidenceKey: dossier.id.slice(-8) });
  const tool = await runTool('stats.describe', { series: [baselineCoverage, treatmentCoverage] }, {
    workspaceId: input.workspaceId, actor: input.actor ?? 'experiment-engine', permissions: new Set(['*']),
  });
  const now = nowIso();
  const limitations = [
    'This is a post-hoc ablation over evidence already captured by the dossier, not a new external experiment or a causal claim.',
    'Coverage counts questions with a cited claim; it does not prove that a claim is correct.',
    'The highest-credibility source is selected by a deterministic host/transport heuristic, not by an independent expert.',
  ];
  if (verification.status === 'failed') {
    limitations.unshift('Independent verification rejected the computed result, so the recorded result is inconclusive rather than the proposed result.');
  }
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
    metrics, result: finalResult,
    evidence: {
      baselineSource: sourceWithClaims[0]?.source.url ?? null,
      baselineClaimIds: baselineClaims.map((claim) => claim.id),
      treatmentClaimIds: claims.map((claim) => claim.id),
      sourceDigests: dossier.sources.map((source) => ({ url: source.url, digest: source.digest, status: source.status, credibility: source.credibility.tier })),
      tool: { ok: tool.ok, output: tool.output, error: tool.error ?? null },
      proposedResult: result,
      verification,
      followUp,
    },
    reproducible: {
      method: 'citation_coverage_ablation/v1', inputDigest, seed: null,
      inputs: { dossierId: dossier.id, sourceDigests: dossier.sources.map((source) => source.digest), claimIds: claims.map((claim) => claim.id) },
    },
    limitations,
    verification,
    followUp,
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
  audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'experiment-engine', action: 'research.experiment.completed', subject: stored.id, detail: { dossierId: dossier.id, result: stored.result, verification: stored.verification?.status ?? 'not-recorded', followUp: stored.followUp?.question ?? null, metrics: stored.metrics.map((metric) => `${metric.name}:${metric.baseline}->${metric.treatment}`) } });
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
      if (experiment.followUp) {
        recordFollowUpDiscovery({
          workspaceId: input.workspaceId, question: experiment.followUp.question, rationale: experiment.followUp.rationale,
          sources: [], experimentId: experiment.id, dossierId: experiment.dossierId,
          result: experiment.result, verification: experiment.verification?.status ?? 'not-recorded', actor: input.actor ?? 'experiment-engine',
          chainId: chainForDossier(input.workspaceId, experiment.dossierId),
        });
      }
      return { acted: true, experiment, reason: 'experiment completed' };
    } catch (error) {
      return { acted: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }
  return { acted: false, reason: 'no dossier without an experiment' };
}
