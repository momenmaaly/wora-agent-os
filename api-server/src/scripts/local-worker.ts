/**
 * WORA Personal local worker.
 *
 * Usage:
 *   WORA_API_URL=http://127.0.0.1:4000 \
 *   WORA_DEVICE_ID=dev_... WORA_DEVICE_TOKEN=... \
 *   WORA_LOCAL_ROOT=$HOME/wora-local \
 *   WORA_LOCAL_CAPABILITIES=shell,fs.read,fs.write,fs.list \
 *   npx tsx src/scripts/local-worker.ts
 *
 * Pair first through POST /api/os/devices/pair, then redeem with the one-time
 * code. The returned deviceToken is the only credential this worker stores.
 */
import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { executeLocalJob, readLocalArtifact } from '../os/local-executor.js';

const apiUrl = (process.env['WORA_API_URL'] ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');
const deviceId = process.env['WORA_DEVICE_ID'] ?? '';
const token = process.env['WORA_DEVICE_TOKEN'] ?? '';
const root = path.resolve(process.env['WORA_LOCAL_ROOT'] ?? path.join(process.env['HOME'] ?? '.', 'wora-local'));
const pollMs = Math.min(Math.max(Number(process.env['WORA_LOCAL_POLL_MS'] ?? 1_000), 250), 60_000);

if (!deviceId || !token) {
  console.error('WORA_DEVICE_ID and WORA_DEVICE_TOKEN are required');
  process.exit(2);
}
mkdirSync(root, { recursive: true, mode: 0o700 });
try { accessSync(root, constants.R_OK | constants.W_OK); }
catch { console.error(`WORA_LOCAL_ROOT is not readable/writable: ${root}`); process.exit(2); }

function supportedCapabilities(): string[] {
  const capabilities: string[] = [];
  if (process.platform !== 'win32') capabilities.push('shell');
  capabilities.push('fs.read', 'fs.list');
  try { accessSync(root, constants.W_OK); capabilities.push('fs.write'); } catch { /* read-only root */ }
  const browser = [process.env['WORA_BROWSER_EXECUTABLE_PATH'], '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']
    .find((candidate): candidate is string => Boolean(candidate && existsSync(candidate)));
  if (browser) capabilities.push('browser');
  if ((process.env['DISPLAY'] || process.env['WAYLAND_DISPLAY']) && ['/usr/bin/xdotool', '/usr/bin/wmctrl'].some((candidate) => existsSync(candidate))) capabilities.push('desktop');
  const requested = (process.env['WORA_LOCAL_CAPABILITIES'] ?? capabilities.join(',')).split(',').map((entry) => entry.trim()).filter(Boolean);
  return capabilities.filter((capability) => requested.includes(capability));
}

async function post(endpoint: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${apiUrl}/api/os${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  try { parsed = text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { parsed = { raw: text.slice(0, 500) }; }
  return { status: response.status, body: parsed };
}

async function heartbeat(): Promise<void> {
  const result = await post(`/devices/${encodeURIComponent(deviceId)}/heartbeat`, {
    capabilities: supportedCapabilities(),
    resources: { platform: process.platform, arch: process.arch, root, pid: process.pid, browserExecutable: process.env['WORA_BROWSER_EXECUTABLE_PATH'] ?? null, desktop: Boolean((process.env['DISPLAY'] || process.env['WAYLAND_DISPLAY']) && ['/usr/bin/xdotool', '/usr/bin/wmctrl'].some((candidate) => existsSync(candidate))) },
    protocolVersion: 1,
  });
  if (result.status === 409 || result.status === 401) throw Object.assign(new Error(`device heartbeat rejected: ${result.status}`), { terminal: true });
  if (result.status >= 400) throw new Error(`device heartbeat failed: ${result.status} ${JSON.stringify(result.body).slice(0, 300)}`);
}

function artifactPaths(input: Record<string, unknown>): string[] {
  return Array.isArray(input['artifactPaths'])
    ? input['artifactPaths'].filter((entry): entry is string => typeof entry === 'string').slice(0, 20)
    : [];
}

async function runJob(job: Record<string, unknown>): Promise<void> {
  const jobId = String(job['id']);
  const tool = String(job['tool']);
  const input = (job['input'] && typeof job['input'] === 'object' ? job['input'] : {}) as Record<string, unknown>;
  const logs: unknown[] = [{ at: new Date().toISOString(), message: `claimed ${tool}` }];
  try {
    const result = await executeLocalJob(root, tool, input);
    const artifacts = artifactPaths(input).flatMap((relative) => {
      try {
        const artifact = readLocalArtifact(root, relative);
        return [{ name: artifact.name, kind: 'file', content: artifact.content }];
      } catch { return []; }
    });
    await post(`/devices/${encodeURIComponent(deviceId)}/jobs/${encodeURIComponent(jobId)}/complete`, {
      status: 'completed', output: result.output, logs, artifacts,
    });
  } catch (error) {
    await post(`/devices/${encodeURIComponent(deviceId)}/jobs/${encodeURIComponent(jobId)}/complete`, {
      status: 'failed', error: error instanceof Error ? error.message : String(error), logs,
    });
  }
}

let stopped = false;
const stop = () => { stopped = true; };
process.once('SIGTERM', stop);
process.once('SIGINT', stop);

const heartbeatTimer = setInterval(() => { void heartbeat().catch((error) => console.error(JSON.stringify({ event: 'local-worker.heartbeat-error', error: error instanceof Error ? error.message : String(error) }))); }, 15_000);
heartbeatTimer.unref?.();
await heartbeat();
console.log(JSON.stringify({ event: 'local-worker.started', deviceId, root, capabilities: supportedCapabilities(), apiUrl }));
while (!stopped) {
  try {
    const claimed = await post(`/devices/${encodeURIComponent(deviceId)}/jobs/claim`, { capabilities: supportedCapabilities(), protocolVersion: 1 });
    if (claimed.status === 401 || claimed.status === 409) {
      console.error(JSON.stringify({ event: 'local-worker.rejected', status: claimed.status, body: claimed.body }));
      process.exit(4);
    }
    if (claimed.status >= 400) throw new Error(`claim failed: ${claimed.status} ${JSON.stringify(claimed.body).slice(0, 300)}`);
    const job = claimed.body['job'];
    if (job && typeof job === 'object') {
      await runJob(job as Record<string, unknown>);
    } else {
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  } catch (error) {
    const terminal = (error as { terminal?: boolean }).terminal === true;
    console.error(JSON.stringify({ event: 'local-worker.error', error: error instanceof Error ? error.message : String(error), terminal }));
    if (terminal) process.exit(3);
    await new Promise((resolve) => setTimeout(resolve, Math.max(pollMs, 5_000)));
  }
}
clearInterval(heartbeatTimer);
console.log(JSON.stringify({ event: 'local-worker.stopped', deviceId }));
