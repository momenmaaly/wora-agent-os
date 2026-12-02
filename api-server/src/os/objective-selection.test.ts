import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-objective-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';

const discovery = (id: string, objective: string, url: string, score = 0.5) => ({
  id, workspaceId: 'wora-objective-test', objective, status: 'proposed' as const, score,
  rationale: 'public signal', evidence: [], missionId: null, createdBy: 'test',
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  sources: [{ providerId: 'test', title: objective, url, snippet: 'unresolved problem and benchmark gap', publishedAt: new Date().toISOString(), score, id: `src_${id}`, digest: 'a'.repeat(64) }],
});

test('objective selection scores candidates deterministically and records the decision', async () => {
  const { scoreDiscovery, selectObjective, listObjectiveDecisions } = await import('./objective-selection.js');
  const candidates = [
    discovery('dsc_a', 'Investigate a benchmark gap in autonomous agents', 'https://example.test/a', 0.4),
    discovery('dsc_b', 'Investigate a low-signal topic', 'https://example.test/b', 0.1),
  ];
  const scored = candidates.map((item) => scoreDiscovery('wora-objective-test', item));
  assert.ok(scored.every((item) => item.total >= 0 && item.total <= 1));
  const result = selectObjective({ workspaceId: 'wora-objective-test', discoveries: candidates, actor: 'test' });
  assert.equal(result.selected?.id, 'dsc_a');
  assert.equal(result.decision.selectedDiscoveryId, 'dsc_a');
  assert.equal(listObjectiveDecisions('wora-objective-test').length, 1);
  assert.equal(listObjectiveDecisions('another-workspace').length, 0);
  rmSync(TMP, { recursive: true, force: true });
});
