import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';

const { getOsDb, newId } = await import('./db.js');
const { bootstrapAsiProgram } = await import('./asi-program.js');
const { setAutonomyEnabled } = await import('./autonomy.js');
const {
  beginResearchCycle,
  claimResearchRun,
  finalizeResearchRun,
  generateResearchBacklog,
  getResearchDailyAdmission,
  getResearchLoopState,
  getResearchRunLease,
  getResearchWorkspaceLease,
  listResearchBacklog,
  listResearchCycles,
  listResearchRuns,
  promoteBacklogItem,
  recordResearchFailure,
  recordResearchSuccess,
  releaseResearchWorkspaceLease,
  renewResearchWorkspaceLease,
  researchLoopTick,
  ResearchLeaseConflict,
  runResearchManifest,
} = await import('./research-loop.js');

function workspace(name: string): string {
  const ws = `wora-concurrency-${name}`;
  bootstrapAsiProgram({ workspaceId: ws, actor: 'test' });
  setAutonomyEnabled(ws, true, 'test');
  return ws;
}

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function firstManifest(ws: string) {
  generateResearchBacklog({ workspaceId: ws, actor: 'test' });
  const item = listResearchBacklog(ws)[0]!;
  return promoteBacklogItem({ workspaceId: ws, backlogId: item.id, actor: 'test' });
}

const supportedKernel = async () => ({ status: 'completed' as const, result: 'supported' as const, metrics: [], evidence: { test: true }, limitations: [] });

test('two simultaneous ticks in one workspace produce exactly one active cycle', async () => {
  const ws = workspace('one-cycle');
  const entered = deferred();
  const gate = deferred();
  const first = researchLoopTick({
    workspaceId: ws, actor: 'worker-a', force: true, leaseTtlMs: 30_000, heartbeatMs: 5_000,
    kernel: async () => { entered.resolve(); await gate.promise; return supportedKernel(); },
  });
  await entered.promise;
  const active = listResearchCycles(ws).filter((cycle) => cycle.status === 'started');
  assert.equal(active.length, 1);
  assert.ok(getResearchWorkspaceLease(ws));
  const second = await researchLoopTick({ workspaceId: ws, actor: 'worker-b', force: true, leaseTtlMs: 30_000 });
  assert.equal(second.acted, false);
  assert.match(second.reason, /active research cycle/u);
  assert.equal(getResearchDailyAdmission(ws).admitted, 1);
  gate.resolve();
  const result = await first;
  assert.equal(result.acted, true);
  assert.equal(listResearchCycles(ws).filter((cycle) => cycle.status === 'started').length, 0);
  assert.equal(getResearchWorkspaceLease(ws), null);
});

test('concurrent state updates do not lose cycle or failure counts', async () => {
  const ws = workspace('counters');
  await Promise.all(Array.from({ length: 25 }, () => Promise.resolve().then(() => recordResearchFailure({ workspaceId: ws, lastError: 'controlled failure' }))));
  let state = getResearchLoopState(ws);
  assert.equal(state.failures, 25);
  assert.equal(state.cycles, 0);
  await Promise.all(Array.from({ length: 10 }, () => Promise.resolve().then(() => recordResearchSuccess({ workspaceId: ws, nextCycleAt: new Date(Date.now() + 60_000).toISOString() }))));
  state = getResearchLoopState(ws);
  assert.equal(state.cycles, 10);
  assert.equal(state.failures, 0);
});

