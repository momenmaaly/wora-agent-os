/**
 * Repeatable, non-destructive WORA Personal soak harness.
 *
 * The default run uses a temporary file-backed SQLite database, so it never
 * touches the owner's production volume. It exercises real research-loop
 * kernels, a process-like restart, interrupted-cycle recovery, controlled
 * failure, budget stop, owner pause/resume/stop and a cold backup read-back.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
function arg(name: string, fallback?: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
}
function has(name: string): boolean { return args.includes(name); }
function boundedInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), min), max) : fallback;
}

const childMode = arg('--soak-child');
const childDb = arg('--db');
const childWorkspace = arg('--workspace') ?? 'soak-child';
const childExpectCycle = arg('--expect-cycle');

if (childMode) {
  if (!childDb) {
    console.error('--soak-child requires --db <path>');
    process.exit(2);
  }
  process.env['NODE_ENV'] = 'test';
  process.env['WORA_OS_DB'] = childDb;
  process.env['WORA_OS_ROLE'] = 'worker';
  process.env['WORA_OS_WORKSPACE_ID'] = childWorkspace;
  process.env['WORA_WORKSPACE'] = path.join(os.tmpdir(), `wora-soak-child-${process.pid}`);
  process.env['WORA_RESEARCH_SOAK'] = '1';
  process.env['WORA_RESEARCH_COOLDOWN_MS'] = '60000';
  process.env['WORA_RESEARCH_MAX_CYCLES_PER_DAY'] = '240';
  const { getOsDb, nowIso } = await import('../os/db.js');
  const { bootstrapAsiProgram } = await import('../os/asi-program.js');
  const { setAutonomyEnabled } = await import('../os/autonomy.js');
  const { getResearchWorkspaceLease, listResearchCycles, researchLoopTick } = await import('../os/research-loop.js');
  try {
    bootstrapAsiProgram({ workspaceId: childWorkspace, actor: 'soak-child' });
    setAutonomyEnabled(childWorkspace, true, 'soak-child', 'soak child enabled autonomy', { maxDaily: 20, cooldownMs: 60_000, maxActive: 1 });
    if (childMode === 'start') {
      await researchLoopTick({
        workspaceId: childWorkspace, actor: 'soak-child', force: true, leaseTtlMs: 1_500, heartbeatMs: 500,
        kernel: async ({ manifest }) => {
          process.stdout.write(`SOAK_CHILD_ACTIVE ${JSON.stringify({ pid: process.pid, at: nowIso(), workspaceId: childWorkspace, manifestId: manifest.id })}\n`);
          return new Promise(() => { setInterval(() => {}, 1_000); /* keep the process alive until the parent kills it */ });
        },
      });
    } else if (childMode === 'recover') {
      const result = await researchLoopTick({ workspaceId: childWorkspace, actor: 'soak-child-recover', force: true, leaseTtlMs: 5_000, heartbeatMs: 1_000 });
      const cycle = childExpectCycle ? listResearchCycles(childWorkspace, 50).find((entry) => entry.id === childExpectCycle) ?? null : null;
      const db = getOsDb();
      const runLeases = db.prepare('SELECT run_key, status, last_error FROM os_research_run_leases WHERE workspace_id = ? ORDER BY created_at ASC').all(childWorkspace) as Array<Record<string, unknown>>;
      process.stdout.write(`SOAK_CHILD_RECOVERED ${JSON.stringify({
        pid: process.pid, at: nowIso(), acted: result.acted, reason: result.reason,
        cycleId: result.cycle?.id ?? null, runId: result.run?.id ?? null,
        expectedCycle: cycle ? { id: cycle.id, status: cycle.status, reason: cycle.reason } : null,
        activeLease: getResearchWorkspaceLease(childWorkspace) ? 'present' : 'none',
        runLeases: runLeases.map((lease) => ({ runKey: String(lease['run_key']), status: String(lease['status']), lastError: String(lease['last_error'] ?? '') })),
      })}\n`);
    } else {
      throw new Error(`Unknown --soak-child mode: ${childMode}`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exitCode = 1;
  }
  process.exit(process.exitCode ?? 0);
}

