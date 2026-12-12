/**
 * Real Docker integration tests.
 *
 * These run only when WORA_DOCKER_INTEGRATION=1 and a Docker daemon is
 * available. They create and inspect real containers; nothing is simulated.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const ENABLED = process.env['WORA_DOCKER_INTEGRATION'] === '1' && existsSync('/var/run/docker.sock');
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-docker-tests-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RUNTIME_ROOT'] = path.join(TMP, 'runtime');
process.env['WORA_CLOUD_PROVIDER'] = 'docker';
process.env['WORA_CLOUD_IMAGE'] = process.env['WORA_CLOUD_IMAGE'] ?? 'node:22-alpine';
process.env['AUTH_SECRET'] = 'test-secret-0123456789abcdef0123456789abcdef';
process.env['WORA_ALLOW_PRIVATE_OUTBOUND_FOR_TESTS'] = '1';
process.env['WORA_BROWSER_EXECUTABLE_PATH'] = '/usr/bin/chromium';

const WS = 'wora-docker-test';
let docServer: Server;
let docPort = 0;
let docUrl = '';

before(async () => {
  if (!ENABLED) return;
  docServer = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>Docker Browser Test</title><h1>Docker browser evidence</h1><p>Reached through the isolated network proxy.</p>');
  });
  await new Promise<void>((resolve) => docServer.listen(0, '0.0.0.0', () => resolve()));
  const address = docServer.address();
  docPort = typeof address === 'object' && address ? address.port : 0;
  process.env['WORA_TEST_ALLOWED_PORTS'] = String(docPort);
});

after(async () => {
  if (!ENABLED) { rmSync(TMP, { recursive: true, force: true }); return; }
  const { closeAllBrowserSessionsForTests } = await import('./browser.js');
  await closeAllBrowserSessionsForTests().catch(() => undefined);
  docServer?.closeAllConnections();
  await new Promise<void>((resolve) => docServer?.close(() => resolve()) ?? resolve());
  rmSync(TMP, { recursive: true, force: true });
});

test('real Docker cloud computer: create, exec, files, isolation, limits and cleanup', { skip: !ENABLED, timeout: 180_000 }, async () => {
  const { createComputerSession, execComputer, getComputerSession, readSessionFile, stopComputerSession, writeSessionFile } = await import('./cloud.js');
  const session = await createComputerSession({ workspaceId: WS, actor: 'docker-test', ttlMinutes: 5 });
  assert.equal(session.provider, 'docker');
  assert.equal(session.status, 'running');
  const container = String(session.metadata['container'] ?? '');
  assert.ok(container.startsWith('wora-cloud-'));
  const running = await execFileAsync('docker', ['inspect', container, '--format', '{{.State.Running}}'], { timeout: 10_000 });
  assert.equal(running.stdout.trim(), 'true');

  const run = await execComputer({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', command: "printf 'docker-ok' && printf 'err-ok' >&2" });
  assert.equal(run.exitCode, 0);
  assert.match(run.stdout, /docker-ok/u);
  assert.match(run.stderr, /err-ok/u);

  writeSessionFile({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', path: 'proof.txt', content: 'workspace-only' });
  const read = readSessionFile({ workspaceId: WS, sessionId: session.id, path: 'proof.txt', actor: 'docker-test' });
  assert.equal(read.content, 'workspace-only');
  assert.throws(() => writeSessionFile({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', path: '../escape.txt', content: 'x' }), /escape|outside|workspace|invalid/iu);

  const noNetwork = await execComputer({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', command: "node -e \"fetch('http://example.com',{signal:AbortSignal.timeout(2000)}).then(()=>process.exit(0)).catch(()=>process.exit(7))\"", timeoutMs: 8_000 });
  assert.notEqual(noNetwork.exitCode, 0, 'network=none must prevent egress');

  const readonly = await execComputer({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', command: 'touch /host-write-test' });
  assert.notEqual(readonly.exitCode, 0, 'the container root filesystem must be read-only');

  const timed = await execComputer({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', command: 'sleep 3', timeoutMs: 1_000 });
  assert.equal(timed.timedOut, true);

  await stopComputerSession({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', reason: 'integration complete' });
  assert.equal(getComputerSession(WS, session.id)?.status, 'stopped');
  await assert.rejects(execFileAsync('docker', ['inspect', container], { timeout: 10_000 }), /no such object|no such container/iu);
});

test('real Docker cloud computer: the container is the mission workspace, not an empty scratch directory', { skip: !ENABLED, timeout: 180_000 }, async () => {
  // The defect this pins: docker mounted a per-session scratch directory as
  // /workspace while the mission's repository copy and plan inputs lived in the
  // workspace, so every command ran against nothing. The file below exists in
  // the mission workspace only; reading it from inside the container is the
  // proof, and it fails the moment the mount stops being the workspace.
  const { createComputerSession, execComputer, stopComputerSession } = await import('./cloud.js');
  const { workspacePath } = await import('../os/workspace.js');
  const { sessionDir } = await import('./paths.js');
  const marker = `docker-workspace-only-${process.pid}`;
  const workspace = workspacePath(WS);
  writeFileSync(path.join(workspace, 'plan-input.txt'), `${marker}\n`);

  const session = await createComputerSession({ workspaceId: WS, actor: 'docker-test', ttlMinutes: 5 });
  try {
    assert.equal(session.provider, 'docker');
    assert.equal(session.workspaceDir, workspace, 'the session row names the mission workspace');

    const where = await execComputer({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', command: 'pwd' });
    assert.equal(where.exitCode, 0, where.stderr);
    assert.equal(where.stdout.trim(), '/workspace');

    const read = await execComputer({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', command: 'cat plan-input.txt' });
    assert.equal(read.exitCode, 0, `the container must see the plan input: ${read.stderr}`);
    assert.equal(read.stdout.trim(), marker);

    // The scratch directory the provider used to mount is empty and is not what
    // the container is looking at: the same file is absent there.
    const scratch = sessionDir(WS, session.id);
    assert.equal(existsSync(path.join(scratch, 'plan-input.txt')), false);
  } finally {
    await stopComputerSession({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', reason: 'mount proof complete' });
  }
});

test('real Docker browser: internal network, proxy-only page access, screenshot and cleanup', { skip: !ENABLED, timeout: 240_000 }, async () => {
  const { closeBrowserSession, createBrowserSession, browserOpen, browserScreenshot } = await import('./browser.js');
  const { ensureBrowserNetwork } = await import('./browser-docker.js');
  process.env['WORA_BROWSER_PROVIDER'] = 'docker';
  process.env['WORA_BROWSER_SANDBOX'] = 'container';
  process.env['WORA_BROWSER_ALLOW_CONTAINER_SANDBOX'] = '1';
  process.env['WORA_BROWSER_IMAGE'] = process.env['WORA_TEST_BROWSER_IMAGE'] ?? 'wora-browser-runtime:1.0.1';
  const { gateway } = await ensureBrowserNetwork();
  const url = `http://${gateway}:${docPort}/`;
  const session = await createBrowserSession({ workspaceId: WS, actor: 'docker-test', ttlMinutes: 5 });
  assert.equal(session.metadata['provider'], 'docker');
  assert.equal(session.metadata['isolated'], true);
  const opened = await browserOpen(WS, session.id, url, 'docker-test');
  assert.equal(opened['title'], 'Docker Browser Test');
  const screenshot = await browserScreenshot(WS, session.id, { name: 'docker-browser.png' }, 'docker-test');
  assert.ok(Number(screenshot['bytes']) > 0);
  const name = String(session.metadata['containerName'] ?? '');
  await assert.rejects(
    execFileAsync('docker', ['exec', name, 'node', '-e', "fetch('https://example.com',{signal:AbortSignal.timeout(2000)}).then(()=>process.exit(0)).catch(()=>process.exit(8))"], { timeout: 15_000 }),
    /exit code 8|Command failed/u,
    'the browser container must have no direct egress',
  );
  await closeBrowserSession({ workspaceId: WS, sessionId: session.id, actor: 'docker-test', reason: 'integration complete' });
  if (name) await assert.rejects(execFileAsync('docker', ['inspect', name], { timeout: 10_000 }), /no such object|no such container/iu);
});

test('real Docker browser: failure and action timeout remove the browser container', { skip: !ENABLED, timeout: 180_000 }, async () => {
  const { closeBrowserSession, createBrowserSession, browserOpen, getBrowserSession } = await import('./browser.js');
  process.env['WORA_BROWSER_PROVIDER'] = 'docker';
  process.env['WORA_BROWSER_SANDBOX'] = 'container';
  process.env['WORA_BROWSER_ALLOW_CONTAINER_SANDBOX'] = '1';
  process.env['WORA_BROWSER_IMAGE'] = process.env['WORA_TEST_BROWSER_IMAGE'] ?? 'wora-browser-runtime:1.0.1';

  const failed = await createBrowserSession({ workspaceId: WS, actor: 'docker-test', ttlMinutes: 5 });
  const failedName = String(failed.metadata['containerName'] ?? '');
  assert.ok(failedName, 'the Docker browser must report its container name');
  await execFileAsync('docker', ['kill', failedName], { timeout: 15_000 });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.notEqual(getBrowserSession(WS, failed.id)?.status, 'running');
  await assert.rejects(execFileAsync('docker', ['inspect', failedName], { timeout: 10_000 }), /no such object|no such container/iu);
  await closeBrowserSession({ workspaceId: WS, sessionId: failed.id, actor: 'docker-test', reason: 'failure cleanup test' }).catch(() => undefined);

  const hang = createServer((_req, _res) => { /* never respond */ });
  await new Promise<void>((resolve) => hang.listen(0, '0.0.0.0', () => resolve()));
  const hangPort = (hang.address() as { port: number }).port;
  const previousPorts = process.env['WORA_TEST_ALLOWED_PORTS'];
  process.env['WORA_TEST_ALLOWED_PORTS'] = `${docPort},${hangPort}`;
  const previousOpen = process.env['WORA_BROWSER_OPEN_TIMEOUT_MS'];
  const previousNavigation = process.env['WORA_BROWSER_NAVIGATION_TIMEOUT_MS'];
  process.env['WORA_BROWSER_OPEN_TIMEOUT_MS'] = '1500';
  process.env['WORA_BROWSER_NAVIGATION_TIMEOUT_MS'] = '30000';
  const timed = await createBrowserSession({ workspaceId: WS, actor: 'docker-test', ttlMinutes: 5 });
  const timedName = String(timed.metadata['containerName'] ?? '');
  try {
    const { gateway } = await (await import('./browser-docker.js')).ensureBrowserNetwork();
    await assert.rejects(() => browserOpen(WS, timed.id, `http://${gateway}:${hangPort}/never`, 'docker-test'), /timed out|timeout/iu);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    assert.notEqual(getBrowserSession(WS, timed.id)?.status, 'running');
    await assert.rejects(execFileAsync('docker', ['inspect', timedName], { timeout: 10_000 }), /no such object|no such container/iu);
  } finally {
    if (previousPorts === undefined) delete process.env['WORA_TEST_ALLOWED_PORTS']; else process.env['WORA_TEST_ALLOWED_PORTS'] = previousPorts;
    if (previousOpen === undefined) delete process.env['WORA_BROWSER_OPEN_TIMEOUT_MS']; else process.env['WORA_BROWSER_OPEN_TIMEOUT_MS'] = previousOpen;
    if (previousNavigation === undefined) delete process.env['WORA_BROWSER_NAVIGATION_TIMEOUT_MS']; else process.env['WORA_BROWSER_NAVIGATION_TIMEOUT_MS'] = previousNavigation;
    await closeBrowserSession({ workspaceId: WS, sessionId: timed.id, actor: 'docker-test', reason: 'timeout cleanup test' }).catch(() => undefined);
    hang.closeAllConnections();
    await new Promise<void>((resolve) => hang.close(() => resolve()));
  }
});

test('secure Chromium sandbox mode fails closed when the host cannot provide it', { skip: !ENABLED, timeout: 120_000 }, async () => {
  const { browserAvailability } = await import('./browser.js');
  process.env['WORA_BROWSER_PROVIDER'] = 'docker';
  delete process.env['WORA_BROWSER_SANDBOX'];
  delete process.env['WORA_BROWSER_ALLOW_CONTAINER_SANDBOX'];
  process.env['WORA_BROWSER_IMAGE'] = process.env['WORA_TEST_BROWSER_IMAGE'] ?? 'wora-browser-runtime:1.0.1';
  const availability = await browserAvailability();
  if (!availability.available) {
    assert.match(availability.reason, /probe failed|not available|sandbox/iu);
    process.env['WORA_BROWSER_SANDBOX'] = 'container';
    process.env['WORA_BROWSER_ALLOW_CONTAINER_SANDBOX'] = '1';
    return;
  }
  assert.equal(availability.sandbox, 'chromium');
  assert.equal(availability.isolated, true);
  process.env['WORA_BROWSER_SANDBOX'] = 'container';
  process.env['WORA_BROWSER_ALLOW_CONTAINER_SANDBOX'] = '1';
});
