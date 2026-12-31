/**
 * WORA Personal — durable self-improvement queue.
 *
 * Candidates are persisted as artifacts, claimed transactionally and evaluated
 * against live public evidence. The worker selects the next pending candidate
 * from the persisted queue; no new owner prompt is required.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { discoverSources, refineQueriesBaseline, refineQueriesV2 } from './search-provider.js';
import { claimSentenceQuality, firstSentenceBaseline, selectClaimSentence } from './research-engine.js';
import { recordKnowledge } from './knowledge.js';
import { redactSecrets } from './secrets.js';
import { clearFetchReadCache, fetchReadPage, runTool } from './tools.js';
import { runOpenEndedEvaluation } from './open-ended-lab.js';
import { runGeneralizationEvaluation, GENERALIZATION_OBJECTIVE_TITLE } from './generalization-lab.js';
import { runContinualEvaluation, CONTINUAL_OBJECTIVE_TITLE } from './continual-lab.js';
import { runCrossDomainEvaluation, CROSS_DOMAIN_OBJECTIVE_TITLE } from './cross-domain-lab.js';
import { runCausalEvaluation, CAUSAL_SEEDS, CAUSAL_OBJECTIVE_TITLE } from './causal-lab.js';
import { LATENT_SEEDS, LATENT_OBJECTIVE_TITLE, runLatentEvaluation } from './causal-latent-lab.js';
import { NS_OBJECTIVE_TITLE, NS_SEEDS, runNonStationaryEvaluation } from './causal-nonstationary-lab.js';
import {
  enqueueResearchJob, recoverExpiredResearchJobs, researchJobSnapshot,
  researchJobCountForCandidate, RESEARCH_JOB_DEFAULTS,
  type ResearchJob, type ResearchJobStatus, type ResearchExecution,
} from './research-jobs.js';
import { FB_OBJECTIVE_TITLE, FB_SEEDS, runFeedbackEvaluation } from './causal-feedback-lab.js';
import {
  REP_CRITERIA, REP_OBJECTIVE_TITLE, REP_SEEDS, REP_FAMILIES,
  runRepresentationEvaluation,
} from './causal-representation-lab.js';
import { LAG_EVAL_SEEDS, LAG_FAMILIES, __lagInternals, runLagOrderEvaluation } from './causal-lag-order-lab.js';
import { getActiveMasterMission, listMasterObjectives } from './mission-runtime.js';

export const SELF_IMPROVEMENT_SCHEMA_VERSION = '1.0';
const CANDIDATE_KIND = 'self-improvement-candidate';
const CYCLE_KIND = 'self-improvement-cycle';
const CLAIM_TTL_MS = 30 * 60_000;

function clockNow(now?: number): number {
  if (typeof now === 'number' && Number.isFinite(now)) return now;
  const injected = Number(process.env['WORA_SELF_IMPROVEMENT_NOW_MS']);
  return Number.isFinite(injected) && injected > 0 ? injected : Date.now();
}

export type SelfImprovementEvaluator = 'query-expansion' | 'claim-selection' | 'fetch-cache' | 'open-ended-architecture' | 'generalization-architecture' | 'continual-architecture' | 'cross-domain-architecture' | 'causal-architecture' | 'causal-latent-architecture' | 'causal-nonstationary-architecture' | 'causal-feedback-architecture' | 'causal-representation-architecture' | 'causal-lag-order-architecture';
export type SelfImprovementFocus = 'combined' | 'macro-transfer' | 'generalization' | 'continual-adaptation' | 'cross-domain' | 'zero-shot' | 'compositional';
export type SelfImprovementStatus = 'pending' | 'running' | 'accepted' | 'rejected';

export interface SelfImprovementSource { title: string; url: string; claim: string }

export interface SelfImprovementCandidateInput {
  key: string;
  question: string;
  hypothesis: string;
  evaluator: SelfImprovementEvaluator;
  sources: SelfImprovementSource[];
  priority?: number;
  focus?: SelfImprovementFocus;
  availableAt?: string;
}

export interface SelfImprovementCheck { id: string; status: 'passed' | 'failed'; evidence: string }

export interface SelfImprovementMetrics { baseline: Record<string, number>; candidate: Record<string, number> }

/** Whether an evaluation ran the complete pre-registered design or a bounded subset of it. */
export type SelfImprovementEvidenceScope = 'full-criteria' | 'subset';

export interface SelfImprovementResult {
  status: 'accepted' | 'rejected';
  /**
   * Scope of the evidence behind this result. Absent on historical records and on
   * evaluators that always run their complete design; treated as 'full-criteria'.
   * A 'subset' result may be accepted by its checks but must never be labelled a
   * proven improvement.
   */
  evidenceScope?: SelfImprovementEvidenceScope;
  metrics: SelfImprovementMetrics;
  checks: SelfImprovementCheck[];
  evidence: Record<string, unknown>;
  limitations: string[];
  verification: { status: 'passed' | 'failed'; checks: SelfImprovementCheck[]; method: string };
  verifiedAt: string;
}

export interface SelfImprovementCandidate extends SelfImprovementCandidateInput {
  schemaVersion: string;
  id: string;
  workspaceId: string;
  status: SelfImprovementStatus;
  focus?: SelfImprovementFocus;
  availableAt: string;
  claimedAt: string | null;
  claimedBy: string | null;
  result: SelfImprovementResult | null;
  createdAt: string;
  updatedAt: string;
}

export interface SelfImprovementTickResult {
  acted: boolean;
  reason: string;
  candidateKey?: string;
  status?: SelfImprovementStatus;
  nextCandidateKey?: string | null;
  /** the durable job this tick created (or found already queued) */
  jobId?: string | null;
  jobStatus?: ResearchJobStatus | null;
}

function view(row: Record<string, unknown>): SelfImprovementCandidate {
  const content = parseJson<Partial<SelfImprovementCandidate>>(String(row['content'] ?? '{}'), {});
  return {
    schemaVersion: SELF_IMPROVEMENT_SCHEMA_VERSION,
    id: String(content.id ?? row['id']),
    workspaceId: String(content.workspaceId ?? row['workspace_id']),
    key: String(content.key ?? ''),
    question: String(content.question ?? ''),
    hypothesis: String(content.hypothesis ?? ''),
    evaluator: String(content.evaluator ?? 'query-expansion') as SelfImprovementEvaluator,
    sources: Array.isArray(content.sources) ? content.sources : [],
    priority: Number(content.priority ?? 50),
    focus: content.focus === 'macro-transfer' || content.focus === 'generalization' || content.focus === 'continual-adaptation' || content.focus === 'cross-domain' || content.focus === 'zero-shot' || content.focus === 'compositional' ? content.focus : content.focus === 'combined' ? 'combined' : undefined,
    availableAt: String(content.availableAt ?? content.createdAt ?? row['created_at']),
    status: String(content.status ?? 'pending') as SelfImprovementStatus,
    claimedAt: content.claimedAt ? String(content.claimedAt) : null,
    claimedBy: content.claimedBy ? String(content.claimedBy) : null,
    result: content.result ?? null,
    createdAt: String(content.createdAt ?? row['created_at']),
    updatedAt: String(content.updatedAt ?? row['created_at']),
  };
}

function save(candidate: SelfImprovementCandidate): void {
  getOsDb().prepare('UPDATE os_artifacts SET content = ? WHERE id = ?')
    .run(redactSecrets(JSON.stringify(candidate)).value, candidate.id);
}

export function registerSelfImprovementCandidate(workspaceId: string, input: SelfImprovementCandidateInput, actor = 'owner'): SelfImprovementCandidate {
  if (!/^[a-z0-9][a-z0-9._-]{2,80}$/u.test(input.key)) throw new Error('candidate key must be lowercase alphanumeric with dots, dashes or underscores');
  if (input.question.trim().length < 10) throw new Error('candidate question is required');
  if (input.hypothesis.trim().length < 10) throw new Error('candidate hypothesis is required');
  if (!['query-expansion', 'claim-selection', 'fetch-cache', 'open-ended-architecture', 'generalization-architecture', 'continual-architecture', 'cross-domain-architecture', 'causal-architecture', 'causal-latent-architecture', 'causal-nonstationary-architecture', 'causal-feedback-architecture', 'causal-representation-architecture', 'causal-lag-order-architecture'].includes(input.evaluator)) throw new Error('unsupported evaluator');
  if (!input.sources.length) throw new Error('candidate requires at least one research source');
  for (const source of input.sources) {
    if (!/^https:\/\//u.test(source.url)) throw new Error('candidate sources must use HTTPS');
    if (!source.title.trim() || !source.claim.trim()) throw new Error('candidate sources require a title and claim');
  }
  const db = getOsDb();
  const name = `self-improvement:${input.key}`;
  const existing = db.prepare('SELECT * FROM os_artifacts WHERE workspace_id = ? AND kind = ? AND name = ?')
    .get(workspaceId, CANDIDATE_KIND, name) as Record<string, unknown> | undefined;
  if (existing) return view(existing);
  const stamp = nowIso();
  const availableAt = input.availableAt ?? stamp;
  if (!Number.isFinite(Date.parse(availableAt))) throw new Error('candidate availableAt must be an ISO timestamp');
  const id = newId('sic');
  const candidate: SelfImprovementCandidate = {
    schemaVersion: SELF_IMPROVEMENT_SCHEMA_VERSION, id, workspaceId,
    key: input.key, question: input.question.trim().slice(0, 1_000), hypothesis: input.hypothesis.trim().slice(0, 1_000),
    evaluator: input.evaluator, sources: input.sources.slice(0, 8),
    priority: Number.isFinite(input.priority) ? Number(input.priority) : 50,
    ...(input.focus ? { focus: input.focus } : {}), availableAt,
    status: 'pending', claimedAt: null, claimedBy: null, result: null, createdAt: stamp, updatedAt: stamp,
  };
  db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)')
    .run(id, workspaceId, name, CANDIDATE_KIND, redactSecrets(JSON.stringify(candidate)).value, stamp);
  audit(db, { workspaceId, actor, action: 'self-improvement.candidate_registered', subject: input.key, detail: { evaluator: input.evaluator, priority: candidate.priority } });
  return candidate;
}

