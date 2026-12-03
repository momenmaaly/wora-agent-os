import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-capabilities-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
let server: Server;
let base = '';

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/docs') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><head><title>Open agent tool documentation</title></head><body>Public documentation for an open-source agent tool with API and CLI examples.</body></html>');
      return;
    }
    res.writeHead(404); res.end('missing');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(TMP, { recursive: true, force: true });
});

test('capability candidates are evaluated read-only and only readable candidates may be adopted', async () => {
  const capabilities = await import('./capability-discovery.js');
  const { getOsDb, nowIso } = await import('./db.js');
  const WS = 'wora-capability-test';
  const id = 'cap_test_candidate';
  getOsDb().prepare(`INSERT INTO os_capability_candidates (id, workspace_id, name, source_url, kind, status, relevance, security_notes, evidence, decision_reason, created_at, updated_at)
    VALUES (?, ?, 'Public agent docs', ?, 'api-or-documentation', 'discovered', 0.8, '[]', '{}', 'test', ?, ?)`)
    .run(id, WS, `${base}/docs`, nowIso(), nowIso());
  const evaluated = await capabilities.evaluateCapabilityCandidate({ workspaceId: WS, id, fetchImpl: fetch });
  assert.equal(evaluated?.status, 'monitor');
  assert.equal((evaluated?.evidence['probe'] as Record<string, unknown>)['readable'], true);
  const adopted = capabilities.decideCapability({ workspaceId: WS, id, actor: 'owner', decision: 'adopt', reason: 'Readable public documentation reviewed for an isolated trial.' });
  assert.equal(adopted?.status, 'adopted');
  const discoveredId = 'cap_test_unreviewed';
  getOsDb().prepare(`INSERT INTO os_capability_candidates (id, workspace_id, name, source_url, kind, status, relevance, security_notes, evidence, decision_reason, created_at, updated_at)
    VALUES (?, ?, 'Unreviewed candidate', ?, 'public-source', 'discovered', 0.4, '[]', '{}', 'test', ?, ?)`)
    .run(discoveredId, WS, `${base}/docs`, nowIso(), nowIso());
  assert.throws(() => capabilities.decideCapability({ workspaceId: WS, id: discoveredId, actor: 'owner', decision: 'adopt', reason: 'not evaluated' }), /Only an evaluated/u);
});
