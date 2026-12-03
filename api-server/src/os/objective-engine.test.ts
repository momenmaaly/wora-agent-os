import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-objective-engine-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
const WS = 'objective-engine-test';

test('objective engine generates from discoveries, gaps and failures, then selects the best', async () => {
  const { getOsDb, newId, nowIso } = await import('./db.js');
  const { recordKnowledge } = await import('./knowledge.js');
  const db = getOsDb();
  const now = nowIso();
  db.prepare(`INSERT INTO os_discoveries (id, workspace_id, objective, status, score, rationale, evidence, sources, mission_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 'proposed', 0.7, ?, ?, ?, NULL, 'test', ?, ?)`)
    .run(newId('dsc'), WS, 'Investigate an unreliable benchmark result', 'Public benchmark signal', JSON.stringify([{ url: 'https://example.org/a' }]),
      JSON.stringify([{ id: 's1', providerId: 'crossref', title: 'Benchmark study', url: 'https://example.org/a', snippet: 'A benchmark problem', publishedAt: '2026-01-01', score: 0.7 }]), now, now);
  recordKnowledge({ workspaceId: WS, kind: 'hypothesis', title: 'Unknown failure mode', content: 'A research gap remains unresolved.', provenance: 'test', confidence: 0.4 });
  recordKnowledge({ workspaceId: WS, kind: 'failed_approach', title: 'Browser timeout path', content: 'The prior browser source timed out and should not be retried unchanged.', provenance: 'test', confidence: 0.6 });

  const { generateObjectives, listAutonomousObjectives, selectNextObjective, objectiveSnapshot } = await import('./objective-engine.js');
  const created = generateObjectives(WS, 'test');
  assert.ok(created.length >= 3, JSON.stringify(created));
  assert.ok(created.some((objective) => objective.source === 'discovery'));
  assert.ok(created.some((objective) => objective.source === 'knowledge_gap'));
  assert.ok(created.some((objective) => objective.source === 'failed_approach'));
  assert.equal(generateObjectives(WS, 'test').length, 0, 'generation must dedupe persisted objectives');

  const selection = selectNextObjective(WS, 'test');
  assert.ok(selection.selected);
  assert.equal(selection.selected?.status, 'selected');
  assert.equal(listAutonomousObjectives(WS, 50, 'selected').length, 1);
  const snapshot = objectiveSnapshot(WS);
  assert.equal(snapshot.counts['selected'], 1);
  assert.ok(snapshot.limitations.length > 0);
});

process.once('beforeExit', () => rmSync(TMP, { recursive: true, force: true }));
