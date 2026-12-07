/**
 * A mission planned by the deterministic fallback because the provider failed
 * must be recorded as degraded, never as verified or converged, and the record
 * must name the provider, model and HTTP status.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-degraded-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
process.env['WORA_PLANNER_RETRY_ATTEMPTS'] = '1';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createPlannedMission, executeMission } = await import('./orchestrator.js');
const { getOsDb } = await import('./db.js');

const WS = 'wora-degraded-test';
let server: Server;

before(async () => {
  server = createServer((req, res) => {
    req.resume();
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 503, message: 'This model is currently experiencing high demand.' } }));
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => { server.once('listening', () => { resolve(); }); });
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  process.env['WORA_PLANNER_PROVIDER'] = 'google';
  process.env['WORA_PLANNER_BASE_URL'] = `http://127.0.0.1:${port}`;
  process.env['GEMINI_API_KEY'] = 'test-key';
});

after(() => { server?.close(); rmSync(TMP, { recursive: true, force: true }); });

test('a mission planned after a provider failure is degraded, not verified', async () => {
  const { missionId, planner } = await createPlannedMission({ workspaceId: WS, objective: 'Summarize a short operational note', actor: 'test' });
  assert.equal(planner.source, 'deterministic');
  assert.equal(planner.fallbackReason, 'provider_error');

  await executeMission(missionId, 'test');

  const row = getOsDb().prepare('SELECT status, outcome_status, convergence_components_missing, summary FROM os_missions WHERE id = ?')
    .get(missionId) as { status?: string; outcome_status?: string; convergence_components_missing?: string | null; summary?: string };
  assert.equal(row.outcome_status, 'degraded', 'a provider-failed plan must not be reported as verified');
  assert.doesNotMatch(String(row.convergence_components_missing ?? ''), /degraded/u, 'the missing-components column must hold components only, never the degradation marker');
  assert.match(String(row.summary ?? ''), /provider_error/u, 'the record must name the fallback reason');
  assert.match(String(row.summary ?? ''), /google gemini-2\.5-flash/u, 'the record must name the provider and model');
  assert.match(String(row.summary ?? ''), /HTTP 503/u, 'the record must carry the HTTP status');
});
