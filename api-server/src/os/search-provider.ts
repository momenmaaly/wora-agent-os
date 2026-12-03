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

export type SourceType =
  | 'encyclopedia' | 'scholarly' | 'preprint' | 'repository' | 'documentation'
  | 'dataset' | 'patent' | 'community';

export interface SearchProviderStatus {
  id: string;
  label: string;
  kind: SourceType;
  configured: boolean;
  requiresKey: boolean;
  limitations: string[];
}

export interface SearchHit {
  providerId: string;
  title: string;
  url: string;
  snippet: string;
  publishedAt: string | null;
  score: number;
  authors?: string[];
  organization?: string | null;
  doi?: string | null;
  sourceType?: SourceType;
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
  // arXiv exposes the same paper as /abs/ID and /abs/IDvN. Treat the versioned
  // URL as the same source so it cannot become a duplicate claim.
  if (url.hostname.endsWith('arxiv.org')) { url.protocol = 'https:'; url.pathname = url.pathname.replace(/v\d+$/u, ''); }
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
  if (id === 'arxiv' || id === 'crossref' || id === 'openalex') return 0.25;
  if (id === 'github' || id === 'patents' || id === 'datacite') return 0.2;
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
    return [{ providerId: 'wikipedia', title, url, snippet: cleanText(entry.snippet), publishedAt: entry.timestamp ?? null, sourceType: 'encyclopedia' as const }];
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
    return [{ providerId: 'crossref', title, url, snippet: cleanText(entry.abstract), publishedAt, sourceType: 'scholarly' as const }];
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
      sourceType: 'preprint' as const,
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
    return [{ providerId: 'hackernews', title, url, snippet: cleanText(entry.story_text), publishedAt: entry.created_at ?? null, sourceType: 'community' as const }];
  });
}