test('daily admission cannot exceed the cap at the boundary and survives restart-like reads', () => {
  const ws = `wora-concurrency-admission`;
  const now = Date.UTC(2026, 0, 2, 12, 0, 0);
  const a = beginResearchCycle({ workspaceId: ws, ownerToken: 'a', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: now, maxCyclesPerDay: 2 });
  assert.equal(a.admitted, true);
  assert.equal(releaseResearchWorkspaceLease({ workspaceId: ws, ownerToken: 'a', fencing: a.lease!.fencing }), true);
  const b = beginResearchCycle({ workspaceId: ws, ownerToken: 'b', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: now + 10, maxCyclesPerDay: 2 });
  assert.equal(b.admitted, true);
  assert.equal(releaseResearchWorkspaceLease({ workspaceId: ws, ownerToken: 'b', fencing: b.lease!.fencing }), true);
  const c = beginResearchCycle({ workspaceId: ws, ownerToken: 'c', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: now + 20, maxCyclesPerDay: 2 });
  assert.equal(c.admitted, false);
  assert.match(c.reason ?? '', /daily research cycle limit/u);
  assert.equal(getResearchDailyAdmission(ws, now).admitted, 2);
  const other = beginResearchCycle({ workspaceId: `${ws}-other`, ownerToken: 'd', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: now, maxCyclesPerDay: 2 });
  assert.equal(other.admitted, true);
});

test('a renewed long-running lease is not reclaimed, and only a genuinely expired lease is recoverable', () => {
  const ws = `wora-concurrency-renew`;
  const first = beginResearchCycle({ workspaceId: ws, ownerToken: 'old', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: 1_000, maxCyclesPerDay: 5 });
  assert.equal(first.admitted, true);
  const fence = first.lease!.fencing;
  const renewed = renewResearchWorkspaceLease({ workspaceId: ws, ownerToken: 'old', fencing: fence, ttlMs: 1_000, nowMs: 1_500 });
  assert.equal(renewed?.expiresAt, 2_500);
  const blocked = beginResearchCycle({ workspaceId: ws, ownerToken: 'new', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: 2_000, maxCyclesPerDay: 5 });
  assert.equal(blocked.admitted, false);
  assert.match(blocked.reason ?? '', /active research cycle/u);
  const recovered = beginResearchCycle({ workspaceId: ws, ownerToken: 'new', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: 2_600, maxCyclesPerDay: 5 });
  assert.equal(recovered.admitted, true);
  assert.ok(recovered.lease!.fencing > fence);
  assert.equal(renewResearchWorkspaceLease({ workspaceId: ws, ownerToken: 'old', fencing: fence, ttlMs: 1_000, nowMs: 2_600 }), null);
  assert.equal(releaseResearchWorkspaceLease({ workspaceId: ws, ownerToken: 'old', fencing: fence }), false);
  assert.equal(releaseResearchWorkspaceLease({ workspaceId: ws, ownerToken: 'new', fencing: recovered.lease!.fencing }), true);
});

test('an expired lease can be recovered after worker interruption without duplicate admission', () => {
  const ws = `wora-concurrency-interrupted`;
  const first = beginResearchCycle({ workspaceId: ws, ownerToken: 'interrupted', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: 1_000, maxCyclesPerDay: 5 });
  assert.equal(first.admitted, true);
  const recovered = beginResearchCycle({ workspaceId: ws, ownerToken: 'recovery', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: 2_500, maxCyclesPerDay: 5 });
  assert.equal(recovered.admitted, true);
  assert.ok(recovered.lease!.fencing > first.lease!.fencing);
  assert.equal(renewResearchWorkspaceLease({ workspaceId: ws, ownerToken: 'interrupted', fencing: first.lease!.fencing, ttlMs: 1_000, nowMs: 2_500 }), null);
  assert.equal(releaseResearchWorkspaceLease({ workspaceId: ws, ownerToken: 'interrupted', fencing: first.lease!.fencing }), false);
  assert.equal(getResearchDailyAdmission(ws, 2_500).admitted, 2);
});

