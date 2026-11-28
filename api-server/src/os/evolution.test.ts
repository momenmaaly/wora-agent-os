import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-evolution-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
process.env['WORA_CLOUD_PROVIDER'] = 'process';
process.env['WORA_CLOUD_ALLOW_PROCESS_PROVIDER'] = '1';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createMission, executeMission } = await import('./orchestrator.js');
const { listLessons, evolveLessonCandidate, rollbackLessonCandidate, getLesson, listLessonEvents } = await import('./lessons.js');
const { listMemories } = await import('./memory.js');

const WS = 'wora-evolution-test';

test('a verified lesson candidate passes the benchmark gate, is promoted, then rolls back', { timeout: 120_000 }, async () => {
  const missionId = createMission({ workspaceId: WS, objective: 'Inspect my computer and identify potential problems', actor: 'test' });
  await executeMission(missionId, 'test');
  const candidate = listLessons(WS, { status: 'candidate' })[0];
  assert.ok(candidate, 'the verified mission must produce a candidate lesson');
  const result = await evolveLessonCandidate(WS, candidate.id, 'operator');
  assert.equal(result.promoted, true, result.reason);
  assert.equal(result.lesson.status, 'promoted');
  assert.equal(result.benchmark.summary.failed, 0);
  assert.ok(result.benchmark.summary.passed > 0);
  assert.ok(result.lesson.evidence.some((entry) => (entry as Record<string, unknown>)['benchmarkRunId'] === result.benchmark.id));
  assert.equal(listMemories(WS, { scope: 'semantic' }).length, 1);
  assert.deepEqual(listLessonEvents(WS, candidate.id).map((event) => event.action), ['candidate', 'evaluate', 'evolve', 'promote']);
  const rolledBack = rollbackLessonCandidate(WS, candidate.id, 'admin', 'candidate regressed');
  assert.equal(rolledBack.status, 'revoked');
  assert.equal(listMemories(WS, { scope: 'semantic' }).length, 0);
  assert.equal(getLesson(WS, candidate.id)?.status, 'revoked');
  assert.equal(listLessonEvents(WS, candidate.id).at(-1)?.action, 'rollback');
});

test('a candidate without verified evidence cannot enter the evolution gate', async () => {
  const { getOsDb } = await import('./db.js');
  const now = new Date().toISOString();
  getOsDb().prepare(`INSERT INTO os_lessons (id, workspace_id, mission_id, task_id, title, content, evidence, status, confidence, version, provenance, created_by, created_at, updated_at)
    VALUES ('lsn_evolve_fake', ?, NULL, NULL, 'Fake', 'A proposed improvement without verified evidence.', '[]', 'candidate', 0.1, 1, 'manual', 'test', ?, ?)`)
    .run(WS, now, now);
  await assert.rejects(() => evolveLessonCandidate(WS, 'lsn_evolve_fake', 'operator'), /enough verified evidence/);
  assert.equal(getLesson(WS, 'lsn_evolve_fake')?.status, 'candidate');
});

process.once('beforeExit', () => rmSync(TMP, { recursive: true, force: true }));
