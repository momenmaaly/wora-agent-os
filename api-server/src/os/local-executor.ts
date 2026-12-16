/**
 * Local worker executor.
 *
 * Runs only the capabilities the owner granted during pairing. Paths are
 * confined to WORA_LOCAL_ROOT; the command receives a safe environment and a
 * hard timeout. This module contains no network or cloud fallback.
 */
import { spawn } from 'node:child_process';
import { financialIntent } from '../runtime/financial.js';
import { closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { dependencyCacheEnv } from './dependency-cache.js';

const MAX_OUTPUT = 256 * 1024;
const MAX_READ = 1_000_000;
const MAX_WRITE = 2_000_000;

export interface LocalExecInput { command: string; cwd?: string; timeoutMs?: number }
export interface LocalExecOutput {
  command: string; cwd: string; exitCode: number | null; signal: string | null;
  stdout: string; stderr: string; durationMs: number; timedOut: boolean; truncated: boolean;
}

function confined(root: string, relative: string): string {
  const base = realpathSync(root);
  const target = path.resolve(base, relative || '.');
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error('Path escapes the local workspace');
  return target;
}

function confinedExisting(root: string, relative: string): string {
  const target = confined(root, relative);
  const real = realpathSync(target);
  const base = realpathSync(root);
  if (real !== base && !real.startsWith(base + path.sep)) throw new Error('Path escapes the local workspace through a symlink');
  return real;
}

function safeEnv(root: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: root,
    TMPDIR: path.join(root, '.tmp'),
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    CI: '1',
    /* This is the tool the model reaches for first, and the copy it runs in shares its
       node_modules with the parent by symlink. A package manager's cache would be written
       there, into a directory every concurrent mission is using. */
    ...dependencyCacheEnv(root),
  };
}

function appendCapped(parts: Buffer[], chunk: Buffer, state: { total: number }): void {
  if (state.total >= MAX_OUTPUT) return;
  const remaining = MAX_OUTPUT - state.total;
  parts.push(chunk.subarray(0, remaining));
  state.total += Math.min(chunk.byteLength, remaining);
}

export async function executeLocalShell(root: string, input: LocalExecInput): Promise<LocalExecOutput> {
  const cwd = input.cwd ? confinedExisting(root, input.cwd) : realpathSync(root);
  if (!statSync(cwd).isDirectory()) throw new Error('cwd is not a directory');
  const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 30_000, 1_000), 120_000);
  const started = Date.now();
  const child = spawn('/bin/sh', ['-lc', input.command], {
    cwd, env: safeEnv(root), detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  const outState = { total: 0 };
  const errState = { total: 0 };
  child.stdout?.on('data', (chunk: Buffer) => appendCapped(stdout, chunk, outState));
  child.stderr?.on('data', (chunk: Buffer) => appendCapped(stderr, chunk, errState));
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try { process.kill(-child.pid!, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* exited */ } }
  }, timeoutMs);
  timer.unref?.();
  const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('error', () => resolve({ code: null, signal: 'SIGTERM' }));
    // 'close', not 'exit': exit fires before the pipes are drained, so a short
    // output can be read as empty. See providers.ts for the same fix.
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  clearTimeout(timer);
  return {
    command: input.command, cwd: path.relative(root, cwd) || '.',
    exitCode: timedOut ? null : result.code, signal: result.signal,
    stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8'),
    durationMs: Date.now() - started, timedOut,
    truncated: outState.total >= MAX_OUTPUT || errState.total >= MAX_OUTPUT,
  };
}

export function readLocalArtifact(root: string, relative: string, maxBytes = 1_000_000): { name: string; content: string } {
  const target = confinedExisting(root, relative);
  if (!statSync(target).isFile()) throw new Error('Artifact path is not a file');
  const raw = readFileSync(target).subarray(0, Math.min(Math.max(maxBytes, 1), MAX_READ));
  return { name: path.basename(target), content: raw.toString('utf8') };
}



/* ─── Local browser automation ─────────────────────────── */
type LocalBrowserHandle = { browser: any; context: any; page: any; root: string };
let localBrowser: LocalBrowserHandle | null = null;

function browserExecutable(): string | undefined {
  const candidates = [
    process.env['WORA_BROWSER_EXECUTABLE_PATH'],
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
  return candidates.find((candidate) => existsSync(candidate));
}

function localBrowserUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Local browser only supports http(s) URLs');
  return url;
}