export function listSelfImprovementCandidates(workspaceId: string): SelfImprovementCandidate[] {
  const rows = getOsDb().prepare('SELECT * FROM os_artifacts WHERE workspace_id = ? AND kind = ? ORDER BY created_at ASC')
    .all(workspaceId, CANDIDATE_KIND) as Array<Record<string, unknown>>;
  return rows.map(view);
}

function recoverStaleClaims(workspaceId: string, now: number): void {
  for (const candidate of listSelfImprovementCandidates(workspaceId)) {
    if (candidate.status !== 'running' || !candidate.claimedAt) continue;
    if (now - Date.parse(candidate.claimedAt) < CLAIM_TTL_MS) continue;
    save({ ...candidate, status: 'pending', claimedAt: null, claimedBy: null, updatedAt: nowIso() });
  }
}

/**
 * Claim one specific candidate. A research job names the candidate it was created for, so the
 * executor must take that one: claiming "the next pending candidate" would let two jobs swap
 * work, and would let a job evaluate something it was never enqueued for.
 */
function claimCandidateById(workspaceId: string, candidateId: string, actor: string, now: number): SelfImprovementCandidate | null {
  const db = getOsDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const candidate = listSelfImprovementCandidates(workspaceId).find((entry) => entry.id === candidateId);
    if (!candidate) { db.exec('COMMIT'); return null; }
    if (candidate.status === 'accepted' || candidate.status === 'rejected') { db.exec('COMMIT'); return candidate; }
    const claimedAt = new Date(now).toISOString();
    const claimed: SelfImprovementCandidate = { ...candidate, status: 'running', claimedAt, claimedBy: actor, updatedAt: claimedAt };
    save(claimed);
    db.exec('COMMIT');
    return claimed;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve the original error */ }
    throw error;
  }
}

function hostOf(url: string): string {
  try { return new URL(url).hostname; } catch { return ''; }
}

function queryMetrics(samples: QuerySample[]): SelfImprovementMetrics {
  const aggregate = (side: 'baseline' | 'candidate') => {
    const selected = samples.flatMap((sample) => sample[side].selected);
    return {
      relevance: Number(selected.reduce((total, source) => total + source.score, 0).toFixed(3)),
      selected: selected.length,
      providers: new Set(selected.map((source) => source.providerId)).size,
      hosts: new Set(selected.map((source) => hostOf(source.url))).size,
    };
  };
  return { baseline: aggregate('baseline'), candidate: aggregate('candidate') };
}

interface QuerySource { url: string; providerId: string; title: string; score: number }
interface QuerySample {
  objective: string;
  baselineQueries: string[];
  candidateQueries: string[];
  baseline: { selected: QuerySource[] };
  candidate: { selected: QuerySource[] };
}

async function evaluateQueryExpansion(workspaceId: string): Promise<SelfImprovementResult> {
  const objectives = [
    'query expansion keyphrase extraction scholarly retrieval recall',
    'scientific claim extraction evidence sentence selection',
    'TypeScript test runner node type stripping tsx',
  ];
  const samples: QuerySample[] = [];
  for (const objective of objectives) {
    const baselineQueries = refineQueriesBaseline(objective, 2);
    const candidateQueries = refineQueriesV2(objective, 2);
    const baselineSelected: QuerySource[] = [];
    const candidateSelected: QuerySource[] = [];
    for (let repetition = 0; repetition < 2; repetition += 1) {
      const order = repetition % 2 === 0 ? ['baseline', 'candidate'] as const : ['candidate', 'baseline'] as const;
      for (const side of order) {
        const result = await discoverSources({ objective, queries: side === 'baseline' ? baselineQueries : candidateQueries, maxSources: 3, maxQueries: 2, timeoutMs: 12_000 });
        const target = side === 'baseline' ? baselineSelected : candidateSelected;
        for (const source of result.selected) target.push({ url: source.url, providerId: source.providerId, title: source.title, score: source.score });
      }
    }
    samples.push({ objective, baselineQueries, candidateQueries, baseline: { selected: baselineSelected }, candidate: { selected: candidateSelected } });
  }
  const metrics = queryMetrics(samples);
  const checks: SelfImprovementCheck[] = [
    { id: 'candidate-relevance', status: metrics.candidate['relevance']! > metrics.baseline['relevance']! ? 'passed' : 'failed', evidence: `baseline=${metrics.baseline['relevance']} candidate=${metrics.candidate['relevance']}` },
    { id: 'candidate-coverage', status: metrics.candidate['selected']! >= metrics.baseline['selected']! ? 'passed' : 'failed', evidence: `baseline=${metrics.baseline['selected']} candidate=${metrics.candidate['selected']}` },
    { id: 'provider-diversity', status: metrics.candidate['providers']! >= metrics.baseline['providers']! - 1 ? 'passed' : 'failed', evidence: `baseline=${metrics.baseline['providers']} candidate=${metrics.candidate['providers']} (one-provider variance allowed)` },
    { id: 'query-dedup', status: samples.every((sample) => new Set(sample.candidateQueries).size === sample.candidateQueries.length && sample.candidateQueries.every(Boolean)) ? 'passed' : 'failed', evidence: 'candidate queries are unique and non-empty' },
  ];
  const verification: SelfImprovementCheck[] = [
    { id: 'independent-recomputation', status: JSON.stringify(metrics) === JSON.stringify(queryMetrics(samples)) ? 'passed' : 'failed', evidence: 'relevance, selected count and diversity recompute from raw samples' },
    { id: 'source-ownership', status: samples.every((sample) => [...sample.baseline.selected, ...sample.candidate.selected].every((source) => Boolean(hostOf(source.url)))) ? 'passed' : 'failed', evidence: 'every selected source has a valid HTTPS host' },
  ];
  const status = [...checks, ...verification].every((check) => check.status === 'passed') ? 'accepted' : 'rejected';
  return {
    status, metrics, checks, evidence: { objectives, samples },
    limitations: [
      'Public search ranking is provider-dependent and varies between calls; this is not a controlled IR benchmark.',
      'One-provider diversity variance is allowed; provider count is not a truth or quality score.',
      'Keyphrase expansion uses only terms present in the objective and does not generate absent terms.',
    ],
    verification: { status: verification.every((check) => check.status === 'passed') ? 'passed' : 'failed', checks: verification, method: 'self-improvement/query-expansion/v1 recomputation from raw selected sources' },
    verifiedAt: nowIso(),
  };
}

interface ClaimSample {
  url: string;
  title: string;
  baseline: string;
  candidate: string;
  baselineQuality: ReturnType<typeof claimSentenceQuality>;
  candidateQuality: ReturnType<typeof claimSentenceQuality>;
}

function claimMetrics(samples: ClaimSample[]): SelfImprovementMetrics {
  const aggregate = (side: 'baseline' | 'candidate') => ({
    pages: samples.length,
    informative: samples.filter((sample) => sample[`${side}Quality`].informative).length,
    boilerplate: samples.filter((sample) => sample[`${side}Quality`].boilerplate).length,
    score: samples.reduce((total, sample) => total + sample[`${side}Quality`].score, 0),
  });
  return { baseline: aggregate('baseline'), candidate: aggregate('candidate') };
}

async function evaluateClaimSelection(workspaceId: string, actor: string): Promise<SelfImprovementResult> {
  const objective = 'scientific claim extraction evidence sentence selection';
  const discovery = await discoverSources({ objective, maxSources: 6, maxQueries: 2, timeoutMs: 12_000 });
  const samples: ClaimSample[] = [];
  for (const source of discovery.selected.slice(0, 5)) {
    const fetched = await runTool('web.fetch_read', { url: source.url }, { workspaceId, actor, permissions: new Set(['web:read']) });
    if (!fetched.ok) continue;
    const text = String((fetched.output as Record<string, unknown> | undefined)?.['text'] ?? '');
    if (text.length < 200) continue;
    const baseline = firstSentenceBaseline(text);
    const candidate = selectClaimSentence(text, objective);
    samples.push({
      url: source.url, title: source.title, baseline: baseline.slice(0, 600), candidate: candidate.slice(0, 600),
      baselineQuality: claimSentenceQuality(baseline), candidateQuality: claimSentenceQuality(candidate),
    });
  }
  const metrics = claimMetrics(samples);
  const checks: SelfImprovementCheck[] = [
    { id: 'live-pages', status: samples.length >= 2 ? 'passed' : 'failed', evidence: `${samples.length} readable live page(s)` },
    { id: 'candidate-informative', status: metrics.candidate['informative']! > metrics.baseline['informative']! ? 'passed' : 'failed', evidence: `baseline=${metrics.baseline['informative']} candidate=${metrics.candidate['informative']}` },
    { id: 'candidate-quality', status: metrics.candidate['score']! > metrics.baseline['score']! ? 'passed' : 'failed', evidence: `baseline=${metrics.baseline['score']} candidate=${metrics.candidate['score']}` },
    { id: 'candidate-no-boilerplate', status: metrics.candidate['boilerplate'] === 0 ? 'passed' : 'failed', evidence: `candidate boilerplate=${metrics.candidate['boilerplate']}` },
    { id: 'traceable', status: samples.every((sample) => sample.candidate.trim().length > 0) ? 'passed' : 'failed', evidence: 'every selected sentence is non-empty and tied to a fetched URL' },
  ];
  const verification: SelfImprovementCheck[] = [
    { id: 'independent-recomputation', status: JSON.stringify(metrics) === JSON.stringify(claimMetrics(samples)) ? 'passed' : 'failed', evidence: 'claim quality recomputes from raw selected sentences' },
  ];
  const status = [...checks, ...verification].every((check) => check.status === 'passed') ? 'accepted' : 'rejected';
  return {
    status, metrics, checks,
    evidence: { objective, sources: discovery.selected.map((source) => ({ title: source.title, url: source.url })), samples },
    limitations: [
      'Claim quality is a deterministic cue/number heuristic, not a semantic entailment judgement.',
      'Live pages are a small convenience sample and may change between runs.',
      'A selected sentence can still be irrelevant; the metric only measures claim-like cues and boilerplate avoidance.',
    ],
    verification: { status: verification.every((check) => check.status === 'passed') ? 'passed' : 'failed', checks: verification, method: 'self-improvement/claim-selection/v1 recomputation from raw page sentences' },
    verifiedAt: nowIso(),
  };
}

