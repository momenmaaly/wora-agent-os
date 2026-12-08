/**
 * WORA Personal — durable, multi-source research dossiers.
 *
 * Runs the existing orchestrator with one real web read per explicit source,
 * then stores an append-only dossier with citations, credibility signals,
 * contradiction candidates and limitations. It never invents sources.
 */
import { createHash } from 'node:crypto';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { redactSecrets } from './secrets.js';
import { createMission, executeMission, getMissionDetail, type PlanTask } from './orchestrator.js';
import { discoverSources, type SourceDiscovery } from './search-provider.js';
import { recordDossierKnowledge } from './knowledge.js';
import { analyzeResearch, type ResearchAnalysis } from './research-analysis.js';
import {
  findingFromToolOutput, planResearch, synthesizeResearch,
  type ResearchFinding, type ResearchPlan, type ResearchSynthesis,
} from './research.js';

export const RESEARCH_DOSSIER_SCHEMA_VERSION = '1.0';
const MAX_OBJECTIVE = 4000;
const MAX_SOURCES = 5;

export type DossierStatus = 'completed' | 'partial' | 'failed';
export type CredibilityTier = 'high' | 'medium' | 'low' | 'untrusted';

export interface SourceCredibility { score: number; tier: CredibilityTier; reasons: string[] }
export interface DossierSource {
  id: string; citation: string; url: string; title: string; host: string;
  status: number | null; retrievedAt: string | null; digest: string | null;
  authors: string[]; publishedAt: string | null; sourceType: string | null;
  organization: string | null; doi: string | null; excerpt: string | null;
  credibility: SourceCredibility; error: string | null;
}
export interface DossierClaim {
  id: string; questionId: string | null; statement: string; citation: string;
  sourceUrl: string; stance: ResearchFinding['stance']; confidence: number; digest: string;
}
export interface DossierContradiction {
  id: string; questionId: string; citationIds: string[]; note: string;
  kind: 'stance' | 'numeric'; severity: 'review-required';
}
export interface ResearchDossier {
  schemaVersion: typeof RESEARCH_DOSSIER_SCHEMA_VERSION; id: string; workspaceId: string;
  version: number; objective: string; status: DossierStatus; missionId: string;
  missionStatus: string; createdAt: string; plan: ResearchPlan;
  questions: ResearchPlan['questions']; sources: DossierSource[]; claims: DossierClaim[];
  contradictions: DossierContradiction[]; answeredQuestionIds: string[];
  unansweredQuestionIds: string[]; limitations: string[]; reportMarkdown: string;
  analysis: ResearchAnalysis | null;
  sourceDiscovery?: SourceDiscovery | null;
  provenance: { missionId: string; taskIds: string[]; sourceUrls: string[]; generatedAt: string };
}
export interface DossierSummary {
  id: string; objective: string; status: DossierStatus; version: number;
  sourceCount: number; claimCount: number; contradictionCount: number;
  createdAt: string; missionId: string;
}

const digest = (value: string): string => createHash('sha256').update(value).digest('hex');

