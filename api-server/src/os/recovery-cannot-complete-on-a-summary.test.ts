/**
 * A mission cannot record completed when nothing it ran could touch its objective.
 *
 * Block 35 executed three recovery items - "Diagnose and recover: Make the failing
 * test-assertion check in ... pass" - and all three recorded completed. Each was planned
 * by the deterministic planner as a single text.extract_summary task, that task ran, and
 * the mission called itself done. The createMission guard refuses exactly that plan for an
 * objective that says "repair", but a recovery item says "diagnose and recover", which the
 * guard's reading does not match, so the guard never saw it and the record claimed work
 * that changed nothing.
 *
 * The rule here is the outcome rather than the wording: a mission whose job is to change
 * source, and whose plan has no task able to write a file, cannot be complete.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-recovery-lie-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { getOsDb, resetOsDbForTests } = await import('./db.js');
const { getMissionDetail } = await import('./orchestrator.js');
const { registerMasterMission, getActiveMasterMission, addBacklogItem, missionRuntimeTick } = await import('./mission-runtime.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

test('a recovery item planned as a text summary cannot record completed', { timeout: 90_000 }, async () => {
  const ws = 'recovery-lie';
  registerMasterMission(ws, {
    key: 'recovery-lie', title: 'Recovery lie', objective: 'Prove a recovery mission cannot complete on a summary',
    objectives: [{ title: 'Recover', priority: 100, milestones: [], backlog: [] }],
  }, 'test');
  const master = getActiveMasterMission(ws)!;
  const item = addBacklogItem(ws, master.id, {
    title: 'Diagnose and recover: Make the failing test-assertion check in src/os/thing.test.ts pass',
    objective: 'Diagnose and recover: Make the failing test-assertion check in src/os/thing.test.ts pass',
    kind: 'recovery', priority: 100, requiresModel: false, status: 'ready', maxAttempts: 1,
  }, 'test');

  const tick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: true });
  assert.ok(tick.missionId, `no mission was created: ${JSON.stringify(tick).slice(0, 400)}`);
  const detail = getMissionDetail(ws, tick.missionId!)!;
  assert.notEqual(detail.status, 'completed', `a summary mission recorded completed for a recovery item: ${detail.summary}`);
  assert.equal(detail.status, 'failed', `expected failed, got ${detail.status}: ${detail.summary}`);
  assert.match(detail.summary, /no task in its plan could write to a file/u, `the record must name the reason: ${detail.summary}`);

  const completed = getOsDb().prepare("SELECT id FROM os_missions WHERE workspace_id = ? AND status = 'completed'").all(ws) as Array<{ id: string }>;
  assert.deepEqual(completed, [], 'nothing in this workspace may claim the recovery happened');
  assert.ok(item.id);
});

test('a mission whose plan can change source still completes', { timeout: 90_000 }, async () => {
  // The rule must not turn a real repair into a failure: a plan with a writing tool is
  // judged by its tasks, not by the absence of one.
  const ws = 'recovery-honest';
  registerMasterMission(ws, {
    key: 'recovery-honest', title: 'Honest', objective: 'Prove the rule does not block work that can change source',
    objectives: [{ title: 'Work', priority: 100, milestones: [], backlog: [] }],
  }, 'test');
  const master = getActiveMasterMission(ws)!;
  addBacklogItem(ws, master.id, {
    title: 'Write a file into the workspace',
    objective: 'Write the report file into the workspace and summarise what it contains.',
    kind: 'engineering', priority: 100, requiresModel: false, status: 'ready', maxAttempts: 1,
  }, 'test');
  const tick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: true });
  assert.ok(tick.missionId, `no mission was created: ${JSON.stringify(tick).slice(0, 400)}`);
  const detail = getMissionDetail(ws, tick.missionId!)!;
  // Whether it completes depends on the tool, which this test does not control; what it
  // must not do is fail with the new rule's reason.
  assert.doesNotMatch(String(detail.summary ?? ''), /no task in its plan could write to a file/u, detail.summary);
});
