/**
 * WORA Personal — measured research-quality report.
 *
 * Every field is computed from persisted dossiers, experiments, discoveries and
 * engineering cycles. A heuristic is labelled as a heuristic; a missing
 * holdout is reported as not applicable instead of being presented as success.
 */
import { getOsDb, nowIso } from './db.js';
import { getResearchDossier, listResearchDossiers, type ResearchDossier } from './research-engine.js';
import { listExperiments, type ResearchExperiment } from './experiment.js';

export const RESEARCH_QUALITY_SCHEMA_VERSION = '1.0';

export interface ResearchQualityReport {
  schemaVersion: typeof RESEARCH_QUALITY_SCHEMA_VERSION;
  workspaceId: string;
  generatedAt: string;
  status: 'verified' | 'partial' | 'unverified';
  counts: {
    dossiers: number;
    experiments: number;
    followUpDiscoveries: number;
    followUpCycles: number;
    researchCycles: number;
    autonomyCycles: number;
    engineeringCycles: number;
  };
  sources: {
    total: number;
    meanPerDossier: number;
    meanCredibilityScore: number;
    retrievedFraction: number;
    failedSources: number;
  };
  claims: {
    total: number;
    traceable: number;
    traceabilityRate: number;
  };
  experiments: {
    supported: number;
    rejected: number;
    inconclusive: number;
    verificationPassed: number;
    verificationFailed: number;
    falsePositiveRate: number;
    inconclusiveRate: number;
    reproducibilityRate: number;
    hypothesisSpecificity: number;
    holdout: { applicable: boolean; reason: string };
  };
  followUp: {
    proposed: number;
    selected: number;
    selectionRate: number;
  };
  engineering: {
    verifiedCandidates: number;
    prOpened: number;
    failed: number;
  };
  limitations: string[];
}

const MEASURABLE = /\b(coverage|metric|source|evidence|experiment|reproduc|verification|rate|accuracy|baseline|treatment|holdout|ablation)\b/iu;
const DIGEST = /^[a-f0-9]{64}$/u;

function mean(values: number[]): number {
  if (!values.length) return 0;
  return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4));
}

function rate(numerator: number, denominator: number): number {
  return denominator ? Number((numerator / denominator).toFixed(4)) : 0;
}

function traceableClaims(dossier: ResearchDossier): number {
  const urls = new Set(dossier.sources.map((source) => source.url));
  return dossier.claims.filter((claim) => /^\[S\d+\]$/u.test(claim.citation) && urls.has(claim.sourceUrl)).length;
}

function reproducible(experiment: ResearchExperiment): boolean {
  const digest = String(experiment.reproducible['inputDigest'] ?? '');
  const baseline = experiment.design['baseline'];
  const treatment = experiment.design['treatment'];
  return DIGEST.test(digest) && Boolean(baseline) && Boolean(treatment) && experiment.metrics.length >= 2;
}

