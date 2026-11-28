import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-cloud-local-'));
const ROOT = path.join(TMP, 'local-root');
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_CLOUD_PROVIDER'] = 'process';
process.env['WORA_CLOUD_ALLOW_PROCESS_PROVIDER'] = '1';
process.env['ADMIN_API_KEY'] = 'test-admin-cloud-local-routing';
mkdirSync(ROOT, { recursive: true });
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createOsRouter } = await import('./router.js');
const { executeLocalJob } = await import('./local-executor.js');
const { getTool } = await import('./tools.js');
const { createMission, executeMission, getMissionDetail } = await import('./orchestrator.js');
const express = (await import('express')).default;
const WS = 'wora-cloud-local-test';
const ADMIN = { Authorization: 'Bearer test-admin-cloud-local-routing', 'x-workspace': WS, 'Content-Type': 'application/json' };
const CAPS = ['shell', 'fs.read', 'fs.write', 'fs.list'];
let server: Server;
let baseUrl = '';
let deviceId = '';
let deviceToken = '';
let stopWorker = false;
let workerDone: Promise<void> | null = null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function jsonRequest(route: string, init: RequestInit = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}${route}`, init);
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try { body = text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { body = { raw: text }; }
  return { status: response.status, body };
}

async function post(route: string, body: unknown, headers: Record<string, string> = ADMIN) {
  return jsonRequest(route, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function workerClaimLoop(): Promise<void> {
  const auth = { Authorization: `Bearer ${deviceToken}`, 'Content-Type': 'application/json' };
  while (!stopWorker) {
    const claimed = await post(`/devices/${deviceId}/jobs/claim`, { capabilities: CAPS, protocolVersion: 1 }, auth);
    if (claimed.status === 401 || claimed.status === 409) return;
    const job = claimed.body['job'] as Record<string, unknown> | null;
    if (!job) { await sleep(25); continue; }
    const input = (job['input'] && typeof job['input'] === 'object' ? job['input'] : {}) as Record<string, unknown>;
    try {
      const result = await executeLocalJob(ROOT, String(job['tool']), input);
      const paths = Array.isArray(input['artifactPaths']) ? input['artifactPaths'].filter((entry): entry is string => typeof entry === 'string') : [];
      const artifacts = paths.flatMap((relative) => {
        try {
          const absolute = path.resolve(ROOT, relative);
          if (absolute !== ROOT && !absolute.startsWith(ROOT + path.sep)) return [];
          return [{ name: path.basename(absolute), kind: 'file', content: readFileSync(absolute, 'utf8') }];
        } catch { return []; }
      });
      await post(`/devices/${deviceId}/jobs/${String(job['id'])}/complete`, { status: 'completed', output: result.output, artifacts }, auth);
    } catch (error) {
      await post(`/devices/${deviceId}/jobs/${String(job['id'])}/complete`, { status: 'failed', error: error instanceof Error ? error.message : String(error) }, auth);
    }
  }
}

before(async () => {
  const app = express();
  app.use('/api/os', createOsRouter({ production: false }));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/os`;

  const paired = await post('/devices/pair', { name: 'Integration laptop', platform: 'linux', capabilities: CAPS });
  assert.equal(paired.status, 201, JSON.stringify(paired.body));
  deviceId = String(paired.body['id']);
  const redeemed = await post(`/devices/${deviceId}/redeem`, {
    code: String(paired.body['pairingCode']), fingerprint: 'fp-integration-local',
  }, { 'Content-Type': 'application/json' });
  assert.equal(redeemed.status, 200, JSON.stringify(redeemed.body));
  deviceToken = String(redeemed.body['deviceToken']);
  assert.ok(deviceToken.length > 20);
  const heartbeat = await post(`/devices/${deviceId}/heartbeat`, {
    capabilities: CAPS, resources: { cpu: 4, memoryGb: 8 }, protocolVersion: 1,
  }, { Authorization: `Bearer ${deviceToken}`, 'Content-Type': 'application/json' });
  assert.equal(heartbeat.status, 200, JSON.stringify(heartbeat.body));
  assert.deepEqual(heartbeat.body['capabilities'], CAPS);
});

after(async () => {
  stopWorker = true;
  await workerDone?.catch(() => undefined);
  server?.close();
  rmSync(TMP, { recursive: true, force: true });
  process.env['WORA_CLOUD_PROVIDER'] = 'process';
});