async function localBrowserPage(root: string): Promise<LocalBrowserHandle> {
  if (localBrowser) {
    if (localBrowser.root !== root) throw new Error('Local browser session belongs to a different workspace');
    return localBrowser;
  }
  const executablePath = browserExecutable();
  if (!executablePath) throw new Error('No local Chromium/Chrome executable is available; set WORA_BROWSER_EXECUTABLE_PATH');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', locale: 'en-US', serviceWorkers: 'block' });
  await context.route('**/*', async (route: any) => {
    try { localBrowserUrl(route.request().url()); await route.continue(); }
    catch { await route.abort('blockedbyclient'); }
  });
  const page = await context.newPage();
  localBrowser = { browser, context, page, root };
  return localBrowser;
}

async function inspectLocalPage(page: any): Promise<Record<string, unknown>> {
  const data = await page.evaluate(() => {
    const text = (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 20_000);
    const headings = Array.from(document.querySelectorAll('h1,h2,h3')).slice(0, 40).map((node) => ({
      level: node.tagName.toLowerCase(), text: (node.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
    })).filter((entry) => entry.text);
    const navigation = Array.from(document.querySelectorAll('nav a, header a, [role="navigation"] a')).slice(0, 60).map((node) => ({
      text: (node.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), href: (node as HTMLAnchorElement).href,
    })).filter((entry) => entry.text);
    return { title: document.title.slice(0, 300), url: location.href, headings, navigation, text };
  });
  return { ...data, markdown: `# ${String(data.title || 'Untitled page')}\n\n- Source: ${data.url}\n- Inspected: ${new Date().toISOString()}\n\n${data.text || '_No visible text._'}\n` };
}

function localFinancialCheck(action: 'click' | 'type' | 'select', input: Record<string, unknown>): void {
  if (input['financialApproved'] === true) return;
  const intent = financialIntent(action, input);
  if (intent.required) throw new Error(`FINANCIAL_APPROVAL_REQUIRED: ${intent.reason}`);
}

async function executeLocalBrowser(root: string, tool: string, input: Record<string, unknown>): Promise<unknown> {
  const handle = await localBrowserPage(root);
  const page = handle.page;
  if (tool === 'browser.open') {
    const url = localBrowserUrl(String(input['url'] ?? ''));
    const response = await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: Math.min(Number(input['timeoutMs'] ?? 20_000), 60_000) });
    await page.waitForTimeout(200);
    return { closed: false, sessionId: 'local-browser', status: response?.status() ?? null, ...(await inspectLocalPage(page)) };
  }
  if (tool === 'browser.inspect') return { sessionId: 'local-browser', ...(await inspectLocalPage(page)) };
  if (tool === 'browser.click') {
    localFinancialCheck('click', input);
    const selector = typeof input['selector'] === 'string' ? input['selector'] : '';
    const text = typeof input['text'] === 'string' ? input['text'] : '';
    if (!selector && !text) throw new Error('click requires selector or text');
    const locator = selector ? page.locator(selector).first() : page.getByText(text, { exact: false }).first();
    await locator.click({ timeout: Math.min(Number(input['timeoutMs'] ?? 15_000), 60_000) });
    return { clicked: true, sessionId: 'local-browser', ...(await inspectLocalPage(page)) };
  }
  if (tool === 'browser.type') {
    localFinancialCheck('type', input);
    const selector = String(input['selector'] ?? '');
    if (!selector) throw new Error('type requires selector');
    const text = String(input['text'] ?? '');
    await page.locator(selector).first().fill(text);
    if (input['submit'] === true) await page.locator(selector).first().press('Enter');
    return { typed: true, submit: input['submit'] === true, sessionId: 'local-browser', ...(await inspectLocalPage(page)) };
  }
  if (tool === 'browser.select') {
    localFinancialCheck('select', input);
    const selector = String(input['selector'] ?? '');
    const value = String(input['value'] ?? '');
    if (!selector || !value) throw new Error('select requires selector and value');
    await page.locator(selector).first().selectOption(value);
    return { selected: true, sessionId: 'local-browser', ...(await inspectLocalPage(page)) };
  }
  if (tool === 'browser.scroll') {
    await page.mouse.wheel(0, Number(input['delta'] ?? 400));
    return { scrolled: true, delta: Number(input['delta'] ?? 400), sessionId: 'local-browser' };
  }
  if (tool === 'browser.wait') {
    const timeoutMs = Math.min(Math.max(Number(input['timeoutMs'] ?? 1_000), 100), 30_000);
    await page.waitForTimeout(timeoutMs);
    return { waitedMs: timeoutMs, sessionId: 'local-browser' };
  }
  if (tool === 'browser.screenshot') {
    const dir = path.join(root, '.wora-browser');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const relative = path.join('.wora-browser', input['name'] ? String(input['name']).replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 100) : 'local-screenshot.png');
    const target = path.join(root, relative);
    await page.screenshot({ path: target, fullPage: input['fullPage'] !== false });
    return { path: relative, bytes: statSync(target).size, url: page.url(), title: await page.title(), sessionId: 'local-browser' };
  }
  if (tool === 'browser.close') {
    await handle.browser.close().catch(() => undefined);
    localBrowser = null;
    return { closed: true, sessionId: 'local-browser' };
  }
  throw new Error(`Unsupported local browser tool: ${tool}`);
}