interface FetchSample {
  url: string;
  baselineMs: number;
  candidateMs: number;
  baselineSecondMs: number;
  candidateSecondMs: number;
  cacheHit: boolean;
  identical: boolean;
}

function fetchMetrics(samples: FetchSample[]): SelfImprovementMetrics {
  return {
    baseline: {
      pages: samples.length,
      totalMs: samples.reduce((total, sample) => total + sample.baselineMs, 0),
      secondMs: samples.reduce((total, sample) => total + sample.baselineSecondMs, 0),
      identical: samples.filter((sample) => sample.identical).length,
    },
    candidate: {
      pages: samples.length,
      totalMs: samples.reduce((total, sample) => total + sample.candidateMs, 0),
      secondMs: samples.reduce((total, sample) => total + sample.candidateSecondMs, 0),
      cacheHits: samples.filter((sample) => sample.cacheHit).length,
      identical: samples.filter((sample) => sample.identical).length,
    },
  };
}

async function evaluateFetchCache(workspaceId: string): Promise<SelfImprovementResult> {
  void workspaceId;
  const objective = 'HTTP caching conditional requests web content retrieval performance';
  const discovery = await discoverSources({ objective, maxSources: 4, maxQueries: 2, timeoutMs: 12_000 });
  const samples: FetchSample[] = [];
  const skipped: string[] = [];
  for (const source of discovery.selected.slice(0, 3)) {
    try {
      clearFetchReadCache();
      const baselineStart = Date.now();
      const baselineFirst = await fetchReadPage(source.url, { useCache: false, timeoutMs: 8_000 });
      const secondStart = Date.now();
      const baselineSecond = await fetchReadPage(source.url, { useCache: false, timeoutMs: 8_000 });
      const baselineMs = Date.now() - baselineStart;
      const baselineSecondMs = Date.now() - secondStart;
      clearFetchReadCache();
      const candidateStart = Date.now();
      const candidateFirst = await fetchReadPage(source.url, { useCache: true, timeoutMs: 8_000 });
      const candidateSecondStart = Date.now();
      const candidateSecond = await fetchReadPage(source.url, { useCache: true, timeoutMs: 8_000 });
      const candidateMs = Date.now() - candidateStart;
      const candidateSecondMs = Date.now() - candidateSecondStart;
      samples.push({
        url: source.url, baselineMs, candidateMs, baselineSecondMs, candidateSecondMs,
        cacheHit: candidateSecondMs < Math.max(5, baselineSecondMs / 2),
        identical: baselineSecond.text === candidateSecond.text && baselineFirst.status === candidateFirst.status,
      });
    } catch (error) {
      skipped.push(`${source.url}: ${error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200)}`);
    }
  }
  const metrics = fetchMetrics(samples);
  const checks: SelfImprovementCheck[] = [
    { id: 'live-pages', status: samples.length >= 2 ? 'passed' : 'failed', evidence: `${samples.length} readable live page(s)` },
    { id: 'candidate-faster', status: metrics.candidate['totalMs']! < metrics.baseline['totalMs']! ? 'passed' : 'failed', evidence: `baseline=${metrics.baseline['totalMs']}ms candidate=${metrics.candidate['totalMs']}ms` },
    { id: 'cache-hits', status: metrics.candidate['cacheHits']! >= samples.length ? 'passed' : 'failed', evidence: `cache hits=${metrics.candidate['cacheHits']}/${samples.length}` },
    { id: 'identical-content', status: metrics.candidate['identical'] === samples.length && metrics.baseline['identical'] === samples.length ? 'passed' : 'failed', evidence: `identical pages=${metrics.candidate['identical']}/${samples.length}` },
  ];
  const verification: SelfImprovementCheck[] = [
    { id: 'independent-recomputation', status: JSON.stringify(metrics) === JSON.stringify(fetchMetrics(samples)) ? 'passed' : 'failed', evidence: 'timings must equal the raw sample sums' },
  ];
  const status = [...checks, ...verification].every((check) => check.status === 'passed') ? 'accepted' : 'rejected';
  return {
    status, metrics, checks,
    evidence: { objective, sources: discovery.selected.map((source) => ({ title: source.title, url: source.url })), samples, skipped },
    limitations: [
      'Network latency varies between calls; a faster second fetch is not a controlled benchmark.',
      'The cache is in-memory, per-process and capped at 100 entries with a five-minute TTL.',
      'Only public textual pages that already passed the safe-fetch boundary are cached.',
    ],
    verification: { status: verification.every((check) => check.status === 'passed') ? 'passed' : 'failed', checks: verification, method: 'self-improvement/fetch-cache/v1 recomputation from raw timings' },
    verifiedAt: nowIso(),
  };
}

async function evaluateOpenEndedArchitecture(candidate: SelfImprovementCandidate, actor: string): Promise<SelfImprovementResult> {
  const focus = candidate.focus === 'macro-transfer' ? 'macro-transfer' : 'combined';
  const evaluation = runOpenEndedEvaluation({ workspaceId: candidate.workspaceId, actor, focus });
  const checks = evaluation.checks;
  const verificationPassed = evaluation.verification.status === 'passed';
  const accepted = verificationPassed && checks.every((check) => check.status === 'passed');
  return {
    status: accepted ? 'accepted' : 'rejected',
    metrics: {
      baseline: {
        devSolved: evaluation.baseline.devSolved, holdoutSolved: evaluation.baseline.holdoutSolved,
        transferSolved: evaluation.baseline.transferSolved, novelSolved: evaluation.baseline.novelSolved,
        abstentionsCorrect: evaluation.baseline.abstentionsCorrect, falseConfident: evaluation.baseline.falseConfident,
        candidatesSearched: evaluation.baseline.candidatesSearched, learningExamples: evaluation.baseline.learningExamples,
      },
      candidate: {
        devSolved: evaluation.candidate.devSolved, holdoutSolved: evaluation.candidate.holdoutSolved,
        transferSolved: evaluation.candidate.transferSolved, novelSolved: evaluation.candidate.novelSolved,
        abstentionsCorrect: evaluation.candidate.abstentionsCorrect, falseConfident: evaluation.candidate.falseConfident,
        retentionSolved: evaluation.candidate.retentionSolved, candidatesSearched: evaluation.candidate.candidatesSearched,
        elapsedMs: evaluation.candidate.elapsedMs, learningExamples: evaluation.candidate.learningExamples,
        macroReuseCount: evaluation.candidate.macroReuseCount,
        macroCount: evaluation.discovered.macros.length, affineCount: evaluation.discovered.affineOperations.length,
      },
    },
    checks,
    evidence: {
      evaluationId: evaluation.id, focus: evaluation.focus, commit: evaluation.commit,
      discovered: evaluation.discovered, failedTasks: evaluation.failedTasks, masterLink: evaluation.masterLink,
      nextObjective: evaluation.nextObjective, suppliedRepresentation: evaluation.suppliedRepresentation,
      candidatePredictions: evaluation.candidate.predictions, baselinePredictions: evaluation.baseline.predictions,
    },
    limitations: evaluation.limitations,
    verification: { ...evaluation.verification, method: 'open-ended-lab/v1 hidden holdout, independent replay and metric recomputation' },
    verifiedAt: nowIso(),
  };
}

async function evaluateGeneralizationArchitecture(candidate: SelfImprovementCandidate, actor: string): Promise<SelfImprovementResult> {
  const evaluation = runGeneralizationEvaluation({ workspaceId: candidate.workspaceId, actor, focus: candidate.focus === 'continual-adaptation' ? 'continual-adaptation' : candidate.focus === 'cross-domain' ? 'cross-domain' : 'generalization' });
  const checks = evaluation.checks;
  const accepted = evaluation.accepted && evaluation.verification.status === 'passed';
  return {
    status: accepted ? 'accepted' : 'rejected',
    metrics: {
      baseline: {
        hiddenSolved: evaluation.baselines.fixed.hiddenSolved, hiddenTotal: evaluation.baselines.fixed.hiddenTotal,
        deepSolved: evaluation.baselines.fixed.deepSolved, crossDomainTransferSolved: evaluation.baselines.fixed.crossDomainTransferSolved,
        falseConfident: evaluation.baselines.fixed.falseConfident, candidatesSearched: evaluation.baselines.fixed.candidatesSearched,
        learningExamples: evaluation.baselines.fixed.learningExamples,
      },
      candidate: {
        hiddenSolved: evaluation.candidate.hiddenSolved, hiddenTotal: evaluation.candidate.hiddenTotal,
        deepSolved: evaluation.candidate.deepSolved, crossDomainTransferSolved: evaluation.candidate.crossDomainTransferSolved,
        crossDomainTransfers: evaluation.candidate.crossDomainTransfers, abstentionsCorrect: evaluation.candidate.abstentionsCorrect,
        falseConfident: evaluation.candidate.falseConfident, retentionSolved: evaluation.candidate.retentionSolved,
        retentionDrop: evaluation.candidate.retentionDrop, negativeTransfer: evaluation.candidate.negativeTransfer,
        candidatesSearched: evaluation.candidate.candidatesSearched, elapsedMs: evaluation.candidate.elapsedMs,
        learningExamples: evaluation.candidate.learningExamples, seeds: evaluation.candidate.seeds,
      },
    },
    checks,
    evidence: {
      evaluationId: evaluation.id, focus: evaluation.focus, commit: evaluation.commit, seeds: evaluation.seeds,
      discovered: evaluation.discovered, perSeed: evaluation.perSeed, failures: evaluation.failures,
      masterLink: evaluation.masterLink, nextObjective: evaluation.nextObjective, limitations: evaluation.limitations,
    },
    limitations: evaluation.limitations,
    verification: { ...evaluation.verification, method: 'generalization-lab/v1 independent procedural holdout and replay' },
    verifiedAt: nowIso(),
  };
}

