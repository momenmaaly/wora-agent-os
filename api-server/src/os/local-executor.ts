/**
 * Local worker executor.
 *
 * Runs only the capabilities the owner granted during pairing. Paths are
 * confined to WORA_LOCAL_ROOT; the command receives a safe environment and a
 * hard timeout. This module contains no network or cloud fallback.
 */
import { spawn } from 'node:child_process';
import { closeSync, constants, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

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
    child.once('exit', (code, signal) => resolve({ code, signal }));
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