test('an old worker cannot commit a run after a new owner fences it', () => {
  const ws = workspace('fence');
  const manifest = firstManifest(ws);
  const oldWorkspace = beginResearchCycle({ workspaceId: ws, ownerToken: 'old-workspace', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: 1_000, maxCyclesPerDay: 5 });
  const newWorkspace = beginResearchCycle({ workspaceId: ws, ownerToken: 'new-workspace', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: 2_500, maxCyclesPerDay: 5 });
  assert.equal(oldWorkspace.admitted, true);
  assert.equal(newWorkspace.admitted, true);
  const first = claimResearchRun({ workspaceId: ws, manifestId: manifest.id, runKey: 'fence:run1', ownerToken: 'old', ttlMs: 1_000, nowMs: 1_000 });
  assert.equal(first.claimed, true);
  const second = claimResearchRun({ workspaceId: ws, manifestId: manifest.id, runKey: 'fence:run1', ownerToken: 'new', ttlMs: 1_000, nowMs: 2_500 });
  assert.equal(second.claimed, true);
  assert.ok(second.lease!.fencing > first.lease!.fencing);
  const run = {
    id: 'rrn-fenced', workspaceId: ws, manifestId: manifest.id, runKey: 'fence:run1', status: 'completed' as const, result: 'supported' as const,
    metrics: [], evidence: { ok: true }, limitations: [], durationMs: 1, createdAt: new Date().toISOString(),
  };
  assert.throws(() => finalizeResearchRun({
    workspaceId: ws, manifestId: manifest.id, backlogId: manifest.backlogId, runKey: 'fence:run1', ownerToken: 'old', fencing: first.lease!.fencing,
    run, manifestStatus: 'completed', backlogStatus: 'completed', outcome: 'supported', nowMs: 2_500,
  }), ResearchLeaseConflict);
  assert.equal(listResearchRuns(ws).length, 0);
  assert.throws(() => finalizeResearchRun({
    workspaceId: ws, manifestId: manifest.id, backlogId: manifest.backlogId, runKey: 'fence:run1', ownerToken: 'new', fencing: second.lease!.fencing,
    run, manifestStatus: 'completed', backlogStatus: 'completed', outcome: 'supported', nowMs: 2_500,
    workspaceGuard: { ownerToken: 'old-workspace', fencing: oldWorkspace.lease!.fencing },
  }), ResearchLeaseConflict);
  const finalized = finalizeResearchRun({
    workspaceId: ws, manifestId: manifest.id, backlogId: manifest.backlogId, runKey: 'fence:run1', ownerToken: 'new', fencing: second.lease!.fencing,
    run: { ...run, id: 'rrn-new' }, manifestStatus: 'completed', backlogStatus: 'completed', outcome: 'supported', nowMs: 2_500,
    workspaceGuard: { ownerToken: 'new-workspace', fencing: newWorkspace.lease!.fencing },
  });
  assert.equal(finalized.id, 'rrn-new');
  assert.equal(getResearchRunLease(ws, 'fence:run1')?.status, 'completed');
});

test('two simultaneous requests for one manifest execute its kernel once', async () => {
  const ws = workspace('idempotent');
  const manifest = firstManifest(ws);
  const entered = deferred();
  const gate = deferred();
  let calls = 0;
  const first = runResearchManifest({
    workspaceId: ws, manifestId: manifest.id, actor: 'worker-a', ownerToken: 'run-a', leaseTtlMs: 30_000, heartbeatMs: 5_000,
    kernel: async () => { calls += 1; entered.resolve(); await gate.promise; return supportedKernel(); },
  });
  await entered.promise;
  await assert.rejects(
    runResearchManifest({ workspaceId: ws, manifestId: manifest.id, actor: 'worker-b', ownerToken: 'run-b', leaseTtlMs: 30_000 }),
    ResearchLeaseConflict,
  );
  assert.equal(calls, 1);
  gate.resolve();
  const result = await first;
  assert.equal(result.result, 'supported');
  assert.equal(listResearchRuns(ws).length, 1);
  const repeated = await runResearchManifest({ workspaceId: ws, manifestId: manifest.id, actor: 'worker-c', ownerToken: 'run-c' });
  assert.equal(repeated.id, result.id);
  assert.equal(calls, 1);
});