function clean(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`);
  const result = value.trim();
  if (result.length > MAX_OBJECTIVE) throw new Error(`${label} exceeds ${MAX_OBJECTIVE} characters`);
  return result;
}

function normalizeUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error(`Invalid research source URL: ${raw}`); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Research sources must use http or https');
  if (url.username || url.password) throw new Error('Research source URLs must not contain credentials');
  for (const key of [...url.searchParams.keys()]) {
    if (/token|key|secret|password|signature|sig/iu.test(key)) throw new Error('Research source URLs must not contain secret-like query parameters');
  }
  url.hash = '';
  if (url.hostname.endsWith('arxiv.org')) { url.protocol = 'https:'; url.pathname = url.pathname.replace(/v\d+$/u, ''); }
  return url.toString();
}

function normalizeSources(objective: string, urls: string[] | undefined): string[] {
  const raw = urls?.length ? urls : (objective.match(/https?:\/\/[^\s"'<>]+/gu) ?? []);
  const normalized = [...new Set(raw.map(normalizeUrl))];
  if (!normalized.length) throw new Error('A research dossier requires at least one explicit http(s) source URL; WORA does not invent sources.');
  if (normalized.length > MAX_SOURCES) throw new Error(`A research dossier is limited to ${MAX_SOURCES} sources`);
  return normalized;
}

export function sourceCredibility(url: string, status: number | null): SourceCredibility {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* invalid URL remains untrusted */ }
  const reasons: string[] = [];
  let score = 40;
  if (host.endsWith('.gov') || host.endsWith('.edu') || host.endsWith('.int')) {
    score = 85; reasons.push('Government, education or intergovernmental domain.');
  } else if (/(^|\.)(rfc-editor\.org|httpwg\.org|w3\.org|ietf\.org|iso\.org|developer\.mozilla\.org|docs\.python\.org|nodejs\.org)$/u.test(host)) {
    score = 80; reasons.push('Recognized standards or primary technical documentation host.');
  } else if (/(^|\.)wikipedia\.org$/u.test(host)) {
    score = 55; reasons.push('Encyclopedic secondary source; useful for orientation, not authoritative proof.');
  } else if (host.includes('blog') || host.includes('medium.')) {
    score = 30; reasons.push('Personal or hosted blog; authorship and review are not established.');
  } else {
    reasons.push('No authority signal recognized; treat as unverified secondary material.');
  }
  if (url.startsWith('https://')) { score += 5; reasons.push('Transport is HTTPS.'); } else reasons.push('Transport is plain HTTP.');
  if (status !== null && status >= 400) { score = Math.min(score, 20); reasons.push(`Retrieval returned HTTP ${status}.`); }
  const tier: CredibilityTier = score >= 75 ? 'high' : score >= 50 ? 'medium' : score >= 25 ? 'low' : 'untrusted';
  return { score: Math.max(0, Math.min(100, score)), tier, reasons };
}

function sourceTask(url: string, index: number, objective: string): PlanTask {
  return {
    title: `Fetch and read source ${index + 1}`,
    objective: `Fetch the explicit source ${url} and capture evidence relevant to: ${objective}`,
    specialization: 'research', tool: 'web.fetch_read', toolInput: { url }, dependsOn: [],
    acceptance: ['The source is fetched or the failure is recorded honestly', 'Readable text, title, URL and status are recorded'],
    detail: 'Fetches only a source explicitly supplied to the dossier request.',
  };
}

function taskOutput(detail: NonNullable<ReturnType<typeof getMissionDetail>>, taskId: string): Record<string, unknown> | null {
  const task = detail.tasks.find((entry) => entry.id === taskId);
  if (!task) return null;
  const entries: Record<string, unknown>[] = [];
  for (const run of task.runs) {
    const evidence = run.evidence as unknown;
    if (!Array.isArray(evidence)) continue;
    for (const entry of evidence) {
      if (entry && typeof entry === 'object') entries.push(entry as Record<string, unknown>);
    }
  }
  const outputs = entries.map((entry) => entry['output'])
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object');
  return outputs.at(-1) ?? null;
}

export function firstSentenceBaseline(value: string): string {
  const text = value.replace(/\s+/gu, ' ').trim();
  const match = /^(.{20,600}?[.!?])(?:\s|$)/u.exec(text);
  return (match?.[1] ?? text.slice(0, 600)).trim();
}

const CLAIM_BOILERPLATE = /(?:all rights reserved|cookie|subscribe|newsletter|copyright|licen[cs]e|download|sign in|privacy policy|terms of use|keywords?\s*:|doi\s*:|author information)/iu;
const CLAIM_CUE = /\b(?:we|this (?:study|paper|work)|results?|findings?)\b[^.]{0,80}\b(?:find|show|demonstrate|observe|report|conclude|propose|suggest|reveal|outperform|improve|increase|decrease|reduce|indicate)\b|\b(?:significant|accuracy|evidence|benchmark|reproducib|state-of-the-art|baseline)\b/iu;
const CLAIM_NUMBER = /(?:\b\d+(?:\.\d+)?\s*(?:%|percent|ms|s|seconds?|minutes?|hours?|days?)\b|\bn\s*=\s*\d+)/iu;

function sentenceTokens(value: string): Set<string> {
  return new Set((value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((token) => !['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'our', 'their', 'has', 'have'].includes(token)));
}

export function claimSentenceQuality(sentence: string): { informative: boolean; boilerplate: boolean; score: number } {
  const boilerplate = CLAIM_BOILERPLATE.test(sentence);
  const cue = CLAIM_CUE.test(sentence);
  const number = CLAIM_NUMBER.test(sentence);
  return { informative: !boilerplate && (cue || number), boilerplate, score: (cue ? 2 : 0) + (number ? 1 : 0) - (boilerplate ? 2 : 0) };
}

/**
 * Select a claim-like sentence instead of blindly taking the first sentence.
 * The cues are derived from claim/evidence sentence classification work: result
 * and conclusion sentences are more useful than page chrome or related-work
 * openings, while question-term overlap keeps the sentence on-topic.
 */
export function selectClaimSentence(value: string, question = ''): string {
  const text = value.replace(/\s+/gu, ' ').trim();
  const sentences = (text.match(/[^.!?]+[.!?]+/gu) ?? [text])
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 40 && sentence.length <= 600);
  if (!sentences.length) return firstSentenceBaseline(text);
  const questionTerms = sentenceTokens(question);
  let best = sentences[0]!;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const [index, sentence] of sentences.entries()) {
    if (CLAIM_BOILERPLATE.test(sentence)) continue;
    let score = 0;
    if (CLAIM_CUE.test(sentence)) score += 3;
    if (CLAIM_NUMBER.test(sentence)) score += 2;
    const overlap = [...sentenceTokens(sentence)].filter((token) => questionTerms.has(token)).length;
    score += Math.min(overlap, 4) * 0.75;
    if (index >= 1 && index <= 6) score += 0.5;
    if (sentence.length >= 80 && sentence.length <= 350) score += 0.5;
    if (score > bestScore) { best = sentence; bestScore = score; }
  }
  return (bestScore > Number.NEGATIVE_INFINITY ? best : firstSentenceBaseline(text)).trim();
}

const quote = (value: string): string => value.replace(/\s+/gu, ' ').replace(/[<>]/gu, ' ').trim().slice(0, 500);

function numericContradictions(findings: ResearchFinding[]): DossierContradiction[] {
  const byQuestion = new Map<string, Array<{ finding: ResearchFinding; values: string[] }>>();
  for (const finding of findings) {
    if (finding.status !== null && finding.status >= 400) continue;
    const values = [...finding.excerpt.matchAll(/\b(\d[\d,.]*(?:\.\d+)?)\s*(%|percent|ms|s|seconds?|minutes?|hours?|days?|USD|EUR)\b/giu)]
      .map((match) => `${match[1]} ${match[2]}`.toLowerCase());
    if (!values.length) continue;
    for (const questionId of finding.questionIds) {
      const list = byQuestion.get(questionId) ?? [];
      list.push({ finding, values });
      byQuestion.set(questionId, list);
    }
  }
  const results: DossierContradiction[] = [];
  for (const [questionId, list] of byQuestion) {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const left = list[i]!; const right = list[j]!;
        const leftSet = new Set(left.values); const rightSet = new Set(right.values);
        if (![...leftSet].some((value) => !rightSet.has(value)) || ![...rightSet].some((value) => !leftSet.has(value))) continue;
        results.push({
          id: `contrast:${questionId}:${left.finding.id}:${right.finding.id}`, questionId,
          citationIds: [left.finding.id, right.finding.id],
          note: 'Sources report different numeric values for the same question; this is a candidate contradiction requiring review, not a resolved fact.',
          kind: 'numeric', severity: 'review-required',
        });
      }
    }
  }
  return results;
}

function buildReport(dossier: Omit<ResearchDossier, 'reportMarkdown'>): string {
  const citationIds = new Map(dossier.sources.map((source) => [source.citation, source]));
  const lines = [
    `# Research dossier: ${dossier.objective}`, '',
    `- Dossier: ${dossier.id} (v${dossier.version})`,
    `- Status: ${dossier.status}`,
    `- Mission: ${dossier.missionId} (${dossier.missionStatus})`,
    `- Generated: ${dossier.createdAt}`,
    `- Sources: ${dossier.sources.length}`, '', '## Research questions',
  ];
  for (const question of dossier.questions) {
    lines.push('', `### ${question.id}: ${question.question}`);
    const claims = dossier.claims.filter((claim) => claim.questionId === question.id);
    if (!claims.length) lines.push('- No supported claim was recorded for this question.');
    for (const claim of claims) {
      lines.push(`- > ${quote(claim.statement)} ${claim.citation} (${claim.stance}; confidence ${claim.confidence.toFixed(2)})`);
    }
  }
  lines.push('', '## Contradictions and review items');
  if (!dossier.contradictions.length) lines.push('- No contradiction candidate was detected by the deterministic checks.');
  for (const contradiction of dossier.contradictions) {
    const labels = contradiction.citationIds.map((id) => citationIds.get(id)?.citation ?? id).join(' vs ');
    lines.push(`- ${contradiction.questionId}: ${labels} — ${contradiction.note}`);
  }
  lines.push('', '## Analysis');
  if (!dossier.analysis) {
    lines.push('- No analysis was requested for this dossier.');
  } else if (dossier.analysis.source === 'model') {
    lines.push(`- Source: model-backed analysis (${dossier.analysis.provider}/${dossier.analysis.model}); ${dossier.analysis.latencyMs} ms; prompt ${dossier.analysis.promptHash ?? 'none'}.`);
    lines.push(`- Methodology: ${quote(dossier.analysis.methodology)}`);
    for (const finding of dossier.analysis.findings) {
      lines.push(`- [${finding.kind}; confidence ${finding.confidence.toFixed(2)}; ${finding.citations.join(', ')}] ${quote(finding.statement)} Uncertainty: ${quote(finding.uncertainty)}`);
    }
    if (dossier.analysis.conflictingEvidence.length) {
      lines.push('', '### Conflicting evidence');
      for (const item of dossier.analysis.conflictingEvidence) lines.push(`- ${item.citations.join(' vs ')}: ${quote(item.statement)} Review: ${quote(item.review)}`);
    }
    if (dossier.analysis.knowledgeGaps.length) {
      lines.push('', '### Knowledge gaps');
      for (const gap of dossier.analysis.knowledgeGaps) lines.push(`- ${quote(gap)}`);
    }
    if (dossier.analysis.nextExperiments.length) {
      lines.push('', '### Recommended next experiments');
      for (const experiment of dossier.analysis.nextExperiments) lines.push(`- ${quote(experiment.question)} Method: ${quote(experiment.method)} Success metric: ${quote(experiment.successMetric)}`);
    }
    if (dossier.analysis.recommendations.length) {
      lines.push('', '### Recommendations');
      for (const recommendation of dossier.analysis.recommendations) lines.push(`- ${quote(recommendation)}`);
    }
  } else {
    lines.push(`- Source: deterministic evidence extraction only (${dossier.analysis.fallbackReason ?? 'model unavailable'}). No model reasoning was used.`);
    for (const finding of dossier.analysis.findings) lines.push(`- [fact; confidence ${finding.confidence.toFixed(2)}; ${finding.citations.join(', ')}] ${quote(finding.statement)}`);
    if (dossier.analysis.knowledgeGaps.length) lines.push(`- Open questions: ${dossier.analysis.knowledgeGaps.map(quote).join('; ')}`);
  }
  lines.push('', '## Limitations');
  for (const limitation of dossier.limitations) lines.push(`- ${limitation}`);
  if (dossier.sourceDiscovery) {
    lines.push('', '## Automatic source discovery');
    lines.push(`- Objective was not supplied with URLs; WORA queried ${dossier.sourceDiscovery.providers.filter((provider) => provider.configured).length} authorized public provider(s).`);
    lines.push(`- Queries: ${dossier.sourceDiscovery.queries.map((query) => `"${quote(query)}"`).join(', ')}`);
    for (const attempt of dossier.sourceDiscovery.attempts) {
      lines.push(`- ${attempt.providerId} · "${quote(attempt.query)}" → ${attempt.status} (${attempt.resultCount} results)${attempt.error ? `: ${attempt.error}` : ''}`);
    }
    for (const limitation of dossier.sourceDiscovery.limitations) lines.push(`- ${limitation}`);
  }
  lines.push('', '## Sources');
  for (const source of dossier.sources) {
    const metadata = [source.sourceType, source.authors.length ? source.authors.join(', ') : null, source.organization, source.publishedAt ? `published ${source.publishedAt}` : null].filter(Boolean).join('; ');
    lines.push(`- [${source.citation}] [${source.title || source.url}](${source.url}) — HTTP ${source.status ?? 'unknown'}, retrieved ${source.retrievedAt ?? 'not retrieved'}, credibility ${source.credibility.tier} (${source.credibility.score}/100).${metadata ? ` Metadata: ${metadata}.` : ''} Digest: ${source.digest ?? 'none'}.${source.error ? ` Error: ${source.error}` : ''}`);
  }
  lines.push('', '_Every claim above is tied to a source label. Absence of evidence is not evidence of absence; unresolved contradictions remain marked._');
  return lines.join('\n');
}