const requestedDb = arg('--db');
if (requestedDb && existsSync(requestedDb) && !has('--allow-existing-db')) {
  console.error('Refusing to modify an existing database. Use the default temporary DB, or pass --allow-existing-db for an explicit test database.');
  process.exit(2);
}
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-soak-'));
const dbPath = requestedDb ?? path.join(TMP, 'wora-os.db');
const workspaceId = arg('--workspace') ?? `soak-${Date.now()}`;
const cyclesRequested = boundedInt(arg('--cycles'), 6, 1, 200);
const intervalMs = boundedInt(arg('--interval-ms'), 1_000, 0, 60_000);
const keep = has('--keep');
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = dbPath;
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_OS_WORKSPACE_ID'] = workspaceId;
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESEARCH_SOAK'] = '1';
process.env['WORA_RESEARCH_COOLDOWN_MS'] = '60000';
process.env['WORA_RESEARCH_MAX_CYCLES_PER_DAY'] = String(Math.max(cyclesRequested + 20, 60));
process.env['WORA_BACKUP_DIR'] = path.join(TMP, 'backups');

const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('../os/db.js');
const { bootstrapAsiProgram } = await import('../os/asi-program.js');
const { setAutonomyEnabled } = await import('../os/autonomy.js');
const { executionBudgetSnapshot, setExecutionBudget } = await import('../os/execution-budget.js');
const {
  beginResearchCycle, getResearchLoopState, getResearchWorkspaceLease, listResearchCycles,
  listResearchRuns, researchLoopTick,
} = await import('../os/research-loop.js');
const { heartbeatContinuousTest, pauseOperations, resumeOperations, stopOperations } = await import('../os/operations.js');
const { recordAiUsage } = await import('../os/usage.js');

const startedAt = nowIso();
const startedMs = Date.now();
const runIds: string[] = [];
const cycleIds: string[] = [];
const notes: string[] = [];
let restartAt: string | null = null;
let processRestart: Record<string, unknown> | null = null;
let interruptedCycleId: string | null = null;
let failureCycleId: string | null = null;
let failureReason: string | null = null;
let budgetStopReason: string | null = null;
let pauseTickReason: string | null = null;
let stopCancellation: Record<string, unknown> | null = null;
let backupEvidence: Record<string, unknown> | null = null;
let postStopRunId: string | null = null;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function recordTick(label: string, result: Awaited<ReturnType<typeof researchLoopTick>>): void {
  if (result.run?.id && !runIds.includes(result.run.id)) runIds.push(result.run.id);
  if (result.cycle?.id && !cycleIds.includes(result.cycle.id)) cycleIds.push(result.cycle.id);
  notes.push(`${label}: acted=${result.acted} reason=${result.reason.slice(0, 240)}`);
}

function injectCandidate(label: string, kind: 'routing_holdout' | 'verification_mutation' | 'language_roundtrip' = 'routing_holdout'): string {
  const db = getOsDb();
  const id = newId('rbk');
  const ts = nowIso();
  db.prepare(`INSERT INTO os_research_backlog (
    id, workspace_id, fingerprint, title, question, provenance, source_kind, suggested_kind,
    expected_information_gain, feasibility, relevance, cost_tier, priority, dependencies,
    success_criteria, failure_criteria, status, outcome, attempts, last_error, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, 'soak-fixture', ?, 0.8, 0.9, 0.9, 'free-local', 10, '[]', ?, ?, 'ready', 'pending', 0, '', 'soak', ?, ?)`)
    .run(id, workspaceId, `soak:${label}:${Date.now()}:${id}`, `Soak fixture: ${label}`.slice(0, 180),
      `What deterministic local evidence can this soak fixture "${label}" produce without paid compute or external data?`,
      `soak:${label}:${id}`, kind, JSON.stringify(['A real local kernel completes', 'No paid compute is used']),
      JSON.stringify(['The kernel cannot complete', 'A paid resource is requested']), ts, ts);
  return id;
}