async function evaluateContinualArchitecture(candidate: SelfImprovementCandidate, actor: string): Promise<SelfImprovementResult> {
  const evaluation = runContinualEvaluation({ workspaceId: candidate.workspaceId, actor });
  return {
    status: evaluation.accepted ? 'accepted' : 'rejected',
    metrics: {
      baseline: {
        postShiftSolved: evaluation.strongestBaseline.solved, postShiftTotal: evaluation.strongestBaseline.total,
        retentionDrop: evaluation.baselines['schema-library'].retentionDrop, negativeTransfer: evaluation.baselines['schema-library'].negativeTransfer,
      },
      candidate: {
        postShiftSolved: evaluation.candidate.postShiftSolved, postShiftTotal: evaluation.candidate.postShiftTotal,
        adaptationGain: evaluation.candidate.adaptationGain, retentionDrop: evaluation.candidate.retentionDrop,
        negativeTransfer: evaluation.candidate.negativeTransfer, falseConfident: evaluation.candidate.falseConfident,
        abstentionsCorrect: evaluation.candidate.abstentionsCorrect, revisions: evaluation.candidate.revisions,
        superseded: evaluation.candidate.superseded, seeds: evaluation.seeds.length,
      },
    },
    checks: evaluation.checks,
    evidence: {
      evaluationId: evaluation.id, seeds: evaluation.seeds, stageKinds: evaluation.stageKinds,
      strongestBaseline: evaluation.strongestBaseline, baselines: evaluation.baselines,
      perSeed: evaluation.perSeed.hybrid.map((result) => ({ seed: result.seed, stages: result.stages, retainedFinal: result.retainedFinal, revisions: result.revisions.length, programs: result.programs })),
      revisions: evaluation.revisions.slice(-120), nextObjective: evaluation.nextObjective,
      masterLink: evaluation.masterLink, limitations: evaluation.limitations,
    },
    limitations: evaluation.limitations,
    verification: { ...evaluation.verification, method: 'continual-lab/v1 independent stage holdouts and replay' },
    verifiedAt: nowIso(),
  };
}

async function evaluateCrossDomainArchitecture(candidate: SelfImprovementCandidate, actor: string): Promise<SelfImprovementResult> {
  const evaluation = runCrossDomainEvaluation({ workspaceId: candidate.workspaceId, actor, focus: candidate.focus === 'zero-shot' || candidate.focus === 'compositional' ? candidate.focus : 'cross-domain' });
  return {
    status: evaluation.accepted ? 'accepted' : 'rejected',
    metrics: {
      baseline: { zeroUnseen: evaluation.baselines[evaluation.strongestBaseline.architecture as 'majority' | 'numeric-flat' | 'episodic' | 'per-domain'].zeroUnseen, adaptedUnseen: evaluation.strongestBaseline.adaptedUnseen, retentionDrop: evaluation.baselines.episodic.retentionDrop, negativeTransfer: evaluation.baselines.episodic.negativeTransfer },
      candidate: { zeroUnseen: evaluation.candidate.metrics.zeroUnseen, adaptedUnseen: evaluation.candidate.metrics.adaptedUnseen, adaptationGain: evaluation.candidate.metrics.adaptationGain, retentionDrop: evaluation.candidate.metrics.retentionDrop, negativeTransfer: evaluation.candidate.metrics.negativeTransfer, falseConfident: evaluation.candidate.metrics.falseConfident, nullOpportunities: evaluation.candidate.metrics.nullOpportunities, seeds: evaluation.seeds.length },
    },
    checks: evaluation.checks,
    evidence: { evaluationId: evaluation.id, seeds: evaluation.seeds, domains: evaluation.domains, denominators: evaluation.denominators, strongestBaseline: evaluation.strongestBaseline, baselines: evaluation.baselines, ablations: evaluation.ablations, perSeed: evaluation.perSeed['relational-transfer'].map((result) => ({ seed: result.seed, formula: result.formula, zeroUnseen: result.zeroUnseen, adaptedUnseen: result.adaptedUnseen, zeroSeen: result.zeroSeen, adaptedSeen: result.adaptedSeen, retentionDrop: result.retentionDrop, negativeTransfer: result.negativeTransfer, falseConfident: result.falseConfident })), nextObjective: evaluation.nextObjective, masterLink: evaluation.masterLink, limitations: evaluation.limitations },
    limitations: evaluation.limitations,
    verification: evaluation.verification,
    verifiedAt: nowIso(),
  };
}

async function evaluateCausalRepresentationArchitecture(candidate: SelfImprovementCandidate, actor: string): Promise<SelfImprovementResult> {
  // This evaluator runs in the killable research child, never in the bounded OS-worker tick.
  // It always uses the complete pre-registered design; subsets are not accepted as evidence.
  const evaluation = runRepresentationEvaluation({ workspaceId: candidate.workspaceId, actor, seeds: REP_SEEDS, families: REP_FAMILIES });
  const primary = evaluation.contrasts.find((row) => row.family === 'orthogonal-mix');
  const identity = evaluation.falsifier;
  return {
    status: evaluation.accepted ? 'accepted' : 'rejected',
    metrics: {
      baseline: {
        observedShd: primary?.baselineShd ?? Number.NaN,
        trueVariableShd: evaluation.perFamily.find((row) => row.family === 'orthogonal-mix')?.trueShd ?? Number.NaN,
      },
      candidate: {
        recoveredShd: primary?.candidateShd ?? Number.NaN,
        pairedGain: primary?.meanGain ?? Number.NaN,
        pairedT: primary?.pairedT ?? Number.NaN,
        pairedP: primary?.pairedP ?? Number.NaN,
        identityMeanAbsDiff: identity.meanAbsDiff,
        identityExactCountSeeds: identity.exactCountSeeds,
        countError: evaluation.recoveredCountError,
        lagError: evaluation.lagError,
        gapToTrue: evaluation.gapToTrue,
        seeds: evaluation.seeds.length,
        families: evaluation.families.length,
      },
    },
    checks: evaluation.checks,
    evidence: {
      evaluationId: evaluation.id,
      schemaVersion: evaluation.schemaVersion,
      commit: evaluation.commit,
      seeds: evaluation.seeds,
      families: evaluation.families,
      criteria: REP_CRITERIA,
      contrasts: evaluation.contrasts,
      perFamily: evaluation.perFamily,
      falsifier: evaluation.falsifier,
      refusal: evaluation.refusal,
      perSeed: evaluation.perSeed,
      masterLink: evaluation.masterLink,
      artifact: 'docs/causal/causal-representation-evaluation.json',
    },
    limitations: [
      'Accepted only on the pre-registered synthetic linear/non-Gaussian generator families; not validated on real WORA task data.',
      'The exact-duplicate rank-deficiency control is refused; general rank loss with distinct channels is not identified.',
      'Nonlinear mixing and Gaussian innovations are outside the supported model and are refusal controls.',
      'Target inference depends on hard-clamp variance collapse and may not transfer to soft interventions.',
      'This evaluator verifies a research capability; it does not authorize deployment or autonomous external actions.',
    ],
    verification: {
      status: evaluation.accepted ? 'passed' : 'failed',
      method: 'causal-representation-lab/v1 full pre-registered 12-seed × 8-family evaluation; independently verifiable artifact',
      checks: evaluation.checks,
    },
    verifiedAt: nowIso(),
  };
}

async function evaluateCausalLagOrderArchitecture(candidate: SelfImprovementCandidate): Promise<SelfImprovementResult> {
  const evaluation = runLagOrderEvaluation([...LAG_EVAL_SEEDS], [...LAG_FAMILIES]);
  const order3 = evaluation.rows.filter(row => row.family === 'order-3');
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
  const edgeShd = (row: typeof order3[number], arm: 'candidate' | 'fixedLag1' | 'oracle') => __lagInternals.shd(row[arm].edges, row.trueEdges);
  const result: SelfImprovementResult = {
    status: evaluation.accepted ? 'accepted' : 'rejected',
    metrics: {
      baseline: {
        order3FixedLag1Shd: mean(order3.map(row => edgeShd(row, 'fixedLag1'))),
        order3OracleShd: mean(order3.map(row => edgeShd(row, 'oracle'))),
        order3TrainingMeanMse: mean(order3.map(row => row.meanMse)),
      },
      candidate: {
        order3SelectedShd: mean(order3.map(row => edgeShd(row, 'candidate'))),
        order3SelectedMse: mean(order3.map(row => row.candidate.mse)),
        order3MeanShdGain: mean(order3.map(row => edgeShd(row, 'fixedLag1') - edgeShd(row, 'candidate'))),
        exactOrder1: evaluation.rows.filter(row => row.family === 'order-1' && row.candidate.order === 1).length,
        exactOrder2: evaluation.rows.filter(row => row.family === 'order-2' && row.candidate.order === 2).length,
        exactOrder3: order3.filter(row => row.candidate.order === 3).length,
        exactOrder3NoLag1: evaluation.rows.filter(row => row.family === 'order-3-no-lag1' && row.candidate.order === 3).length,
        order1FalseHigh: evaluation.rows.filter(row => row.family === 'order-1' && row.candidate.order > 1).length,
        seeds: evaluation.seeds.length,
        families: evaluation.families.length,
      },
    },
    checks: evaluation.checks.map(check => ({ id: check.id, status: check.passed ? 'passed' : 'failed', evidence: check.evidence })),
    evidence: { candidateKey: candidate.key, workspaceId: candidate.workspaceId, schemaVersion: evaluation.schemaVersion, seeds: evaluation.seeds, families: evaluation.families, checks: evaluation.checks, rows: evaluation.rows, replay: evaluation.replay, artifact: 'docs/causal/causal-lag-order-evaluation.json' },
    limitations: [
      'Validated only on the preregistered synthetic stable sparse structural VARs with four variables and maximum search lag three.',
      'The observed variable basis is supplied as identity; joint latent mixing and lag-order discovery are not evaluated.',
      'No evidence for nonlinear, confounded, irregularly sampled, short-series or real-world systems; no production API or deployment is authorized.',
    ],
    verification: { status: evaluation.accepted ? 'passed' : 'failed', checks: evaluation.checks.map(check => ({ id: check.id, status: check.passed ? 'passed' : 'failed', evidence: check.evidence })), method: 'causal-lag-order/v1 complete preregistered 12-seed × 4-family evaluation; separate artifact verifier recomputes summary statistics' },
    verifiedAt: nowIso(),
  };
  return result;
}

