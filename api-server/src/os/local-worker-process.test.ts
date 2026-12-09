import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, type Server } from 'node:http';
import { browserAvailability } from '../runtime/browser.js';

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
const { runTool } = await import('./tools.js');
const express = (await import('express')).default;
const WS = 'wora-local-process-test';
const ADMIN = { Authorization: 'Bearer test-admin-local-process', 'x-workspace': WS, 'Content-Type': 'application/json' };
const CAPS = ['shell', 'fs.read', 'fs.write', 'fs.list', 'browser'];
let server: Server;
let baseUrl = '';
let origin = '';
let child: ChildProcess | null = null;
let pageServer: Server | null = null;
let pageUrl = '';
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
  pageServer = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>Local Browser Proof</title><h1>Local browser automation</h1><button id="next">Next page</button>');
  });
  await new Promise<void>((resolve) => pageServer!.listen(0, '127.0.0.1', () => resolve()));
  const pageAddress = pageServer.address();
  pageUrl = `http://127.0.0.1:${typeof pageAddress === 'object' && pageAddress ? pageAddress.port : 0}/`;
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
      WORA_BROWSER_EXECUTABLE_PATH: process.env['WORA_BROWSER_EXECUTABLE_PATH'] ?? '/usr/bin/chromium',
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
  pageServer?.close();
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

/* 240s, not 90s, to match the browser.open tool's own 150s limit. Observed on a
   GitHub runner: 19.3s warm, 43.9s slow for this whole test, so a 90s test budget
   could expire while a launch was still inside its own timeout and report the
   budget instead of the cause. */
test('the actual local worker executes real browser actions and stores a screenshot artifact', { timeout: 240_000 }, async (t) => {
  // This test drives a real Chromium. A machine without one is an environment
  // fact, not a defect in the worker, so it reports a skip with the reason
  // browser.ts already computed instead of a failure.
  const availability = await browserAvailability();
  if (!availability.available) {
    t.skip(`no browser binary available: ${availability.reason}`);
    return;
  }
  const ctx = {
    workspaceId: WS, actor: 'test', requestedBy: 'test',
    permissions: new Set(['browser:read', 'browser:interact']),
    toolAllowlist: new Set(['browser.open', 'browser.inspect', 'browser.screenshot', 'browser.click', 'browser.close']),
  };
  const opened = await runTool('browser.open', { url: pageUrl, target: 'local' }, ctx);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const openOutput = opened.output as Record<string, unknown>;
  assert.equal(openOutput['environment'], 'local');
  assert.equal(openOutput['title'], 'Local Browser Proof');
  assert.match(String(openOutput['text']), /Local browser automation/u);

  const inspected = await runTool('browser.inspect', { sessionId: 'local-browser', target: 'local' }, ctx);
  assert.equal(inspected.ok, true, JSON.stringify(inspected));
  assert.match(String((inspected.output as Record<string, unknown>)['text']), /Local browser automation/u);

  const shot = await runTool('browser.screenshot', { sessionId: 'local-browser', target: 'local', name: 'local-proof.png' }, ctx);
  assert.equal(shot.ok, true, JSON.stringify(shot));
  const shotOutput = shot.output as Record<string, unknown>;
  assert.equal(shotOutput['environment'], 'local');
  assert.ok(Number(shotOutput['bytes']) > 0);
  const artifactIds = shotOutput['artifactIds'] as string[];
  assert.equal(artifactIds.length, 1);
  const artifact = await request(`/artifacts/${artifactIds[0]}`, { headers: ADMIN });
  assert.equal(artifact.status, 200);
  assert.match(String(artifact.body['name']), /local-proof\.png/u);
  assert.ok(String(artifact.body['content']).length > 0);
  const closed = await runTool('browser.close', { sessionId: 'local-browser', target: 'local', reason: 'test complete' }, ctx);
  assert.equal(closed.ok, true, JSON.stringify(closed));
  assert.equal((closed.output as Record<string, unknown>)['environment'], 'local');
  assert.equal((closed.output as Record<string, unknown>)['closed'], true);
});
