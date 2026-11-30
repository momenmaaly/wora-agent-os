import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-readiness-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['GEMINI_API_KEY'] = 'readiness-test-secret-that-must-not-leak';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { operationalReadiness } = await import('./operational-readiness.js');
const { bootstrapAsiProgram } = await import('./asi-program.js');
const { setAutonomyEnabled } = await import('./autonomy.js');
const { heartbeatContinuousTest, pauseOperations, resumeOperations, stopOperations } = await import('./operations.js');
const { beginResearchCycle, getResearchWorkspaceLease, listResearchCycles, researchLoopTick } = await import('./research-loop.js');
const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');

const WS = 'wora-readiness-test';

after(() => {
  resetOsDbForTests();
  rmSync(TMP, { recursive: true, force: true });
});

function statusOf(report: Awaited<ReturnType<typeof operationalReadiness>>, id: string): string {
  return report.items.find((entry) => entry.id === id)?.status ?? 'missing';
}

function holdMissionLease(workspaceId: string): void {
  const db = getOsDb();
  const missionId = newId('msn');
  const ts = nowIso();
  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, summary, created_at, updated_at)
    VALUES (?, ?, ?, 'running', 'owner', '', ?, ?)`).run(missionId, workspaceId, 'Readiness scheduler lease fixture', ts, ts);
  db.prepare(`INSERT INTO os_mission_leases (mission_id, workspace_id, owner_id, acquired_at, heartbeat_at, expires_at, updated_at)
    VALUES (?, ?, 'readiness-worker', ?, ?, ?, ?)`).run(missionId, workspaceId, ts, ts, Date.now() + 60_000, ts);
}

test('readiness is honest before and after the worker, program and first research run exist', async () => {
  const fresh = await operationalReadiness(WS);
  assert.equal(statusOf(fresh, 'database'), 'verified');
  assert.equal(statusOf(fresh, 'scheduler'), 'configured-but-unverified');
  assert.match(fresh.items.find((entry) => entry.id === 'scheduler')?.blockers.join(' ') ?? '', /not proof/u);
  assert.equal(statusOf(fresh, 'worker'), 'unavailable');
  assert.equal(statusOf(fresh, 'research-loop'), 'unavailable');
  assert.equal(statusOf(fresh, 'owner-control'), 'configured-but-unverified');
  assert.equal(fresh.overall, 'blocked');
  assert.ok(fresh.ownerActions.some((action) => /worker/u.test(action)));
  assert.equal(JSON.stringify(fresh).includes(process.env['GEMINI_API_KEY']!), false, 'readiness must never expose provider keys');

  heartbeatContinuousTest(WS);
  bootstrapAsiProgram({ workspaceId: WS, actor: 'test' });
  setAutonomyEnabled(WS, true, 'test', 'readiness test enable');
  const configured = await operationalReadiness(WS);
  assert.equal(statusOf(configured, 'worker'), 'verified');
  assert.equal(statusOf(configured, 'owner-control'), 'verified');
  assert.equal(statusOf(configured, 'research-loop'), 'configured-but-unverified');
  assert.equal(configured.overall, 'degraded');

  const tick = await researchLoopTick({
    workspaceId: WS, actor: 'test', force: true,
    kernel: async () => ({ status: 'completed' as const, result: 'supported' as const, metrics: [], evidence: { test: true }, limitations: [] }),
  });
  assert.equal(tick.acted, true, JSON.stringify(tick));
  holdMissionLease(WS);
  const verified = await operationalReadiness(WS);
  assert.equal(statusOf(verified, 'scheduler'), 'verified');
  assert.equal(statusOf(verified, 'research-loop'), 'verified');
  assert.equal(verified.overall, 'ready');
  assert.ok(['verified', 'unavailable'].includes(statusOf(verified, 'cloud-runtime')));
  assert.ok(['verified', 'unavailable'].includes(statusOf(verified, 'browser')));
  assert.equal(JSON.stringify(verified).includes(process.env['GEMINI_API_KEY']!), false);
});

test('owner pause, resume and stop are reflected in readiness and stop revokes an active research cycle', async () => {
  pauseOperations(WS, 'owner', 'readiness pause');
  const paused = await operationalReadiness(WS);
  assert.equal(paused.control, 'paused');
  assert.equal(statusOf(paused, 'research-loop'), 'disabled');

  resumeOperations(WS, 'owner', 'readiness resume');
  const resumed = await operationalReadiness(WS);
  assert.equal(resumed.control, 'running');
  assert.equal(statusOf(resumed, 'research-loop'), 'verified');

  const cycleId = newId('cyc');
  const started = beginResearchCycle({ workspaceId: WS, ownerToken: 'readiness-owner', cycleId, ttlMs: 60_000, maxCyclesPerDay: 6 });
  assert.equal(started.admitted, true);
  assert.ok(getResearchWorkspaceLease(WS));
  const stopped = stopOperations(WS, 'owner', 'readiness stop');
  assert.equal(stopped.researchCycle.cancelled, true);
  assert.equal(stopped.researchCycle.cycleId, cycleId);
  assert.equal(getResearchWorkspaceLease(WS), null);
  const cycle = listResearchCycles(WS).find((entry) => entry.id === cycleId);
  assert.equal(cycle?.status, 'failed');
  assert.match(cycle?.reason ?? '', /readiness stop/u);
  const stoppedReadiness = await operationalReadiness(WS);
  assert.equal(stoppedReadiness.control, 'stopped');
  assert.equal(statusOf(stoppedReadiness, 'research-loop'), 'disabled');
  assert.equal(JSON.stringify(stoppedReadiness).includes(process.env['GEMINI_API_KEY']!), false);
});