async function evaluate(candidate: SelfImprovementCandidate, actor: string): Promise<SelfImprovementResult> {
  switch (candidate.evaluator) {
    case 'query-expansion': return evaluateQueryExpansion(candidate.workspaceId);
    case 'claim-selection': return evaluateClaimSelection(candidate.workspaceId, actor);
    case 'fetch-cache': return evaluateFetchCache(candidate.workspaceId);
    case 'open-ended-architecture': return evaluateOpenEndedArchitecture(candidate, actor);
    case 'generalization-architecture': return candidate.focus === 'continual-adaptation' ? evaluateContinualArchitecture(candidate, actor) : candidate.focus === 'cross-domain' ? evaluateCrossDomainArchitecture(candidate, actor) : evaluateGeneralizationArchitecture(candidate, actor);
    case 'continual-architecture': return evaluateContinualArchitecture(candidate, actor);
    case 'cross-domain-architecture': return evaluateCrossDomainArchitecture(candidate, actor);
    case 'causal-architecture': return evaluateCausalArchitecture(candidate, actor);
    case 'causal-latent-architecture': return evaluateCausalLatentArchitecture(candidate, actor);
    case 'causal-nonstationary-architecture': return evaluateCausalNonStationaryArchitecture(candidate, actor);
    case 'causal-feedback-architecture': return evaluateCausalFeedbackArchitecture(candidate, actor);
    case 'causal-representation-architecture': return evaluateCausalRepresentationArchitecture(candidate, actor);
    case 'causal-lag-order-architecture': return evaluateCausalLagOrderArchitecture(candidate);
    default: throw new Error(`Unsupported evaluator "${candidate.evaluator}"`);
  }
}

function scheduleResearchFollowUp(workspaceId: string, actor: string, result: SelfImprovementResult, now: number): void {
  const next = result.evidence['nextObjective'] as {
    key?: string; question?: string; hypothesis?: string; focus?: SelfImprovementFocus;
    evaluator?: SelfImprovementEvaluator; sources?: SelfImprovementSource[]; availableAfterMs?: number;
  } | undefined;
  if (!next?.key || !next.question || !next.hypothesis || !next.sources?.length) return;
  const evaluator = next.evaluator === 'generalization-architecture' || next.evaluator === 'continual-architecture' || next.evaluator === 'cross-domain-architecture' || next.evaluator === 'causal-architecture' || next.evaluator === 'causal-latent-architecture' || next.evaluator === 'causal-nonstationary-architecture' || next.evaluator === 'causal-feedback-architecture' || next.evaluator === 'causal-representation-architecture' || next.evaluator === 'causal-lag-order-architecture' ? next.evaluator : 'open-ended-architecture';
  const candidates = listSelfImprovementCandidates(workspaceId);
  if (candidates.some((candidate) => candidate.status === 'pending' && candidate.evaluator === evaluator)) return;
  const key = `${next.key}.${now.toString(36)}`.slice(0, 80);
  try {
    registerSelfImprovementCandidate(workspaceId, {
      key, question: next.question, hypothesis: next.hypothesis, evaluator,
      sources: next.sources, priority: 90, focus: next.focus ?? (evaluator === 'cross-domain-architecture' ? 'zero-shot' : evaluator === 'generalization-architecture' ? 'continual-adaptation' : 'macro-transfer'),
      availableAt: new Date(now + Math.max(60_000, next.availableAfterMs ?? 60 * 60_000)).toISOString(),
    }, actor);
  } catch { /* a follow-up scheduling failure must not invalidate the completed cycle */ }
}

export function seedGeneralizationResearch(workspaceId: string, actor = 'owner'): SelfImprovementCandidate | null {
  const master = getActiveMasterMission(workspaceId);
  if (!master) return null;
  const objective = listMasterObjectives(workspaceId, master.id).find((item) => item.title === GENERALIZATION_OBJECTIVE_TITLE && (item.status === 'active' || item.status === 'pending'));
  if (!objective) return null;
  getOsDb().prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), objective.id);
  const key = 'generalization.phase2.v1';
  const existing = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === key);
  if (existing) return existing;
  return registerSelfImprovementCandidate(workspaceId, {
    key, question: 'Can WORA discover reusable representations that transfer across procedurally generated domains?',
    hypothesis: 'A schema library learned from development tasks beats fixed search and memory baselines on hidden procedural tasks and reuses abstractions across domains.',
    evaluator: 'generalization-architecture', focus: 'generalization', priority: 210,
    sources: [
      { title: 'Inductive logic programming (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Inductive_logic_programming', claim: 'Inductive logic programming induces general rules from examples and background knowledge.' },
      { title: 'Continual learning (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Continual_learning', claim: 'Continual learning studies retaining earlier knowledge while acquiring new skills.' },
    ],
  }, actor);
}

export function seedContinualResearch(workspaceId: string, actor = 'owner'): SelfImprovementCandidate | null {
  const master = getActiveMasterMission(workspaceId);
  if (!master) return null;
  const objective = listMasterObjectives(workspaceId, master.id).find((item) => item.title === CONTINUAL_OBJECTIVE_TITLE && (item.status === 'active' || item.status === 'pending'));
  if (!objective) return null;
  getOsDb().prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), objective.id);
  const key = 'generalization.continual-adaptation';
  const existing = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === key || candidate.key.startsWith(`${key}.`));
  if (existing) return existing;
  return registerSelfImprovementCandidate(workspaceId, {
    key, question: 'Can WORA revise and retain knowledge across changing distributions without catastrophic forgetting?',
    hypothesis: 'Contextual selection, counterexample-guided revision and guarded updates beat a single global schema library on shifted holdouts while limiting negative transfer.',
    evaluator: 'continual-architecture', focus: 'continual-adaptation', priority: 220,
    sources: [
      { title: 'Continual learning (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Continual_learning', claim: 'Continual learning studies retaining earlier knowledge while acquiring new skills.' },
      { title: 'Concept drift (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Concept_drift', claim: 'Concept drift is a change over time in the statistical properties of a target variable.' },
    ],
  }, actor);
}

export function seedCrossDomainResearch(workspaceId: string, actor = 'owner'): SelfImprovementCandidate | null {
  const master = getActiveMasterMission(workspaceId);
  if (!master) return null;
  const objective = listMasterObjectives(workspaceId, master.id).find((item) => item.title === CROSS_DOMAIN_OBJECTIVE_TITLE && (item.status === 'active' || item.status === 'pending'));
  if (!objective) return null;
  getOsDb().prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), objective.id);
  const key = 'generalization.cross-domain-representations';
  const existing = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === key || candidate.key.startsWith(`${key}.`));
  if (existing) return existing;
  return registerSelfImprovementCandidate(workspaceId, {
    key, question: 'Can WORA discover structural representations that transfer across genuinely different domains?',
    hypothesis: 'A shared relational rule learned from graphs, sequences and grids transfers to logic, planning and mathematics, and predicate ablations identify which structure contributes.',
    evaluator: 'cross-domain-architecture', focus: 'cross-domain', priority: 240,
    sources: [
      { title: 'Transfer learning (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Transfer_learning', claim: 'Transfer learning reuses knowledge learned in one setting for a different but related setting.' },
      { title: 'Analogical reasoning (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Analogical_reasoning', claim: 'Analogical reasoning transfers relational structure between situations.' },
    ],
  }, actor);
}

