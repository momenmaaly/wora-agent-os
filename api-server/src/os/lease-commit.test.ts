/**
 * WORA OS — a mission must not stay failed after its work is completed.
 *
 * Seen in CI on run 48749563562 (api 24): mission failed, task web.fetch_read
 * completed with detail "lease_lost_before_commit", and the mission stayed failed
 * after the retry finished the task. The commit guard in orchestrator.ts rejects a
 * result whose task lease was lost, sets failed = true, and the mission decision is
 * never revisited when whoever holds the lease now completes the same work.
 *
 * The guard is right to refuse the commit. What this test holds is what a refused
 * commit does to the mission: it must not end it permanently while the work is
 * still going to be done.
 *
 * Modelled on process-recovery: real API and worker processes over one SQLite file.
 * The lease is taken over from outside rather than by killing the worker, which is
 * the same state a killed worker leaves behind and it is deterministic.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-lease-commit-'));
const DB_PATH = path.join(TMP, 'wora.db');
const WORKSPACE = path.join(TMP, 'workspace');
mkdirSync(WORKSPACE, { recursive: true });
const TSX = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
const API_PORT = 45000 + Math.floor(Math.random() * 1000);
const API_BASE = `http://127.0.0.1:${API_PORT}`;
const WS = 'wora-preview';
let TEST_FETCH_PORT = '';

function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: 'test',
    WORA_OS_DB: DB_PATH,
    WORA_WORKSPACE: WORKSPACE,
    WORA_OS_WORKSPACE_ID: WS,
    WORA_ALLOW_PRIVATE_OUTBOUND_FOR_TESTS: '1',
    WORA_TEST_ALLOWED_PORTS: TEST_FETCH_PORT,
    WORA_MCP_RESOURCE_LIMITS: '0',
    ...extra,
  };
}

async function waitFor<T>(label: string, fn: () => Promise<T | null>, timeoutMs = 20_000): Promise<T> {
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
  const child = spawn(TSX, ['src/scripts/preview-server.ts'], {
    cwd: process.cwd(), env: childEnv({ PORT: String(API_PORT), PREVIEW_HOST: '127.0.0.1' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString('utf8'); });
  await waitFor('API health', async () => {
    try { return (await api('/api/os/missions')).ok ? true : null; } catch { return null; }
  }, 25_000).catch((error) => { throw new Error(`${error.message}\nAPI output:\n${output}`); });
  return child;
}

function startWorker(): ChildProcess {
  const child = spawn(TSX, ['src/scripts/os-worker.ts'], {
    cwd: process.cwd(), env: childEnv({ WORA_OS_WORKER_INTERVAL_MS: '200' }),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  child.stdout.on('data', (chunk: Buffer) => { process.stderr.write(`[worker] ${chunk.toString('utf8')}`); });
  child.stderr.on('data', (chunk: Buffer) => { process.stderr.write(`[worker:err] ${chunk.toString('utf8')}`); });
  return child;
}

async function stop(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    try { if (child.pid) process.kill(-child.pid, 'SIGTERM'); } catch { /* not a group leader */ }
    try { child.kill('SIGTERM'); } catch { resolve(); }
    setTimeout(resolve, 3_000).unref();
  });
}

const children: ChildProcess[] = [];
let slowServer: Server | null = null;
after(async () => {
  for (const child of children) await stop(child);
  slowServer?.close();
  rmSync(TMP, { recursive: true, force: true });
});

