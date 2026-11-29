/**
 * WORA Personal — public-source discovery.
 *
 * Provider-independent search over authorized, public APIs. Search results are
 * untrusted data: they are never executed and never treated as instructions.
 * Every provider is optional, bounded and reported honestly when unavailable.
 */
import { createHash } from 'node:crypto';
import { safeFetch } from '../lib/safe-fetch.js';
import { redactSecrets } from './secrets.js';

export const SEARCH_SCHEMA_VERSION = '1.0';

export interface SearchProviderStatus {
  id: string;
  label: string;
  kind: 'encyclopedia' | 'scholarly' | 'preprint' | 'community';
  configured: boolean;
  requiresKey: false;
  limitations: string[];
}

export interface SearchHit {
  providerId: string;
  title: string;
  url: string;
  snippet: string;
  publishedAt: string | null;
  score: number;
}

export interface SearchAttempt {
  providerId: string;
  query: string;
  status: 'ok' | 'failed';
  resultCount: number;
  error: string | null;
}

export interface DiscoveredSource extends SearchHit {
  id: string;
  digest: string;
}

export interface SourceDiscovery {
  schemaVersion: typeof SEARCH_SCHEMA_VERSION;
  objective: string;
  queries: string[];
  providers: SearchProviderStatus[];
  attempts: SearchAttempt[];
  results: SearchHit[];
  selected: DiscoveredSource[];
  limitations: string[];
  generatedAt: string;
}

interface ProviderContext {
  query: string;
  timeoutMs: number;
}

interface ProviderDefinition {
  status: Omit<SearchProviderStatus, 'configured'>;
  enabled(env: NodeJS.ProcessEnv): boolean;
  search(context: ProviderContext, env: NodeJS.ProcessEnv): Promise<SearchHit[]>;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'which', 'when', 'where', 'why', 'how',
  'does', 'did', 'are', 'was', 'were', 'is', 'be', 'been', 'about', 'into', 'over', 'under', 'than',
  'then', 'there', 'their', 'they', 'you', 'your', 'our', 'can', 'could', 'should', 'would', 'will',
  'a', 'an', 'of', 'to', 'in', 'on', 'or', 'by', 'as', 'at', 'it', 'its', 'we', 'i',
  'في', 'من', 'على', 'إلى', 'عن', 'هذا', 'هذه', 'ذلك', 'التي', 'الذي', 'ما', 'هل', 'كيف', 'لماذا',
]);

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_RESULTS_PER_PROVIDER = 4;
const MAX_QUERIES = 3;
const MAX_SOURCES = 5;

const encode = (value: string): string => encodeURIComponent(value);

function cleanText(value: unknown, limit = 600): string {
  return redactSecrets(String(value ?? ''))
    .value
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;/giu, "'")
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, limit);
}

function safePublicUrl(raw: unknown): string | null {
  try {
    const url = new URL(String(raw ?? ''));
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (url.username || url.password) return null;
    for (const key of [...url.searchParams.keys()]) {
      if (/token|key|secret|password|signature|sig/iu.test(key)) url.searchParams.delete(key);
    }
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

function canonicalUrl(raw: string): string | null {
  const safe = safePublicUrl(raw);
  if (!safe) return null;
  const url = new URL(safe);
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/iu.test(key) || ['ref', 'source', 'campaign'].includes(key.toLowerCase())) url.searchParams.delete(key);
  }
  return url.toString();
}