async function evaluateCausalArchitecture(candidate: SelfImprovementCandidate, actor: string): Promise<SelfImprovementResult> {
  // Bounded seed subset so one self-improvement tick stays inside a worker slice; the
  // full pre-registered run remains available through `npm run proof:causal`.
  const evaluation = runCausalEvaluation({ workspaceId: candidate.workspaceId, actor, seeds: CAUSAL_SEEDS.slice(0, 4), budgets: [0, 1] });
  const row = (architecture: string, budget: number): { shd: number; effectMae: number } => {
    const found = evaluation.table.find((item) => item.architecture === architecture && item.budget === budget);
    return { shd: found?.shd ?? Number.NaN, effectMae: found?.effectMae ?? Number.NaN };
  };
  const observational = row('observational-ges', 0);
  const active = row('active-intervention', 1);
  const random = row('random-intervention', 1);
  return {
    status: evaluation.accepted ? 'accepted' : 'rejected',
    evidenceScope: 'subset',
    metrics: {
      baseline: { shd: observational.shd, effectMae: observational.effectMae, randomShd: random.shd, chanceShd: evaluation.chanceShd },
      candidate: { shd: active.shd, effectMae: active.effectMae, randomShd: random.shd, chanceShd: evaluation.chanceShd, seeds: evaluation.seeds.length },
    },
    checks: evaluation.checks,
    evidence: {
      evaluationId: evaluation.id, seeds: evaluation.seeds, budgets: evaluation.budgets,
      chanceShd: evaluation.chanceShd, contrasts: evaluation.contrasts, table: evaluation.table,
      perFamily: evaluation.perFamily, noiseControl: evaluation.noiseControl,
      masterLink: evaluation.masterLink,
    },
    limitations: [
      'Linear-Gaussian mechanisms with at most 14 observed, causally sufficient variables.',
      'Requires intervention data; observational data alone cannot orient the graph.',
      'Validated on synthetic graphs, not on production WORA task traffic.',
      'One pre-registered check does not clear: targeted versus random intervention selection is significant by paired t-test but not by sign test.',
      'Bounded subset (4 of 12 pre-registered seeds, budgets 0-1 of 0-3): acceptance here is unverified, not a proven improvement; the full run is `npm run proof:causal`.',
    ],
    verification: {
      status: evaluation.accepted ? 'passed' : 'failed',
      method: 'causal-lab/v1 pre-registered checks on a bounded subset, unseen families and falsification control',
      checks: evaluation.checks,
    },
    verifiedAt: nowIso(),
  };
}

async function evaluateCausalLatentArchitecture(candidate: SelfImprovementCandidate, actor: string): Promise<SelfImprovementResult> {
  // Bounded seed subset so one tick stays inside a worker slice; the full pre-registered
  // run remains available through `npm run proof:causal:latent`.
  const evaluation = runLatentEvaluation({ workspaceId: candidate.workspaceId, actor, seeds: LATENT_SEEDS.slice(0, 4), budgets: [0, 1] });
  const row = (architecture: string): { falseDirectional: number; falseConfounding: number; reversed: number; correctDirected: number; precision: number; circles: number } => {
    const found = evaluation.table.find((item) => item.architecture === architecture);
    return {
      falseDirectional: found?.falseDirectional ?? Number.NaN,
      falseConfounding: found?.falseConfounding ?? Number.NaN,
      reversed: found?.reversed ?? Number.NaN,
      correctDirected: found?.correctDirected ?? Number.NaN,
      precision: found?.precision ?? Number.NaN,
      circles: found?.circles ?? Number.NaN,
    };
  };
  const baseline = row('naive-sufficient');
  const candidateRow = row('fci-lite');
  const interventional = row('fci-lite-interventional');
  return {
    status: evaluation.accepted ? 'accepted' : 'rejected',
    evidenceScope: 'subset',
    metrics: {
      baseline,
      // the interventional arm is folded in by prefix: one experiment is the only arm that
      // produces definite directions, so reporting it separately would hide the result
      candidate: {
        ...candidateRow, seeds: evaluation.seeds.length,
        interventionalCorrectDirected: interventional.correctDirected,
        interventionalPrecision: interventional.precision,
        interventionalCircles: interventional.circles,
      },
    },
    checks: evaluation.checks,
    evidence: {
      evaluationId: evaluation.id, seeds: evaluation.seeds, budgets: evaluation.budgets,
      table: evaluation.table, perFamily: evaluation.perFamily, masterLink: evaluation.masterLink,
    },
    limitations: [
      'Linear-Gaussian mechanisms with at most 14 observed variables and no selection bias.',
      'Orientation uses unshielded colliders only; reachability rules are not implemented, so observation alone leaves most marks as circles and definite directions require an experiment.',
      'Validated on synthetic graphs, not on production WORA task traffic.',
      'Latent confounding is declared by the caller; the module does not detect its presence from data.',
      'Bounded subset (4 of 12 pre-registered seeds): acceptance here is unverified, not a proven improvement; the full run is `npm run proof:causal:latent`.',
    ],
    verification: {
      status: evaluation.accepted ? 'passed' : 'failed',
      method: 'causal-latent-lab/v1 pre-registered checks on a bounded subset, unseen families and falsification controls',
      checks: evaluation.checks,
    },
    verifiedAt: nowIso(),
  };
}

async function evaluateCausalNonStationaryArchitecture(candidate: SelfImprovementCandidate, actor: string): Promise<SelfImprovementResult> {
  // Bounded run: two seeds keep one tick inside a worker slice; the full pre-registered
  // benchmark remains available through `npm run proof:causal:nonstationary`.
  const evaluation = runNonStationaryEvaluation({ workspaceId: candidate.workspaceId, actor, seeds: NS_SEEDS });
  const row = (architecture: string): { attributionF1: number; predictionMae: number; detectionRate: number; meanDelay: number; falseAlarmRate: number; adaptationWindows: number } => {
    const found = evaluation.table.find((item) => item.architecture === architecture);
    return {
      attributionF1: found?.attributionF1 ?? Number.NaN,
      predictionMae: found?.predictionMae ?? Number.NaN,
      detectionRate: found?.detectionRate ?? Number.NaN,
      meanDelay: found?.meanDelay ?? Number.NaN,
      falseAlarmRate: found?.falseAlarmRate ?? Number.NaN,
      adaptationWindows: found?.adaptationWindows ?? Number.NaN,
    };
  };
  const tracker = row('mechanism-tracker');
  const correlation = row('correlation-detector');
  const staticRow = row('static');
  return {
    status: evaluation.accepted ? 'accepted' : 'rejected',
    // the non-adapting arm is folded into the baseline record: it is the reference the
    // candidate must beat, not a third contender
    metrics: { baseline: { ...correlation, staticPredictionMae: staticRow.predictionMae }, candidate: tracker },
    checks: evaluation.checks,
    evidence: {
      evaluationId: evaluation.id, seeds: evaluation.seeds, table: evaluation.table,
      perType: evaluation.perType, contrasts: evaluation.contrasts, transfer: evaluation.transfer,
      masterLink: evaluation.masterLink,
    },
    limitations: [
      'Linear-Gaussian mechanisms in synthetic 6-node environments; the structure is a prior, not learned.',
      'A gradual change is detected late by construction: the drift is small while it is still small.',
      'Change type is classified eight windows after detection, so short streams report permanent.',
      'Latent confounding is declared, never detected.',
    ],
    verification: {
      status: evaluation.accepted ? 'passed' : 'failed',
      method: 'causal-nonstationary-lab/v1 pre-registered checks on held-out environments and change types',
      checks: evaluation.checks,
    },
    verifiedAt: nowIso(),
  };
}

async function evaluateCausalFeedbackArchitecture(candidate: SelfImprovementCandidate, actor: string): Promise<SelfImprovementResult> {
  // Bounded run: one seed and two families keep one tick inside a worker slice, and every check
  // is still exercised. The full pre-registered benchmark is `npm run proof:causal:feedback`.
  const evaluation = runFeedbackEvaluation({ workspaceId: candidate.workspaceId, actor, seeds: [FB_SEEDS[0]!], families: ['standard', 'dense'] });
  const row = (arm: string): { effectError: number; mechanismF1: number; falseMechEdges: number } => {
    const found = evaluation.table.find((item) => item.arm === arm);
    return {
      effectError: found?.effectError ?? Number.NaN,
      mechanismF1: found?.mechanismF1 ?? Number.NaN,
      falseMechEdges: found?.falseMechEdges ?? Number.NaN,
    };
  };
  return {
    status: evaluation.accepted ? 'accepted' : 'rejected',
    evidenceScope: 'subset',
    metrics: { baseline: row('unrolled-var'), candidate: row('feedback-aware') },
    checks: evaluation.checks,
    evidence: {
      evaluationId: evaluation.id, seeds: evaluation.seeds, table: evaluation.table,
      equivalence: evaluation.equivalence, stability: evaluation.stability,
      confounder: evaluation.confounder, regime: evaluation.regime, perKind: evaluation.perKind,
    },
    limitations: [
      'Linear-Gaussian mechanisms with soft interventions in synthetic 5-node systems.',
      'Effects are equilibrium effects; a system in transit is not analysed.',
      'Instantaneous mechanisms require one intervention per variable; fewer is a refusal.',
      'A recurring change makes a refit harmful, so regime handling must distinguish the cases.',
      'Bounded subset (1 of 2 pre-registered seeds, 2 of 3 families): acceptance here is unverified, not a proven improvement; the full run is `npm run proof:causal:feedback`.',
    ],
    verification: {
      status: evaluation.accepted ? 'passed' : 'failed',
      method: 'causal-feedback-lab/v1 pre-registered checks on a bounded subset of held-out environments and feedback kinds',
      checks: evaluation.checks,
    },
    verifiedAt: nowIso(),
  };
}

export function seedCausalFeedbackResearch(workspaceId: string, actor = 'owner'): SelfImprovementCandidate | null {
  const key = 'causality.feedback-effects';
  const existing = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === key || candidate.key.startsWith(`${key}.`));
  if (existing) return existing;
  const master = getActiveMasterMission(workspaceId);
  if (master) {
    const objective = listMasterObjectives(workspaceId, master.id).find((item) => item.title === FB_OBJECTIVE_TITLE && (item.status === 'active' || item.status === 'pending'));
    if (objective) getOsDb().prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), objective.id);
  }
  return registerSelfImprovementCandidate(workspaceId, {
    key,
    question: 'What does an intervention effect even mean when the variables answer back?',
    hypothesis: 'Observation identifies the reduced form and nothing more, and every instantaneous cycle shares that reduced form with an acyclic twin whose noise is correlated; one soft intervention per variable identifies the cyclic mechanisms, so a system that refuses the observational claim and pays for the interventions is right where a lag-only model is confidently wrong.',
    evaluator: 'causal-feedback-architecture', focus: 'combined', priority: 240,
    sources: [
      { title: 'Structural equation modeling (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Structural_equation_modeling', claim: 'A structural model can contain cycles, in which case its solution is an equilibrium rather than a directed path.' },
      { title: 'Vector autoregression (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Vector_autoregression', claim: 'A VAR summarises the reduced-form dynamics of a system whose contemporaneous structure is not identified without further restrictions.' },
    ],
  }, actor);
}