function buildDossier(input: {
  workspaceId: string; objective: string; missionId: string;
  detail: NonNullable<ReturnType<typeof getMissionDetail>>; plan: ResearchPlan;
  sourceDiscovery?: SourceDiscovery | null;
}): ResearchDossier {
  const { detail, plan } = input;
  const missionPlan = plan;
  const findings = detail.tasks
    .filter((task) => task.tool === 'web.fetch_read')
    .map((task) => {
      const output = taskOutput(detail, task.id);
      return output ? findingFromToolOutput({ taskId: task.id, runId: String(task.runs.at(-1)?.id ?? 'run'), tool: 'web.fetch_read', output, plan: missionPlan }) : null;
    })
    .filter((finding): finding is ResearchFinding => Boolean(finding));
  const synthesis: ResearchSynthesis = synthesizeResearch({ plan: missionPlan, findings });

  const sources: DossierSource[] = missionPlan.sources.map((source, index) => {
    const task = detail.tasks.find((entry) => entry.tool === 'web.fetch_read'
      && String((entry.toolInput as Record<string, unknown> | undefined)?.['url'] ?? '') === source.locator);
    const output = task ? taskOutput(detail, task.id) : null;
    const finding = findings.find((entry) => entry.url === source.locator || entry.url === String(output?.['url'] ?? ''));
    const status = Number(finding?.status ?? output?.['status'] ?? NaN);
    const discovered = input.sourceDiscovery?.selected.find((entry) => entry.url === source.locator)
      ?? input.sourceDiscovery?.results.find((entry) => entry.url === source.locator);
    const host = (() => { try { return new URL(source.locator).hostname; } catch { return source.locator; } })();
    const inferredType = /(?:^|\.)wikipedia\.org$/u.test(host) ? 'encyclopedia'
      : /arxiv\.org$/u.test(host) ? 'preprint'
      : /github\.com$/u.test(host) ? 'repository'
      : /patents\.google\.com$/u.test(host) ? 'patent'
      : /doi\.org$|springer|nature|science|acm\.org|ieee\.org$/u.test(host) ? 'scholarly'
      : /stackoverflow|stackexchange|news\.ycombinator/u.test(host) ? 'community'
      : null;
    return {
      id: source.id, citation: `S${index + 1}`,
      url: String(output?.['url'] ?? source.locator),
      title: String(finding?.title ?? output?.['title'] ?? discovered?.title ?? source.title),
      host,
      status: Number.isFinite(status) ? status : null,
      retrievedAt: finding?.retrievedAt ?? (task?.runs.at(-1)?.finishedAt != null ? String(task.runs.at(-1)!.finishedAt) : null),
      digest: finding?.digest ?? null,
      authors: discovered?.authors ?? [],
      publishedAt: discovered?.publishedAt ?? null,
      sourceType: discovered?.sourceType ?? inferredType,
      organization: discovered?.organization ?? null,
      doi: discovered?.doi ?? null,
      excerpt: finding?.excerpt?.slice(0, 2_000) ?? null,
      credibility: sourceCredibility(source.locator, Number.isFinite(status) ? status : null),
      error: task?.status === 'completed' ? null : (task?.runs.at(-1)?.issues?.[0] ?? (task ? `Task ${task.status}` : 'No retrieval task was recorded')),
    };
  });

  // Tie a finding to its source by the task that fetched it. URL matching
  // alone fails after a redirect, which used to produce an invalid [S?] claim.
  const taskCitation = new Map<string, string>();
  for (const [index, source] of missionPlan.sources.entries()) {
    const task = detail.tasks.find((entry) => entry.tool === 'web.fetch_read'
      && String((entry.toolInput as Record<string, unknown> | undefined)?.['url'] ?? '') === source.locator);
    if (task) taskCitation.set(task.id, `S${index + 1}`);
  }
  const findingCitation = new Map(findings.map((finding) => {
    const taskId = finding.id.split(':')[1] ?? '';
    return [finding.id, taskCitation.get(taskId)
      ?? sources.find((source) => source.url === finding.url || source.id === finding.sourceId)?.citation
      ?? ''];
  }));
  const eligibleFindings = findings
    .filter((finding) => (finding.status === null || finding.status < 400) && finding.excerpt.trim().length >= 40);
  const unmappedFindings = eligibleFindings.filter((finding) => !findingCitation.get(finding.id)).length;
  const claims: DossierClaim[] = eligibleFindings.flatMap((finding) => {
    const citation = findingCitation.get(finding.id);
    if (!citation) return [];
    const questionId = finding.questionIds[0] ?? null;
    const questionText = plan.questions.find((question) => question.id === questionId)?.question ?? '';
    return [{
      id: `claim:${finding.id}`, questionId,
      statement: selectClaimSentence(finding.excerpt, questionText), citation: `[${citation}]`,
      sourceUrl: finding.url ?? '', stance: finding.stance,
      confidence: finding.strength === 'strong' ? 0.75 : finding.strength === 'moderate' ? 0.55 : 0.35,
      digest: finding.digest,
    }];
  });

  const numeric = numericContradictions(findings).map((item) => ({
    ...item, citationIds: item.citationIds.map((id) => findingCitation.get(id) ?? id),
  }));
  const contradictions: DossierContradiction[] = [
    ...synthesis.conflicts.map((conflict) => ({
      id: `conflict:${conflict.questionId}:${conflict.findingIds.join(':')}`, questionId: conflict.questionId,
      citationIds: conflict.findingIds.map((id) => findingCitation.get(id) ?? id),
      note: conflict.note, kind: 'stance' as const, severity: 'review-required' as const,
    })),
    ...numeric,
  ];
  const limitations = [...new Set([
    ...synthesis.limitations.filter((item) => !sources.some((source) => source.status !== null && source.status < 400)
      || !/planning only|no external source was fetched/iu.test(item)),
    'Credibility is a deterministic host and transport heuristic, not an endorsement of correctness.',
    'Numeric contradictions are candidate comparisons over extracted values and require human or authoritative review.',
    ...(unmappedFindings ? [`${unmappedFindings} finding(s) could not be tied to a recorded source and were excluded from claims.`] : []),
  ])];
  const status: DossierStatus = !sources.some((source) => source.status !== null && source.status < 400)
    ? 'failed' : (synthesis.unansweredQuestionIds.length || contradictions.length ? 'partial' : 'completed');
  const createdAt = nowIso();
  const base: Omit<ResearchDossier, 'reportMarkdown'> = {
    schemaVersion: RESEARCH_DOSSIER_SCHEMA_VERSION, id: newId('rdos'), workspaceId: input.workspaceId,
    version: 1, objective: input.objective, status, missionId: input.missionId,
    missionStatus: detail.status, createdAt, plan: missionPlan, questions: missionPlan.questions,
    sources, claims, contradictions, answeredQuestionIds: synthesis.answeredQuestionIds,
    unansweredQuestionIds: synthesis.unansweredQuestionIds, limitations, analysis: null,
    sourceDiscovery: input.sourceDiscovery ?? null,
    provenance: { missionId: input.missionId, taskIds: detail.tasks.map((task) => task.id), sourceUrls: missionPlan.sources.map((source) => source.locator), generatedAt: createdAt },
  };
  return { ...base, reportMarkdown: buildReport(base) };
}

