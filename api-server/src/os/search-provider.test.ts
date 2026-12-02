import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';

process.env['NODE_ENV'] = 'test';
process.env['WORA_ALLOW_PRIVATE_OUTBOUND_FOR_TESTS'] = '1';

let server: Server;
let base = '';
let requests = 0;

before(async () => {
  server = createServer((req, res) => {
    requests += 1;
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const query = url.searchParams.get('srsearch') ?? url.searchParams.get('query') ?? url.searchParams.get('search_query') ?? 'unknown';
    if (req.url?.startsWith('/crossref') && query === 'empty') {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end('{"error":"unavailable"}');
      return;
    }
    if (req.url?.startsWith('/wiki')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ query: { search: [
        { title: 'Agent reliability', snippet: '<span>Agent reliability and evaluation</span>', timestamp: '2026-01-01T00:00:00Z' },
      ] } }));
      return;
    }
    if (req.url?.startsWith('/crossref')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: { items: [
        { title: ['Reliable autonomous research agents'], DOI: '10.1234/wora.test', abstract: 'A study of autonomous research agents.', published: { 'date-parts': [[2026, 1, 2]] } },
        { title: ['Independent verification of autonomous agents'], DOI: '10.1234/wora.second', abstract: 'A second study of verification and reproducibility.', published: { 'date-parts': [[2026, 1, 3]] } },
      ] } }));
      return;
    }
    if (req.url?.startsWith('/arxiv')) {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(`<feed><entry><id>http://arxiv.org/abs/2601.00001</id><title>Reliable agents benchmark</title><summary>We evaluate agent reliability on public tasks.</summary><published>2026-01-03T00:00:00Z</published></entry></feed>`);
      return;
    }
    if (req.url?.startsWith('/openalex')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ results: [
        { id: 'https://openalex.org/W1', doi: 'https://doi.org/10.5555/openalex', title: 'OpenAlex reliability study', publication_date: '2026-02-01', authorships: [{ author: { display_name: 'Ada Researcher' } }], primary_location: { landing_page_url: 'https://example.org/openalex', source: { display_name: 'Journal of Tests' } }, abstract_inverted_index: { Reliable: [0], agents: [1], matter: [2] } },
      ] }));
      return;
    }
    if (req.url?.startsWith('/github')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [
        { full_name: 'wora/reliable-agent', html_url: 'https://github.com/wora/reliable-agent', description: 'Reliable agent runtime', pushed_at: '2026-02-02T00:00:00Z', owner: { login: 'wora' }, topics: ['agents'] },
      ] }));
      return;
    }
    if (req.url?.startsWith('/datacite')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [
        { id: '10.5555/dataset', attributes: { titles: [{ title: 'Agent reliability dataset' }], url: 'https://example.org/dataset', publisher: 'WORA Data', publicationYear: 2026, creators: [{ name: 'Data Author' }], types: { resourceTypeGeneral: 'Dataset' } } },
      ] }));
      return;
    }
    if (req.url?.startsWith('/stackexchange')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [
        { title: 'How to evaluate agent reliability?', link: 'https://stackoverflow.com/q/1', creation_date: 1767225600, score: 12, owner: { display_name: 'Dev' }, tags: ['agents'] },
      ] }));
      return;
    }
    if (req.url?.startsWith('/patents')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ results: { cluster: [{ result: [
        { id: 'patent/US1234567B2/en', patent: { title: 'Reliable autonomous agent system', snippet: 'A system for reliable autonomous agents.', publication_date: '2026-03-01', inventor: 'Inventor One', assignee: 'WORA Labs', publication_number: 'US1234567B2' } },
      ] }] } }));
      return;
    }
    if (req.url?.startsWith('/hn')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ hits: [
        { title: 'Show HN: Reliable agent tooling', url: 'https://news.ycombinator.com/item?id=1', story_text: 'Discussion of agent reliability.', objectID: '1', created_at: '2026-01-04T00:00:00Z' },
      ] }));
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}`;
  process.env['WORA_TEST_ALLOWED_PORTS'] = String(address.port);
  process.env['WORA_SEARCH_WIKIPEDIA_URL'] = `${base}/wiki`;
  process.env['WORA_SEARCH_CROSSREF_URL'] = `${base}/crossref`;
  process.env['WORA_SEARCH_ARXIV_URL'] = `${base}/arxiv`;
  process.env['WORA_SEARCH_HN_URL'] = `${base}/hn`;
  process.env['WORA_SEARCH_OPENALEX_URL'] = `${base}/openalex`;
  process.env['WORA_SEARCH_GITHUB_URL'] = `${base}/github`;
  process.env['WORA_SEARCH_DATACITE_URL'] = `${base}/datacite`;
  process.env['WORA_SEARCH_STACKEXCHANGE_URL'] = `${base}/stackexchange`;
  process.env['WORA_SEARCH_PATENTS_URL'] = `${base}/patents`;
});

after(async () => {
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
});

function searchParam(url: URL, key: string): string {
  return url.searchParams.get(key) ?? '';
}

test('search discovers sources through multiple public providers with canonical dedupe and honest limits', { timeout: 30_000 }, async () => {
  const { discoverSources } = await import('./search-provider.js');
  const result = await discoverSources({ objective: 'How reliable are autonomous research agents in 2026?', maxQueries: 2, maxSources: 8, timeoutMs: 5_000 });
  assert.ok(result.queries.length >= 2);
  assert.equal(result.selected.length >= 2, true, JSON.stringify(result));
  assert.ok(result.results.some((source) => source.url.includes('wikipedia.org')));
  assert.ok(result.selected.some((source) => source.url.includes('doi.org')));
  assert.ok(result.selected.filter((source) => source.url.includes('doi.org')).length >= 2, 'distinct DOI sources must not be discarded only because they share a host');
  assert.ok(result.selected.some((source) => source.url.includes('arxiv.org')));
  assert.ok(result.results.some((source) => source.providerId === 'openalex' && source.authors?.includes('Ada Researcher')));
  assert.ok(result.results.some((source) => source.providerId === 'github' && source.sourceType === 'repository'));
  assert.ok(result.results.some((source) => source.providerId === 'datacite' && source.sourceType === 'dataset'));
  assert.ok(result.results.some((source) => source.providerId === 'stackexchange'));
  assert.ok(result.results.some((source) => source.providerId === 'patents' && source.sourceType === 'patent'));
  const urls = result.selected.map((source) => source.url);
  assert.equal(new Set(urls).size, urls.length);
  assert.ok(result.results.every((hit) => /^https?:\/\//u.test(hit.url)));
  assert.ok(result.attempts.length > 0);
  assert.ok(result.limitations.some((line) => /secondary|verified|respected/iu.test(line)));
  assert.ok(requests >= 4);
});

test('one failed provider does not hide successful providers', { timeout: 30_000 }, async () => {
  const { discoverSources } = await import('./search-provider.js');
  const result = await discoverSources({ objective: 'empty', maxQueries: 1, maxSources: 2, timeoutMs: 5_000 });
  assert.ok(result.attempts.some((attempt) => attempt.providerId === 'crossref' && attempt.status === 'failed'));
  assert.ok(result.attempts.some((attempt) => attempt.providerId === 'wikipedia' && attempt.status === 'ok'));
  assert.ok(result.selected.length > 0);
  assert.ok(result.limitations.some((line) => /crossref:/u.test(line)));
});

test('keyphrase refinement strips follow-up wrappers and uses present terms', async () => {
  const { refineQueriesV2, refineQueriesBaseline } = await import('./search-provider.js');
  const wrapped = 'Follow-up experiment: Which independent source set can increase coverage for the objective "query expansion keyphrase extraction scholarly retrieval recall" (evidence set abc12345)?';
  const queries = refineQueriesV2(wrapped, 3);
  assert.ok(queries.length >= 1);
  assert.ok(queries.every((query) => !/Follow-up experiment|evidence set/iu.test(query)), JSON.stringify(queries));
  assert.ok(queries.some((query) => /query expansion|keyphrase extraction|retrieval/iu.test(query)), JSON.stringify(queries));
  const baseline = refineQueriesBaseline(wrapped, 3);
  assert.ok(baseline.some((query) => /recent research survey/iu.test(query)));
});
