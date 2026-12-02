/**
 * Bounded real-process soak for the durable master-mission runtime.
 *
 * Seeds a temporary file-backed database, starts the actual os-worker process,
 * records automatic continuation, kills the worker during a real slow task,
 * restarts it, and samples worker CPU/RSS plus disk usage until the master
 * mission completes or the requested duration elapses.
 *
 * No paid provider, host or external service is used. The default database is
 * temporary and removed unless --keep is passed.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, statfsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const args = process.argv.slice(2);
function arg(name: string, fallback?: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
}
function has(name: string): boolean { return args.includes(name); }
function bounded(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), min), max) : fallback;
}

const requestedDb = arg('--db');
const keep = has('--keep');
if (requestedDb && existsSync(requestedDb) && !has('--allow-existing-db')) {
  console.error('Refusing to modify an existing database. Use the temporary default, or pass --allow-existing-db for an explicit test database.');
  process.exit(2);
}
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-mission-soak-'));
const DB_PATH = requestedDb ?? path.join(TMP, 'wora-os.db');
const WORKSPACE = path.join(TMP, 'workspace');
const WORKSPACE_ID = arg('--workspace') ?? `mission-soak-${Date.now()}`;
const minutes = bounded(arg('--minutes'), 30, 1, 180);
const intervalMs = bounded(arg('--interval-ms'), 4_500, 250, 60_000);
const durationMs = minutes * 60_000;
const itemCount = bounded(arg('--items'), Math.ceil(durationMs / intervalMs) + 2, 3, 2_000);
const evidencePath = path.resolve(arg('--evidence') ?? path.join(process.cwd(), '..', 'docs', 'evidence', `mission-runtime-soak-${new Date().toISOString().replace(/[:.]/gu, '-')}.json`));
mkdirSync(WORKSPACE, { recursive: true });
mkdirSync(path.dirname(evidencePath), { recursive: true });

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = DB_PATH;
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_OS_WORKSPACE_ID'] = WORKSPACE_ID;
process.env['WORA_WORKSPACE'] = WORKSPACE;
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { nowIso } = await import('../os/db.js');
const { registerMasterMission, listBacklog, missionRuntimeSnapshot } = await import('../os/mission-runtime.js');
const { executionBudgetSnapshot, setExecutionBudget } = await import('../os/execution-budget.js');
const { setExecutionLimits } = await import('../os/task-queue.js');
const { workerSnapshot } = await import('../os/worker.js');

const TSX = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
const startedAt = nowIso();
const startedMs = Date.now();
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function query<T>(sql: string, ...params: Array<string | number>): T[] {
  const db = new DatabaseSync(DB_PATH);
  try { db.exec('PRAGMA busy_timeout = 5000;'); return db.prepare(sql).all(...params) as T[]; }
  finally { db.close(); }
}
function procSample(pid: number | null): { pid: number | null; cpuTicks: number | null; rssBytes: number | null } {
  if (!pid) return { pid: null, cpuTicks: null, rssBytes: null };
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').trim().split(/\s+/u);
    const utime = Number(stat[13] ?? 0);
    const stime = Number(stat[14] ?? 0);
    const totalTicks = utime + stime;
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    const rssKb = Number((/VmRSS:\s+(\d+)/u.exec(status)?.[1] ?? '0'));
    return { pid, cpuTicks: totalTicks, rssBytes: rssKb * 1024 };
  } catch { return { pid, cpuTicks: null, rssBytes: null }; }
}

let slowServer: Server | null = null;
let slowPort = 0;
async function startSlowServer(): Promise<void> {
  slowServer = createServer((_req, res) => {
    setTimeout(() => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('slow mission soak source'); }, 4_000);
  });
  await new Promise<void>((resolve) => slowServer!.listen(0, '127.0.0.1', resolve));
  slowPort = (slowServer!.address() as { port: number }).port;
}

function buildObjectives(): Parameters<typeof registerMasterMission>[1]['objectives'] {
  const objectives: NonNullable<Parameters<typeof registerMasterMission>[1]['objectives']> = [];
  const perObjective = 100;
  for (let start = 0; start < itemCount; start += perObjective) {
    const end = Math.min(itemCount, start + perObjective);
    const backlog = [];
    for (let index = start; index < end; index += 1) {
      if (index === 2) {
        backlog.push({
          title: `Soak slow research ${index}`, objective: `research http://127.0.0.1:${slowPort}/slow and summarize it`,
          kind: 'research' as const, track: null, priority: 10_000 - index,
        });
      } else {
        backlog.push({
          title: `Soak CPU item ${index}`, objective: `Summarize deterministic soak item ${index} for the durable mission runtime.`,
          kind: 'verification' as const, track: 'generic', priority: 10_000 - index,
        });
      }
    }
    objectives.push({ title: `Soak objective ${objectives.length + 1}`, priority: 100, backlog });
  }
  return objectives;
}

let worker: ChildProcess | null = null;
let workerPid: number | null = null;
let workerStarts = 0;
const workerLog: string[] = [];
function startWorker(): ChildProcess {
  const child = spawn(TSX, ['src/scripts/os-worker.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env, WORA_OS_DB: DB_PATH, WORA_OS_WORKSPACE_ID: WORKSPACE_ID,
      WORA_WORKSPACE: WORKSPACE, WORA_OS_WORKER_INTERVAL_MS: String(intervalMs),
      WORA_RESOURCE_MIN_FREE_DISK_MB: '0', WORA_ALLOW_PRIVATE_OUTBOUND_FOR_TESTS: '1',
      WORA_TEST_ALLOWED_PORTS: String(slowPort), WORA_MCP_RESOURCE_LIMITS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32',
  });
  workerStarts += 1;
  workerPid = child.pid ?? null;
  child.stdout?.on('data', (chunk: Buffer) => { workerLog.push(chunk.toString('utf8').trim()); });
  child.stderr?.on('data', (chunk: Buffer) => { workerLog.push(chunk.toString('utf8').trim()); });
  return child;
}
async function stopWorker(signal: NodeJS.Signals = 'SIGKILL'): Promise<void> {
  const child = worker;
  worker = null;
  workerPid = null;
  if (!child) return;
  try { if (child.pid) process.kill(-child.pid, signal); } catch { /* group already gone */ }
  try { child.kill(signal); } catch { /* already gone */ }
  if (child.exitCode === null && child.signalCode === null) await new Promise((resolve) => child.once('exit', resolve));
}

