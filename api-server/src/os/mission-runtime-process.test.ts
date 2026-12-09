/**
 * WORA OS — real process boundary for the durable master mission.
 *
 * Starts the API and worker as separate OS processes over one SQLite file.
 * The worker must complete several master-mission backlog items without a new
 * prompt, survive an API restart, then recover from a SIGKILL during a real
 * task without duplicating missions or completion records.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-runtime-process-'));
const DB_PATH = path.join(TMP, 'wora.db');
const WORKSPACE = path.join(TMP, 'workspace');
mkdirSync(path.join(WORKSPACE, 'wora-preview'), { recursive: true });
const TSX = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
const WS = 'wora-preview';
const API_PORT = 46000 + Math.floor(Math.random() * 900);
const API_BASE = `http://127.0.0.1:${API_PORT}`;

let slowServer: Server | null = null;
let slowPort = 0;

/* How long the test gives the restart to finish the killed item's mission. The dump
   records this deadline next to the recovered attempt's own timestamps, so a red says
   whether the attempt completed after the deadline or never completed at all. Those
   are different faults: the first is this wait against this load, the second is the
   resume. */
const RECOVERY_WAIT_MS = 60_000;

function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: 'test',
    WORA_OS_DB: DB_PATH,
    WORA_WORKSPACE: WORKSPACE,
    WORA_OS_WORKSPACE_ID: WS,
    WORA_ALLOW_PRIVATE_OUTBOUND_FOR_TESTS: '1',
    WORA_TEST_ALLOWED_PORTS: String(slowPort),
    WORA_MCP_RESOURCE_LIMITS: '0',
    ...extra,
  };
}