/* ─── Local desktop automation ─────────────────────────── */
const DESKTOP_TOOLS = ['xdotool', 'wmctrl'];

function desktopBinary(name: string): string | null {
  const candidates = [`/usr/bin/${name}`, `/usr/local/bin/${name}`, `/bin/${name}`];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

async function runDesktopCommand(file: string, args: string[], timeoutMs = 15_000): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  const child = spawn(file, args, { env: { ...safeEnv(process.env['HOME'] ?? '/tmp'), DISPLAY: process.env['DISPLAY'] ?? '', WAYLAND_DISPLAY: process.env['WAYLAND_DISPLAY'] ?? '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  const outState = { total: 0 };
  const errState = { total: 0 };
  child.stdout?.on('data', (chunk: Buffer) => appendCapped(stdout, chunk, outState));
  child.stderr?.on('data', (chunk: Buffer) => appendCapped(stderr, chunk, errState));
  const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* exited */ } }, timeoutMs);
  timer.unref?.();
  const result = await new Promise<{ code: number | null }>((resolve) => {
    child.once('error', () => resolve({ code: null }));
    child.once('close', (code) => resolve({ code }));
  });
  clearTimeout(timer);
  return { stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8'), exitCode: result.code };
}

async function executeLocalDesktop(tool: string, input: Record<string, unknown>): Promise<unknown> {
  if (!process.env['DISPLAY'] && !process.env['WAYLAND_DISPLAY']) throw new Error('Desktop automation is unavailable: no DISPLAY or WAYLAND_DISPLAY');
  const xdotool = desktopBinary('xdotool');
  const wmctrl = desktopBinary('wmctrl');
  if (!xdotool && !wmctrl) throw new Error(`Desktop automation is unavailable: install xdotool or wmctrl (found: ${DESKTOP_TOOLS.join(', ')})`);
  if (tool === 'desktop.list_windows') {
    const result = wmctrl ? await runDesktopCommand(wmctrl, ['-l']) : await runDesktopCommand(xdotool!, ['search', '--onlyvisible', '--name', '.']);
    if (result.exitCode !== 0) throw new Error(`Desktop window listing failed: ${result.stderr.slice(0, 500)}`);
    const windows = result.stdout.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 200);
    return { windows, count: windows.length, backend: wmctrl ? 'wmctrl' : 'xdotool' };
  }
  if (tool === 'desktop.focus') {
    const window = String(input['window'] ?? '').trim();
    if (!window) throw new Error('window is required');
    const result = wmctrl ? await runDesktopCommand(wmctrl, ['-a', window]) : await runDesktopCommand(xdotool!, ['search', '--name', window, 'windowactivate', '--sync']);
    if (result.exitCode !== 0) throw new Error(`Desktop focus failed: ${result.stderr.slice(0, 500)}`);
    return { focused: window, backend: wmctrl ? 'wmctrl' : 'xdotool' };
  }
  if (!xdotool) throw new Error('Desktop keyboard/mouse actions require xdotool');
  if (tool === 'desktop.type') {
    const text = String(input['text'] ?? '');
    if (!text) throw new Error('text is required');
    const result = await runDesktopCommand(xdotool, ['type', '--clearmodifiers', '--delay', '20', '--', text.slice(0, 10_000)]);
    if (result.exitCode !== 0) throw new Error(`Desktop type failed: ${result.stderr.slice(0, 500)}`);
    return { typed: text.length, backend: 'xdotool' };
  }
  if (tool === 'desktop.key') {
    const key = String(input['key'] ?? '').trim();
    if (!key) throw new Error('key is required');
    const result = await runDesktopCommand(xdotool, ['key', '--clearmodifiers', '--', key.slice(0, 100)]);
    if (result.exitCode !== 0) throw new Error(`Desktop key failed: ${result.stderr.slice(0, 500)}`);
    return { key, backend: 'xdotool' };
  }
  if (tool === 'desktop.click') {
    const x = Math.min(Math.max(Number(input['x'] ?? 0), 0), 100_000);
    const y = Math.min(Math.max(Number(input['y'] ?? 0), 0), 100_000);
    const button = [1, 2, 3].includes(Number(input['button'])) ? Number(input['button']) : 1;
    const result = await runDesktopCommand(xdotool, ['mousemove', String(x), String(y), 'click', String(button)]);
    if (result.exitCode !== 0) throw new Error(`Desktop click failed: ${result.stderr.slice(0, 500)}`);
    return { clicked: true, x, y, button, backend: 'xdotool' };
  }
  throw new Error(`Unsupported local desktop tool: ${tool}`);
}