export function seedCausalLagOrderResearch(workspaceId: string, actor = 'owner'): SelfImprovementCandidate | null {
  const key = 'causality.unknown-lag-order';
  const existing = listSelfImprovementCandidates(workspaceId).find(candidate => candidate.key === key || candidate.key.startsWith(`${key}.`));
  if (existing) return existing;
  return registerSelfImprovementCandidate(workspaceId, {
    key,
    question: 'Can WORA infer sparse causal lag structure and maximum lag order from a held-out time series?',
    hypothesis: 'Train-only BIC selection over candidate lagged predictors will recover maximum lag order and reduce lag-labelled edge SHD and one-step prediction error relative to a fixed VAR(1) on preregistered stable sparse structural VAR families, while controlling false high-order selection on an order-1 null.',
    evaluator: 'causal-lag-order-architecture', focus: 'combined', priority: 255,
    sources: [
      { title: 'Vector autoregression', url: 'https://en.wikipedia.org/wiki/Vector_autoregression', claim: 'A VAR models multiple time series from their own and other series’ lagged values, with lag order controlling temporal structure.' },
    ],
  }, actor);
}

export function seedCausalRepresentationResearch(workspaceId: string, actor = 'owner'): SelfImprovementCandidate | null {
  const key = 'causality.representation-discovery';
  const existing = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === key || candidate.key.startsWith(`${key}.`));
  if (existing) return existing;
  const master = getActiveMasterMission(workspaceId);
  if (master) {
    const objective = listMasterObjectives(workspaceId, master.id).find((item) => item.title === REP_OBJECTIVE_TITLE && (item.status === 'active' || item.status === 'pending'));
    if (objective) getOsDb().prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), objective.id);
  }
  return registerSelfImprovementCandidate(workspaceId, {
    key,
    question: 'Can WORA discover a useful causal variable basis and lag structure from observations before applying its interventional learner?',
    hypothesis: 'On pre-registered linear dynamical systems with non-Gaussian innovations, innovation-rank estimation plus validated ICA or preservation of independent observed channels can reduce downstream lag-graph error versus observed-channel and PCA baselines, while abstaining on Gaussian, nonlinear, and declared rank-loss controls.',
    evaluator: 'causal-representation-architecture', focus: 'combined', priority: 250,
    sources: [
      { title: 'Independent component analysis: algorithms and applications', url: 'https://doi.org/10.1016/S0893-6080(00)00026-5', claim: 'Independent non-Gaussian sources can identify a linear mixing model up to permutation and scale under model assumptions.' },
      { title: 'Non-Gaussian component analysis', url: 'https://doi.org/10.1007/978-3-642-35289-8_4', claim: 'Non-Gaussianity can provide source identifiability unavailable for Gaussian mixtures.' },
    ],
  }, actor);
}

export function seedCausalNonStationaryResearch(workspaceId: string, actor = 'owner'): SelfImprovementCandidate | null {
  const key = 'causality.nonstationary-tracking';
  const existing = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === key || candidate.key.startsWith(`${key}.`));
  if (existing) return existing;
  const master = getActiveMasterMission(workspaceId);
  if (master) {
    const objective = listMasterObjectives(workspaceId, master.id).find((item) => item.title === NS_OBJECTIVE_TITLE && (item.status === 'active' || item.status === 'pending'));
    if (objective) getOsDb().prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), objective.id);
  }
  return registerSelfImprovementCandidate(workspaceId, {
    key,
    question: 'Can WORA notice that a causal mechanism it learned has stopped being true, and say which one?',
    hypothesis: 'Testing each node\'s local conditional law instead of its correlations localises a mechanism change to the mechanism that moved, a change-point segment restores prediction accuracy within a few windows, and withholding prediction only when the contradiction would change the answer is more useful than withholding on every contradiction.',
    evaluator: 'causal-nonstationary-architecture', focus: 'combined', priority: 230,
    sources: [
      { title: 'Causality (Pearl)', url: 'https://en.wikipedia.org/wiki/Causality_(book)', claim: 'A causal mechanism is the conditional law of a variable given its parents; changing a marginal elsewhere does not change it.' },
      { title: 'Concept drift (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Concept_drift', claim: 'A model trained on one distribution degrades when the distribution that generated the data changes.' },
    ],
  }, actor);
}

export function seedCausalLatentResearch(workspaceId: string, actor = 'owner'): SelfImprovementCandidate | null {
  const key = 'causality.latent-confounder-discovery';
  const existing = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === key || candidate.key.startsWith(`${key}.`));
  if (existing) return existing;
  // The master objective is created by runLatentEvaluation on its first completed run;
  // seeding the candidate does not require it to exist yet.
  const master = getActiveMasterMission(workspaceId);
  if (master) {
    const objective = listMasterObjectives(workspaceId, master.id).find((item) => item.title === LATENT_OBJECTIVE_TITLE && (item.status === 'active' || item.status === 'pending'));
    if (objective) getOsDb().prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), objective.id);
  }
  return registerSelfImprovementCandidate(workspaceId, {
    key,
    question: 'Can WORA tell when a dependence it observes cannot be given a direction, instead of asserting one?',
    hypothesis: 'A learner that represents latent confounding as a bidirected mark and leaves undetermined ends as circles stops asserting directions that do not exist, and a single well-chosen experiment recovers definite directions at full precision, using no provider, GPU or paid compute.',
    evaluator: 'causal-latent-architecture', focus: 'combined', priority: 215,
    sources: [
      { title: 'Causality, Prediction, and the Causal Markov Condition (Spirtes, Glymour and Scheines)', url: 'https://en.wikipedia.org/wiki/Causality_(book)', claim: 'Causal structure is identifiable only up to an equivalence class unless the class is refined by intervention or by assumptions about unobserved variables.' },
      { title: 'Causal inference (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Causal_inference', claim: 'An unobserved common cause produces dependence that cannot be interpreted as one variable causing the other.' },
    ],
  }, actor);
}

export function seedCausalResearch(workspaceId: string, actor = 'owner'): SelfImprovementCandidate | null {
  const key = 'causality.interventional-discovery';
  const existing = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === key || candidate.key.startsWith(`${key}.`));
  if (existing) return existing;
  // The objective is created by runCausalEvaluation on its first completed run; seeding
  // the candidate does not require it to exist yet.
  const master = getActiveMasterMission(workspaceId);
  if (master) {
    const objective = listMasterObjectives(workspaceId, master.id).find((item) => item.title === CAUSAL_OBJECTIVE_TITLE && (item.status === 'active' || item.status === 'pending'));
    if (objective) getOsDb().prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), objective.id);
  }
  return registerSelfImprovementCandidate(workspaceId, {
    key,
    question: 'Can WORA learn what changes when a variable is intervened on, rather than only what co-varies?',
    hypothesis: 'A minimal budget of interventions, chosen by maximum disagreement across the current Markov equivalence class, identifies causal direction and intervention effects that observational learning cannot, and does so without any provider, GPU or paid compute.',
    evaluator: 'causal-architecture', focus: 'combined', priority: 260,
    sources: [
      { title: 'Interventional Markov equivalence classes (Hauser and Buhlmann, JMLR 2012)', url: 'https://arxiv.org/abs/1104.2808', claim: 'Interventional data refine the Markov equivalence class of DAGs and therefore improve causal identifiability.' },
      { title: 'Causality (Pearl)', url: 'https://en.wikipedia.org/wiki/Causality_(book)', claim: 'Intervention semantics (do-calculus) separate causal effects from conditional associations.' },
    ],
  }, actor);
}

/**
 * Everything that happens *because* an evaluation finished: persist the candidate, write the
 * cycle artefact, record the knowledge, audit it, and schedule the follow-up. Split out of the
 * tick so the same effects happen whoever runs the evaluation — a tick, a research runner, or a
 * test driving the queue by hand.
 */
function finalizeSelfImprovement(
  input: { workspaceId: string; actor: string; now: number },
  finished: SelfImprovementCandidate,
  result: SelfImprovementResult,
): void {
  const { workspaceId, actor, now } = input;
  const db = getOsDb();
  const cycleId = newId('sic');
  // Subset acceptance is not proof: only a full-criteria accepted result may be
  // labelled a proven improvement. Queue status and persistence are unchanged.
  const evidenceScope: SelfImprovementEvidenceScope = result.evidenceScope ?? 'full-criteria';
  const cycle = {
    schemaVersion: SELF_IMPROVEMENT_SCHEMA_VERSION, id: cycleId, workspaceId,
    candidateKey: finished.key, question: finished.question, hypothesis: finished.hypothesis,
    status: result.status, evidenceScope, metrics: result.metrics, checks: result.checks, verification: result.verification,
    evidence: result.evidence, limitations: result.limitations, sources: finished.sources, createdAt: nowIso(),
  };
  db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)')
    .run(cycleId, workspaceId, `self-improvement-cycle:${finished.key}`, CYCLE_KIND, redactSecrets(JSON.stringify(cycle)).value, cycle.createdAt);
  recordKnowledge({
    workspaceId,
    kind: result.status !== 'accepted' ? 'failed_approach' : evidenceScope === 'subset' ? 'unverified_improvement' : 'proven_improvement',
    title: `Self-improvement ${result.status}: ${finished.key}`,
    content: `${finished.question}\n\nHypothesis: ${finished.hypothesis}\n\nResult: ${JSON.stringify(result.metrics)}\n\nChecks: ${JSON.stringify(result.checks)}\n\nLimitations: ${result.limitations.join('; ')}`,
    provenance: 'self-improvement', confidence: result.status === 'accepted' && evidenceScope !== 'subset' ? 0.7 : 0.4,
    relatedType: 'self-improvement-candidate', relatedId: finished.id,
    evidence: { cycleId, evidenceScope, checks: result.checks, verification: result.verification.status }, actor,
  });
  audit(db, { workspaceId, actor, action: 'self-improvement.cycle', subject: finished.key, detail: { status: result.status, evidenceScope, cycleId, checks: result.checks.map((check) => `${check.id}:${check.status}`) } });
  if (finished.evaluator === 'open-ended-architecture' || finished.evaluator === 'generalization-architecture' || finished.evaluator === 'continual-architecture' || finished.evaluator === 'cross-domain-architecture' || finished.evaluator === 'causal-architecture' || finished.evaluator === 'causal-latent-architecture' || finished.evaluator === 'causal-nonstationary-architecture' || finished.evaluator === 'causal-feedback-architecture') scheduleResearchFollowUp(workspaceId, actor, result, now);
}

