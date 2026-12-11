/**
 * `state/live.json` must say what the store says, and one thing more: a mission
 * whose tasks are all terminal is never written as running. That is the same
 * defect the mission-verdict fix closes, and this file would carry it to the page.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdirSync, rmSync } from 'node:fs';

process.env['WORA_OS_DB'] = ':memory:';
const TEST_WORKSPACE = path.join(os.tmpdir(), `wora-live-state-${process.pid}`);
process.env['WORA_WORKSPACE'] = TEST_WORKSPACE;
mkdirSync(TEST_WORKSPACE, { recursive: true });

const { getOsDb } = await import('./db.js');
const { buildLiveState, settledMissionStatus } = await import('./state-live.js');
const { registerMasterMission, addBacklogItem } = await import('./mission-runtime.js');

const WS = 'wora-live-state';
const now = new Date().toISOString();

before(() => {
  rmSync(TEST_WORKSPACE, { recursive: true, force: true });
  mkdirSync(TEST_WORKSPACE, { recursive: true });
});

function mission(status: string): string {
  const id = `msn_live_${Math.random().toString(16).slice(2, 12)}`;
  getOsDb().prepare(
    'INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, WS, 'Objective for the live state test', status, now, now);
  return id;
}

function task(missionId: string, status: string, detail = '', index = 0): string {
  const id = `tsk_live_${Math.random().toString(16).slice(2, 12)}`;
  getOsDb().prepare(
    'INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, detail, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, missionId, WS, index, 'A task', 'Do the thing', 'code.push', status, detail, now, now);
  return id;
}

test('a running mission whose tasks are all completed is written completed, never running', () => {
  const id = mission('running');
  task(id, 'completed');
  task(id, 'completed', '', 1);

  const state = buildLiveState(WS, { runId: 'run-1', writtenAt: now });
  const written = state.missions.find((entry) => entry.id === id);
  assert.ok(written, 'the mission must be in the file');
  assert.equal(written.status, 'completed', 'all tasks completed, so the mission must not be written as running');
  assert.equal(written.tasks.length, 2);
  assert.equal(written.taskCount, 2);
});

test('a running mission with a task still going stays running', () => {
  const id = mission('running');
  task(id, 'completed');
  task(id, 'running', '', 1);

  const state = buildLiveState(WS, { runId: 'run-1', writtenAt: now });
  assert.equal(state.missions.find((entry) => entry.id === id)?.status, 'running');
});

test('a mission blocked on an approval is written awaiting_approval, not failed and not running', () => {
  const id = mission('running');
  task(id, 'completed');
  task(id, 'blocked', 'awaiting_approval: apr_123', 1);

  const state = buildLiveState(WS, { runId: 'run-1', writtenAt: now });
  assert.equal(state.missions.find((entry) => entry.id === id)?.status, 'awaiting_approval');
});

test('a mission with a failed task is written failed', () => {
  const id = mission('running');
  task(id, 'completed');
  task(id, 'failed', 'verification failed', 1);

  const state = buildLiveState(WS, { runId: 'run-1', writtenAt: now });
  assert.equal(state.missions.find((entry) => entry.id === id)?.status, 'failed');
});

test('the file uses the store\'s own strings and carries the queue and the agents', () => {
  const master = registerMasterMission(WS, {
    key: 'live-state',
    title: 'Live state queue',
    objective: 'Hold one queue item so the file has a queue to show.',
    objectives: [{ title: 'One item', priority: 100, milestones: [], backlog: [] }],
  }, 'test');
  addBacklogItem(WS, master.id, {
    title: 'Front of the queue',
    objective: 'The item a runner would take next.',
    kind: 'verification',
    priority: 100,
    requiresModel: false,
    status: 'ready',
  }, 'test');

  getOsDb().prepare(
    'INSERT INTO os_agents (id, workspace_id, name, role, specialization, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run('agt_live_1', WS, 'Scout', 'worker', 'research', 'active', now, now);
  const working = mission('running');
  const workingTask = task(working, 'running');
  getOsDb().prepare('UPDATE os_tasks SET agent_id = ? WHERE id = ?').run('agt_live_1', workingTask);

  const state = buildLiveState(WS, { runId: 'run-2', writtenAt: '2026-12-11T10:00:00.000Z' });
  assert.equal(state.writtenAt, '2026-12-11T10:00:00.000Z');
  assert.equal(state.runId, 'run-2');
  assert.equal(state.queue.depth, 1);
  const agent = state.agents.find((entry) => entry.name === 'Scout');
  assert.equal(agent?.status, 'active');
});

test('the published file carries no prose: no objective, no task detail, no task title', () => {
  const id = mission('running');
  const secret = 'private objective only he should see';
  getOsDb().prepare('UPDATE os_missions SET objective = ? WHERE id = ?').run(secret, id);
  const detail = 'detail that quotes his own words back';
  task(id, 'completed', detail);

  const state = buildLiveState(WS, { runId: 'run-3', writtenAt: now });
  const serialised = JSON.stringify(state);
  assert.equal(serialised.includes(secret), false, 'the objective must not be published');
  assert.equal(serialised.includes(detail), false, 'the task detail must not be published');
  assert.equal(serialised.includes('A task'), false, 'a task title must not be published');
  const written = state.missions.find((entry) => entry.id === id);
  assert.ok(written);
  assert.deepEqual(Object.keys(written).sort(), ['id', 'status', 'taskCount', 'tasks', 'updatedAt']);
  const firstTask = written.tasks[0];
  assert.ok(firstTask, 'the task is in the file');
  assert.deepEqual(Object.keys(firstTask).sort(), ['id', 'status', 'tool']);
});

test('settledMissionStatus says nothing while a task can still move', () => {
  assert.equal(settledMissionStatus([]), null);
  assert.equal(settledMissionStatus([{ status: 'assigned', detail: '' }]), null);
  assert.equal(settledMissionStatus([{ status: 'completed', detail: '' }, { status: 'planned', detail: '' }]), null);
  assert.equal(settledMissionStatus([{ status: 'cancelled', detail: '' }]), 'failed');
});