const samples: Array<Record<string, unknown>> = [];
const notes: string[] = [];
let crash: Record<string, unknown> | null = null;
let recoveryMs: number | null = null;

try {
  await startSlowServer();
  setExecutionBudget(WORKSPACE_ID, { maxMissionsPerDay: itemCount + 20, maxTaskRunsPerMission: 40, maxCostUsdPerDay: 5, maxCostUsdPerMonth: 30 }, 'soak');
  setExecutionLimits(WORKSPACE_ID, { maxConcurrentTasks: 1, leaseTtlMs: 1_200, maxAttempts: 2 }, 'soak');
  const master = registerMasterMission(WORKSPACE_ID, {
    key: `soak-${Date.now()}`, title: 'Mission runtime soak', objective: 'Prove bounded continuous execution of the durable master mission.',
    objectives: buildObjectives(),
  }, 'soak');
  const backlog = listBacklog(WORKSPACE_ID, master.id);
  worker = startWorker();
  const crashTarget = backlog[2];
  if (!crashTarget) throw new Error('soak did not create the slow crash-target item');
  let lastSampleAt = Date.now();
  let lastCpu = procSample(workerPid).cpuTicks;
  let completed = 0;

  while (Date.now() - startedMs < durationMs) {
    const status = query<{ status: string }>('SELECT status FROM os_master_missions WHERE id = ?', master.id)[0];
    if (status?.status === 'completed') break;
    const rows = query<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM os_master_mission_backlog WHERE master_id = ? GROUP BY status', master.id);
    completed = Number(rows.find((row) => row.status === 'completed')?.n ?? 0);

    if (!crash && completed >= 1) {
      const running = query<{ status: string; tool: string }>(
        `SELECT t.status, t.tool FROM os_tasks t JOIN os_master_mission_backlog b ON b.mission_id = t.mission_id
         WHERE b.master_id = ? AND b.title = ? ORDER BY t.order_index`, master.id, crashTarget.title,
      );
      if (running.some((row) => row.status === 'running' && row.tool === 'web.fetch_read')) {
        const killedAt = Date.now();
        const oldPid = workerPid;
        await stopWorker('SIGKILL');
        await sleep(1_800);
        worker = startWorker();
        const recoveryStarted = Date.now();
        crash = { at: new Date(killedAt).toISOString(), pid: oldPid, recoveryStartedAt: new Date(recoveryStarted).toISOString() };
        notes.push(`SIGKILL worker ${oldPid} during ${crashTarget.title}`);
      }
    }

    if (crash && recoveryMs === null) {
      const slow = query<{ status: string }>('SELECT status FROM os_master_mission_backlog WHERE master_id = ? AND title = ?', master.id, crashTarget.title)[0];
      if (slow?.status === 'completed') {
        recoveryMs = Date.now() - Date.parse(String(crash['recoveryStartedAt']));
        crash = { ...crash, completedAt: nowIso(), recoveryMs };
        notes.push(`slow item completed after ${recoveryMs} ms`);
      }
    }

    const now = Date.now();
    if (now - lastSampleAt >= 10_000) {
      const sample = procSample(workerPid);
      const cpuNow = sample.cpuTicks;
      const cpuDelta = lastCpu !== null && cpuNow !== null ? Math.max(0, cpuNow - lastCpu) : null;
      const elapsed = now - lastSampleAt;
      const disk = statfsSync(TMP);
      samples.push({
        at: nowIso(), pid: sample.pid, cpuTicksDelta: cpuDelta,
        // /proc stat reports 100 user+system ticks per second on Linux.
        cpuPercentApprox: cpuDelta === null ? null : Number((cpuDelta / (elapsed / 1000)).toFixed(2)),
        rssBytes: sample.rssBytes, freeDiskBytes: Number(disk.bavail) * Number(disk.bsize),
        parentHeapUsedBytes: process.memoryUsage().heapUsed,
        completed, backlogStatuses: rows,
      });
      lastCpu = cpuNow;
      lastSampleAt = now;
    }
    await sleep(1000);
  }
  const snapshot = missionRuntimeSnapshot(WORKSPACE_ID, master.id);
  const finalBacklog = listBacklog(WORKSPACE_ID, master.id);
  const counts = finalBacklog.reduce<Record<string, number>>((acc, item) => { acc[item.status] = (acc[item.status] ?? 0) + 1; return acc; }, {});
  const missions = query<{ n: number }>('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ?', WORKSPACE_ID)[0]?.n ?? 0;
  const duplicateGroups = query<{ mission_id: string; n: number }>(
    'SELECT mission_id, COUNT(*) AS n FROM os_master_mission_backlog WHERE master_id = ? AND mission_id IS NOT NULL GROUP BY mission_id HAVING COUNT(*) > 1', master.id,
  );
  const missionEvents = query<{ event: string; n: number }>('SELECT event, COUNT(*) AS n FROM os_master_mission_events WHERE master_id = ? GROUP BY event', master.id);
  const schedulerTicks = query<{ n: number; last: string | null }>('SELECT COUNT(*) AS n, MAX(started_at) AS last FROM os_scheduler_ticks WHERE workspace_id = ?', WORKSPACE_ID)[0];
  const budget = executionBudgetSnapshot(WORKSPACE_ID);
  const endedAt = nowIso();
  const summary = {
    schemaVersion: '1.0', startedAt, endedAt, durationMs: Date.now() - startedMs,
    requestedMinutes: minutes, intervalMs, itemsRequested: itemCount,
    masterId: master.id, masterStatus: snapshot.master?.status ?? null,
    backlogCounts: counts, missions, duplicateMissionGroups: duplicateGroups.length,
    automaticMissionCreations: Number(missionEvents.find((event) => event.event === 'mission.created')?.n ?? 0),
    completionEvents: Number(missionEvents.find((event) => event.event === 'backlog.completed')?.n ?? 0),
    schedulerTicks: Number(schedulerTicks?.n ?? 0), lastSchedulerTickAt: schedulerTicks?.last ?? null,
    workerStarts, workerPids: workerLog.map((line) => /"pid":(\d+)/u.exec(line)?.[1]).filter(Boolean),
    crash, recoveryMs, budget: { allowed: budget.allowed, stopReason: budget.stopReason, usage: budget.usage, limits: budget.limits },
    worker: workerSnapshot(WORKSPACE_ID), samples, notes,
    limitations: [
      'Bounded soak, not a 24-hour run.',
      'SQLite serializes writers; this is not a distributed queue.',
      'Estimated cost is zero only for the deterministic local tools used here.',
    ],
  };
  writeFileSync(evidencePath, JSON.stringify(summary, null, 2));
  process.stdout.write(`MISSION_SOAK_RESULT ${JSON.stringify({ evidencePath, summary: { ...summary, worker: undefined, samples: undefined } })}\n`);
} finally {
  await stopWorker('SIGKILL');
  if (slowServer) await new Promise<void>((resolve) => slowServer!.close(() => resolve()));
  if (!keep) rmSync(TMP, { recursive: true, force: true });
}