export async function executeLocalJob(root: string, tool: string, input: Record<string, unknown>): Promise<{ output: unknown }> {
  if (tool === 'shell') {
    if (typeof input['command'] !== 'string' || !input['command'].trim()) throw new Error('command is required');
    return { output: await executeLocalShell(root, {
      command: String(input['command']).slice(0, 4_000),
      cwd: typeof input['cwd'] === 'string' ? input['cwd'] : undefined,
      timeoutMs: typeof input['timeoutMs'] === 'number' ? input['timeoutMs'] : undefined,
    }) };
  }
  if (tool === 'fs.read') {
    const target = confinedExisting(root, String(input['path'] ?? ''));
    const stat = statSync(target);
    if (!stat.isFile()) throw new Error('Path is not a file');
    const raw = readFileSync(target);
    const maxBytes = Math.min(Math.max(Number(input['maxBytes'] ?? 256_000), 1), MAX_READ);
    return { output: { path: String(input['path']), bytes: raw.byteLength, truncated: raw.byteLength > maxBytes, content: raw.subarray(0, maxBytes).toString('utf8') } };
  }
  if (tool === 'fs.write') {
    const content = String(input['content'] ?? '');
    if (Buffer.byteLength(content, 'utf8') > MAX_WRITE) throw new Error('File content exceeds the 2 MB local write limit');
    const target = confined(root, String(input['path'] ?? ''));
    const parent = path.dirname(target);
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    const realParent = realpathSync(parent);
    const base = realpathSync(root);
    if (realParent !== base && !realParent.startsWith(base + path.sep)) throw new Error('Path escapes the local workspace through a symlink');
    if (existsSync(target)) {
      const real = realpathSync(target);
      if (real !== base && !real.startsWith(base + path.sep)) throw new Error('Path escapes the local workspace through a symlink');
    }
    const fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o600);
    try { writeFileSync(fd, content, 'utf8'); } finally { closeSync(fd); }
    return { output: { path: String(input['path']), bytes: statSync(target).size } };
  }
  if (tool.startsWith('browser.')) return { output: await executeLocalBrowser(root, tool, input) };
  if (tool.startsWith('desktop.')) return { output: await executeLocalDesktop(tool, input) };
  if (tool === 'fs.list') {
    const target = confinedExisting(root, String(input['dir'] ?? '.'));
    if (!statSync(target).isDirectory()) throw new Error('Path is not a directory');
    const entries = readdirSync(target, { withFileTypes: true }).slice(0, 500).map((entry) => {
      let size: number | null = null;
      try { size = entry.isFile() ? statSync(path.join(target, entry.name)).size : null; } catch { size = null; }
      return { name: entry.name, type: entry.isDirectory() ? 'directory' : 'file', size };
    });
    return { output: { dir: String(input['dir'] ?? '.'), entries } };
  }
  throw new Error(`Unsupported local capability tool: ${tool}`);
}
