import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-local-process-'));
const LOCAL_ROOT = path.join(TMP, 'local');
const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_CLOUD_PROVIDER'] = 'process';
process.env['WORA_CLOUD_ALLOW_PROCESS_PROVIDER'] = '1';
process.env['ADMIN_API_KEY'] = 'test-admin-local-process';
mkdirSync(LOCAL_ROOT, { recursive: true });
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createOsRouter } = await import('./router.js');
const express = (await import('express')).default;
const WS = 'wora-local-process-test';
const ADMIN = { Authorization: 'Bearer test-admin-local-process', 'x-workspace': WS, 'Content-Type': 'application/json' };
const CAPS = ['shell', 'fs.read', 'fs.write', 'fs.list'];
let server: Server;
let baseUrl = '';
let origin = '';
let child: ChildProcess | null = null;
let childLog = '';
let deviceId = '';
let deviceToken = '';

async function request(route: string, init: RequestInit = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}${route}`, init);
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try { body = text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { body = { raw: text }; }
  return { status: response.status, body };
}

async function post(route: string, body: unknown, headers: Record<string, string> = ADMIN) {
  return request(route, { method: 'POST', headers, body: JSON.stringify(body) });
}

before(async () => {
  const app = express();
  app.use('/api/os', createOsRouter({ production: false }));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  origin = `http://127.0.0.1:${port}`;
  baseUrl = `${origin}/api/os`;

  const paired = await post('/devices/pair', { name: 'Process worker', platform: 'linux', capabilities: CAPS });
  assert.equal(paired.status, 201, JSON.stringify(paired.body));
  deviceId = String(paired.body['id']);
  const redeemed = await post(`/devices/${deviceId}/redeem`, { code: String(paired.body['pairingCode']), fingerprint: 'fp-process-worker' }, { 'Content-Type': 'application/json' });
  assert.equal(redeemed.status, 200, JSON.stringify(redeemed.body));
  deviceToken = String(redeemed.body['deviceToken']);

  child = spawn(path.join(API_ROOT, 'node_modules', '.bin', 'tsx'), [path.join(API_ROOT, 'src', 'scripts', 'local-worker.ts')], {
    cwd: API_ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      WORA_API_URL: origin,
      WORA_DEVICE_ID: deviceId,
      WORA_DEVICE_TOKEN: deviceToken,
      WORA_LOCAL_ROOT: LOCAL_ROOT,
      WORA_LOCAL_CAPABILITIES: CAPS.join(','),
      WORA_LOCAL_POLL_MS: '100',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk: Buffer) => { childLog += chunk.toString(); });
  child.stderr?.on('data', (chunk: Buffer) => { childLog += chunk.toString(); });

  let online = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const environments = await request('/environments', { headers: ADMIN });
    const local = (environments.body['local'] ?? []) as Array<Record<string, unknown>>;
    const device = local.find((entry) => entry['id'] === deviceId);
    const capabilities = (device?.['capabilities'] ?? []) as Array<Record<string, unknown>>;
    if (device?.['online'] === true && capabilities.some((capability) => capability['id'] === 'shell' && capability['available'] === true)) { online = true; break; }
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(online, true, `local worker did not come online (exit=${String(child.exitCode)}): ${childLog.slice(-1000)}`);
});

after(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => { child!.once('exit', () => resolve()); setTimeout(resolve, 2_000); });
  }
  server?.close();
  rmSync(TMP, { recursive: true, force: true });
});

test('the actual local-worker process executes a routed job and returns a persisted artifact', async () => {
  const result = await post('/environments/exec', {
    tool: 'cloud.exec',
    input: { target: 'local', command: 'printf "process-worker-ok" > result.txt', artifactPaths: ['result.txt'] },
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const output = result.body['output'] as Record<string, unknown>;
  assert.equal(output['environment'], 'local');
  assert.equal(output['exitCode'], 0);
  const jobs = await request(`/devices/${deviceId}/jobs`, { headers: ADMIN });
  const job = (jobs.body as unknown as Array<Record<string, unknown>>).find((entry) => entry['id'] === output['jobId']);
  assert.ok(job);
  assert.equal(job!['status'], 'completed');
  const artifactIds = job!['artifactIds'] as string[];
  assert.equal(artifactIds.length, 1);
  const artifact = await request(`/artifacts/${artifactIds[0]}`, { headers: ADMIN });
  assert.equal(artifact.body['content'], 'process-worker-ok');
});