test('shell financial intent is escalated while ordinary commands remain autonomous', () => {
  const exec = getTool('cloud.exec');
  assert.ok(exec?.riskForInput);
  assert.equal(exec!.riskForInput!({ command: 'pay invoice 42' }).risk, 'high');
  assert.equal(exec!.riskForInput!({ command: 'node --test test/app.test.mjs' }).risk, 'medium');
});

test('the local executor runs a real command and rejects path traversal', async () => {
  const result = await executeLocalJob(ROOT, 'shell', { command: 'printf "executor-ok"' }) as { output: { stdout: string; exitCode: number } };
  assert.equal(result.output.stdout, 'executor-ok');
  assert.equal(result.output.exitCode, 0);
  await assert.rejects(() => executeLocalJob(ROOT, 'fs.read', { path: '../../etc/passwd' }), /escapes the local workspace/);
});

test('desktop automation is implemented but fails closed when no display is available', async () => {
  const { listTools } = await import('./tools.js');
  const ids = listTools().map((tool) => tool.id);
  for (const id of ['desktop.list_windows', 'desktop.focus', 'desktop.type', 'desktop.key', 'desktop.click']) assert.ok(ids.includes(id), id);
  await assert.rejects(() => executeLocalJob(ROOT, 'desktop.list_windows', {}), /unavailable|DISPLAY|WAYLAND/iu);
});

test('authenticated pairing exposes live cloud and local capabilities without leaking the token', async () => {
  const environments = await jsonRequest('/environments', { headers: ADMIN });
  assert.equal(environments.status, 200);
  const cloud = environments.body['cloud'] as Record<string, unknown>;
  assert.equal(cloud['operational'], true);
  assert.equal(cloud['primary'] ?? environments.body['primary'], 'cloud');
  const local = environments.body['local'] as Array<Record<string, unknown>>;
  const device = local.find((entry) => entry['id'] === deviceId);
  assert.ok(device);
  assert.equal(device!['online'], true);
  assert.ok((device!['capabilities'] as Array<Record<string, unknown>>).some((capability) => capability['id'] === 'shell' && capability['available'] === true));
  assert.equal(JSON.stringify(environments.body).includes(deviceToken), false);

  const wrong = await post(`/devices/${deviceId}/heartbeat`, { capabilities: ['shell'] }, { 'Content-Type': 'application/json' });
  assert.equal(wrong.status, 401);
  const wrongClaim = await post(`/devices/${deviceId}/jobs/claim`, { capabilities: CAPS }, { Authorization: 'Bearer wrong-token', 'Content-Type': 'application/json' });
  assert.equal(wrongClaim.status, 401);
});