function artifact(summary: Record<string, unknown>): void {
  const db = getOsDb();
  db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
    VALUES (?, NULL, ?, ?, 'soak-evidence', ?, ?)`)
    .run(newId('art'), workspaceId, `soak-evidence-${Date.now()}`, JSON.stringify(summary).slice(0, 200_000), nowIso());
}

interface ChildCapture { child: ReturnType<typeof spawn>; stdout: string; stderr: string; }

function spawnSoakChild(mode: string, extra: string[] = []): ChildCapture {
  const entry = process.argv[1] ? path.resolve(process.argv[1]) : fileURLToPath(import.meta.url);
  const scriptArgs = entry.endsWith('.ts') ? ['--import', 'tsx', entry] : [entry];
  const child = spawn(process.execPath, [...scriptArgs, '--soak-child', mode, '--db', dbPath, '--workspace', workspaceId, ...extra], {
    cwd: process.cwd(),
    env: {
      ...process.env, NODE_ENV: 'test', WORA_OS_DB: dbPath, WORA_OS_ROLE: 'worker',
      WORA_OS_WORKSPACE_ID: workspaceId, WORA_WORKSPACE: path.join(TMP, 'workspace'),
      WORA_RESEARCH_SOAK: '1', WORA_RESEARCH_COOLDOWN_MS: '60000',
      WORA_RESEARCH_MAX_CYCLES_PER_DAY: String(Math.max(cyclesRequested + 60, 120)),
      WORA_BACKUP_DIR: path.join(TMP, 'backups'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const capture: ChildCapture = { child, stdout: '', stderr: '' };
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => { capture.stdout += chunk; });
  child.stderr?.on('data', (chunk: string) => { capture.stderr += chunk; });
  child.on('error', (error) => { capture.stderr += `spawn error: ${error.message}\n`; });
  return capture;
}

async function waitForChildLine(capture: ChildCapture, prefix: string, timeoutMs: number): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const line = capture.stdout.split('\n').find((entry) => entry.startsWith(`${prefix} `));
    if (line) return JSON.parse(line.slice(prefix.length + 1)) as Record<string, unknown>;
    if (capture.child.exitCode !== null || capture.child.signalCode !== null) {
      throw new Error(`child ${capture.child.pid} exited before ${prefix}: code=${capture.child.exitCode} signal=${capture.child.signalCode} stderr=${capture.stderr.slice(0, 1000)}`);
    }
    await sleep(25);
  }
  throw new Error(`timed out waiting for ${prefix} from child ${capture.child.pid}; stderr=${capture.stderr.slice(0, 1000)}`);
}

async function waitForChildExit(capture: ChildCapture, timeoutMs: number): Promise<{ code: number | null; signal: string | null }> {
  if (capture.child.exitCode !== null || capture.child.signalCode !== null) {
    return { code: capture.child.exitCode, signal: capture.child.signalCode };
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`child ${capture.child.pid} did not exit within ${timeoutMs} ms; stderr=${capture.stderr.slice(0, 1000)}`)), timeoutMs);
    capture.child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
    capture.child.once('error', (error) => { clearTimeout(timer); reject(error); });
  });
}

async function validateProcessRestart(): Promise<Record<string, unknown>> {
  injectCandidate('process-restart-active');
  const start = spawnSoakChild('start');
  const startPid = start.child.pid ?? null;
  const startSpawnAt = nowIso();
  const activeMarker = await waitForChildLine(start, 'SOAK_CHILD_ACTIVE', 20_000);
  const activeAt = nowIso();
  const db = getOsDb();
  const activeLease = getResearchWorkspaceLease(workspaceId);
  const cycleId = activeLease?.cycleId ?? null;
  const activeCycle = cycleId ? listResearchCycles(workspaceId, 50).find((entry) => entry.id === cycleId) ?? null : null;
  const activeRunLease = db.prepare(`SELECT run_key, status, attempt, fencing, expires_at FROM os_research_run_leases
    WHERE workspace_id = ? AND status = 'running' ORDER BY created_at ASC LIMIT 1`).get(workspaceId) as { run_key?: string; status?: string; attempt?: number; fencing?: number; expires_at?: number } | undefined;
  if (!activeLease || !cycleId || !activeCycle) throw new Error('child process did not persist an active research cycle');
  if (!activeRunLease?.run_key) throw new Error('child process did not persist an active research run lease');
  const killedAt = nowIso();
  start.child.kill('SIGKILL');
  const startExit = await waitForChildExit(start, 10_000);
  await sleep(2_500);
  const interruptedRunLeaseBefore = db.prepare(`SELECT run_key, status, attempt, fencing, expires_at, last_error FROM os_research_run_leases
    WHERE workspace_id = ? AND run_key = ?`).get(workspaceId, String(activeRunLease.run_key)) as Record<string, unknown> | undefined;
  if (interruptedRunLeaseBefore?.status !== 'running' || Number(interruptedRunLeaseBefore.expires_at) > Date.now()) {
    throw new Error(`interrupted run lease did not expire before recovery: ${JSON.stringify(interruptedRunLeaseBefore)}`);
  }

  const recover = spawnSoakChild('recover', ['--expect-cycle', cycleId]);
  const recoverPid = recover.child.pid ?? null;
  const recoverSpawnAt = nowIso();
  const recovered = await waitForChildLine(recover, 'SOAK_CHILD_RECOVERED', 30_000);
  const recoverExit = await waitForChildExit(recover, 30_000);
  const recoveredAt = nowIso();
  const oldCycle = listResearchCycles(workspaceId, 50).find((entry) => entry.id === cycleId) ?? null;
  const oldRunLease = db.prepare('SELECT status, attempt, fencing, last_error FROM os_research_run_leases WHERE workspace_id = ? AND run_key = ?')
    .get(workspaceId, String(activeRunLease.run_key)) as { status?: string; attempt?: number; fencing?: number; last_error?: string } | undefined;

  if (recoverExit.code !== 0) throw new Error(`recovery child exited with code ${recoverExit.code}: ${recover.stderr.slice(0, 1000)}`);
  if (!startExit.signal) throw new Error(`start child was not terminated by a signal: ${JSON.stringify(startExit)}`);
  if (startPid === recoverPid) throw new Error('restart did not use a separate child process');
  if (oldCycle?.status !== 'failed' || !/worker interrupted \/ lease expired/u.test(oldCycle.reason)) {
    throw new Error(`interrupted cycle was not recovered honestly: ${JSON.stringify(oldCycle)}`);
  }
  if (!['completed', 'failed'].includes(String(oldRunLease?.status))) throw new Error(`interrupted run lease was not closed or retried: ${JSON.stringify(oldRunLease)}`);
  if (!recovered['runId']) throw new Error(`recovery child did not record a new run: ${JSON.stringify(recovered)}`);
  const recoveredCycle = recovered['expectedCycle'] as { status?: string } | null;
  if (recoveredCycle?.status !== 'failed') throw new Error(`recovery child did not observe the interrupted cycle as failed: ${JSON.stringify(recovered)}`);

  if (!runIds.includes(String(recovered['runId']))) runIds.push(String(recovered['runId']));
  if (recovered['cycleId'] && !cycleIds.includes(String(recovered['cycleId']))) cycleIds.push(String(recovered['cycleId']));
  notes.push(`child-process-start: pid=${startPid} active=${activeAt} cycle=${cycleId} runKey=${activeRunLease.run_key}`);
  notes.push(`child-process-recovery: pid=${recoverPid} at=${recoveredAt} run=${recovered['runId']} reason=${String(recovered['reason']).slice(0, 180)}`);

  return {
    startPid, recoverPid, startSpawnAt, activeAt, killedAt, recoverSpawnAt, recoveredAt,
    startExit, recoverExit, activeMarker,
    activeCycleId: cycleId, activeRunKey: activeRunLease.run_key, activeLeaseExpiresAt: activeLease.expiresAt,
    interruptedCycle: oldCycle ? { id: oldCycle.id, status: oldCycle.status, reason: oldCycle.reason, completedAt: oldCycle.completedAt } : null,
    interruptedRunLeaseBeforeRecovery: interruptedRunLeaseBefore ?? null,
    interruptedRunLeaseAfterRecovery: oldRunLease ?? null,
    recoveredRunId: recovered['runId'] ?? null,
    recoveredCycleId: recovered['cycleId'] ?? null,
    recoveryReason: recovered['reason'] ?? null,
  };
}

async function main(): Promise<Record<string, unknown>> {
  heartbeatContinuousTest(workspaceId);
  bootstrapAsiProgram({ workspaceId, actor: 'soak' });
  setAutonomyEnabled(workspaceId, true, 'soak', 'soak harness enabled autonomy', { maxDaily: 20, cooldownMs: 60_000, maxActive: 1 });
  setExecutionBudget(workspaceId, {
    maxMissionsPerDay: 24, maxTaskRunsPerMission: 40, maxAiTokensPerDay: 2_000_000,
    maxResearchRuntimeMinutesPerDay: 180, maxCostUsdPerDay: 0, maxConsecutiveFailures: 20,
  }, 'soak');
  if (!executionBudgetSnapshot(workspaceId).allowed) throw new Error('soak budget unexpectedly blocked free work');

  for (let index = 0; index < cyclesRequested; index += 1) {
    injectCandidate(`main-${index + 1}`);
    const result = await researchLoopTick({ workspaceId, actor: 'soak', force: true });
    recordTick(`cycle-${index + 1}`, result);
    heartbeatContinuousTest(workspaceId);
    if (intervalMs > 0 && index < cyclesRequested - 1) await sleep(intervalMs);
  }

  processRestart = await validateProcessRestart();
  restartAt = String(processRestart['recoveredAt'] ?? nowIso());

  injectCandidate('interrupted-recovery');
  interruptedCycleId = newId('cyc');
  const interrupted = beginResearchCycle({
    workspaceId, ownerToken: 'soak-interrupted-owner', cycleId: interruptedCycleId,
    ttlMs: 1_000, nowMs: Date.now() - 5_000, maxCyclesPerDay: 200,
  });
  if (!interrupted.admitted) throw new Error(`interrupted-cycle fixture was not admitted: ${interrupted.reason ?? 'unknown'}`);
  const recovered = await researchLoopTick({ workspaceId, actor: 'soak', force: true });
  recordTick('interrupted-cycle-recovery', recovered);
  const interruptedCycle = listResearchCycles(workspaceId, 50).find((cycle) => cycle.id === interruptedCycleId);
  if (interruptedCycle?.status !== 'failed' || !/interrupted \/ lease expired/u.test(interruptedCycle.reason)) {
    throw new Error(`interrupted cycle was not closed honestly: ${JSON.stringify(interruptedCycle)}`);
  }

  injectCandidate('controlled-failure');
  const beforeFailure = getResearchLoopState(workspaceId).failures;
  const failed = await researchLoopTick({
    workspaceId, actor: 'soak', force: true,
    kernel: async () => { throw new Error('soak injected controlled kernel failure'); },
  });
  failureCycleId = failed.cycle?.id ?? null;
  failureReason = failed.reason;
  if (getResearchLoopState(workspaceId).failures <= beforeFailure) throw new Error('controlled failure did not increment the persisted failure count');
  injectCandidate('post-failure-recovery');
  const afterFailure = await researchLoopTick({ workspaceId, actor: 'soak', force: true });
  recordTick('post-failure-recovery', afterFailure);

  setExecutionBudget(workspaceId, { maxAiTokensPerDay: 1_000 }, 'soak');
  recordAiUsage({ workspaceId, provider: 'soak', model: 'deterministic', inputTokens: 1_000, outputTokens: 0 });
  const blocked = executionBudgetSnapshot(workspaceId);
  budgetStopReason = blocked.stopReason;
  if (blocked.allowed) throw new Error('token budget did not stop the next cycle');
  const budgetTick = await researchLoopTick({ workspaceId, actor: 'soak', force: true });
  if (budgetTick.acted || !/budget/u.test(budgetTick.reason)) throw new Error(`budget did not gate the tick: ${budgetTick.reason}`);
  setExecutionBudget(workspaceId, { maxAiTokensPerDay: 2_000_000 }, 'soak');

  pauseOperations(workspaceId, 'soak', 'soak pause');
  const pausedTick = await researchLoopTick({ workspaceId, actor: 'soak', force: true });
  pauseTickReason = pausedTick.reason;
  if (pausedTick.acted || !/paused/u.test(pausedTick.reason)) throw new Error(`pause did not gate the tick: ${pausedTick.reason}`);
  resumeOperations(workspaceId, 'soak', 'soak resume');
  const resumedTick = await researchLoopTick({ workspaceId, actor: 'soak', force: true });
  recordTick('resume', resumedTick);
  if (!resumedTick.acted) throw new Error(`resume did not allow a cycle: ${resumedTick.reason}`);

  injectCandidate('stop-fixture');
  const stopCycleId = newId('cyc');
  const stopFixture = beginResearchCycle({ workspaceId, ownerToken: 'soak-stop-owner', cycleId: stopCycleId, ttlMs: 60_000, maxCyclesPerDay: 200 });
  if (!stopFixture.admitted) throw new Error(`stop fixture was not admitted: ${stopFixture.reason ?? 'unknown'}`);
  const stopped = stopOperations(workspaceId, 'soak', 'soak stop');
  stopCancellation = { ...stopped.researchCycle };
  if (!stopped.researchCycle.cancelled) throw new Error('stop did not cancel the active research cycle');
  if (getResearchWorkspaceLease(workspaceId)) throw new Error('stop left an active research workspace lease');
  resumeOperations(workspaceId, 'soak', 'soak resume after stop');
  injectCandidate('post-stop-resume');
  const postStop = await researchLoopTick({ workspaceId, actor: 'soak', force: true });
  postStopRunId = postStop.run?.id ?? null;
  recordTick('post-stop-resume', postStop);
  if (!postStop.acted) throw new Error(`post-stop resume did not allow a cycle: ${postStop.reason}`);

  const countsBeforeBackup = {
    runs: Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_research_runs WHERE workspace_id = ?').get(workspaceId) as { n: number }).n),
    cycles: Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_research_cycles WHERE workspace_id = ?').get(workspaceId) as { n: number }).n),
    backlog: Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_research_backlog WHERE workspace_id = ?').get(workspaceId) as { n: number }).n),
    artifacts: Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_artifacts WHERE workspace_id = ?').get(workspaceId) as { n: number }).n),
  };
  resetOsDbForTests();
  const backupDir = path.join(TMP, 'cold-backup');
  const backupDb = path.join(backupDir, 'wora-os.db');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(backupDir, { recursive: true });
  copyFileSync(dbPath, backupDb);
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(`${dbPath}${suffix}`)) copyFileSync(`${dbPath}${suffix}`, `${backupDb}${suffix}`);
  }
  const restored = new DatabaseSync(backupDb, { readOnly: true });
  const integrity = restored.prepare('PRAGMA integrity_check').get() as Record<string, unknown>;
  const restoredCounts = {
    runs: Number((restored.prepare('SELECT COUNT(*) AS n FROM os_research_runs WHERE workspace_id = ?').get(workspaceId) as { n: number }).n),
    cycles: Number((restored.prepare('SELECT COUNT(*) AS n FROM os_research_cycles WHERE workspace_id = ?').get(workspaceId) as { n: number }).n),
    backlog: Number((restored.prepare('SELECT COUNT(*) AS n FROM os_research_backlog WHERE workspace_id = ?').get(workspaceId) as { n: number }).n),
    artifacts: Number((restored.prepare('SELECT COUNT(*) AS n FROM os_artifacts WHERE workspace_id = ?').get(workspaceId) as { n: number }).n),
  };
  const latestRestoredRun = restored.prepare('SELECT id FROM os_research_runs WHERE workspace_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(workspaceId) as { id?: string } | undefined;
  restored.close();
  if (String(integrity['integrity_check'] ?? '') !== 'ok') throw new Error(`cold backup integrity failed: ${JSON.stringify(integrity)}`);
  if (JSON.stringify(restoredCounts) !== JSON.stringify(countsBeforeBackup)) throw new Error(`cold backup counts differ: ${JSON.stringify({ countsBeforeBackup, restoredCounts })}`);
  if (!latestRestoredRun?.id) throw new Error('cold backup has no research run');
  backupEvidence = { integrity, countsBeforeBackup, restoredCounts, latestRestoredRunId: latestRestoredRun.id, dbPath: backupDb };
  heartbeatContinuousTest(workspaceId);

  const summary = {
    schemaVersion: '1.0', ok: true, startedAt, finishedAt: nowIso(), durationMs: Date.now() - startedMs,
    workspaceId, dbPath, cyclesRequested, cyclesCompleted: cycleIds.length, runIds, cycleIds,
    restartAt, restartKind: 'child-process', processRestart, interruptedCycleId, failureCycleId, failureReason, budgetStopReason, pauseTickReason,
    stopCancellation, postStopRunId, backup: backupEvidence,
    state: getResearchLoopState(workspaceId), counts: {
      runs: Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_research_runs WHERE workspace_id = ?').get(workspaceId) as { n: number }).n),
      cycles: Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_research_cycles WHERE workspace_id = ?').get(workspaceId) as { n: number }).n),
    },
    notes,
    limitations: [
      'This is a bounded deterministic soak, not a 24-hour production load test.',
      'The restart is a real child-process kill and recovery from the same file database, not a host or container reboot.',
      'The cold backup is a file copy after the database is closed; production backups still require scripts/alpha-backup.sh and scripts/alpha-verify-backup.sh.',
      'No paid provider, external service or untrusted package was contacted.',
    ],
  };
  artifact(summary);
  resetOsDbForTests();
  return summary;
}

try {
  const summary = await main();
  console.log(JSON.stringify(summary, null, 2));
  if (!keep && !requestedDb) rmSync(TMP, { recursive: true, force: true });
} catch (error) {
  const summary = {
    schemaVersion: '1.0', ok: false, startedAt, finishedAt: nowIso(), durationMs: Date.now() - startedMs,
    workspaceId, dbPath, cyclesRequested, runIds, cycleIds, restartAt, restartKind: 'child-process', processRestart, interruptedCycleId, failureCycleId,
    failureReason, budgetStopReason, pauseTickReason, stopCancellation, backup: backupEvidence,
    error: error instanceof Error ? error.message : String(error), notes,
    limitations: ['A failed soak is not evidence of readiness. Inspect the error and persisted records.'],
  };
  try { artifact(summary); } catch { /* keep original failure */ }
  console.log(JSON.stringify(summary, null, 2));
  try { resetOsDbForTests(); } catch { /* best effort */ }
  if (!keep && !requestedDb) rmSync(TMP, { recursive: true, force: true });
  process.exitCode = 1;
}