function parseOpenAlex(raw: unknown): Array<Omit<SearchHit, 'score'>> {
  const data = raw as { results?: Array<{
    id?: string; doi?: string; title?: string; publication_date?: string;
    authorships?: Array<{ author?: { display_name?: string } }>;
    primary_location?: { landing_page_url?: string; source?: { display_name?: string } };
    abstract_inverted_index?: Record<string, number[]>;
  }> };
  const abstract = (index: Record<string, number[]> | undefined): string => {
    if (!index) return '';
    const words: Array<[number, string]> = [];
    for (const [word, positions] of Object.entries(index)) {
      for (const position of positions) if (Number.isFinite(position)) words.push([position, word]);
    }
    return words.sort((left, right) => left[0] - right[0]).map(([, word]) => word).join(' ').slice(0, 1_500);
  };
  return (data.results ?? []).flatMap((entry) => {
    const title = cleanText(entry.title, 240);
    const doi = entry.doi ? String(entry.doi).replace(/^https?:\/\/doi\.org\//iu, '') : null;
    const url = safePublicUrl(entry.primary_location?.landing_page_url ?? (doi ? `https://doi.org/${doi}` : entry.id));
    if (!title || !url) return [];
    return [{
      providerId: 'openalex', title, url, snippet: cleanText(abstract(entry.abstract_inverted_index), 1_000),
      publishedAt: entry.publication_date ?? null,
      authors: (entry.authorships ?? []).map((authorship) => cleanText(authorship.author?.display_name, 120)).filter(Boolean).slice(0, 8),
      organization: cleanText(entry.primary_location?.source?.display_name, 160) || null,
      doi, sourceType: 'scholarly' as const,
    }];
  });
}

function parseGithub(raw: unknown): Array<Omit<SearchHit, 'score'>> {
  const data = raw as { items?: Array<{ full_name?: string; html_url?: string; description?: string; pushed_at?: string; stargazers_count?: number; owner?: { login?: string }; topics?: string[] }> };
  return (data.items ?? []).flatMap((entry) => {
    const title = cleanText(entry.full_name, 200);
    const url = safePublicUrl(entry.html_url);
    if (!title || !url) return [];
    const topics = Array.isArray(entry.topics) ? entry.topics.slice(0, 8).join(', ') : '';
    return [{
      providerId: 'github', title, url,
      snippet: cleanText(`${entry.description ?? ''}${topics ? ` Topics: ${topics}` : ''}`, 800),
      publishedAt: entry.pushed_at ?? null,
      authors: entry.owner?.login ? [entry.owner.login] : [],
      organization: entry.owner?.login ?? null,
      sourceType: 'repository' as const,
    }];
  });
}

function parseDataCite(raw: unknown): Array<Omit<SearchHit, 'score'>> {
  const data = raw as { data?: Array<{
    id?: string; attributes?: {
      titles?: Array<{ title?: string }>; url?: string; publisher?: string; publicationYear?: number;
      creators?: Array<{ name?: string }>; types?: { resourceTypeGeneral?: string };
    };
  }> };
  return (data.data ?? []).flatMap((entry) => {
    const attributes = entry.attributes ?? {};
    const title = cleanText(attributes.titles?.[0]?.title, 240);
    const url = safePublicUrl(attributes.url ?? (entry.id ? `https://doi.org/${String(entry.id).replace(/^https?:\/\/doi\.org\//iu, '')}` : null));
    if (!title || !url) return [];
    return [{
      providerId: 'datacite', title, url, snippet: cleanText(`${attributes.types?.resourceTypeGeneral ?? 'Dataset'} published by ${attributes.publisher ?? 'unknown publisher'}`, 500),
      publishedAt: attributes.publicationYear ? `${attributes.publicationYear}-01-01` : null,
      authors: (attributes.creators ?? []).map((creator) => cleanText(creator.name, 120)).filter(Boolean).slice(0, 8),
      organization: attributes.publisher ? cleanText(attributes.publisher, 160) : null,
      sourceType: 'dataset' as const,
    }];
  });
}

function parseStackExchange(raw: unknown): Array<Omit<SearchHit, 'score'>> {
  const data = raw as { items?: Array<{ title?: string; link?: string; creation_date?: number; score?: number; owner?: { display_name?: string }; tags?: string[] }> };
  return (data.items ?? []).flatMap((entry) => {
    const title = cleanText(entry.title, 240);
    const url = safePublicUrl(entry.link);
    if (!title || !url) return [];
    return [{
      providerId: 'stackexchange', title, url,
      snippet: cleanText(`Community question; score ${Number(entry.score ?? 0)}; tags ${(entry.tags ?? []).join(', ')}`, 500),
      publishedAt: Number.isFinite(entry.creation_date) ? new Date(Number(entry.creation_date) * 1_000).toISOString() : null,
      authors: entry.owner?.display_name ? [cleanText(entry.owner.display_name, 120)] : [],
      sourceType: 'community' as const,
    }];
  });
}

function parseGooglePatents(raw: unknown): Array<Omit<SearchHit, 'score'>> {
  const data = raw as { results?: { cluster?: Array<{ result?: Array<{
    id?: string; patent?: { title?: string; snippet?: string; publication_date?: string; inventor?: string; assignee?: string; publication_number?: string };
  }> }> } };
  return (data.results?.cluster ?? []).flatMap((cluster) => cluster.result ?? []).flatMap((entry) => {
    const patent = entry.patent ?? {};
    const title = cleanText(patent.title, 240);
    const number = cleanText(patent.publication_number ?? String(entry.id ?? '').replace(/^patent\//u, '').split('/')[0], 80);
    const url = safePublicUrl(number ? `https://patents.google.com/patent/${encodeURIComponent(number)}/en` : null);
    if (!title || !url) return [];
    return [{
      providerId: 'patents', title, url, snippet: cleanText(patent.snippet, 1_000),
      publishedAt: patent.publication_date ?? null,
      authors: patent.inventor ? [cleanText(patent.inventor, 200)] : [],
      organization: patent.assignee ? cleanText(patent.assignee, 200) : null,
      sourceType: 'patent' as const,
    }];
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
  {
    status: { id: 'openalex', label: 'OpenAlex scholarly works', kind: 'scholarly', requiresKey: false,
      limitations: ['OpenAlex metadata and abstracts vary by publisher; the landing page may impose its own access controls.'] },
    enabled: (env) => !disabled(env, 'openalex') && (env['NODE_ENV'] !== 'test' || Boolean(env['WORA_SEARCH_OPENALEX_URL'])),
    async search({ query, timeoutMs }, env) {
      const url = `${endpoint(env, 'WORA_SEARCH_OPENALEX_URL', 'https://api.openalex.org/works')}?search=${encode(query)}&per-page=${MAX_RESULTS_PER_PROVIDER}&select=id,doi,title,publication_date,authorships,primary_location,abstract_inverted_index`;
      const response = await safeFetch(url, { timeoutMs, maxBytes: 768 * 1024, headers: { 'user-agent': 'WORA-Personal/0.2 public research (mailto:owner@localhost)' } });
      if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
      return parseOpenAlex(JSON.parse(response.body.toString('utf8'))).map((hit) => ({ ...hit, score: scoreHit(hit, query) }));
    },
  },
  {
    status: { id: 'github', label: 'GitHub public repositories', kind: 'repository', requiresKey: false,
      limitations: ['Repository metadata is not code review; popularity is not correctness. No private repository is accessed.'] },
    enabled: (env) => !disabled(env, 'github') && (env['NODE_ENV'] !== 'test' || Boolean(env['WORA_SEARCH_GITHUB_URL'])),
    async search({ query, timeoutMs }, env) {
      const url = `${endpoint(env, 'WORA_SEARCH_GITHUB_URL', 'https://api.github.com/search/repositories')}?q=${encode(query)}&sort=stars&order=desc&per_page=${MAX_RESULTS_PER_PROVIDER}`;
      const headers: Record<string, string> = { accept: 'application/vnd.github+json', 'user-agent': 'WORA-Personal/0.2 public research' };
      const token = (env['GITHUB_TOKEN'] ?? env['WORA_GITHUB_TOKEN'])?.trim();
      if (token) headers.authorization = `Bearer ${token}`;
      const response = await safeFetch(url, { timeoutMs, maxBytes: 768 * 1024, headers });
      if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
      return parseGithub(JSON.parse(response.body.toString('utf8'))).map((hit) => ({ ...hit, score: scoreHit(hit, query) }));
    },
  },
  {
    status: { id: 'datacite', label: 'DataCite research datasets', kind: 'dataset', requiresKey: false,
      limitations: ['Dataset metadata does not prove data quality or license compatibility; inspect the dataset record before reuse.'] },
    enabled: (env) => !disabled(env, 'datacite') && (env['NODE_ENV'] !== 'test' || Boolean(env['WORA_SEARCH_DATACITE_URL'])),
    async search({ query, timeoutMs }, env) {
      const url = `${endpoint(env, 'WORA_SEARCH_DATACITE_URL', 'https://api.datacite.org/dois')}?query=${encode(query)}&page[size]=${MAX_RESULTS_PER_PROVIDER}`;
      const response = await safeFetch(url, { timeoutMs, maxBytes: 768 * 1024, headers: { 'user-agent': 'WORA-Personal/0.2 public research' } });
      if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
      return parseDataCite(JSON.parse(response.body.toString('utf8'))).map((hit) => ({ ...hit, score: scoreHit(hit, query) }));
    },
  },
  {
    status: { id: 'stackexchange', label: 'Stack Exchange technical communities', kind: 'community', requiresKey: false,
      limitations: ['Community answers are anecdotal and may be outdated, promotional or incorrect.'] },
    enabled: (env) => !disabled(env, 'stackexchange') && (env['NODE_ENV'] !== 'test' || Boolean(env['WORA_SEARCH_STACKEXCHANGE_URL'])),
    async search({ query, timeoutMs }, env) {
      const url = `${endpoint(env, 'WORA_SEARCH_STACKEXCHANGE_URL', 'https://api.stackexchange.com/2.3/search/advanced')}?order=desc&sort=relevance&q=${encode(query)}&site=stackoverflow&pagesize=${MAX_RESULTS_PER_PROVIDER}`;
      const response = await safeFetch(url, { timeoutMs, maxBytes: 768 * 1024, headers: { 'user-agent': 'WORA-Personal/0.2 public research' } });
      if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
      return parseStackExchange(JSON.parse(response.body.toString('utf8'))).map((hit) => ({ ...hit, score: scoreHit(hit, query) }));
    },
  },
  {
    status: { id: 'patents', label: 'Google Patents public search', kind: 'patent', requiresKey: false,
      limitations: ['Patent search results are metadata and snippets; claims require legal and technical review.'] },
    enabled: (env) => !disabled(env, 'patents') && (env['NODE_ENV'] !== 'test' || Boolean(env['WORA_SEARCH_PATENTS_URL'])),
    async search({ query, timeoutMs }, env) {
      const base = endpoint(env, 'WORA_SEARCH_PATENTS_URL', 'https://patents.google.com/xhr/query');
      const target = encode(`q=${query}&num=${MAX_RESULTS_PER_PROVIDER}`);
      const response = await safeFetch(`${base}?url=${target}`, { timeoutMs, maxBytes: 768 * 1024, headers: { 'user-agent': 'Mozilla/5.0 (compatible; WORA-Personal/0.2)' } });
      if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
      return parseGooglePatents(JSON.parse(response.body.toString('utf8'))).map((hit) => ({ ...hit, score: scoreHit(hit, query) }));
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
export function refineQueriesBaseline(objective: string, maxQueries = MAX_QUERIES): string[] {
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

function rootQueryText(objective: string): string {
  let text = cleanText(objective, 1_200);
  for (let index = 0; index < 6; index += 1) {
    const previous = text;
    text = text.replace(/^Follow-up experiment:\s*/iu, '').trim();
    const quoted = /for the objective\s+"([\s\S]+)"(?:\s+\(evidence set [^)]+\))?\?$/iu.exec(text)?.[1];
    if (quoted) text = quoted.trim();
    if (text === previous) break;
  }
  return text;
}

function keyphrases(text: string): { words: string[]; bigrams: string[] } {
  const raw = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const counts = new Map<string, number>();
  const order = new Map<string, number>();
  for (const word of raw) {
    if (STOPWORDS.has(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
    if (!order.has(word)) order.set(word, order.size);
  }
  const words = [...counts.keys()].sort((left, right) => (counts.get(right)! - counts.get(left)!)
    || (order.get(left)! - order.get(right)!));
  const bigramCounts = new Map<string, number>();
  const filtered = raw.filter((word) => !STOPWORDS.has(word));
  for (let index = 0; index + 1 < filtered.length; index += 1) {
    const phrase = `${filtered[index]} ${filtered[index + 1]}`;
    bigramCounts.set(phrase, (bigramCounts.get(phrase) ?? 0) + 1);
  }
  const bigrams = [...bigramCounts.entries()]
    .sort((left, right) => (right[1] - left[1]) || right[0].length - left[0].length)
    .map(([phrase]) => phrase);
  return { words, bigrams };
}

/**
 * Present-term keyphrase expansion. It deliberately uses only terms that occur
 * in the objective: generated/absent keyphrases can add vocabulary mismatch and
 * drift, which the retrieval literature does not support as a default.
 */
function composeKeyphraseQuery(bigrams: string[], words: string[], maxWords: number): string {
  const selected: string[] = [];
  const used = new Set<string>();
  for (const phrase of bigrams) {
    const parts = phrase.split(' ');
    if (parts.some((part) => used.has(part))) continue;
    selected.push(phrase);
    for (const part of parts) used.add(part);
    if (used.size >= maxWords) break;
  }
  for (const word of words) {
    if (used.has(word)) continue;
    selected.push(word);
    used.add(word);
    if (used.size >= maxWords) break;
  }
  return selected.join(' ');
}

export function refineQueriesV2(objective: string, maxQueries = MAX_QUERIES): string[] {
  const root = rootQueryText(objective);
  const { words, bigrams } = keyphrases(root);
  if (!words.length) return refineQueriesBaseline(root, maxQueries);
  const key = composeKeyphraseQuery(bigrams.slice(0, 4), words, 10);
  let focused = composeKeyphraseQuery(bigrams.slice(0, 2), words, 6);
  if (focused === key) focused = `${words.slice(0, Math.max(1, Math.ceil(words.length / 2))).join(' ')} research`;
  const anchor = ['benchmark', 'evaluation', 'survey', 'reproducibility'].find((term) => words.includes(term));
  const queries = [key, focused, anchor && !focused.includes(anchor) ? `${focused} ${anchor}` : focused]
    .map((query) => query.trim()).filter(Boolean);
  return [...new Set(queries)].slice(0, Math.min(Math.max(maxQueries, 1), MAX_QUERIES));
}

// Adopted after self-improvement/query-expansion.v1 passed its paired live evaluation
// (docs/evidence/self-improvement-proof-2026-12-01.json).
export function refineQueries(objective: string, maxQueries = MAX_QUERIES): string[] {
  return refineQueriesV2(objective, maxQueries);
}

export async function discoverSources(input: {
  objective: string;
  maxSources?: number;
  maxQueries?: number;
  queries?: string[];
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}): Promise<SourceDiscovery> {
  const objective = cleanText(input.objective, 4_000);
  if (objective.length < 3) throw new Error('A discovery objective is required');
  const env = input.env ?? process.env;
  const maxSources = Math.min(Math.max(input.maxSources ?? MAX_SOURCES, 1), 8);
  const queries = (input.queries?.length ? input.queries : refineQueries(objective, input.maxQueries ?? MAX_QUERIES))
    .map((query) => cleanText(query, 240)).filter(Boolean).slice(0, MAX_QUERIES);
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
  const hostCounts = new Map<string, number>();
  const providerCounts = new Map<string, number>();
  const addSelected = (hit: SearchHit): boolean => {
    if (selected.length >= maxSources) return false;
    if (selected.some((entry) => entry.url === hit.url)) return false;
    let host = '';
    try { host = new URL(hit.url).hostname; } catch { return false; }
    // Scholarly DOIs and arXiv abstracts legitimately share a host. Cap each
    // host and provider instead of discarding every source after the first.
    if ((hostCounts.get(host) ?? 0) >= 2) return false;
    if ((providerCounts.get(hit.providerId) ?? 0) >= 2) return false;
    hostCounts.set(host, (hostCounts.get(host) ?? 0) + 1);
    providerCounts.set(hit.providerId, (providerCounts.get(hit.providerId) ?? 0) + 1);
    const digest = createHash('sha256').update(`${hit.url}\n${hit.title}\n${hit.snippet}`).digest('hex');
    selected.push({ ...hit, id: `src_${digest.slice(0, 16)}`, digest });
    return true;
  };
  // Reserve half the slots for the strongest result from distinct providers,
  // then fill the remainder by score. This keeps scholarly indexes from
  // crowding out repositories or documentation without dropping distinct DOIs.
  const byProvider = new Map<string, SearchHit[]>();
  for (const hit of results) {
    const list = byProvider.get(hit.providerId) ?? [];
    list.push(hit);
    byProvider.set(hit.providerId, list);
  }
  const reserved = Math.min(byProvider.size, Math.ceil(maxSources / 2));
  for (const hits of byProvider.values()) {
    if (selected.length >= reserved) break;
    addSelected(hits[0]!);
  }
  for (const hit of results) addSelected(hit);
  return {
    schemaVersion: SEARCH_SCHEMA_VERSION,
    objective, queries, providers: statuses, attempts, results, selected, limitations,
    generatedAt: new Date().toISOString(),
  };
}
