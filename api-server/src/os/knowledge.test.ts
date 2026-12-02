import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-knowledge-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';

test('knowledge keeps kinds and provenance distinct and defaults to candidate', async () => {
  const { recordKnowledge, listKnowledge, knowledgeSnapshot, recordDossierKnowledge } = await import('./knowledge.js');
  const observation = recordKnowledge({ workspaceId: 'wora-knowledge-test', kind: 'observation', title: 'Observed latency', content: 'A public benchmark reported 120 ms.', provenance: 'source:https://example.test/report', confidence: 0.4 });
  const hypothesis = recordKnowledge({ workspaceId: 'wora-knowledge-test', kind: 'hypothesis', title: 'Latency hypothesis', content: 'Lower latency may improve completion.', provenance: 'analysis', confidence: 0.3 });
  const fact = recordKnowledge({ workspaceId: 'wora-knowledge-test', kind: 'verified_fact', title: 'Do not self-verify', content: 'This record is only a candidate.', provenance: 'test', confidence: 0.9 });
  assert.equal(observation.status, 'candidate');
  assert.equal(hypothesis.status, 'candidate');
  assert.equal(fact.status, 'candidate', 'a caller cannot mark a fact verified by writing the kind');
  assert.equal(listKnowledge('wora-knowledge-test', { kind: 'observation' }).length, 1);
  assert.equal(listKnowledge('wora-knowledge-test', { query: 'latency' }).length, 2);
  assert.equal(listKnowledge('another-workspace').length, 0);
  assert.equal(knowledgeSnapshot('wora-knowledge-test').counts['observation'], 1);
  const dossier = recordDossierKnowledge({ workspaceId: 'wora-knowledge-test', dossierId: 'rdos_test', objective: 'Test objective', sourceCount: 2, claimCount: 1, unansweredCount: 1, sourceUrls: ['https://example.test/a'], actor: 'test' });
  assert.ok(dossier.length >= 2);
  assert.ok(dossier.every((record) => record.status === 'candidate'));
  rmSync(TMP, { recursive: true, force: true });
});
