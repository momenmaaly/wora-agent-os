/**
 * WORA OS — a restart resumes the mission it killed, in place.
 *
 * Boot recovery marks a mission that was mid-flight when the process died as
 * failed, and leaves a marker in its summary. That marker is the only thing
 * separating a restart from a real failure, and the runtime must answer it by
 * resuming the same mission, so the tasks it had already completed are kept.
 * Replacing the mission re-plans the item and runs finished work a second time.
 *
 * This drives the reconciliation path directly instead of racing a live worker,
 * so the behaviour is pinned rather than sampled.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-restart-resume-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { getOsDb, newId, nowIso } = await import('./db.js');
const { markInterruptedMissions } = await import('./orchestrator.js');
const { checkpointTask } = await import('./task-queue.js');
const { registerMasterMission, listBacklog, missionRuntimeTick } = await import('./mission-runtime.js');

test('a restart resumes the killed mission in place and keeps the task it had finished', { timeout: 90_000 }, async () => {
  const ws = 'restart-resume';
  const master = registerMasterMission(ws, {
    key: 'restart-resume',
    title: 'Restart resume',
    objective: 'Prove that a restart resumes the mission it killed instead of replacing it.',
    objectives: [{
      title: 'Restart recovery',
      priority: 100,
      milestones: [{ title: 'Item completes', acceptance: ['Evidence recorded'] }],
      backlog: [{
        title: 'Interrupted item',
        objective: 'Summarize the interrupted item for restart recovery.',
        kind: 'verification', track: 'generic', priority: 100, milestoneIndex: 0,
      }],
    }],
  }, 'owner');

  const created = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  assert.equal(created.action, 'created');
  const missionId = created.missionId!;
  const db = getOsDb();
  const planned = db.prepare('SELECT * FROM os_tasks WHERE mission_id = ? ORDER BY order_index').all(missionId) as Array<Record<string, string | number>>;
  assert.equal(planned.length, 1, `expected the deterministic single-step plan, got ${JSON.stringify(planned)}`);
  const firstId = String(planned[0]!['id']);

  // A second step in the same plan, the way a plan row is shaped: same tool, one
  // order later, depending on the first.
  const secondId = newId('tsk');
  const ts = nowIso();
  db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, agent_id, depends_on, acceptance, tool, tool_input, fallback_tools, input_bindings, detail, created_at, updated_at)
    SELECT ?, mission_id, workspace_id, 1, 'Second step of the interrupted item', objective, specialization, 'created', agent_id, ?, acceptance, tool, ?, fallback_tools, input_bindings, 'Second step.', ?, ?
    FROM os_tasks WHERE id = ?`)
    .run(secondId, JSON.stringify([firstId]), JSON.stringify({ text: 'Second step of the interrupted item for restart recovery.', sentences: 3 }), ts, ts, firstId);

  // The state a killed process leaves behind: the first step's work had finished
  // and its checkpoint was written, but the task row and the mission never got
  // updated; the second step was mid-run.
  const finished = { id: firstId };
  const finishedRun = newId('run');
  db.prepare("INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at, finished_at, summary, evidence) VALUES (?, ?, ?, ?, 'completed', ?, ?, '', '[]')")
    .run(finishedRun, finished.id, missionId, ws, nowIso(), nowIso());
  checkpointTask({ workspaceId: ws, taskId: finished.id, missionId, runId: finishedRun, attempt: 1, status: 'completed', checkpoint: { tool: 'finished before the restart' } });
  const killed = { id: secondId };
  const killedRun = newId('run');
  db.prepare("INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at) VALUES (?, ?, ?, ?, 'running', ?)")
    .run(killedRun, killed.id, missionId, ws, nowIso());
  db.prepare("UPDATE os_tasks SET status = 'running', updated_at = ? WHERE id = ?").run(nowIso(), killed.id);

  // Real boot recovery, exactly as the process does it on the way back up.
  assert.equal(markInterruptedMissions(ws), 1, 'boot recovery must mark the mid-flight mission');
  const interrupted = db.prepare('SELECT status, summary FROM os_missions WHERE id = ?').get(missionId) as { status: string; summary: string };
  assert.equal(interrupted.status, 'failed');
  assert.match(interrupted.summary, /process restart/iu);

  // Reconciliation answers the restart by resuming the same mission.
  const reconciled = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  assert.equal(reconciled.reconciled.resumed, 1, JSON.stringify(reconciled.reconciled));
  assert.equal(reconciled.reconciled.retried, 0, `a restart is not a retry-and-replace failure: ${JSON.stringify(reconciled.reconciled)}`);
  const item = listBacklog(ws, master.id)[0]!;
  assert.equal(item.missionId, missionId, 'the item keeps the mission the restart interrupted');
  assert.equal(item.status, 'running');
  assert.equal((db.prepare('SELECT status FROM os_missions WHERE id = ?').get(missionId) as { status: string }).status, 'running');
  assert.equal(
    Number((db.prepare('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ?').get(ws) as { n: number }).n),
    1, 'a restart must not create a replacement mission',
  );
  const events = db.prepare('SELECT event FROM os_master_mission_events WHERE master_id = ?').all(master.id) as Array<{ event: string }>;
  assert.ok(events.some((event) => event.event === 'backlog.resumed'), JSON.stringify(events));
  assert.ok(!events.some((event) => event.event === 'backlog.retry'), `a restart must not be retried as a failure: ${JSON.stringify(events)}`);

  // The resumed mission keeps the work that had finished and runs the rest.
  for (let tick = 0; tick < 5; tick += 1) {
    const state = db.prepare('SELECT status FROM os_missions WHERE id = ?').get(missionId) as { status: string };
    if (state.status === 'completed') break;
    await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: true });
  }
  const final = db.prepare('SELECT status FROM os_missions WHERE id = ?').get(missionId) as { status: string };
  assert.equal(final.status, 'completed', 'the resumed mission must reach completion under the same mission id');
  const finishedRuns = db.prepare('SELECT COUNT(*) AS n FROM os_runs WHERE task_id = ?').get(finished.id) as { n: number };
  assert.equal(Number(finishedRuns.n), 1, 'the task that had already finished must not run a second time');
  const finishedTask = db.prepare('SELECT status, detail FROM os_tasks WHERE id = ?').get(finished.id) as { status: string; detail: string };
  assert.equal(finishedTask.status, 'completed');
  assert.match(finishedTask.detail, /recovered_from_completed_checkpoint/);
  const killedRuns = db.prepare('SELECT status FROM os_runs WHERE task_id = ? ORDER BY started_at').all(killed.id) as Array<{ status: string }>;
  assert.ok(killedRuns.some((run) => run.status === 'interrupted'), `the killed attempt stays recorded honestly: ${JSON.stringify(killedRuns)}`);
  assert.ok(killedRuns.some((run) => run.status === 'completed'), `the unfinished task runs again and completes: ${JSON.stringify(killedRuns)}`);
  assert.equal(listBacklog(ws, master.id)[0]!.status, 'completed');

  rmSync(TMP, { recursive: true, force: true });
});
