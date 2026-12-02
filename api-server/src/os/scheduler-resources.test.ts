import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-scheduler-resources-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_OS_WORKER_INTERVAL_MS'] = '1000';

const { bootstrapAsiProgram } = await import('./asi-program.js');
const { setAutonomyEnabled } = await import('./autonomy.js');
const { createMission, markInterruptedMissions } = await import('./orchestrator.js');
const { listResearchCycles } = await import('./research-loop.js');
const { runWorkerOnce } = await import('./worker.js');
const { resetOsDbForTests } = await import('./db.js');
const {
  beginSchedulerTick, finishSchedulerTick, resourceObservability, resourcePressure, schedulerTickStatus,
} = await import('./scheduler-ticks.js');

after(() => {
  resetOsDbForTests();
  rmSync(TMP, { recursive: true, force: true });
});

test('scheduler ticks distinguish not started, alive, executing and stale without a lease', () => {
  const ws = 'scheduler-liveness-test';
  assert.equal(schedulerTickStatus(ws, 10_000).liveness, 'not_started');

  const started = beginSchedulerTick({ workspaceId: ws, schedulerId: 'test-scheduler', workerBootId: 'boot-a', nowMs: 10_000 });
  assert.equal(schedulerTickStatus(ws, 10_100).liveness, 'alive');
  const completed = finishSchedulerTick({ tickId: started.tickId, workspaceId: ws, status: 'completed', work: { attempted: ['msn-1'], completed: ['msn-1'] }, nowMs: 10_200 });
  assert.ok(completed);
  const executing = schedulerTickStatus(ws, 10_300);
  assert.equal(executing.liveness, 'executing');
  assert.equal(executing.completedTicks, 1);
  assert.equal(executing.restartCount, 1);
  assert.match(executing.latest?.outcome ?? '', /attempted=1/u);

  const idle = beginSchedulerTick({ workspaceId: ws, schedulerId: 'test-scheduler', workerBootId: 'boot-b', nowMs: 11_000 });
  finishSchedulerTick({ tickId: idle.tickId, workspaceId: ws, status: 'completed', work: {}, nowMs: 11_100 });
  const alive = schedulerTickStatus(ws, 11_200);
  assert.equal(alive.liveness, 'alive');
  assert.equal(alive.restartCount, 2);
  assert.match(alive.notes.join(' '), /alive but/u);

  const stale = schedulerTickStatus(ws, 20_000);
  assert.equal(stale.liveness, 'stale');
  assert.match(stale.notes.join(' '), /stale after/u);
});

test('resource observability records worker metrics, trends and unavailable measurements', () => {
  const ws = 'scheduler-resource-test';
  const first = beginSchedulerTick({ workspaceId: ws, schedulerId: 'test-scheduler', workerBootId: 'boot-a', nowMs: 30_000 });
  finishSchedulerTick({ tickId: first.tickId, workspaceId: ws, status: 'completed', work: { researchActed: true }, nowMs: 30_500 });
  const second = beginSchedulerTick({ workspaceId: ws, schedulerId: 'test-scheduler', workerBootId: 'boot-a', nowMs: 31_000 });
  finishSchedulerTick({ tickId: second.tickId, workspaceId: ws, status: 'completed', work: { researchActed: true }, nowMs: 31_500 });

  const observability = resourceObservability(ws, 32_000);
  assert.equal(observability.source, 'latest-scheduler-tick');
  assert.ok(observability.worker);
  assert.ok(observability.worker!.rssBytes && observability.worker!.rssBytes > 0);
  assert.ok(observability.worker!.cpuUserMs !== null);
  assert.ok(observability.worker!.diskFreeBytes !== null);
  assert.ok(observability.worker!.dbBytes !== null);
  assert.ok(observability.worker!.researchActiveCycles !== null);
  assert.ok(observability.worker!.aiRequestsToday !== null);
  assert.equal(observability.trend?.sampleCount, 2);
  assert.ok(observability.trend!.cpuMsDelta !== null);
  assert.equal(observability.pressure.blocked, false);
  assert.ok(Array.isArray(observability.unavailable));
});

test('resource pressure pauses autonomous work safely and recovery resumes without losing the mission', async () => {
  const ws = 'scheduler-pressure-test';
  bootstrapAsiProgram({ workspaceId: ws, actor: 'test' });
  setAutonomyEnabled(ws, true, 'test', 'resource pressure test');
  const missionId = createMission({ workspaceId: ws, objective: 'Resource pressure recovery fixture', actor: 'test', requestedBy: 'autonomy' });
  assert.equal(markInterruptedMissions(ws), 1);
  const beforeCycles = listResearchCycles(ws).length;

  const previous = process.env['WORA_RESOURCE_MAX_RSS_MB'];
  process.env['WORA_RESOURCE_MAX_RSS_MB'] = '1';
  try {
    const pressure = resourcePressure(ws);
    assert.equal(pressure.blocked, true);
    assert.match(pressure.reasons.join(' '), /resident memory/u);
    const held = await runWorkerOnce({ workspaceId: ws, actor: 'test', maxMissions: 1 });
    assert.ok(held.resourceStopped.includes('workspace'), JSON.stringify(held));
    assert.ok(held.resourceStopped.includes(missionId), JSON.stringify(held));
    assert.ok((held.work.resourceHeld ?? []).length > 0);
    assert.equal(listResearchCycles(ws).length, beforeCycles, 'resource pressure must not start a research cycle');
    const tick = schedulerTickStatus(ws);
    assert.match(tick.latest?.outcome ?? '', /resourceStopped/u);
  } finally {
    if (previous === undefined) delete process.env['WORA_RESOURCE_MAX_RSS_MB'];
    else process.env['WORA_RESOURCE_MAX_RSS_MB'] = previous;
  }

  const recovered = await runWorkerOnce({ workspaceId: ws, actor: 'test', maxMissions: 1 });
  assert.ok(recovered.attempted.includes(missionId), JSON.stringify(recovered));
  assert.ok(recovered.completed.includes(missionId), JSON.stringify(recovered));
  assert.equal(schedulerTickStatus(ws).liveness, 'executing');
});
