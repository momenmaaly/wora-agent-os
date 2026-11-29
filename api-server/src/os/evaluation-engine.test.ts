import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-evaluation-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');

test('mission evaluation derives scores from persisted runs and learns from failures', async () => {
  const { createMission, getMissionDetail } = await import('./orchestrator.js');
  const { getOsDb, newId, nowIso } = await import('./db.js');
  const missionId = createMission({
    workspaceId: 'evaluation-test', actor: 'test', objective: 'Evaluate a failed retrieval honestly',
    plan: [{ title: 'Read a source', objective: 'Read the source', specialization: 'research', tool: 'web.fetch_read', toolInput: { url: 'https://example.org' }, dependsOn: [], acceptance: ['Source read'], detail: 'test task' }],
  });
  const detail = getMissionDetail('evaluation-test', missionId)!;
  const task = detail.tasks[0]!;
  const db = getOsDb();
  db.prepare("UPDATE os_missions SET status = 'completed', outcome_status = 'unverified' WHERE id = ?").run(missionId);
  db.prepare(`INSERT INTO os_runs (id, task_id, mission_id, workspace_id, agent_id, status, started_at, finished_at, summary, evidence, issues, attempt)
    VALUES (?, ?, ?, ?, NULL, 'failed', ?, ?, 'network request failed', '[]', ?, 1)`)
    .run(newId('run'), task.id, missionId, 'evaluation-test', nowIso(), nowIso(), JSON.stringify(['browser navigation timeout']));

  const { evaluateMission, listMissionEvaluations, evaluateSystem, listSystemEvaluations } = await import('./evaluation-engine.js');
  const evaluation = evaluateMission({ workspaceId: 'evaluation-test', missionId, actor: 'test' });
  assert.equal(evaluation.missionId, missionId);
  assert.equal(evaluation.outcomeStatus, 'unverified');
  assert.ok(evaluation.overall >= 0 && evaluation.overall <= 1);
  assert.equal(evaluation.failures.length, 1);
  assert.equal(evaluation.failures[0]?.classification, 'infrastructure');
  assert.equal(evaluation.version, 1);
  assert.equal(listMissionEvaluations('evaluation-test', missionId).length, 1);

  const knowledge = db.prepare("SELECT COUNT(*) AS n FROM os_knowledge WHERE workspace_id = ? AND kind = 'failed_approach'").get('evaluation-test') as { n: number };
  assert.equal(Number(knowledge.n), 1);

  const system = evaluateSystem('evaluation-test', 'test');
  assert.ok(system.overall >= 0 && system.overall <= 1);
  assert.equal(system.counts.missions, 1);
  assert.equal(system.version, 1);
  assert.equal(listSystemEvaluations('evaluation-test').length, 1);
  const second = evaluateSystem('evaluation-test', 'test');
  assert.equal(second.version, 2);
});

process.once('beforeExit', () => rmSync(TMP, { recursive: true, force: true }));
