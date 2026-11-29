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
      ] } }));
      return;
    }
    if (req.url?.startsWith('/arxiv')) {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(`<feed><entry><id>http://arxiv.org/abs/2601.00001</id><title>Reliable agents benchmark</title><summary>We evaluate agent reliability on public tasks.</summary><published>2026-01-03T00:00:00Z</published></entry></feed>`);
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
  const result = await discoverSources({ objective: 'How reliable are autonomous research agents in 2026?', maxQueries: 2, maxSources: 4, timeoutMs: 5_000 });
  assert.ok(result.queries.length >= 2);
  assert.equal(result.selected.length >= 2, true, JSON.stringify(result));
  assert.ok(result.selected.some((source) => source.url.includes('wikipedia.org')));
  assert.ok(result.selected.some((source) => source.url.includes('doi.org')));
  assert.ok(result.selected.some((source) => source.url.includes('arxiv.org')));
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