test('a mission whose task completed is not left recorded failed', async () => {
  slowServer = createServer((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('slow research source');
    }, 2_500);
  });
  await new Promise<void>((resolve) => slowServer!.listen(0, '127.0.0.1', resolve));
  TEST_FETCH_PORT = String((slowServer!.address() as { port: number }).port);
  mkdirSync(path.join(WORKSPACE, WS), { recursive: true });

  const apiProcess = await startApi();
  children.push(apiProcess);
  try {
    const created = await api('/api/os/missions', {
      method: 'POST',
      body: JSON.stringify({ objective: `research http://127.0.0.1:${TEST_FETCH_PORT}/slow and summarize it`, execute: false }),
    });
    assert.equal(created.status, 202);
    const mission = await created.json() as { id: string; tasks: Array<{ id: string; tool: string }> };
    assert.equal(mission.tasks[0]!.tool, 'web.fetch_read');

    // Two attempts, so the retry that finishes the work is allowed by the limits.
    const db = new DatabaseSync(DB_PATH);
    const now = new Date().toISOString();
    db.exec('PRAGMA busy_timeout = 5000;');
    db.prepare('INSERT INTO os_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .run(WS, 'execution_limits', JSON.stringify({ maxConcurrentTasks: 1, leaseTtlMs: 1_200, maxAttempts: 2 }), now);
    db.close();

    const worker = startWorker();
    children.push(worker);
    await waitFor('first task running', async () => {
      const response = await api(`/api/os/missions/${mission.id}`);
      if (!response.ok) return null;
      const detail = await response.json() as { tasks: Array<{ status: string }> };
      if (detail.tasks[0]?.status === 'failed' || detail.tasks[0]?.status === 'blocked') {
        throw new Error(`first task did not start: ${JSON.stringify(detail)}`);
      }
      return detail.tasks[0]?.status === 'running' ? true : null;
    });

    // The takeover: another execution now owns this task, which is the state a killed
    // worker leaves behind once the recovery re-claims the lease. The owner of the
    // lease is what the commit guard reads, so this is the same decision point.
    const takeover = new DatabaseSync(DB_PATH);
    takeover.exec('PRAGMA busy_timeout = 5000;');
    const taskId = mission.tasks[0]!.id;
    const changed = takeover.prepare('UPDATE os_task_leases SET owner_id = ?, expires_at = ? WHERE task_id = ?')
      .run('worker:intruder', new Date(Date.now() + 60_000).toISOString(), taskId);
    takeover.close();
    assert.equal(Number(changed.changes), 1, 'the lease must have existed to be taken over');

    // The refused commit is the moment to look: the guard fires in the execution that
    // lost the lease, and what it does to the mission is the defect.
    const refused = await waitFor('the refused commit', async () => {
      const inspect = new DatabaseSync(DB_PATH);
      inspect.exec('PRAGMA busy_timeout = 5000;');
      const runs = inspect.prepare('SELECT status, issues FROM os_runs WHERE task_id = ?').all(taskId) as Array<{ status: string; issues: string }>;
      inspect.close();
      return runs.some((run) => run.status === 'failed' && run.issues.includes('lease_lost_before_commit')) ? runs : null;
    }, 30_000);
    const afterRefusal = await (await api(`/api/os/missions/${mission.id}`)).json() as { status: string };
    console.log(`LEASE_COMMIT after-refusal mission=${afterRefusal.status} runs=${JSON.stringify(refused.map((run) => run.status))}`);

    // Whoever holds the lease now does the work: a second worker completes the task.
    const second = startWorker();
    children.push(second);
    await waitFor('the task to complete after the takeover', async () => {
      const response = await api(`/api/os/missions/${mission.id}`);
      if (!response.ok) return null;
      const value = await response.json() as { tasks: Array<{ id: string; status: string }> };
      return value.tasks.find((entry) => entry.id === taskId)?.status === 'completed' ? true : null;
    }, 45_000);

    // The invariant: once every task has reached a terminal state the mission must
    // reach a terminal state that reflects them. Running forever and failed-wrongly
    // are two ways of saying nobody wrote the verdict.
    const settled = await waitFor('the mission to settle', async () => {
      const value = await (await api(`/api/os/missions/${mission.id}`)).json() as { status: string; tasks: Array<{ id: string; status: string; detail?: string }> };
      return ['completed', 'failed', 'cancelled'].includes(value.status) ? value : null;
    }, 20_000).catch(async () => {
      const value = await (await api(`/api/os/missions/${mission.id}`)).json() as { status: string; tasks: Array<{ id: string; status: string }> };
      throw new Error(`the mission never settled: ${value.status} after every task was terminal (${JSON.stringify(value.tasks.map((task) => `${task.id}:${task.status}`))})`);
    });
    console.log(`LEASE_COMMIT settled mission=${settled.status} tasks=${JSON.stringify(settled.tasks.map((task) => `${task.id}:${task.status}`))}`);
    assert.ok(settled.tasks.every((task) => task.status === 'completed'), 'the work was completed by whoever held the lease');
    assert.notEqual(settled.status, 'failed', `every task completed, so the mission must not be recorded failed: ${JSON.stringify(settled.tasks)}`);
  } finally {
    await stop(apiProcess);
  }
});