async function waitFor<T>(label: string, fn: () => Promise<T | null> | T | null, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function api(pathname: string, init?: RequestInit): Promise<Response> {
  return fetch(`${API_BASE}${pathname}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'x-workspace': WS, ...(init?.headers ?? {}) },
  });
}

async function startApi(): Promise<ChildProcess> {
  let lastError = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const child = spawn(TSX, ['src/scripts/preview-server.ts'], {
      cwd: process.cwd(), env: childEnv({ PORT: String(API_PORT), PREVIEW_HOST: '127.0.0.1' }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString('utf8'); });
    try {
      await waitFor('API health', async () => {
        try { return (await api('/api/os/mission-runtime')).ok ? true : null; } catch { return null; }
      }, 20_000);
      return child;
    } catch (error) {
      lastError = `${error instanceof Error ? error.message : String(error)}\n${output}`;
      await stop(child, 'SIGKILL');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`Could not start API: ${lastError}`);
}

function startWorker(): ChildProcess {
  const child = spawn(TSX, ['src/scripts/os-worker.ts'], {
    cwd: process.cwd(), env: childEnv({ WORA_OS_WORKER_INTERVAL_MS: '150' }),
    stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32',
  });
  child.stdout.on('data', (chunk: Buffer) => { process.stderr.write(`[runtime-worker] ${chunk.toString('utf8')}`); });
  child.stderr.on('data', (chunk: Buffer) => { process.stderr.write(`[runtime-worker:err] ${chunk.toString('utf8')}`); });
  return child;
}

async function stop(child: ChildProcess | null, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    try { child.kill(signal); } catch { resolve(); }
    setTimeout(resolve, 5_000).unref();
  });
}

async function stopWorker(child: ChildProcess | null): Promise<void> {
  if (!child) return;
  try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* group already gone */ }
  await stop(child, 'SIGKILL');
}

async function killWorkerGroup(child: ChildProcess): Promise<void> {
  try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* process group already gone */ }
  child.kill('SIGKILL');
  if (child.exitCode === null && child.signalCode === null) await new Promise((resolve) => child.once('exit', resolve));
}

function dbQuery<T>(sql: string, ...params: Array<string | number>): T[] {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    return db.prepare(sql).all(...params) as T[];
  } finally { db.close(); }
}

/**
 * What a red in this file has to carry: the run rows, the task row and the failure
 * reason, printed and written out. The job's store is a temp file that dies with the
 * job, so without this a red arrives with its reason already erased and costs a
 * rerun and a guess every time.
 */
function dumpRecovery(masterId: string, missionId: string, killedAt: number, waitMs: number): { runs: Array<Record<string, unknown>>; tasks: Array<Record<string, unknown>>; mission: Record<string, unknown> | undefined; completionVsDeadline: string } {
  const runs = dbQuery<Record<string, unknown>>('SELECT id, task_id, status, attempt, summary, issues, started_at, finished_at FROM os_runs WHERE mission_id = ? ORDER BY started_at', missionId);
  const tasks = dbQuery<Record<string, unknown>>('SELECT id, tool, status, detail FROM os_tasks WHERE mission_id = ? ORDER BY order_index', missionId);
  const mission = dbQuery<Record<string, unknown>>('SELECT id, status, outcome_status, summary FROM os_missions WHERE id = ?', missionId)[0];
  let events: Array<Record<string, unknown>> = [];
  try {
    events = dbQuery<Record<string, unknown>>('SELECT event, backlog_id, detail, created_at FROM os_master_mission_events WHERE master_id = ? ORDER BY created_at', masterId);
  } catch (err) {
    events = [{ event: 'events-unreadable', detail: err instanceof Error ? err.message : String(err) }];
  }
  /* Which side of the deadline the recovered attempt's completion fell on. A run row
     that finished before killedAt + waitMs means the resume worked and the wait was
     too tight for this load; no finished row means it never completed. */
  const deadlineAt = killedAt + waitMs;
  const finished = runs
    .map((run) => (typeof run['finished_at'] === 'string' ? Date.parse(run['finished_at'] as string) : Number.NaN))
    .filter((at) => Number.isFinite(at));
  const completedAt = finished.length > 0 ? Math.max(...finished) : null;
  const completionVsDeadline = completedAt === null
    ? 'never-completed'
    : completedAt <= deadlineAt ? 'completed-before-deadline' : 'completed-after-deadline';
  const payload = {
    masterId,
    missionId,
    killedAt: new Date(killedAt).toISOString(),
    deadlineAt: new Date(deadlineAt).toISOString(),
    recoveryWaitMs: waitMs,
    completionVsDeadline,
    completedAt: completedAt === null ? null : new Date(completedAt).toISOString(),
    mission,
    tasks,
    runs,
    events,
  };
  const file = process.env['WORA_RECOVERY_DUMP'] ?? path.join(TMP, 'recovery-dump.json');
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`);
  } catch (err) {
    console.error(`recovery dump could not be written to ${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
  console.log(`RECOVERY-DUMP ${JSON.stringify(payload)}`);
  return { runs, tasks, mission, completionVsDeadline };
}

function dbRun(sql: string, ...params: Array<string | number>): void {
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    db.prepare(sql).run(...params);
  } finally { db.close(); }
}

test('worker process continues a master mission, survives API restart and SIGKILL without duplicate work', { timeout: 120_000 }, async () => {
  slowServer = createServer((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('slow runtime research source');
    }, 3_500);
  });
  await new Promise<void>((resolve) => slowServer!.listen(0, '127.0.0.1', resolve));
  slowPort = (slowServer!.address() as { port: number }).port;

  let apiProcess: ChildProcess | null = null;
  let worker: ChildProcess | null = null;
  try {
    apiProcess = await startApi();
    const registered = await api('/api/os/mission-runtime/register', {
      method: 'POST',
      body: JSON.stringify({
        key: 'process-continuation',
        title: 'Process continuation proof',
        objective: 'Prove that the worker continues the durable master mission without a new prompt.',
        objectives: [{
          title: 'Autonomous continuation',
          priority: 100,
          milestones: [{ title: 'Three items complete', acceptance: ['Each item has a real mission and evidence'] }],
          backlog: [
            { title: 'First CPU item', objective: 'Summarize the first deterministic CPU item for process continuation.', kind: 'verification', track: 'generic', priority: 300, milestoneIndex: 0 },
            { title: 'Slow research item', objective: `research http://127.0.0.1:${slowPort}/slow and summarize it`, kind: 'research', track: null, priority: 200, milestoneIndex: 0 },
            { title: 'Final CPU item', objective: 'Summarize the final deterministic CPU item for process continuation.', kind: 'verification', track: 'generic', priority: 100, dependsOn: [0], milestoneIndex: 0 },
          ],
        }],
      }),
    });
    assert.equal(registered.status, 201);
    const snapshot = await registered.json() as { master: { id: string } };
    const masterId = snapshot.master.id;

    const now = new Date().toISOString();
    dbRun(`INSERT INTO os_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      WS, 'execution_limits', JSON.stringify({ maxConcurrentTasks: 1, leaseTtlMs: 1_200, maxAttempts: 2 }), now);

    const firstWorker = startWorker();
    worker = firstWorker;
    assert.ok(firstWorker.pid);

    await waitFor('first backlog item completed', async () => {
      const rows = dbQuery<{ status: string }>('SELECT status FROM os_master_mission_backlog WHERE master_id = ? AND title = ?', masterId, 'First CPU item');
      return rows[0]?.status === 'completed' ? true : null;
    }, 20_000);

    const firstMission = dbQuery<{ mission_id: string }>('SELECT mission_id FROM os_master_mission_backlog WHERE master_id = ? AND title = ?', masterId, 'First CPU item')[0];
    assert.ok(firstMission?.mission_id);

    // API process termination and restart against the same persistent database.
    await stop(apiProcess, 'SIGTERM');
    apiProcess = null;
    apiProcess = await startApi();
    const afterRestart = await api(`/api/os/mission-runtime/${masterId}`);
    assert.equal(afterRestart.status, 200);
    const restarted = await afterRestart.json() as { master: { status: string }; backlog: Array<{ title: string; status: string }> };
    assert.equal(restarted.master.status, 'active');
    assert.equal(restarted.backlog.find((item) => item.title === 'First CPU item')?.status, 'completed');

    // Wait until the slow research task is really running, then kill the worker
    // process group. The restart must reclaim the lease and finish the item.
    await waitFor('slow research task running', async () => {
      const rows = dbQuery<{ status: string; tool: string }>(`SELECT t.status, t.tool FROM os_tasks t
        JOIN os_master_mission_backlog b ON b.mission_id = t.mission_id
        WHERE b.master_id = ? AND b.title = ? ORDER BY t.order_index`, masterId, 'Slow research item');
      return rows.some((row) => row.status === 'running' && row.tool === 'web.fetch_read') ? true : null;
    }, 20_000);
    const killStartedAt = Date.now();
    await killWorkerGroup(firstWorker);
    worker = null;
    await new Promise((resolve) => setTimeout(resolve, 1_800));
    worker = startWorker();

    await waitFor('master mission completed after recovery', async () => {
      const rows = dbQuery<{ status: string }>('SELECT status FROM os_master_missions WHERE id = ?', masterId);
      return rows[0]?.status === 'completed' ? true : null;
    }, RECOVERY_WAIT_MS);
    const recoveryMs = Date.now() - killStartedAt;

    const backlog = dbQuery<{ title: string; status: string; mission_id: string | null }>(
      'SELECT title, status, mission_id FROM os_master_mission_backlog WHERE master_id = ? ORDER BY priority DESC', masterId,
    );
    assert.equal(backlog.length, 3);
    assert.deepEqual(backlog.map((item) => item.status), ['completed', 'completed', 'completed']);
    assert.equal(new Set(backlog.map((item) => item.mission_id)).size, 3, 'each backlog item keeps exactly one mission');

    const missionCounts = dbQuery<{ mission_id: string; n: number }>(
      'SELECT mission_id, COUNT(*) AS n FROM os_master_mission_backlog WHERE master_id = ? AND mission_id IS NOT NULL GROUP BY mission_id', masterId,
    );
    assert.ok(missionCounts.every((row) => Number(row.n) === 1), 'no backlog item has duplicate missions');

    const slowMission = backlog.find((item) => item.title === 'Slow research item')!.mission_id!;
    /* Printed before the assertions so a red carries the reason, not just a status. */
    const recovery = dumpRecovery(masterId, slowMission, killStartedAt, RECOVERY_WAIT_MS);
    const runs = recovery.runs.map((run) => ({ status: String(run['status']), attempt: run['attempt'], summary: run['summary'] }));
    const taskDetail = recovery.tasks.map((task) => ({ tool: task['tool'], status: task['status'], detail: task['detail'] }));
    assert.ok(runs.some((run) => ['interrupted', 'failed', 'retrying'].includes(run.status)), `the killed attempt is recorded honestly; runs for ${slowMission}: ${JSON.stringify(runs)} task: ${JSON.stringify(taskDetail)}`);
    /* The expectation below is unchanged: the recovered attempt must complete. The
       message only says why it did not, so a red is diagnosable after the fact. */
    assert.ok(runs.some((run) => run.status === 'completed'), `the recovered attempt completed; runs for ${slowMission}: ${JSON.stringify(runs)} task: ${JSON.stringify(taskDetail)} mission: ${JSON.stringify(recovery.mission)} killed at ${new Date(killStartedAt).toISOString()}, deadline ${new Date(killStartedAt + RECOVERY_WAIT_MS).toISOString()} (${RECOVERY_WAIT_MS} ms), verdict ${recovery.completionVsDeadline}`);

    const events = dbQuery<{ event: string; n: number }>(
      'SELECT event, COUNT(*) AS n FROM os_master_mission_events WHERE master_id = ? GROUP BY event', masterId,
    );
    const created = Number(events.find((event) => event.event === 'mission.created')?.n ?? 0);
    const completed = Number(events.find((event) => event.event === 'backlog.completed')?.n ?? 0);
    assert.ok(created >= 3, `expected at least three automatic mission creations, got ${JSON.stringify(events)}`);
    assert.ok(completed >= 3, `expected at least three completion events, got ${JSON.stringify(events)}`);

    const ticks = dbQuery<{ n: number }>('SELECT COUNT(*) AS n FROM os_scheduler_ticks WHERE workspace_id = ?', WS);
    assert.ok(Number(ticks[0]?.n ?? 0) >= 3, 'scheduler ticks are persisted');

    const missions = dbQuery<{ n: number }>('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ?', WS);
    assert.equal(Number(missions[0]?.n ?? 0), 3, 'recovery must not create an extra completed mission');
    assert.ok(recoveryMs > 0 && recoveryMs < 60_000, `unexpected recovery duration ${recoveryMs} ms`);
  } finally {
    await stopWorker(worker);
    await stop(apiProcess, 'SIGTERM');
    if (slowServer) await new Promise<void>((resolve) => slowServer!.close(() => resolve()));
    rmSync(TMP, { recursive: true, force: true });
  }
});