export function buildResearchQualityReport(workspaceId: string): ResearchQualityReport {
  const summaries = listResearchDossiers(workspaceId, 100);
  const dossiers = summaries
    .map((summary) => getResearchDossier(workspaceId, summary.id))
    .filter((dossier): dossier is ResearchDossier => Boolean(dossier));
  const experiments = listExperiments(workspaceId, 100);
  const db = getOsDb();
  const discoveries = db.prepare('SELECT status, created_by FROM os_discoveries WHERE workspace_id = ?').all(workspaceId) as Array<{ status: string; created_by: string }>;
  const followUps = discoveries.filter((row) => row.created_by === 'research-follow-up');
  const cycles = db.prepare('SELECT COUNT(*) AS n FROM os_research_cycles WHERE workspace_id = ?').get(workspaceId) as { n?: number } | undefined;
  const autonomyState = db.prepare('SELECT cycles FROM os_autonomy_state WHERE workspace_id = ?').get(workspaceId) as { cycles?: number } | undefined;
  const engineering = db.prepare('SELECT status, COUNT(*) AS n FROM os_improvement_cycles WHERE workspace_id = ? GROUP BY status').all(workspaceId) as Array<{ status: string; n: number }>;

  const sources = dossiers.flatMap((dossier) => dossier.sources);
  const retrieved = sources.filter((source) => source.status !== null && source.status < 400);
  const claims = dossiers.flatMap((dossier) => dossier.claims);
  const traceable = dossiers.reduce((sum, dossier) => sum + traceableClaims(dossier), 0);
  const supported = experiments.filter((experiment) => experiment.result === 'supported');
  const rejected = experiments.filter((experiment) => experiment.result === 'rejected');
  const inconclusive = experiments.filter((experiment) => experiment.result === 'inconclusive');
  const verificationPassed = experiments.filter((experiment) => experiment.verification?.status === 'passed');
  const verificationFailed = experiments.filter((experiment) => experiment.verification?.status === 'failed');
  const falsePositives = supported.filter((experiment) => experiment.verification?.status === 'failed').length;
  const followUpSelected = followUps.filter((row) => row.status === 'mission_created').length;
  const traceabilityRate = rate(traceable, claims.length);
  const reproducibilityRate = rate(experiments.filter(reproducible).length, experiments.length);
  const hypothesisSpecificity = rate(experiments.filter((experiment) => experiment.question.length >= 40 && MEASURABLE.test(experiment.question)).length, experiments.length);
  const sourceFailureRate = rate(sources.length - retrieved.length, sources.length);
  const verified = dossiers.length > 0 && experiments.length > 0
    && verificationFailed.length === 0 && traceabilityRate >= 0.99 && followUps.length > 0;
  const status: ResearchQualityReport['status'] = verified ? 'verified' : dossiers.length || experiments.length ? 'partial' : 'unverified';

  return {
    schemaVersion: RESEARCH_QUALITY_SCHEMA_VERSION,
    workspaceId,
    generatedAt: nowIso(),
    status,
    counts: {
      dossiers: dossiers.length,
      experiments: experiments.length,
      followUpDiscoveries: followUps.length,
      followUpCycles: followUpSelected,
      researchCycles: Number(cycles?.n ?? 0),
      autonomyCycles: Number(autonomyState?.cycles ?? 0),
      engineeringCycles: engineering.reduce((sum, row) => sum + Number(row.n), 0),
    },
    sources: {
      total: sources.length,
      meanPerDossier: mean(dossiers.map((dossier) => dossier.sources.length)),
      meanCredibilityScore: mean(sources.map((source) => source.credibility.score)),
      retrievedFraction: rate(retrieved.length, sources.length),
      failedSources: sources.length - retrieved.length,
    },
    claims: { total: claims.length, traceable, traceabilityRate },
    experiments: {
      supported: supported.length,
      rejected: rejected.length,
      inconclusive: inconclusive.length,
      verificationPassed: verificationPassed.length,
      verificationFailed: verificationFailed.length,
      falsePositiveRate: rate(falsePositives, supported.length),
      inconclusiveRate: rate(inconclusive.length, experiments.length),
      reproducibilityRate,
      hypothesisSpecificity,
      holdout: {
        applicable: false,
        reason: 'The citation-coverage ablation is a post-hoc analysis of captured evidence; it has no development/holdout split. Holdout performance is reported only for registered research kernels.',
      },
    },
    followUp: {
      proposed: followUps.length,
      selected: followUpSelected,
      selectionRate: rate(followUpSelected, followUps.length),
    },
    engineering: {
      verifiedCandidates: engineering.find((row) => row.status === 'verified-candidate')?.n ?? 0,
      prOpened: engineering.find((row) => row.status === 'pr-opened')?.n ?? 0,
      failed: engineering.find((row) => row.status === 'failed')?.n ?? 0,
    },
    limitations: [
      'Source count and credibility are deterministic heuristics, not an expert review.',
      'Citation traceability proves that a claim points to a recorded source; it does not prove the source is correct.',
      'Hypothesis specificity is a keyword and length heuristic, not a semantic judgement.',
      'The citation-coverage experiment has no holdout split; holdout evidence is limited to registered research kernels.',
      `Source retrieval failure rate in this sample: ${sourceFailureRate.toFixed(3)}. Failed sources remain visible and never become claims.`,
      'No paid provider, GPU, purchase or deployment is used by this report.',
    ],
  };
}