export async function createResearchDossier(input: {
  workspaceId: string; objective: string; urls?: string[]; actor?: string;
  /** When no URL is supplied, discover public sources through configured providers. */
  autoDiscover?: boolean;
  requestedBy?: string;
  /** The chain this mission joins: the discovery it answers, or the chain that discovery inherits. */
  chainId?: string | null;
  /** Defaults to true; the analyst falls back honestly when no model is configured. */
  analyzeWithModel?: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<ResearchDossier> {
  const workspaceId = clean(input.workspaceId, 'workspaceId');
  const objective = clean(input.objective, 'objective');
  const supplied = input.urls?.length ? input.urls : (objective.match(/https?:\/\/[^\s"'<>]+/gu) ?? []);
  let discovery: SourceDiscovery | null = null;
  let urls: string[];
  if (supplied.length) {
    urls = normalizeSources(objective, supplied);
  } else if (input.autoDiscover ?? false) {
    discovery = await discoverSources({ objective, maxSources: MAX_SOURCES });
    urls = [...new Set(discovery.selected.map((source) => normalizeUrl(source.url)))].slice(0, MAX_SOURCES);
    if (!urls.length) {
      throw new Error('No public source could be discovered; try a more specific objective or supply an explicit URL.');
    }
  } else {
    urls = normalizeSources(objective, supplied);
  }
  const actor = input.actor ?? 'research';
  const plan = planResearch({ objective, urls, maxSources: MAX_SOURCES });
  const tasks = urls.map((url, index) => sourceTask(url, index, objective));
  const missionId = createMission({
    workspaceId, actor, objective, plan: tasks, requestedBy: input.requestedBy,
    chainId: input.chainId ?? null,
    planProvenance: {
      source: 'deterministic', provider: null, model: null, latencyMs: 0,
      fallbackReason: discovery ? 'research_dossier_public_source_discovery' : 'research_dossier_explicit_sources', validationErrors: [], promptHash: null, modelPlanAccepted: false,
    },
  });
  await executeMission(missionId, actor, { concurrency: Math.min(3, tasks.length) });
  const detail = getMissionDetail(workspaceId, missionId, actor);
  if (!detail) throw new Error(`Research mission ${missionId} disappeared`);
  const dossier = buildDossier({ workspaceId, objective, missionId, detail, plan, sourceDiscovery: discovery });
  const analysis = await analyzeResearch({
    workspaceId,
    objective,
    questions: dossier.questions.map((question) => ({ id: question.id, question: question.question })),
    sources: dossier.sources.filter((source) => Boolean(source.excerpt)).map((source) => ({
      citation: source.citation, title: source.title, url: source.url, sourceType: source.sourceType,
      authors: source.authors, publishedAt: source.publishedAt, credibility: source.credibility.tier,
      excerpt: source.excerpt ?? '',
    })),
    claims: dossier.claims.map((claim) => ({ citation: claim.citation.replace(/^\[|\]$/gu, ''), statement: claim.statement, confidence: claim.confidence })),
    contradictions: dossier.contradictions.map((item) => ({ citationIds: item.citationIds, note: item.note })),
    unansweredQuestions: dossier.unansweredQuestionIds.map((id) => dossier.questions.find((question) => question.id === id)?.question ?? id),
    useModel: input.analyzeWithModel,
    env: input.env,
  });
  const withAnalysis = { ...dossier, analysis };
  const stored = redactSecrets({ ...withAnalysis, reportMarkdown: buildReport(withAnalysis) }).value;
  const db = getOsDb();
  db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
    VALUES (?, ?, ?, ?, 'research-dossier', ?, ?)`)
    .run(newId('rta'), missionId, workspaceId, `dossier:${dossier.id}:v${dossier.version}`, JSON.stringify(stored), dossier.createdAt);
  audit(db, {
    workspaceId, actor, action: 'research.dossier.created', subject: dossier.id,
    detail: {
      missionId, status: dossier.status, sources: dossier.sources.length, claims: dossier.claims.length,
      contradictions: dossier.contradictions.length, autoDiscovered: Boolean(discovery), discoveryQueries: discovery?.queries.length ?? 0,
    },
  });
  try {
    recordDossierKnowledge({
      workspaceId, dossierId: dossier.id, objective: dossier.objective, sourceCount: dossier.sources.length,
      claimCount: dossier.claims.length, unansweredCount: dossier.unansweredQuestionIds.length,
      sourceUrls: dossier.sources.map((source) => source.url), actor,
    });
  } catch { /* knowledge persistence must not invalidate a completed dossier */ }
  return stored;
}

function parseDossier(content: string, workspaceId: string): ResearchDossier | null {
  const dossier = parseJson<ResearchDossier | null>(content, null);
  if (!dossier || dossier.schemaVersion !== RESEARCH_DOSSIER_SCHEMA_VERSION || dossier.workspaceId !== workspaceId) return null;
  return dossier;
}

export function getResearchDossier(workspaceId: string, dossierId: string): ResearchDossier | null {
  const rows = getOsDb().prepare(`SELECT content FROM os_artifacts
    WHERE workspace_id = ? AND kind = 'research-dossier' AND name LIKE ? ORDER BY created_at DESC`)
    .all(workspaceId, `dossier:${dossierId}:v%`) as Array<{ content: string }>;
  return rows.map((row) => parseDossier(row.content, workspaceId)).filter((item): item is ResearchDossier => Boolean(item))
    .sort((left, right) => right.version - left.version)[0] ?? null;
}

export function listResearchDossiers(workspaceId: string, limit = 50): DossierSummary[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
  const rows = getOsDb().prepare(`SELECT content FROM os_artifacts
    WHERE workspace_id = ? AND kind = 'research-dossier' ORDER BY created_at DESC`).all(workspaceId) as Array<{ content: string }>;
  const latest = new Map<string, ResearchDossier>();
  for (const row of rows) {
    const dossier = parseDossier(row.content, workspaceId);
    if (dossier && (latest.get(dossier.id)?.version ?? 0) < dossier.version) latest.set(dossier.id, dossier);
  }
  return [...latest.values()].slice(0, bounded).map((dossier) => ({
    id: dossier.id, objective: dossier.objective, status: dossier.status, version: dossier.version,
    sourceCount: dossier.sources.length, claimCount: dossier.claims.length,
    contradictionCount: dossier.contradictions.length, createdAt: dossier.createdAt, missionId: dossier.missionId,
  }));
}
