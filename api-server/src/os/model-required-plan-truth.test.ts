/**
 * A model-required item cannot complete on a plan the deterministic planner wrote.
 *
 * This is the truth condition behind the 14 December block: a mission to "propose how
 * Wora Global works and how its interface is shaped" reached completed after one
 * text.extract_summary task, because the item required a model and the plan that ran was
 * the fallback. The count said work; the record said nothing.
 *
 * The test runs the real path - a queued item that requires a model, a configured provider
 * that refuses every connection, so the planner falls back - and fails if any mission
 * reaches a completed outcome.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-plan-truth-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { getOsDb, resetOsDbForTests } = await import('./db.js');
const { getMissionDetail } = await import('./orchestrator.js');
const { registerMasterMission, missionRuntimeTick } = await import('./mission-runtime.js');
const { currentCommit } = await import('./execution-budget.js');

const WS = 'plan-truth';

test('a model-required item never reaches a completed outcome on a deterministic plan', { timeout: 120_000 }, async () => {
  const master = registerMasterMission(WS, {
    key: 'plan-truth', title: 'Plan truth',
    objective: 'Prove that a model-required item cannot complete on a deterministic plan.',
    objectives: [{
      title: 'Model work', priority: 100, milestones: [],
      backlog: [{ title: 'Propose how the thing works', objective: 'Propose how Wora Global works and how its interface is shaped, as a proposal a stranger could check.', kind: 'research', track: 'generic', priority: 200, requiresModel: true }],
    }],
  }, 'test');

  // A provider that is configured - so the item passes the model gate - and refuses every
  // connection, so the planner falls back to the deterministic plan. That is the shape of
  // the failure this guards: a model-required item that runs anyway.
  const saved = { ...process.env };
  process.env['WORA_PLANNER_PROVIDER'] = 'openai-compatible';
  process.env['WORA_PLANNER_BASE_URL'] = 'http://127.0.0.1:9/v1';
  process.env['WORA_PLANNER_MODEL'] = 'test-model';
  process.env['WORA_PLANNER_API_KEY'] = 'test-key';
  try {
    const tick = await missionRuntimeTick({ workspaceId: WS, masterId: master.id, actor: 'test', execute: true });
    assert.ok(tick.missionId, `no mission was created: ${JSON.stringify(tick).slice(0, 400)}`);
    const detail = getMissionDetail(WS, tick.missionId!)!;
    assert.notEqual(detail.status, 'completed', `a model-required item completed on a deterministic plan: ${detail.summary}`);
    assert.equal(detail.status, 'failed', `expected failed, got ${detail.status}`);
    assert.match(detail.summary, /deterministic planner/u, `the record must name the fallback: ${detail.summary}`);

    // And the failure is stamped with the commit that produced it. The consecutive-failure
    // breaker counts only failures from the running commit, so a row written without one
    // would be read as stale and could never arm it: the stamp is what keeps the breaker
    // pointed at the code under test rather than at history.
    const stamped = getOsDb().prepare('SELECT commit_sha FROM os_missions WHERE id = ?').get(tick.missionId!) as { commit_sha?: string };
    assert.equal(stamped.commit_sha, currentCommit(), 'a terminal mission must record the commit it failed on');

    // And nothing anywhere in the store says the work was done.
    const completed = getOsDb().prepare("SELECT id FROM os_missions WHERE workspace_id = ? AND status = 'completed'").all(WS) as Array<{ id: string }>;
    assert.deepEqual(completed, [], 'no mission in this workspace may reach completed on a deterministic plan');
  } finally {
    for (const key of ['WORA_PLANNER_PROVIDER', 'WORA_PLANNER_BASE_URL', 'WORA_PLANNER_MODEL', 'WORA_PLANNER_API_KEY']) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test.after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });
