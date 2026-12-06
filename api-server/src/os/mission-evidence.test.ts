/**
 * WORA OS — terminal evidence tests.
 *
 * The point of this module is that a mission which dies with the process, or is
 * cancelled by the owner, still leaves a record. These tests check the record
 * exists, is written once, and never replaces a real deliverable.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-mission-evidence-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_EXT_KEY_FILE'] = path.join(TMP, 'ext.key');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { recordTerminalEvidence, missionsWithoutEvidence } = await import('./mission-evidence.js');
const { getOsDb } = await import('./db.js');

let counter = 0;
function mission(workspaceId: string, status = 'failed'): string {
  counter += 1;
  const id = `mis-test-${counter}`;
  const stamp = new Date().toISOString();
  getOsDb().prepare('INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, workspaceId, 'Do a thing that will be interrupted', status, stamp, stamp);
  getOsDb().prepare('INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, detail, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)')
    .run(`${id}-t1`, id, workspaceId, 'First task', 'Do the first part', 'analysis', 'blocked', 'interrupted_by_restart — resume the mission to re-execute this task', stamp, stamp);
  return id;
}

after(() => rmSync(TMP, { recursive: true, force: true }));

test('a mission that died mid-flight gets an artifact and outcome evidence', () => {
  const ws = 'wora-evidence-interrupt';
  const id = mission(ws);
  const before = missionsWithoutEvidence(ws, '2000-01-01T00:00:00.000Z');
  assert.equal(before.length, 1);
  assert.equal(before[0]!.hasArtifact, false);

  const record = recordTerminalEvidence({ workspaceId: ws, missionId: id, reason: 'interrupted_by_process_restart' });
  assert.ok(record);
  assert.equal(record!.created, true);

  const artifact = getOsDb().prepare('SELECT name, kind, content FROM os_artifacts WHERE mission_id = ?').all(id) as Array<Record<string, string>>;
  assert.equal(artifact.length, 1);
  assert.equal(artifact[0]!['kind'], 'report');
  assert.match(String(artifact[0]!['content']), /interrupted_by_process_restart/u);
  assert.match(String(artifact[0]!['content']), /interrupted_by_restart/u);

  const row = getOsDb().prepare('SELECT artifact_id, outcome_evidence FROM os_missions WHERE id = ?').get(id) as Record<string, string>;
  assert.equal(row['artifact_id'], record!.artifactId);
  assert.match(String(row['outcome_evidence']), /interrupted_by_process_restart/u);

  assert.equal(missionsWithoutEvidence(ws, '2000-01-01T00:00:00.000Z').length, 0);
});

test('a second call does not write a second artifact', () => {
  const ws = 'wora-evidence-idempotent';
  const id = mission(ws, 'cancelled');
  const first = recordTerminalEvidence({ workspaceId: ws, missionId: id, reason: 'cancelled_by_owner' });
  const second = recordTerminalEvidence({ workspaceId: ws, missionId: id, reason: 'cancelled_by_owner' });
  assert.equal(first!.created, true);
  assert.equal(second!.created, false);
  const count = getOsDb().prepare('SELECT COUNT(*) AS n FROM os_artifacts WHERE mission_id = ?').get(id) as { n: number };
  assert.equal(Number(count.n), 1);
});

test('a real deliverable is never replaced', () => {
  const ws = 'wora-evidence-existing';
  const id = mission(ws, 'completed');
  const stamp = new Date().toISOString();
  getOsDb().prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('art-real', id, ws, `mission-${id}.md`, 'report', '# real deliverable', stamp);
  const record = recordTerminalEvidence({ workspaceId: ws, missionId: id, reason: 'cancelled_by_owner' });
  assert.equal(record!.created, false);
  assert.equal(record!.artifactId, 'art-real');
  const artifact = getOsDb().prepare('SELECT content FROM os_artifacts WHERE mission_id = ?').all(id) as Array<Record<string, string>>;
  assert.equal(artifact.length, 1);
  assert.equal(artifact[0]!['content'], '# real deliverable');
});

test('an unknown mission is a no-op', () => {
  assert.equal(recordTerminalEvidence({ workspaceId: 'wora-evidence-none', missionId: 'mis-does-not-exist', reason: 'x' }), null);
});