test('a failed run can be retried under a new idempotent run key', async () => {
  const ws = workspace('retry');
  const manifest = firstManifest(ws);
  let calls = 0;
  const failed = await runResearchManifest({
    workspaceId: ws, manifestId: manifest.id, actor: 'test', ownerToken: 'retry-1', leaseTtlMs: 30_000,
    kernel: async () => { calls += 1; throw new Error('controlled kernel failure'); },
  });
  assert.equal(failed.status, 'failed');
  const retried = await runResearchManifest({
    workspaceId: ws, manifestId: manifest.id, actor: 'test', ownerToken: 'retry-2', leaseTtlMs: 30_000,
    kernel: async () => { calls += 1; return supportedKernel(); },
  });
  assert.equal(retried.status, 'completed');
  assert.equal(calls, 2);
  const runs = listResearchRuns(ws);
  assert.equal(runs.length, 2);
  assert.notEqual(runs[0]!.runKey, runs[1]!.runKey);
  assert.equal(listResearchRuns(ws).filter((run) => run.result === 'supported').length, 1);
});

test('workspace ownership is released after a failed cycle', async () => {
  const ws = workspace('failure-release');
  const result = await researchLoopTick({
    workspaceId: ws, actor: 'test', force: true, leaseTtlMs: 30_000,
    kernel: async () => { throw new Error('controlled failure'); },
  });
  assert.equal(result.acted, false);
  assert.match(result.reason, /controlled failure/u);
  assert.equal(getResearchWorkspaceLease(ws), null);
  assert.equal(getResearchLoopState(ws).failures, 1);
});

test('separate workspaces have independent leases, admissions, counters and runs', async () => {
  const a = `wora-concurrency-ws-a`;
  const b = `wora-concurrency-ws-b`;
  const now = Date.UTC(2026, 0, 3, 12, 0, 0);
  const leaseA = beginResearchCycle({ workspaceId: a, ownerToken: 'a', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: now, maxCyclesPerDay: 1 });
  const leaseB = beginResearchCycle({ workspaceId: b, ownerToken: 'b', cycleId: newId('cyc'), ttlMs: 1_000, nowMs: now, maxCyclesPerDay: 1 });
  assert.equal(leaseA.admitted, true);
  assert.equal(leaseB.admitted, true);
  assert.equal(getResearchDailyAdmission(a, now).admitted, 1);
  assert.equal(getResearchDailyAdmission(b, now).admitted, 1);
  recordResearchFailure({ workspaceId: a, lastError: 'a failed', nowMs: now });
  recordResearchSuccess({ workspaceId: b, nextCycleAt: new Date(now + 60_000).toISOString(), nowMs: now });
  assert.equal(getResearchLoopState(a).failures, 1);
  assert.equal(getResearchLoopState(a).cycles, 0);
  assert.equal(getResearchLoopState(b).failures, 0);
  assert.equal(getResearchLoopState(b).cycles, 1);
  assert.equal(getResearchWorkspaceLease(a)?.ownerToken, 'a');
  assert.equal(getResearchWorkspaceLease(b)?.ownerToken, 'b');
  releaseResearchWorkspaceLease({ workspaceId: a, ownerToken: 'a', fencing: leaseA.lease!.fencing });
  assert.equal(getResearchWorkspaceLease(b)?.ownerToken, 'b');
});

test('owner pause and the execution budget remain hard stops with leases present', async () => {
  const ws = workspace('pause-budget');
  setAutonomyEnabled(ws, false, 'test');
  const paused = await researchLoopTick({ workspaceId: ws, actor: 'test', force: true });
  assert.equal(paused.acted, false);
  assert.match(paused.reason, /paused/u);
  assert.equal(getResearchWorkspaceLease(ws), null);
  const budgetWs = workspace('budget-lease');
  const { setExecutionBudget } = await import('./execution-budget.js');
  setExecutionBudget(budgetWs, { enabled: false }, 'test');
  const budget = await researchLoopTick({ workspaceId: budgetWs, actor: 'test', force: true });
  assert.equal(budget.acted, false);
  assert.match(budget.reason, /budget/u);
  assert.equal(getResearchWorkspaceLease(budgetWs), null);
  assert.equal(listResearchRuns(budgetWs).length, 0);
  assert.equal(getOsDb().prepare('SELECT COUNT(*) AS n FROM os_research_daily_admissions WHERE workspace_id = ?').get(budgetWs)?.n, 0);
});
