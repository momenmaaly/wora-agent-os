import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-research-engine-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RUNTIME_ROOT'] = path.join(TMP, 'runtime');
process.env['NODE_ENV'] = 'test';
process.env['WORA_ALLOW_PRIVATE_OUTBOUND_FOR_TESTS'] = '1';
process.env['AUTH_SECRET'] = 'test-secret-0123456789abcdef0123456789abcdef';

let server: Server;
let base = '';
let canary = '';

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/a') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Market A</title></head><body><p>The current market rate is 12 percent for 2026 according to source A.</p></body></html>');
      return;
    }
    if (req.url === '/b') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Market B</title></head><body><p>The current market rate is 7 percent for 2026 according to source B.</p></body></html>');
      return;
    }
    if (req.url === '/broken') {
      res.writeHead(503, { 'content-type': 'text/plain' });
      res.end('source unavailable');
      return;
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { location: '/a' });
      res.end();
      return;
    }
    if (req.url === '/binary') {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      res.end('%PDF-1.7 binary research document');
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}`;
  process.env['WORA_TEST_ALLOWED_PORTS'] = String(address.port);
});

after(async () => {
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
  rmSync(TMP, { recursive: true, force: true });
});

test('research engine creates a cited multi-source dossier from real HTTP reads', { timeout: 60_000 }, async () => {
  const { createResearchDossier, getResearchDossier, listResearchDossiers } = await import('./research-engine.js');
  const dossier = await createResearchDossier({
    workspaceId: 'wora-engine-test', actor: 'test',
    objective: 'Research the current market rate and produce a traceable dossier',
    urls: [`${base}/a`, `${base}/b`],
  });
  assert.equal(dossier.sources.length, 2);
  assert.ok(dossier.claims.length >= 2);
  assert.ok(dossier.reportMarkdown.includes('[S1]'));
  assert.ok(dossier.reportMarkdown.includes('[S2]'));
  assert.ok(dossier.reportMarkdown.includes(`${base}/a`));
  assert.ok(dossier.reportMarkdown.includes(`${base}/b`));
  assert.ok(dossier.sources.every((source) => source.digest && /^[a-f0-9]{64}$/u.test(source.digest)));
  assert.ok(dossier.sources.some((source) => source.credibility.tier === 'untrusted' || source.credibility.tier === 'low'));
  assert.ok(dossier.contradictions.length >= 1, 'the differing numeric sources should be marked as a contradiction candidate');
  assert.ok(dossier.contradictions.every((item) => item.citationIds.every((id) => /^S\d+$/u.test(id))));
  assert.equal(dossier.status, 'partial');
  assert.ok(!dossier.limitations.some((item) => /planning only|no external source was fetched/iu.test(item)));
  assert.ok(dossier.provenance.missionId.startsWith('msn_'));
  assert.ok(dossier.provenance.taskIds.length === 2);

  const loaded = getResearchDossier('wora-engine-test', dossier.id);
  assert.equal(loaded?.id, dossier.id);
  assert.ok(listResearchDossiers('wora-engine-test').some((entry) => entry.id === dossier.id));
  const { getOsDb } = await import('./db.js');
  const row = getOsDb().prepare("SELECT COUNT(*) AS c FROM os_artifacts WHERE workspace_id = ? AND kind = 'research-dossier'").get('wora-engine-test') as { c: number };
  assert.equal(row.c, 1);
  canary = dossier.id;
});

test('a failed source is retained honestly and does not become a cited claim', { timeout: 60_000 }, async () => {
  const { createResearchDossier } = await import('./research-engine.js');
  const dossier = await createResearchDossier({
    workspaceId: 'wora-engine-failure', actor: 'test',
    objective: 'Research the current market rate from an unavailable source', urls: [`${base}/broken`],
  });
  assert.equal(dossier.status, 'failed');
  assert.equal(dossier.sources[0]?.status, 503);
  assert.ok(dossier.sources[0]?.error);
  assert.equal(dossier.claims.length, 0);
  assert.ok(dossier.reportMarkdown.includes('503'));
  assert.ok(dossier.reportMarkdown.includes('Error:'));
});

test('research engine refuses invented or credential-bearing sources', async () => {
  const { createResearchDossier } = await import('./research-engine.js');
  await assert.rejects(createResearchDossier({ workspaceId: 'wora-engine-test', objective: 'Research the latest regulation' }), /does not invent sources|requires at least one explicit/u);
  await assert.rejects(createResearchDossier({ workspaceId: 'wora-engine-test', objective: 'Research it', urls: ['https://user:pass@example.com/report'] }), /credentials/u);
  await assert.rejects(createResearchDossier({ workspaceId: 'wora-engine-test', objective: 'Research it', urls: ['https://example.com/report?token=secret'] }), /secret-like/u);
  assert.ok(canary);
});

test('duplicate sources are normalized once and dossiers are workspace-isolated', { timeout: 60_000 }, async () => {
  const { createResearchDossier, getResearchDossier, listResearchDossiers } = await import('./research-engine.js');
  const dossier = await createResearchDossier({
    workspaceId: 'wora-engine-dedupe', actor: 'test',
    objective: 'Research the current market rate with duplicate source URLs',
    urls: [`${base}/a`, `${base}/a#duplicate`],
  });
  assert.equal(dossier.sources.length, 1);
  assert.equal(getResearchDossier('another-workspace', dossier.id), null);
  assert.equal(listResearchDossiers('another-workspace').some((entry) => entry.id === dossier.id), false);
});

test('redirected sources keep valid citations and binary documents are rejected honestly', { timeout: 60_000 }, async () => {
  const { createResearchDossier } = await import('./research-engine.js');
  const redirected = await createResearchDossier({
    workspaceId: 'wora-engine-redirect', actor: 'test',
    objective: 'Research the current market rate through a redirect', urls: [`${base}/redirect`],
  });
  assert.ok(redirected.claims.length >= 1);
  assert.ok(redirected.claims.every((claim) => /^\[S\d+\]$/u.test(claim.citation)), JSON.stringify(redirected.claims));
  assert.ok(!redirected.reportMarkdown.includes('[S?]'));

  const binary = await createResearchDossier({
    workspaceId: 'wora-engine-binary', actor: 'test',
    objective: 'Research a binary document', urls: [`${base}/binary`],
  });
  assert.equal(binary.status, 'failed');
  assert.equal(binary.claims.length, 0);
  assert.match(binary.reportMarkdown, /Unsupported content type|application\/pdf/iu);
});

test('claim sentence selection skips page chrome and prefers result evidence', async () => {
  const { firstSentenceBaseline, selectClaimSentence } = await import('./research-engine.js');
  const page = 'Home. All rights reserved. This study reports that the method improves retrieval accuracy by 25% over the baseline. The remaining sections describe related work and limitations.';
  const baseline = firstSentenceBaseline(page);
  const candidate = selectClaimSentence(page, 'Does the method improve retrieval accuracy?');
  assert.match(baseline, /Home|All rights reserved/iu);
  assert.match(candidate, /improves retrieval accuracy by 25%/iu);
  assert.ok(!/All rights reserved/iu.test(candidate));
});
