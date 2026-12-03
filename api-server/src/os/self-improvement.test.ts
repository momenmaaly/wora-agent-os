import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_ALLOW_PRIVATE_OUTBOUND_FOR_TESTS'] = '1';

let server: Server;
let base = '';
let hits = 0;

before(async () => {
  server = createServer((req, res) => {
    hits += 1;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<html><head><title>Cache test</title></head><body><main>${'Reliable public evidence text. '.repeat(30)}</main></body></html>`);
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  process.env['WORA_TEST_ALLOWED_PORTS'] = String(port);
  base = `http://127.0.0.1:${port}/page`;
});

after(() => server?.close());

test('fetch cache returns identical content and avoids a second network request', { timeout: 30_000 }, async () => {
  const { clearFetchReadCache, fetchReadPage } = await import('./tools.js');
  clearFetchReadCache();
  hits = 0;
  const first = await fetchReadPage(base, { useCache: false });
  const second = await fetchReadPage(base, { useCache: false });
  assert.equal(hits, 2);
  assert.equal(first.text, second.text);
  clearFetchReadCache();
  const cachedFirst = await fetchReadPage(base, { useCache: true });
  const beforeSecond = hits;
  const cachedSecond = await fetchReadPage(base, { useCache: true });
  assert.equal(hits, beforeSecond, 'the cached second read must not hit the network');
  assert.equal(cachedFirst.text, cachedSecond.text);
  assert.equal(cachedFirst.status, cachedSecond.status);
});

test('self-improvement candidates are durable, idempotent and priority ordered', async () => {
  const { registerSelfImprovementCandidate, listSelfImprovementCandidates } = await import('./self-improvement.js');
  const ws = 'wora-self-improvement-test';
  const source = { title: 'HTTP caching', url: 'https://www.rfc-editor.org/rfc/rfc9111.html', claim: 'Caches can reuse stored responses.' };
  const first = registerSelfImprovementCandidate(ws, {
    key: 'fetch-cache.v1', question: 'Does a TTL cache reduce repeated fetch latency?',
    hypothesis: 'The second fetch is faster and identical.', evaluator: 'fetch-cache', sources: [source], priority: 100,
  });
  const duplicate = registerSelfImprovementCandidate(ws, {
    key: 'fetch-cache.v1', question: 'Duplicate registration', hypothesis: 'Duplicate registration must not fork state.',
    evaluator: 'fetch-cache', sources: [source], priority: 1,
  });
  assert.equal(duplicate.id, first.id);
  registerSelfImprovementCandidate(ws, {
    key: 'claim-selection.v1', question: 'Does result-sentence selection beat the first sentence?',
    hypothesis: 'Claim cues select more informative sentences.', evaluator: 'claim-selection', sources: [source], priority: 120,
  });
  const listed = listSelfImprovementCandidates(ws);
  assert.equal(listed.length, 2);
  assert.deepEqual(listed.map((candidate) => candidate.key), ['fetch-cache.v1', 'claim-selection.v1']);
  assert.ok(listed.every((candidate) => candidate.status === 'pending'));
  assert.throws(() => registerSelfImprovementCandidate(ws, {
    key: 'bad-source', question: 'Is an insecure URL rejected?', hypothesis: 'HTTP must not be accepted.',
    evaluator: 'fetch-cache', sources: [{ title: 'bad', url: 'http://example.com', claim: 'bad' }],
  }), /HTTPS/u);
});

test('Mission 7 is registered, queued and accepted with the complete evidence shape', { timeout: 30_000 }, async () => {
  const { seedCausalLagOrderResearch, listSelfImprovementCandidates, selfImprovementTick, drainSelfImprovementJobs } = await import('./self-improvement.js');
  const workspaceId = 'wora-mission7-self-improvement-test';
  const candidate = seedCausalLagOrderResearch(workspaceId, 'mission7-test');
  assert.ok(candidate);
  assert.equal(candidate.key, 'causality.unknown-lag-order');
  assert.equal(candidate.evaluator, 'causal-lag-order-architecture');
  const tick = await selfImprovementTick({ workspaceId, actor: 'mission7-test' });
  assert.equal(tick.acted, true);
  assert.equal(tick.candidateKey, candidate.key);
  const drained = await drainSelfImprovementJobs({ workspaceId, actor: 'mission7-test', maxJobs: 1, budgetMs: 25_000, mode: 'inline' });
  assert.equal(drained.completed, 1);
  const completed = listSelfImprovementCandidates(workspaceId).find(row => row.key === candidate.key);
  assert.ok(completed?.result);
  assert.equal(completed.status, 'accepted');
  assert.equal(completed.result.verification.status, 'passed');
  assert.equal(completed.result.checks.length, 7);
  assert.equal((completed.result.evidence['seeds'] as number[]).length, 12);
  assert.equal((completed.result.evidence['families'] as string[]).length, 4);
  assert.equal((completed.result.evidence['rows'] as unknown[]).length, 48);
});
