import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, type Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-autonomy-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_CLOUD_PROVIDER'] = 'process';
process.env['WORA_CLOUD_ALLOW_PROCESS_PROVIDER'] = '1';
process.env['WORA_ALLOW_PRIVATE_OUTBOUND_FOR_TESTS'] = '1';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

let server: Server;
let base = '';

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/article') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><head><title>Agent reliability study</title></head><body><p>Autonomous research agents often fail to verify their own sources. This study documents reproducibility gaps and proposes independent evaluation checks for public research workflows.</p></body></html>');
      return;
    }
    if (url.pathname === '/wiki') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ query: { search: [{ title: 'Agent reliability', snippet: 'Autonomous research agents need independent verification', timestamp: '2026-01-01T00:00:00Z' }] } }));
      return;
    }
    if (url.pathname === '/crossref') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: { items: [{ title: ['Reliable autonomous agents'], DOI: '10.1234/autonomy.test', abstract: 'A public study of reliability gaps.', published: { 'date-parts': [[2026, 1, 1]] } }] } }));
      return;
    }
    if (url.pathname === '/arxiv') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(`<feed><entry><id>${base}/article</id><title>Verification gaps in autonomous research</title><summary>Independent verification is incomplete in many public workflows.</summary><published>2026-01-02T00:00:00Z</published></entry></feed>`);
      return;
    }
    if (url.pathname === '/bad') {
      res.writeHead(404); res.end('unavailable');
      return;
    }
    if (url.pathname === '/good') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><head><title>Verified agent evaluation</title></head><body><p>Independent checks reduce reproducibility gaps in public autonomous research workflows.</p></body></html>');
      return;
    }
    if (url.pathname === '/arxiv-multi') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(`<feed><entry><id>${base}/bad</id><title>Critical reliability failure and risk gap</title><summary>Unreadable source for failover testing.</summary><published>2026-01-04T00:00:00Z</published></entry><entry><id>${base}/good</id><title>Verified agent evaluation</title><summary>Independent checks reduce reproducibility gaps.</summary><published>2026-01-04T00:00:00Z</published></entry></feed>`);
      return;
    }
    if (url.pathname === '/hn') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ hits: [{ title: 'Autonomous agent failures', url: `${base}/article`, story_text: 'Public discussion of reliability problems.', objectID: '1', created_at: '2026-01-03T00:00:00Z' }] }));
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
  process.env['WORA_SEARCH_DISABLED'] = 'crossref,wikipedia,hackernews';
});

after(async () => {
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
  rmSync(TMP, { recursive: true, force: true });
});

test('autonomy discovers an objective, creates a cited research mission, and obeys owner pause', { timeout: 120_000 }, async () => {
  const autonomy = await import('./autonomy.js');
  const orchestrator = await import('./orchestrator.js');
  const { getOsDb } = await import('./db.js');
  const WS = 'wora-autonomy-test';

  const initial = autonomy.getAutonomyState(WS);
  assert.equal(initial.enabled, false);
  assert.equal((await autonomy.autonomyTick({ workspaceId: WS, force: true })).acted, false);

  const state = autonomy.setAutonomyEnabled(WS, true, 'owner', 'test enable');
  assert.equal(state.enabled, true);
  const cycle = await autonomy.runDiscoveryCycle({ workspaceId: WS, actor: 'test', topics: ['autonomous agent reliability verification gaps'] });
  assert.ok(cycle.discoveries.length > 0, JSON.stringify(cycle));
  const proposed = cycle.discoveries.find((item) => item.sources.length > 0);
  assert.ok(proposed?.sources[0]?.url.startsWith(base));

  const tick = await autonomy.autonomyTick({ workspaceId: WS, actor: 'test', force: true });
  assert.equal(tick.acted, true, tick.reason);
  assert.ok(tick.missionId?.startsWith('msn_'));
  assert.ok(['completed', 'partial'].includes(tick.dossierStatus ?? ''), tick.dossierStatus);
  const mission = orchestrator.getMissionDetail(WS, tick.missionId!, 'test');
  assert.ok(mission);
  assert.equal(mission.status, 'completed');
  assert.equal((getOsDb().prepare('SELECT requested_by FROM os_missions WHERE id = ?').get(tick.missionId!) as { requested_by: string }).requested_by, 'autonomy');
  const updated = autonomy.listDiscoveries(WS, 20).find((item) => item.id === proposed!.id);
  assert.equal(updated?.status, 'mission_created');
  assert.equal(updated?.missionId, tick.missionId);
  assert.ok(tick.experimentId, 'the research cycle must execute a reproducible experiment');
  const { getExperiment } = await import('./experiment.js');
  const experiment = getExperiment(WS, tick.experimentId!);
  assert.equal(experiment?.verification?.status, 'passed');
  assert.ok(experiment?.followUp?.question);
  assert.ok(tick.followUpDiscoveryId, 'a verified experiment must propose a follow-up research question');
  const followUp = autonomy.listDiscoveries(WS, 20).find((item) => item.id === tick.followUpDiscoveryId);
  assert.equal(followUp?.createdBy, 'research-follow-up');
  assert.ok((followUp?.sources.length ?? 0) >= 1, 'the follow-up must carry public sources');

  const second = await autonomy.autonomyTick({ workspaceId: WS, actor: 'test', force: true });
  assert.equal(second.acted, true, second.reason);
  assert.equal(second.discovery?.id, tick.followUpDiscoveryId, 'the verified follow-up must be selected before unrelated proposals');

  autonomy.setAutonomyEnabled(WS, false, 'owner', 'test pause');
  const paused = await autonomy.autonomyTick({ workspaceId: WS, force: true });
  assert.equal(paused.acted, false);
  assert.match(paused.reason, /pause|disabled/iu);
});