test('cloud is primary for auto execution and returns real command output', async () => {
  const result = await post('/environments/exec', { tool: 'cloud.exec', input: { command: 'printf "cloud-ok"', target: 'auto' } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const output = result.body['output'] as Record<string, unknown>;
  assert.equal(output['environment'], 'cloud');
  assert.equal(output['stdout'], 'cloud-ok');
  assert.equal(output['exitCode'], 0);

  const jobs = await jsonRequest(`/devices/${deviceId}/jobs`, { headers: ADMIN });
  assert.equal((jobs.body as unknown as Array<unknown>).length, 0, 'auto cloud execution must not queue a local job');
});

test('an explicit local target returns a real result and a downloadable artifact', async () => {
  workerDone = workerClaimLoop();
  const capabilityRoute = await post('/environments/exec', {
    tool: 'cloud.exec',
    input: { command: 'printf "desktop-capability"', target: 'auto', requiredCapabilities: ['desktop'] },
  });
  assert.equal(capabilityRoute.status, 200, JSON.stringify(capabilityRoute.body));
  assert.equal((capabilityRoute.body['output'] as Record<string, unknown>)['environment'], 'local', 'a local-only capability must route to an authenticated worker');
  const result = await post('/environments/exec', {
    tool: 'cloud.exec',
    input: { command: 'printf "local-artifact" > proof.txt', target: 'local', artifactPaths: ['proof.txt'] },
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const output = result.body['output'] as Record<string, unknown>;
  assert.equal(output['environment'], 'local');
  assert.equal(output['exitCode'], 0);
  const jobId = String(output['jobId']);
  const jobs = await jsonRequest(`/devices/${deviceId}/jobs`, { headers: ADMIN });
  const job = (jobs.body as unknown as Array<Record<string, unknown>>).find((entry) => entry['id'] === jobId);
  assert.ok(job);
  assert.equal(job!['status'], 'completed');
  const artifactIds = job!['artifactIds'] as string[];
  assert.equal(artifactIds.length, 1);
  const artifact = await jsonRequest(`/artifacts/${artifactIds[0]}`, { headers: ADMIN });
  assert.equal(artifact.status, 200);
  assert.equal(artifact.body['content'], 'local-artifact');
});

test('the central mission records real cloud output as task evidence', async () => {
  const missionId = createMission({
    workspaceId: WS, objective: 'Run a real cloud verification command', actor: 'test',
    plan: [{
      title: 'Run cloud command', objective: 'Execute a real command in the cloud computer', specialization: 'software_engineer',
      tool: 'cloud.exec', toolInput: { command: 'printf "mission-cloud-ok"', target: 'auto' },
      dependsOn: [], acceptance: ['Command output is recorded'], detail: 'cloud evidence mission',
    }],
  });
  await executeMission(missionId, 'test');
  const detail = getMissionDetail(WS, missionId)!;
  assert.equal(detail.status, 'completed');
  const task = detail.tasks.find((entry) => entry.tool === 'cloud.exec')!;
  assert.equal(task.status, 'completed');
  const evidence = task.runs[0]!.evidence[0] as unknown as { output?: Record<string, unknown> };
  assert.equal(evidence.output?.['environment'], 'cloud');
  assert.equal(evidence.output?.['stdout'], 'mission-cloud-ok');
});

test('a financial shell command pauses for approval and a denial never executes it', async () => {
  const missionId = createMission({
    workspaceId: WS, objective: 'Pay a vendor invoice', actor: 'test',
    plan: [{
      title: 'Pay invoice', objective: 'Submit a payment command', specialization: 'software_engineer',
      tool: 'cloud.exec', toolInput: { command: 'pay invoice 42', target: 'auto' },
      dependsOn: [], acceptance: ['Financial approval recorded'], detail: 'financial approval boundary',
    }],
  });
  await executeMission(missionId, 'test');
  const waiting = getMissionDetail(WS, missionId)!;
  assert.equal(waiting.status, 'awaiting_approval');
  const pending = waiting.approvals.find((approval) => approval.status === 'pending' && approval.toolId === 'cloud.exec');
  assert.ok(pending);
  const { decideApproval } = await import('./governance.js');
  decideApproval(WS, pending!.id, 'denied', 'no financial approval', 'reviewer');
  await executeMission(missionId, 'test');
  const after = getMissionDetail(WS, missionId)!;
  assert.equal(after.status, 'failed');
  assert.match(after.tasks.find((task) => task.tool === 'cloud.exec')!.detail, /no financial approval/);
});

test('auto routes to local when cloud is unavailable, and cloud continues when local is revoked', async () => {
  const previousProvider = process.env['WORA_CLOUD_PROVIDER'];
  const previousImage = process.env['WORA_CLOUD_IMAGE'];
  const previousPull = process.env['WORA_CLOUD_DOCKER_PULL'];
  process.env['WORA_CLOUD_PROVIDER'] = 'docker';
  process.env['WORA_CLOUD_IMAGE'] = 'wora-cloud-missing-for-fallback-test:1.0.0';
  delete process.env['WORA_CLOUD_DOCKER_PULL'];
  const fallback = await post('/environments/exec', { tool: 'cloud.exec', input: { command: 'printf "fallback-ok"', target: 'auto' } });
  assert.equal(fallback.status, 200, JSON.stringify(fallback.body));
  assert.equal((fallback.body['output'] as Record<string, unknown>)['environment'], 'local');

  stopWorker = true;
  await workerDone;
  process.env['WORA_CLOUD_PROVIDER'] = previousProvider ?? 'process';
  if (previousImage === undefined) delete process.env['WORA_CLOUD_IMAGE']; else process.env['WORA_CLOUD_IMAGE'] = previousImage;
  if (previousPull === undefined) delete process.env['WORA_CLOUD_DOCKER_PULL']; else process.env['WORA_CLOUD_DOCKER_PULL'] = previousPull;
  const revoked = await post(`/devices/${deviceId}/revoke`, {});
  assert.equal(revoked.status, 200);
  const localOnly = await post('/environments/exec', { tool: 'cloud.exec', input: { command: 'printf "must-not-run"', target: 'local' } });
  assert.equal(localOnly.status, 422, JSON.stringify(localOnly.body));
  assert.match(String(localOnly.body['error']), /local worker/i);
  const cloud = await post('/environments/exec', { tool: 'cloud.exec', input: { command: 'printf "cloud-still-ok"' } });
  assert.equal(cloud.status, 200, JSON.stringify(cloud.body));
  assert.equal((cloud.body['output'] as Record<string, unknown>)['environment'], 'cloud');
});