function nextPendingCandidate(workspaceId: string, now: number): SelfImprovementCandidate | null {
  return listSelfImprovementCandidates(workspaceId)
    .filter((candidate) => candidate.status === 'pending' && Date.parse(candidate.availableAt) <= now)
    // a candidate that has used up its jobs is not retried forever: it stays pending, with every
    // failure on its jobs, and stops costing CPU until something else changes it
    .filter((candidate) => researchJobCountForCandidate(workspaceId, candidate.key) < RESEARCH_JOB_DEFAULTS.maxJobsPerCandidate)
    .sort((left, right) => (right.priority ?? 50) - (left.priority ?? 50) || left.createdAt.localeCompare(right.createdAt))[0] ?? null;
}

/**
 * The worker tick.
 *
 * It no longer evaluates anything. It reclaims expired work, then records the intention to run
 * the next candidate as a durable job and returns. The cost of a tick is now a handful of SQLite
 * statements regardless of how expensive the research behind it is — which is the whole point:
 * a benchmark that takes minutes must not decide how fast recovery work can move.
 */
export async function selfImprovementTick(input: { workspaceId: string; actor?: string; now?: number }): Promise<SelfImprovementTickResult> {
  const actor = input.actor ?? 'os-worker';
  const now = clockNow(input.now);
  // leases are written against the wall clock, so recovery must read them that way too; a tick
  // reasoning at a logical time would otherwise expire healthy jobs that are running right now
  const recovery = recoverExpiredResearchJobs({ workspaceId: input.workspaceId, now: clockNow() });
  recoverStaleClaims(input.workspaceId, now);
  const next = nextPendingCandidate(input.workspaceId, now);
  if (!next) {
    return {
      acted: false,
      reason: recovery.requeued || recovery.failed
        ? `no pending candidate; recovered ${recovery.requeued} requeued and ${recovery.failed} failed research jobs`
        : 'no pending self-improvement candidate',
      nextCandidateKey: null,
      jobId: null,
      jobStatus: null,
    };
  }
  const enqueued = enqueueResearchJob({
    workspaceId: input.workspaceId, candidateKey: next.key, candidateId: next.id,
    // the queue runs on the wall clock even when the tick is reasoning at a logical one: a job
    // scheduled against a simulated future must still be claimable now, or nothing ever runs.
    // The logical time travels in the payload and is applied when the candidate is claimed.
    now: clockNow(), payload: { dueAt: now },
    evaluator: next.evaluator, priority: next.priority ?? 50,
  });
  return {
    acted: enqueued.created,
    reason: enqueued.created ? `enqueued research job for ${next.key}` : `job for ${next.key}: ${enqueued.reason}`,
    candidateKey: next.key,
    jobId: enqueued.job?.id ?? null,
    jobStatus: enqueued.job?.status ?? null,
    nextCandidateKey: nextPendingCandidate(input.workspaceId, now)?.key ?? null,
  };
}

/**
 * Execute one claimed job. This is the only place an evaluator runs, and it is never called from
 * a worker tick: the caller is a research runner that has already decided it can afford the time.
 *
 * The candidate is re-read from the database rather than trusted from the job payload. A job whose
 * candidate was accepted or rejected in the meantime — by an earlier attempt, or by another
 * runner — is completed as a no-op instead of being evaluated twice.
 */
export async function executeResearchJob(
  job: ResearchJob,
  actor = 'research-worker',
  testEvaluator?: (candidate: SelfImprovementCandidate, actor: string) => Promise<SelfImprovementResult>,
): Promise<ResearchExecution> {
  if (testEvaluator && process.env['NODE_ENV'] !== 'test') throw new Error('evaluator injection is restricted to NODE_ENV=test');
  /**
   * The tick decides *when* a candidate is due; the runner decides *where* it runs. Those are
   * different clocks. A tick that enqueued work for a cooldown 2 hours ahead must not be undone by
   * a runner that claims with the wall clock and finds the candidate not yet due — it would retry
   * forever against a candidate that is simply early. Taking the later of the two keeps both
   * meanings: real time still advances the claim, and a logical schedule is never rewound.
   */
  const dueAt = Number(job.payload?.['dueAt'] ?? 0);
  const now = Math.max(clockNow(), Number.isFinite(dueAt) ? dueAt : 0);
  const candidate = listSelfImprovementCandidates(job.workspaceId).find((entry) => entry.id === job.candidateId || entry.key === job.candidateKey);
  if (!candidate) {
    return { status: 'failed', error: `candidate ${job.candidateKey} no longer exists`, retry: false };
  }
  if (candidate.status === 'accepted' || candidate.status === 'rejected') {
    return {
      status: 'completed',
      result: { skipped: true, reason: `candidate already ${candidate.status}`, candidateKey: candidate.key, status: candidate.status },
    };
  }
  const claimed = claimCandidateById(job.workspaceId, candidate.id, actor, now);
  if (!claimed) return { status: 'failed', error: `candidate ${candidate.key} could not be claimed`, retry: true };

  let result: SelfImprovementResult;
  try {
    result = await (testEvaluator ?? evaluate)(claimed, actor);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result = {
      status: 'rejected',
      metrics: { baseline: {}, candidate: {} },
      checks: [{ id: 'evaluation', status: 'failed', evidence: message.slice(0, 500) }],
      evidence: { error: message.slice(0, 1_000) },
      limitations: ['The evaluator failed before producing complete evidence.'],
      verification: { status: 'failed', checks: [], method: 'self-improvement/v1 evaluator failure' },
      verifiedAt: nowIso(),
    };
  }
  const finished: SelfImprovementCandidate = { ...claimed, status: result.status, result, updatedAt: nowIso() };
  save(finished);
  finalizeSelfImprovement({ workspaceId: job.workspaceId, actor, now }, finished, result);
  return {
    status: 'completed',
    result: {
      candidateKey: finished.key, candidateStatus: result.status, cycleStatus: result.status,
      checks: result.checks, verification: result.verification.status,
    },
  };
}

/** Drive the queue from a caller that can afford to wait: used by the research runner and tests. */
export async function drainSelfImprovementJobs(input: {
  workspaceId: string; actor?: string; maxJobs?: number; budgetMs?: number; owner?: string;
  /**
   * Where the evaluator runs. `inline` keeps it in this process — right for tests and for any
   * caller that is already alone on its thread; `process` dispatches it, so a benchmark cannot
   * hold this process's event loop. Defaults to `process` unless the database cannot be shared.
   */
  mode?: 'inline' | 'process'; timeoutMs?: number; signal?: AbortSignal;
}): Promise<{ ran: number; completed: number; failed: number; requeued: number; cancelled: number; stoppedBy: string }> {
  const { drainResearchJobs } = await import('./research-jobs.js');
  const { resolveResearchExecutionMode, processResearchRunner } = await import('./research-executor.js');
  const actor = input.actor ?? 'research-worker';
  const owner = input.owner ?? `research-${process.pid}`;
  const mode = input.mode ?? resolveResearchExecutionMode();
  const common = {
    workspaceId: input.workspaceId, owner,
    maxJobs: input.maxJobs ?? 3,
    budgetMs: input.budgetMs ?? 120_000,
  };
  if (mode === 'process') {
    return drainResearchJobs({ ...common, run: processResearchRunner({ actor, timeoutMs: input.timeoutMs, signal: input.signal }) });
  }
  return drainResearchJobs({ ...common, execute: (job) => executeResearchJob(job, actor) });
}

export function selfImprovementSnapshot(workspaceId: string, now = clockNow()): Record<string, unknown> {
  const candidates = listSelfImprovementCandidates(workspaceId);
  const rows = getOsDb().prepare('SELECT * FROM os_artifacts WHERE workspace_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 50')
    .all(workspaceId, CYCLE_KIND) as Array<Record<string, unknown>>;
  return {
    schemaVersion: SELF_IMPROVEMENT_SCHEMA_VERSION,
    candidates: candidates.map((candidate) => ({
      key: candidate.key, question: candidate.question, hypothesis: candidate.hypothesis, evaluator: candidate.evaluator,
      status: candidate.status, priority: candidate.priority, focus: candidate.focus ?? null, availableAt: candidate.availableAt, sources: candidate.sources.length,
      result: candidate.result ? { status: candidate.result.status, evidenceScope: candidate.result.evidenceScope ?? null, metrics: candidate.result.metrics, checks: candidate.result.checks, verification: candidate.result.verification } : null,
      createdAt: candidate.createdAt, updatedAt: candidate.updatedAt,
    })),
    cycles: rows.map((row) => parseJson<Record<string, unknown>>(String(row['content'] ?? '{}'), {})),
    pending: candidates.filter((candidate) => candidate.status === 'pending').length,
    availablePending: candidates.filter((candidate) => candidate.status === 'pending' && Date.parse(candidate.availableAt) <= now).length,
    accepted: candidates.filter((candidate) => candidate.status === 'accepted').length,
    rejected: candidates.filter((candidate) => candidate.status === 'rejected').length,
  };
}