test('discovery topics derive from the active master mission and persisted capability gaps', { timeout: 120_000 }, async () => {
  const autonomy = await import('./autonomy.js');
  const { getOsDb, nowIso } = await import('./db.js');
  const WS = 'wora-autonomy-topics-test';
  const ts = nowIso();
  getOsDb().prepare(`INSERT INTO os_master_missions
    (id, workspace_id, mission_key, title, objective, version, status, phase, budget_usd_month, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, 'active', '', 30, 'test', ?, ?)`)
    .run('mm_topics', WS, 'topics', 'Topics mission', 'Verify autonomous public research source verification', ts, ts);
  getOsDb().prepare(`INSERT INTO os_knowledge
    (id, workspace_id, kind, title, content, confidence, created_at, updated_at)
    VALUES (?, ?, 'failed_approach', ?, ?, 0.4, ?, ?)`)
    .run('kn_topics', WS, 'failed_approach: missing independent verification', 'The previous approach lacked independent verification.', ts, ts);
  const cycle = await autonomy.runDiscoveryCycle({ workspaceId: WS, actor: 'test' });
  assert.ok(cycle.topics.some((topic) => topic.includes('Verify autonomous public research source verification')), JSON.stringify(cycle.topics));
  assert.ok(cycle.topics.some((topic) => topic.includes('missing independent verification')), JSON.stringify(cycle.topics));
});

test('autonomy expands the source set when the first discovered source is unreadable', { timeout: 120_000 }, async () => {
  process.env['WORA_SEARCH_ARXIV_URL'] = `${base}/arxiv-multi`;
  const autonomy = await import('./autonomy.js');
  const WS = 'wora-autonomy-failover-test';
  autonomy.setAutonomyEnabled(WS, true, 'owner', 'test failover');
  const cycle = await autonomy.runDiscoveryCycle({ workspaceId: WS, actor: 'test', topics: ['autonomous agent reliability'] });
  assert.ok(cycle.discoveries.length >= 2, JSON.stringify(cycle));
  const tick = await autonomy.autonomyTick({ workspaceId: WS, actor: 'test', force: true });
  assert.equal(tick.acted, true, tick.reason);
  assert.ok(['completed', 'partial'].includes(tick.dossierStatus ?? ''), tick.dossierStatus);
  const { listResearchDossiers, getResearchDossier } = await import('./research-engine.js');
  const summary = listResearchDossiers(WS, 1)[0];
  assert.ok(summary, 'a dossier must be recorded');
  const dossier = getResearchDossier(WS, summary.id);
  assert.ok(dossier?.sources.some((source) => source.status !== null && source.status >= 400), 'the unreadable source is retained honestly');
  assert.ok(dossier?.sources.some((source) => source.status !== null && source.status < 400), 'secondary retrieval added a readable source');
  assert.ok((dossier?.claims.length ?? 0) >= 1);
});