function tokens(value: string): string[] {
  return (value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((token) => !STOPWORDS.has(token));
}

function overlap(left: string, right: string): number {
  const rightTokens = new Set(tokens(right));
  if (!rightTokens.size) return 0;
  return new Set(tokens(left).filter((token) => rightTokens.has(token))).size / rightTokens.size;
}

function freshness(publishedAt: string | null): number {
  if (!publishedAt) return 0;
  const timestamp = Date.parse(publishedAt);
  if (!Number.isFinite(timestamp)) return 0;
  const ageDays = Math.max(0, (Date.now() - timestamp) / 86_400_000);
  return Math.max(0, 1 - ageDays / 1_825);
}

function providerWeight(id: string): number {
  if (id === 'arxiv' || id === 'crossref') return 0.25;
  if (id === 'wikipedia') return 0.15;
  return 0.1;
}

function scoreHit(hit: Omit<SearchHit, 'score'>, objective: string): number {
  const title = overlap(hit.title, objective);
  const snippet = overlap(hit.snippet, objective);
  return Number((providerWeight(hit.providerId) + title * 0.45 + snippet * 0.2 + freshness(hit.publishedAt) * 0.1).toFixed(4));
}

function parseWikipedia(raw: unknown): Array<Omit<SearchHit, 'score'>> {
  const data = raw as { query?: { search?: Array<{ title?: string; snippet?: string; timestamp?: string }> } };
  return (data.query?.search ?? []).flatMap((entry) => {
    const title = cleanText(entry.title, 200);
    const url = title ? safePublicUrl(`https://en.wikipedia.org/wiki/${encode(title.replace(/ /gu, '_'))}`) : null;
    if (!title || !url) return [];
    return [{ providerId: 'wikipedia', title, url, snippet: cleanText(entry.snippet), publishedAt: entry.timestamp ?? null }];
  });
}

function parseCrossref(raw: unknown): Array<Omit<SearchHit, 'score'>> {
  const data = raw as { message?: { items?: Array<{ title?: string[]; DOI?: string; URL?: string; abstract?: string; published?: { 'date-parts'?: number[][] } }> } };
  return (data.message?.items ?? []).flatMap((entry) => {
    const title = cleanText(entry.title?.[0], 240);
    const doi = entry.DOI ? `https://doi.org/${entry.DOI.replace(/^https?:\/\/doi\.org\//iu, '')}` : null;
    const url = safePublicUrl(doi ?? entry.URL);
    if (!title || !url) return [];
    const parts = entry.published?.['date-parts']?.[0] ?? [];
    const publishedAt = parts.length >= 1 ? `${parts[0]}-${String(parts[1] ?? 1).padStart(2, '0')}-${String(parts[2] ?? 1).padStart(2, '0')}` : null;
    return [{ providerId: 'crossref', title, url, snippet: cleanText(entry.abstract), publishedAt }];
  });
}

function parseArxiv(raw: string): Array<Omit<SearchHit, 'score'>> {
  return [...raw.matchAll(/<entry>([\s\S]*?)<\/entry>/giu)].flatMap((match) => {
    const block = match[1] ?? '';
    const title = cleanText(/<title[^>]*>([\s\S]*?)<\/title>/iu.exec(block)?.[1], 240);
    const id = /<id[^>]*>([\s\S]*?)<\/id>/iu.exec(block)?.[1]?.trim() ?? '';
    const url = safePublicUrl(id);
    if (!title || !url) return [];
    return [{
      providerId: 'arxiv', title, url,
      snippet: cleanText(/<summary[^>]*>([\s\S]*?)<\/summary>/iu.exec(block)?.[1]),
      publishedAt: /<published[^>]*>([\s\S]*?)<\/published>/iu.exec(block)?.[1]?.trim() ?? null,
    }];
  });
}

function parseHackerNews(raw: unknown): Array<Omit<SearchHit, 'score'>> {
  const data = raw as { hits?: Array<{ title?: string; url?: string; story_text?: string; objectID?: string; created_at?: string }> };
  return (data.hits ?? []).flatMap((entry) => {
    const title = cleanText(entry.title, 240);
    const fallback = entry.objectID ? `https://news.ycombinator.com/item?id=${encode(entry.objectID)}` : null;
    const url = safePublicUrl(entry.url ?? fallback);
    if (!title || !url) return [];
    return [{ providerId: 'hackernews', title, url, snippet: cleanText(entry.story_text), publishedAt: entry.created_at ?? null }];
  });
}

function endpoint(env: NodeJS.ProcessEnv, key: string, fallback: string): string {
  return (env[key] ?? '').trim() || fallback;
}

const PROVIDERS: ProviderDefinition[] = [
  {
    status: { id: 'wikipedia', label: 'Wikipedia', kind: 'encyclopedia', requiresKey: false,
      limitations: ['Secondary encyclopedic source; useful for orientation, not authoritative proof.'] },
    enabled: (env) => !disabled(env, 'wikipedia'),
    async search({ query, timeoutMs }, env) {
      const url = `${endpoint(env, 'WORA_SEARCH_WIKIPEDIA_URL', 'https://en.wikipedia.org/w/api.php')}?action=query&list=search&format=json&utf8=1&srlimit=${MAX_RESULTS_PER_PROVIDER}&srsearch=${encode(query)}`;
      const response = await safeFetch(url, { timeoutMs, maxBytes: 256 * 1024, headers: { 'user-agent': 'WORA-Personal/0.2 public research' } });
      if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
      return parseWikipedia(JSON.parse(response.body.toString('utf8'))).map((hit) => ({ ...hit, score: scoreHit(hit, query) }));
    },
  },
  {
    status: { id: 'crossref', label: 'Crossref scholarly works', kind: 'scholarly', requiresKey: false,
      limitations: ['Metadata and abstracts vary by publisher; the DOI target may require its own access controls.'] },
    enabled: (env) => !disabled(env, 'crossref'),
    async search({ query, timeoutMs }, env) {
      const url = `${endpoint(env, 'WORA_SEARCH_CROSSREF_URL', 'https://api.crossref.org/works')}?query=${encode(query)}&rows=${MAX_RESULTS_PER_PROVIDER}&select=DOI,title,URL,abstract,published`;
      const response = await safeFetch(url, { timeoutMs, maxBytes: 512 * 1024, headers: { 'user-agent': 'WORA-Personal/0.2 public research' } });
      if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
      return parseCrossref(JSON.parse(response.body.toString('utf8'))).map((hit) => ({ ...hit, score: scoreHit(hit, query) }));
    },
  },
  {
    status: { id: 'arxiv', label: 'arXiv preprints', kind: 'preprint', requiresKey: false,
      limitations: ['Preprints are not peer reviewed; claims require independent verification.'] },
    enabled: (env) => !disabled(env, 'arxiv'),
    async search({ query, timeoutMs }, env) {
      const url = `${endpoint(env, 'WORA_SEARCH_ARXIV_URL', 'https://export.arxiv.org/api/query')}?search_query=all:${encode(query)}&start=0&max_results=${MAX_RESULTS_PER_PROVIDER}`;
      const response = await safeFetch(url, { timeoutMs, maxBytes: 512 * 1024, headers: { 'user-agent': 'WORA-Personal/0.2 public research' } });
      if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
      return parseArxiv(response.body.toString('utf8')).map((hit) => ({ ...hit, score: scoreHit(hit, query) }));
    },
  },
  {
    status: { id: 'hackernews', label: 'Hacker News public stories', kind: 'community', requiresKey: false,
      limitations: ['Community discussion is anecdotal and may be promotional or incorrect.'] },
    enabled: (env) => !disabled(env, 'hackernews'),
    async search({ query, timeoutMs }, env) {
      const url = `${endpoint(env, 'WORA_SEARCH_HN_URL', 'https://hn.algolia.com/api/v1/search')}?query=${encode(query)}&tags=story&hitsPerPage=${MAX_RESULTS_PER_PROVIDER}`;
      const response = await safeFetch(url, { timeoutMs, maxBytes: 512 * 1024, headers: { 'user-agent': 'WORA-Personal/0.2 public research' } });
      if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
      return parseHackerNews(JSON.parse(response.body.toString('utf8'))).map((hit) => ({ ...hit, score: scoreHit(hit, query) }));
    },
  },
];

function disabled(env: NodeJS.ProcessEnv, id: string): boolean {
  const list = (env['WORA_SEARCH_DISABLED'] ?? '').split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  return list.includes(id);
}

export function searchProviderStatuses(env: NodeJS.ProcessEnv = process.env): SearchProviderStatus[] {
  return PROVIDERS.map((provider) => ({ ...provider.status, configured: provider.enabled(env) }));
}

/** Turn an open objective into a small, deterministic query set. No model is required. */
export function refineQueries(objective: string, maxQueries = MAX_QUERIES): string[] {
  const clean = cleanText(objective, 1_200);
  const words = [...new Set(tokens(clean))];
  const base = words.slice(0, 14).join(' ') || clean.slice(0, 180);
  const focused = words.slice(0, 8).join(' ') || base;
  const queries = [
    clean.slice(0, 240),
    base,
    `${focused} recent research survey`,
  ].map((query) => query.trim()).filter(Boolean);
  return [...new Set(queries)].slice(0, Math.min(Math.max(maxQueries, 1), MAX_QUERIES));
}

export async function discoverSources(input: {
  objective: string;
  maxSources?: number;
  maxQueries?: number;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}): Promise<SourceDiscovery> {
  const objective = cleanText(input.objective, 4_000);
  if (objective.length < 3) throw new Error('A discovery objective is required');
  const env = input.env ?? process.env;
  const maxSources = Math.min(Math.max(input.maxSources ?? MAX_SOURCES, 1), 8);
  const queries = refineQueries(objective, input.maxQueries ?? MAX_QUERIES);
  const timeoutMs = Math.min(Math.max(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1_000), 30_000);
  const providers = PROVIDERS.filter((provider) => provider.enabled(env));
  const statuses = searchProviderStatuses(env);
  const attempts: SearchAttempt[] = [];
  const limitations = [
    'Search results are public-web metadata and snippets, not verified facts.',
    'Provider ranking is deterministic and relevance-based; it is not an authority or truth score.',
    'Platform terms and access controls are respected; this connector does not sign in or scrape private data.',
  ];
  if (!providers.length) limitations.push('No public search provider is configured.');
  const collected: SearchHit[] = [];
  const tasks: Array<Promise<void>> = [];
  for (const provider of providers) {
    for (const query of queries) {
      tasks.push(provider.search({ query, timeoutMs }, env).then((hits) => {
        attempts.push({ providerId: provider.status.id, query, status: 'ok', resultCount: hits.length, error: null });
        collected.push(...hits);
      }).catch((error) => {
        const message = redactSecrets(error instanceof Error ? error.message : String(error)).value.slice(0, 500);
        attempts.push({ providerId: provider.status.id, query, status: 'failed', resultCount: 0, error: message });
        if (!limitations.includes(`${provider.status.id}: ${message}`)) limitations.push(`${provider.status.id}: ${message}`);
      }));
    }
  }
  await Promise.all(tasks);
  const deduped = new Map<string, SearchHit>();
  for (const hit of collected) {
    const canonical = canonicalUrl(hit.url);
    if (!canonical) continue;
    const existing = deduped.get(canonical);
    if (!existing || hit.score > existing.score) deduped.set(canonical, { ...hit, url: canonical });
  }
  const results = [...deduped.values()]
    .sort((left, right) => right.score - left.score || left.title.localeCompare(right.title))
    .slice(0, maxSources * 3);
  const selected: DiscoveredSource[] = [];
  const hosts = new Set<string>();
  for (const hit of results) {
    if (selected.length >= maxSources) break;
    let host = '';
    try { host = new URL(hit.url).hostname; } catch { continue; }
    if (hosts.has(host) && selected.length < 2) continue;
    hosts.add(host);
    const digest = createHash('sha256').update(`${hit.url}\n${hit.title}\n${hit.snippet}`).digest('hex');
    selected.push({ ...hit, id: `src_${digest.slice(0, 16)}`, digest });
  }
  return {
    schemaVersion: SEARCH_SCHEMA_VERSION,
    objective, queries, providers: statuses, attempts, results, selected, limitations,
    generatedAt: new Date().toISOString(),
  };
}
