/**
 * Cloud computer and browser tools exposed to WORA agents.
 *
 * Tools are thin wrappers around the durable runtime managers. Authorization,
 * approval, audit, redaction and timeout enforcement remain in runTool().
 */
import { existsSync, readFileSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { assertSafeOutboundUrl } from '../lib/safe-fetch.js';
import { getOsDb, audit } from '../os/db.js';
import { redactSecrets } from '../os/secrets.js';
import type { ToolContext, ToolDefinition } from '../os/tools.js';
import {
  addRuntimeArtifact, createComputerSession, execComputer, getComputerSession, getRuntimeSession, listComputerSessions, listRuntimeArtifacts,
  listSessionFiles, readSessionFile, runtimeStatus, sessionWorkingDirectory, stopComputerSession, writeSessionFile, type RuntimeSession,
} from './cloud.js';
import {
  browserAvailability, browserClick, browserInspect, browserOpen, browserResearch, browserScroll, browserSelect, browserScreenshot,
  browserType, browserWait, closeBrowserSession, createBrowserSession, getBrowserSession, listBrowserSessions,
} from './browser.js';
import { commandFinancialIntent, financialIntent } from './financial.js';
import { CLOUD_EXEC_DEFAULT_TIMEOUT_MS, CLOUD_EXEC_MAX_TIMEOUT_MS, CLOUD_EXEC_MIN_TIMEOUT_MS } from './providers.js';
import { assertRuntimeSessionAccess, canAccessRuntimeSession } from './auth.js';
import { dispatchLocalJob, findLocalWorker, type LocalDispatchResult } from '../os/local-workers.js';
import { normalizeCapabilities } from '../os/governance.js';

function principal(ctx: ToolContext): string {
  return ctx.requestedBy?.trim() || ctx.actor;
}

function publicSession(session: RuntimeSession): Record<string, unknown> {
  return {
    id: session.id, sessionId: session.id, kind: session.kind, provider: session.provider, status: session.status,
    missionId: session.missionId, taskId: session.taskId, limits: session.limits,
    metadata: {
      currentUrl: session.metadata['currentUrl'] ?? null, currentTitle: session.metadata['currentTitle'] ?? null,
      lastAction: session.metadata['lastAction'] ?? null, isolated: session.metadata['isolated'] ?? null,
      network: session.metadata['network'] ?? null, provider: session.metadata['provider'] ?? null,
      sandbox: session.metadata['sandbox'] ?? null,
    },
    createdAt: session.createdAt, startedAt: session.startedAt, endedAt: session.endedAt,
    expiresAt: new Date(session.expiresAt).toISOString(), error: session.error,
  };
}

async function ensureComputer(ctx: ToolContext, explicit?: string): Promise<RuntimeSession> {
  if (explicit) {
    const session = getComputerSession(ctx.workspaceId, explicit);
    if (!session) throw new Error('Cloud session not found in this workspace');
    assertRuntimeSessionAccess(ctx.workspaceId, session, principal(ctx));
    if (session.status !== 'running') throw new Error(`Cloud session is ${session.status}, not running`);
    return session;
  }
  return createComputerSession({ workspaceId: ctx.workspaceId, actor: principal(ctx), missionId: ctx.missionId, taskId: ctx.taskId });
}

async function ensureRuntimeSession(ctx: ToolContext, explicit?: string): Promise<RuntimeSession> {
  if (explicit) {
    const session = getRuntimeSession(ctx.workspaceId, explicit);
    if (!session) throw new Error('Runtime session not found in this workspace');
    assertRuntimeSessionAccess(ctx.workspaceId, session, principal(ctx));
    if (session.status !== 'running') throw new Error(`Runtime session is ${session.status}, not running`);
    return session;
  }
  return createComputerSession({ workspaceId: ctx.workspaceId, actor: principal(ctx), missionId: ctx.missionId, taskId: ctx.taskId });
}

async function ensureBrowser(ctx: ToolContext, explicit?: string): Promise<RuntimeSession> {
  if (explicit) {
    const session = getBrowserSession(ctx.workspaceId, explicit);
    if (!session) throw new Error('Browser session not found in this workspace');
    assertRuntimeSessionAccess(ctx.workspaceId, session, principal(ctx));
    if (session.status !== 'running') throw new Error(`Browser session is ${session.status}, not running`);
    return session;
  }
  const existing = listBrowserSessions(ctx.workspaceId, ctx.missionId, principal(ctx)).find((session) => session.status === 'running');
  if (existing) return existing;
  return createBrowserSession({ workspaceId: ctx.workspaceId, actor: principal(ctx), missionId: ctx.missionId, taskId: ctx.taskId });
}

const LOCAL_ONLY_ALIASES: Record<string, string[]> = {
  'local-shell': ['shell'],
  'local-files': ['fs.read', 'fs.write', 'fs.list'],
  desktop: ['shell'],
  'local-computer': ['shell'],
};
const KNOWN_CAPABILITIES = new Set(['shell', 'fs.read', 'fs.write', 'fs.list', 'browser', 'local']);

function routeRequest(target: 'auto' | 'cloud' | 'local' | undefined, required: string[] | undefined, defaults: string[]): { localOnly: boolean; capabilities: string[] } {
  const raw = required ?? defaults;
  const unsupported = raw.filter((entry) => !KNOWN_CAPABILITIES.has(entry) && !LOCAL_ONLY_ALIASES[entry]);
  if (unsupported.length) throw new Error(`Required capability is not implemented by a connected environment: ${unsupported.join(', ')}`);
  const localAlias = raw.some((entry) => entry.startsWith('local-') || entry === 'desktop' || entry === 'local');
  const expanded = raw.flatMap((entry) => LOCAL_ONLY_ALIASES[entry] ?? [entry]);
  return {
    localOnly: target === 'local' || localAlias,
    capabilities: normalizeCapabilities(expanded, defaults),
  };
}

async function cloudIsOperational(): Promise<boolean> {
  try { return (await runtimeStatus())['operational'] === true; } catch { return false; }
}

async function runLocalTool(ctx: ToolContext, tool: string, input: Record<string, unknown>, required: string[], timeoutMs: number): Promise<LocalDispatchResult> {
  return dispatchLocalJob({
    workspaceId: ctx.workspaceId, tool, input, requiredCapabilities: required,
    missionId: ctx.missionId, taskId: ctx.taskId, timeoutMs,
  });
}

const startSchema = z.object({ kind: z.enum(['computer', 'browser']).optional(), ttlMinutes: z.number().int().min(1).max(1440).optional(), allowNetwork: z.boolean().optional() }).strict();
const targetSchema = z.object({ target: z.enum(['auto', 'cloud', 'local']).optional(), requiredCapabilities: z.array(z.string().max(40)).max(10).optional() });
// An expected-failure declaration. A mission whose first job is to reproduce a
// defect has to be able to say "this command must fail, and it must fail like
// this". Without it every reproduce step is a permanent task failure.
/**
 * The declared expectation, in the shapes a model actually writes it.
 *
 * On 16 December a plan failed with "Invalid input for cloud.exec: expect: Invalid input:
 * expected object, received string" - the model wrote the expectation as a bare value, the
 * task died on validation after the mission had been created, and the code.repair behind it
 * never ran. A declared shape is applied, not asserted: the three shapes below are folded into
 * the one canonical object the executor reads, and anything else is still refused, because a
 * normaliser that accepts everything is a coercion layer that hides malformed plans.
 *   {"exitCode":1,"outputIncludes":"x"}  canonical
 *   "1" or 1                             an exit code on its own
 *   ["x","y"]                            output the run must contain, exit code unspecified
 */
const expectObject = z.object({
  exitCode: z.number().int().min(0).max(255),
  outputIncludes: z.string().min(1).max(500).optional(),
}).strict();
const expectSchema = z.union([
  expectObject,
  z.number().int().min(0).max(255).transform((exitCode) => ({ exitCode })),
  z.string().min(1).max(500).transform((raw) => (/^\d{1,3}$/u.test(raw.trim())
    ? { exitCode: Number(raw.trim()) }
    : { exitCode: 1, outputIncludes: raw })),
  z.array(z.string().min(1).max(500)).min(1).max(20).transform((lines) => ({ exitCode: 1, outputIncludes: lines[0]! })),
]);
/* A plan that asks for longer than the runtime allows is clamped and told so, rather than
   rejected before it runs. On 16 December a repair plan asked for more than 120000 ms to run a
   test and the task died as "Invalid input for cloud.exec: timeoutMs: Too big" - a validation
   error standing where the work should have been, and the code.repair behind it never ran. The
   ceiling here is only a guard against absurd input; the runtime's own maximum is what a
   command actually gets, and execTimeout() below is where that is decided. */
const EXEC_TIMEOUT_ACCEPTED_MAX_MS = 3_600_000;
const execSchema = z.object({ command: z.string().min(1).max(4000), sessionId: z.string().max(120).optional(), cwd: z.string().max(500).optional(), timeoutMs: z.number().int().min(CLOUD_EXEC_MIN_TIMEOUT_MS).max(EXEC_TIMEOUT_ACCEPTED_MAX_MS).optional(), artifactPaths: z.array(z.string().max(500)).max(20).optional(), expect: expectSchema.optional(), ...targetSchema.shape }).strict();
const verifyArtifactSchema = z.object({
  path: z.string().min(1).max(500),
  command: z.string().min(1).max(2_000),
  cwd: z.string().max(500).optional(),
  sessionId: z.string().max(120).optional(),
  timeoutMs: z.number().int().min(CLOUD_EXEC_MIN_TIMEOUT_MS).max(EXEC_TIMEOUT_ACCEPTED_MAX_MS).optional(),
}).strict();

const writeSchema = z.object({ path: z.string().min(1).max(500), content: z.string().max(2_000_000), sessionId: z.string().max(120).optional(), ...targetSchema.shape }).strict();
const readSchema = z.object({ path: z.string().min(1).max(500), sessionId: z.string().max(120).optional(), maxBytes: z.number().int().min(1).max(1_000_000).optional(), ...targetSchema.shape }).strict();
const listSchema = z.object({ dir: z.string().max(500).optional(), sessionId: z.string().max(120).optional(), ...targetSchema.shape }).strict();
const stopSchema = z.object({ sessionId: z.string().min(1).max(120), reason: z.string().max(500).optional() }).strict();
const openSchema = z.object({ url: z.string().url().max(2000), sessionId: z.string().max(120).optional(), ...targetSchema.shape }).strict();
const browserSessionSchema = z.object({ sessionId: z.string().min(1).max(120), ...targetSchema.shape }).strict();
const clickSchema = z.object({ selector: z.string().max(500).optional(), text: z.string().max(300).optional(), sessionId: z.string().min(1).max(120), ...targetSchema.shape }).strict().refine((value) => Boolean(value.selector || value.text), 'selector or text is required');
const typeSchema = z.object({ selector: z.string().min(1).max(500), text: z.string().max(10_000), submit: z.boolean().optional(), sessionId: z.string().min(1).max(120), ...targetSchema.shape }).strict();
const selectSchema = z.object({ selector: z.string().min(1).max(500), value: z.string().min(1).max(500), sessionId: z.string().min(1).max(120), ...targetSchema.shape }).strict();
const scrollSchema = z.object({ delta: z.number().int().min(-10_000).max(10_000).optional(), sessionId: z.string().min(1).max(120), ...targetSchema.shape }).strict();
const waitSchema = z.object({ timeoutMs: z.number().int().min(100).max(30_000).optional(), sessionId: z.string().min(1).max(120), ...targetSchema.shape }).strict();
const screenshotSchema = z.object({ fullPage: z.boolean().optional(), name: z.string().max(200).optional(), sessionId: z.string().min(1).max(120), ...targetSchema.shape }).strict();
const researchSchema = z.object({ url: z.string().url().max(2000), filename: z.string().max(200).optional(), sessionId: z.string().max(120).optional() }).strict();
const browserCloseSchema = z.object({ sessionId: z.string().min(1).max(120), reason: z.string().max(500).optional(), ...targetSchema.shape }).strict();


async function browserRouteLocal(ctx: ToolContext, target: 'auto' | 'cloud' | 'local' | undefined, required: string[] | undefined): Promise<boolean> {
  const route = routeRequest(target, required, ['browser']);
  if (route.localOnly) return true;
  if (target === 'cloud') return false;
  try {
    const availability = await browserAvailability();
    if (availability.available !== false) return false;
  } catch { /* fall through only when local capacity exists */ }
  return Boolean(findLocalWorker(ctx.workspaceId, ['browser']));
}

async function runLocalBrowserTool(ctx: ToolContext, tool: string, input: Record<string, unknown>, timeoutMs: number): Promise<LocalDispatchResult> {
  return dispatchLocalJob({
    workspaceId: ctx.workspaceId, tool, input: { ...input, financialApproved: ctx.financialApproved === true },
    requiredCapabilities: ['browser'], missionId: ctx.missionId, taskId: ctx.taskId, timeoutMs,
  });
}

/**
 * The timeout a command actually gets, and whether it was clamped to get there.
 *
 * A caller may ask for longer than the runtime allows; the runtime's maximum is what it gets,
 * and the difference is reported rather than swallowed. This is the point of use: the number
 * returned here is the one handed to execComputer, so a limit changed in the constants is
 * visible where it applies instead of only where it is declared.
 */
export function execTimeout(requested?: number): { requestedMs: number | null; usedMs: number; clamped: boolean } {
  const asked = typeof requested === 'number' && Number.isFinite(requested) ? Math.floor(requested) : null;
  const used = Math.min(Math.max(asked ?? CLOUD_EXEC_DEFAULT_TIMEOUT_MS, CLOUD_EXEC_MIN_TIMEOUT_MS), CLOUD_EXEC_MAX_TIMEOUT_MS);
  return { requestedMs: asked, usedMs: used, clamped: asked !== null && asked !== used };
}

const startTool: ToolDefinition = {
  id: 'cloud.computer_start', name: 'Start Cloud Computer', description: 'Starts a real isolated cloud computer session using the configured runtime provider. Returns a session ID for shell and file tools.',
  inputSchema: { type: 'object', properties: { kind: { enum: ['computer', 'browser'] }, ttlMinutes: { type: 'number' }, allowNetwork: { type: 'boolean' } }, additionalProperties: false },
  schema: startSchema, permission: 'runtime:execute', risk: 'medium', environment: 'host', timeoutMs: 70_000,
  async execute(input: z.infer<typeof startSchema>, ctx) {
    if (input.allowNetwork === true) throw new Error('Cloud session network access is restricted to an explicit admin API request');
    if (input.kind === 'browser') return publicSession(await createBrowserSession({ workspaceId: ctx.workspaceId, actor: principal(ctx), missionId: ctx.missionId, taskId: ctx.taskId, ttlMinutes: input.ttlMinutes }));
    return publicSession(await createComputerSession({ workspaceId: ctx.workspaceId, actor: principal(ctx), missionId: ctx.missionId, taskId: ctx.taskId, ttlMinutes: input.ttlMinutes, allowNetwork: input.allowNetwork }));
  },
};

const execTool: ToolDefinition = {
  id: 'cloud.exec', name: 'Run Command in Cloud Computer', description: 'Runs a command in a real cloud computer by default, or on an authenticated local worker when target=local or a local-only capability is required. Cloud sessions have no network by default and only the session workspace mounted; the process provider is explicitly non-isolated development fallback. Local execution never claims cloud isolation.',
  inputSchema: { type: 'object', properties: { command: { type: 'string' }, sessionId: { type: 'string' }, cwd: { type: 'string' }, timeoutMs: { type: 'number' }, artifactPaths: { type: 'array', items: { type: 'string' } }, expect: { type: 'object', properties: { exitCode: { type: 'number' }, outputIncludes: { type: 'string' } }, required: ['exitCode'], additionalProperties: false }, target: { enum: ['auto', 'cloud', 'local'] }, requiredCapabilities: { type: 'array', items: { type: 'string' } } }, required: ['command'], additionalProperties: false },
  schema: execSchema, permission: 'runtime:execute', risk: 'medium', environment: 'host', timeoutMs: 125_000,
  riskForInput: (input) => {
    const command = typeof (input as Record<string, unknown> | null)?.['command'] === 'string' ? String((input as Record<string, unknown>)['command']) : '';
    const intent = commandFinancialIntent(command);
    return intent.required ? { risk: 'high', spendsMoney: true, ...(intent.amountUsd !== undefined ? { amountUsd: intent.amountUsd } : {}), reason: intent.reason } : { risk: 'medium' };
  },
  async execute(input: z.infer<typeof execSchema>, ctx) {
    const route = routeRequest(input.target, input.requiredCapabilities, ['shell']);
    const timeout = execTimeout(input.timeoutMs);
    const payload = { command: input.command, cwd: input.cwd, timeoutMs: timeout.usedMs, artifactPaths: input.artifactPaths };
    if (route.localOnly) {
      const local = await runLocalTool(ctx, 'shell', payload, route.capabilities, input.timeoutMs ?? CLOUD_EXEC_DEFAULT_TIMEOUT_MS);
      return { ...(local.output && typeof local.output === 'object' ? local.output as Record<string, unknown> : { result: local.output }), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, artifactIds: local.artifactIds, isolated: false };
    }
    if (!input.sessionId && input.target !== 'cloud' && !(await cloudIsOperational())) {
      if (!findLocalWorker(ctx.workspaceId, route.capabilities)) {
        throw new Error('Cloud computer is unavailable and no authenticated local worker with the required capability is online');
      }
      const local = await runLocalTool(ctx, 'shell', payload, route.capabilities, input.timeoutMs ?? CLOUD_EXEC_DEFAULT_TIMEOUT_MS);
      return { ...(local.output && typeof local.output === 'object' ? local.output as Record<string, unknown> : { result: local.output }), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, artifactIds: local.artifactIds, isolated: false };
    }
    const session = await ensureComputer(ctx, input.sessionId);
    const result = await execComputer({ workspaceId: ctx.workspaceId, actor: principal(ctx), sessionId: session.id, command: input.command, cwd: input.cwd, timeoutMs: timeout.usedMs });
    const artifactIds: string[] = [];
    const base = path.resolve(sessionWorkingDirectory(session));
    for (const relative of input.artifactPaths ?? []) {
      const absolute = path.resolve(base, relative);
      if (absolute !== base && !absolute.startsWith(base + path.sep)) throw new Error(`Artifact path escapes the runtime session: ${relative}`);
      if (!existsSync(absolute) || !statSync(absolute).isFile()) continue;
      const extension = path.extname(absolute).toLowerCase();
      const kind = extension === '.md' ? 'markdown' : extension === '.json' ? 'json' : 'file';
      const mimeType = kind === 'markdown' ? 'text/markdown; charset=utf-8' : kind === 'json' ? 'application/json' : 'application/octet-stream';
      const artifact = addRuntimeArtifact({ workspaceId: ctx.workspaceId, sessionId: session.id, missionId: ctx.missionId, name: path.basename(absolute), kind, mimeType, storagePath: absolute });
      artifactIds.push(artifact.id);
    }
    return { ...result, sessionId: session.id, provider: session.provider, isolated: session.provider === 'docker', environment: 'cloud', artifactIds, stdout: redactSecrets(result.stdout).value, stderr: redactSecrets(result.stderr).value };
  },
};

const writeTool: ToolDefinition = {
  id: 'cloud.write_file', name: 'Write Cloud Workspace File', description: 'Writes a UTF-8 file inside an isolated cloud session by default, or in the authenticated local worker workspace when target=local. Cloud artifacts are recorded separately; local artifacts are returned in the job result.',
  inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, sessionId: { type: 'string' }, target: { enum: ['auto', 'cloud', 'local'] }, requiredCapabilities: { type: 'array', items: { type: 'string' } } }, required: ['path', 'content'], additionalProperties: false },
  schema: writeSchema, permission: 'runtime:write', risk: 'low', environment: 'host', timeoutMs: 20_000,
  async execute(input: z.infer<typeof writeSchema>, ctx) {
    const route = routeRequest(input.target, input.requiredCapabilities, ['fs.write']);
    if (route.localOnly || (!input.sessionId && input.target !== 'cloud' && !(await cloudIsOperational()))) {
      const local = await runLocalTool(ctx, 'fs.write', { path: input.path, content: input.content }, route.capabilities, 20_000);
      return { ...(local.output && typeof local.output === 'object' ? local.output as Record<string, unknown> : { result: local.output }), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, artifactIds: local.artifactIds };
    }
    const session = await ensureRuntimeSession(ctx, input.sessionId);
    const written = writeSessionFile({ workspaceId: ctx.workspaceId, sessionId: session.id, path: input.path, content: input.content, actor: principal(ctx) });
    const kind = input.path.endsWith('.md') ? 'markdown' : input.path.endsWith('.json') ? 'json' : 'file';
    const artifact = addRuntimeArtifact({ workspaceId: ctx.workspaceId, sessionId: session.id, missionId: ctx.missionId, name: path.basename(input.path), kind, mimeType: kind === 'markdown' ? 'text/markdown; charset=utf-8' : kind === 'json' ? 'application/json' : 'text/plain; charset=utf-8', storagePath: path.join(session.workspaceDir, input.path) });
    return { ...written, sessionId: session.id, environment: 'cloud', artifactId: artifact.id, artifact: { id: artifact.id, name: artifact.name, kind: artifact.kind, sizeBytes: artifact.sizeBytes } };
  },
};

const readTool: ToolDefinition = {
  id: 'cloud.read_file', name: 'Read Cloud Workspace File', description: 'Reads a UTF-8 file inside a cloud session by default, or from the authenticated local worker workspace when target=local.',
  inputSchema: { type: 'object', properties: { path: { type: 'string' }, sessionId: { type: 'string' }, maxBytes: { type: 'number' }, target: { enum: ['auto', 'cloud', 'local'] }, requiredCapabilities: { type: 'array', items: { type: 'string' } } }, required: ['path'], additionalProperties: false },
  schema: readSchema, permission: 'runtime:read', risk: 'low', environment: 'host', timeoutMs: 20_000,
  async execute(input: z.infer<typeof readSchema>, ctx) {
    const route = routeRequest(input.target, input.requiredCapabilities, ['fs.read']);
    if (route.localOnly || (!input.sessionId && input.target !== 'cloud' && !(await cloudIsOperational()))) {
      const local = await runLocalTool(ctx, 'fs.read', { path: input.path, maxBytes: input.maxBytes }, route.capabilities, 20_000);
      return { ...(local.output && typeof local.output === 'object' ? local.output as Record<string, unknown> : { result: local.output }), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, artifactIds: local.artifactIds };
    }
    const session = await ensureRuntimeSession(ctx, input.sessionId);
    return { ...readSessionFile({ workspaceId: ctx.workspaceId, sessionId: session.id, path: input.path, maxBytes: input.maxBytes, actor: principal(ctx) }), sessionId: session.id, environment: 'cloud' };
  },
};

const listTool: ToolDefinition = {
  id: 'cloud.list_files', name: 'List Cloud Workspace Files', description: 'Lists files and directories in a cloud session by default, or in the authenticated local worker workspace when target=local.',
  inputSchema: { type: 'object', properties: { dir: { type: 'string' }, sessionId: { type: 'string' }, target: { enum: ['auto', 'cloud', 'local'] }, requiredCapabilities: { type: 'array', items: { type: 'string' } } }, additionalProperties: false },
  schema: listSchema, permission: 'runtime:read', risk: 'low', environment: 'host', timeoutMs: 20_000,
  async execute(input: z.infer<typeof listSchema>, ctx) {
    const route = routeRequest(input.target, input.requiredCapabilities, ['fs.list']);
    if (route.localOnly || (!input.sessionId && input.target !== 'cloud' && !(await cloudIsOperational()))) {
      const local = await runLocalTool(ctx, 'fs.list', { dir: input.dir }, route.capabilities, 20_000);
      return { ...(local.output && typeof local.output === 'object' ? local.output as Record<string, unknown> : { result: local.output }), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, artifactIds: local.artifactIds };
    }
    const session = await ensureRuntimeSession(ctx, input.sessionId);
    return { sessionId: session.id, environment: 'cloud', dir: input.dir ?? '.', entries: listSessionFiles(ctx.workspaceId, session.id, input.dir ?? '.', principal(ctx)) };
  },
};

const stopTool: ToolDefinition = {
  id: 'cloud.computer_stop', name: 'Stop Cloud Computer', description: 'Stops a cloud computer session and releases its container resources. History and artifacts remain available.',
  inputSchema: { type: 'object', properties: { sessionId: { type: 'string' }, reason: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
  schema: stopSchema, permission: 'runtime:execute', risk: 'low', environment: 'host', timeoutMs: 30_000,
  async execute(input: z.infer<typeof stopSchema>, ctx) {
    return publicSession(await stopComputerSession({ workspaceId: ctx.workspaceId, sessionId: input.sessionId, actor: principal(ctx), reason: input.reason }));
  },
};

const openTool: ToolDefinition = {
  id: 'browser.open', name: 'Open Browser Page', description: 'Opens an authorized http(s) URL in a real Chromium child process and returns the actual title, URL, navigation, headings and visible text.',
  inputSchema: { type: 'object', properties: { url: { type: 'string' }, sessionId: { type: 'string' } }, required: ['url'], additionalProperties: false },
  /* 150s, not 55s. On a GitHub runner the whole test that opens a browser and
     takes a screenshot measured 19.3s warm and 43.9s slow, and a 55s limit left
     eleven seconds of margin over the slowest full test with the launch being one
     step inside it, so cold runners timed out on a launch that had not failed. A
     browser that never opens still fails here: this is a longer wait, not a
     relaxed assertion, and a call that reaches this limit is a hang to investigate
     rather than a number to raise again. */
  schema: openSchema, permission: 'browser:read', risk: 'medium', environment: 'host', timeoutMs: 150_000,
  async execute(input: z.infer<typeof openSchema>, ctx) {
    if (await browserRouteLocal(ctx, input.target, input.requiredCapabilities)) {
      const local = await runLocalBrowserTool(ctx, 'browser.open', { url: input.url, sessionId: input.sessionId, timeoutMs: 20_000 }, 150_000);
      return { ...(local.output as Record<string, unknown>), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, isolated: false };
    }
    assertSafeOutboundUrl(input.url);
    const session = await ensureBrowser(ctx, input.sessionId);
    return { ...(await browserOpen(ctx.workspaceId, session.id, input.url, principal(ctx))), sessionId: session.id, environment: 'cloud' };
  },
};

const inspectTool: ToolDefinition = {
  id: 'browser.inspect', name: 'Inspect Browser Page', description: 'Reads the current page title, URL, navigation links, headings and visible text from an existing browser session.',
  inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
  schema: browserSessionSchema, permission: 'browser:read', risk: 'low', environment: 'host', timeoutMs: 30_000,
  async execute(input: z.infer<typeof browserSessionSchema>, ctx) {
    if (await browserRouteLocal(ctx, input.target, input.requiredCapabilities)) {
      const local = await runLocalBrowserTool(ctx, 'browser.inspect', { sessionId: input.sessionId }, 30_000);
      return { ...(local.output as Record<string, unknown>), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, isolated: false };
    }
    return { ...(await browserInspect(ctx.workspaceId, input.sessionId, principal(ctx))), sessionId: input.sessionId, environment: 'cloud' };
  },
};

const clickTool: ToolDefinition = {
  id: 'browser.click', name: 'Click Browser Element', description: 'Clicks a selector or visible text in an existing browser session. Financial/checkout-like elements are refused and require the approved financial workflow.',
  inputSchema: { type: 'object', properties: { selector: { type: 'string' }, text: { type: 'string' }, sessionId: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
  schema: clickSchema, permission: 'browser:interact', risk: 'medium', environment: 'host', timeoutMs: 40_000,
  riskForInput: (input) => { const intent = financialIntent('click', (input ?? {}) as Record<string, unknown>); return intent.required ? { risk: 'high', spendsMoney: true, ...(intent.amountUsd !== undefined ? { amountUsd: intent.amountUsd } : {}), reason: intent.reason } : { risk: 'medium' }; },
  async execute(input: z.infer<typeof clickSchema>, ctx) {
    if (await browserRouteLocal(ctx, input.target, input.requiredCapabilities)) {
      const local = await runLocalBrowserTool(ctx, 'browser.click', { selector: input.selector, text: input.text, sessionId: input.sessionId }, 40_000);
      return { ...(local.output as Record<string, unknown>), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, isolated: false };
    }
    return { ...(await browserClick(ctx.workspaceId, input.sessionId, { selector: input.selector, text: input.text }, principal(ctx), ctx.financialApproved === true)), sessionId: input.sessionId, environment: 'cloud' };
  },
};

const typeTool: ToolDefinition = {
  id: 'browser.type', name: 'Type in Browser Field', description: 'Fills a form field in an existing browser session; optionally submits with Enter.',
  inputSchema: { type: 'object', properties: { selector: { type: 'string' }, text: { type: 'string' }, submit: { type: 'boolean' }, sessionId: { type: 'string' } }, required: ['selector', 'text', 'sessionId'], additionalProperties: false },
  schema: typeSchema, permission: 'browser:interact', risk: 'medium', environment: 'host', timeoutMs: 40_000,
  riskForInput: (input) => { const intent = financialIntent('type', (input ?? {}) as Record<string, unknown>); return intent.required ? { risk: 'high', spendsMoney: true, ...(intent.amountUsd !== undefined ? { amountUsd: intent.amountUsd } : {}), reason: intent.reason } : { risk: 'medium' }; },
  async execute(input: z.infer<typeof typeSchema>, ctx) {
    if (await browserRouteLocal(ctx, input.target, input.requiredCapabilities)) {
      const local = await runLocalBrowserTool(ctx, 'browser.type', { selector: input.selector, text: input.text, submit: input.submit, sessionId: input.sessionId }, 40_000);
      return { ...(local.output as Record<string, unknown>), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, isolated: false };
    }
    return { ...(await browserType(ctx.workspaceId, input.sessionId, { selector: input.selector, text: input.text, submit: input.submit }, principal(ctx), ctx.financialApproved === true)), sessionId: input.sessionId, environment: 'cloud' };
  },
};

const selectTool: ToolDefinition = {
  id: 'browser.select', name: 'Select Browser Option', description: 'Selects an option in a select element in an existing browser session.',
  inputSchema: { type: 'object', properties: { selector: { type: 'string' }, value: { type: 'string' }, sessionId: { type: 'string' } }, required: ['selector', 'value', 'sessionId'], additionalProperties: false },
  schema: selectSchema, permission: 'browser:interact', risk: 'medium', environment: 'host', timeoutMs: 30_000,
  riskForInput: (input) => { const intent = financialIntent('select', (input ?? {}) as Record<string, unknown>); return intent.required ? { risk: 'high', spendsMoney: true, ...(intent.amountUsd !== undefined ? { amountUsd: intent.amountUsd } : {}), reason: intent.reason } : { risk: 'medium' }; },
  async execute(input: z.infer<typeof selectSchema>, ctx) {
    if (await browserRouteLocal(ctx, input.target, input.requiredCapabilities)) {
      const local = await runLocalBrowserTool(ctx, 'browser.select', { selector: input.selector, value: input.value, sessionId: input.sessionId }, 30_000);
      return { ...(local.output as Record<string, unknown>), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, isolated: false };
    }
    return { ...(await browserSelect(ctx.workspaceId, input.sessionId, { selector: input.selector, value: input.value }, principal(ctx), ctx.financialApproved === true)), sessionId: input.sessionId, environment: 'cloud' };
  },
};

const scrollTool: ToolDefinition = {
  id: 'browser.scroll', name: 'Scroll Browser Page', description: 'Scrolls the current page by a pixel delta in an existing browser session.',
  inputSchema: { type: 'object', properties: { delta: { type: 'number' }, sessionId: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
  schema: scrollSchema, permission: 'browser:interact', risk: 'low', environment: 'host', timeoutMs: 30_000,
  async execute(input: z.infer<typeof scrollSchema>, ctx) {
    if (await browserRouteLocal(ctx, input.target, input.requiredCapabilities)) {
      const local = await runLocalBrowserTool(ctx, 'browser.scroll', { delta: input.delta, sessionId: input.sessionId }, 30_000);
      return { ...(local.output as Record<string, unknown>), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, isolated: false };
    }
    return { ...(await browserScroll(ctx.workspaceId, input.sessionId, input.delta, principal(ctx))), sessionId: input.sessionId, environment: 'cloud' };
  },
};

const waitTool: ToolDefinition = {
  id: 'browser.wait', name: 'Wait in Browser', description: 'Waits for a bounded duration in an existing browser session.',
  inputSchema: { type: 'object', properties: { timeoutMs: { type: 'number' }, sessionId: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
  schema: waitSchema, permission: 'browser:read', risk: 'low', environment: 'host', timeoutMs: 40_000,
  async execute(input: z.infer<typeof waitSchema>, ctx) {
    if (await browserRouteLocal(ctx, input.target, input.requiredCapabilities)) {
      const local = await runLocalBrowserTool(ctx, 'browser.wait', { timeoutMs: input.timeoutMs, sessionId: input.sessionId }, 40_000);
      return { ...(local.output as Record<string, unknown>), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, isolated: false };
    }
    return { ...(await browserWait(ctx.workspaceId, input.sessionId, input.timeoutMs, principal(ctx))), sessionId: input.sessionId, environment: 'cloud' };
  },
};

const screenshotTool: ToolDefinition = {
  id: 'browser.screenshot', name: 'Capture Browser Screenshot', description: 'Captures a real PNG screenshot from an existing browser session and records it as a downloadable runtime artifact. Password inputs are masked.',
  inputSchema: { type: 'object', properties: { fullPage: { type: 'boolean' }, name: { type: 'string' }, sessionId: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
  schema: screenshotSchema, permission: 'browser:read', risk: 'low', environment: 'host', timeoutMs: 40_000,
  async execute(input: z.infer<typeof screenshotSchema>, ctx) {
    if (await browserRouteLocal(ctx, input.target, input.requiredCapabilities)) {
      const name = input.name ?? 'local-screenshot.png';
      const artifactPath = path.posix.join('.wora-browser', name.replace(/[^A-Za-z0-9_.-]/g, '_'));
      const local = await runLocalBrowserTool(ctx, 'browser.screenshot', { fullPage: input.fullPage, name, sessionId: input.sessionId, artifactPaths: [artifactPath] }, 40_000);
      return { ...(local.output as Record<string, unknown>), artifactIds: local.artifactIds, environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, isolated: false };
    }
    return { ...(await browserScreenshot(ctx.workspaceId, input.sessionId, { fullPage: input.fullPage, name: input.name }, principal(ctx))), sessionId: input.sessionId, environment: 'cloud' };
  },
};

const researchTool: ToolDefinition = {
  id: 'browser.research', name: 'Research Public Page with Browser', description: 'Opens a public http(s) page in a real browser, inspects navigation/content, captures a screenshot and writes a Markdown summary inside the browser workspace. Returns artifact IDs for the document and screenshot.',
  inputSchema: { type: 'object', properties: { url: { type: 'string' }, filename: { type: 'string' }, sessionId: { type: 'string' } }, required: ['url'], additionalProperties: false },
  schema: researchSchema, permission: 'browser:interact', risk: 'medium', environment: 'host', timeoutMs: 90_000,
  async execute(input: z.infer<typeof researchSchema>, ctx) {
    assertSafeOutboundUrl(input.url);
    const session = await ensureBrowser(ctx, input.sessionId);
    const result = await browserResearch(ctx.workspaceId, session.id, { url: input.url, filename: input.filename }, principal(ctx));
    audit(getOsDb(), { workspaceId: ctx.workspaceId, actor: ctx.actor, action: 'runtime.browser.research', subject: session.id, detail: { url: input.url, title: result['title'], documentArtifactId: result['documentArtifactId'] } });
    return { ...result, sessionId: session.id };
  },
};

const closeTool: ToolDefinition = {
  id: 'browser.close', name: 'Close Browser Session', description: 'Closes the Chromium child process and marks the browser session stopped. Artifacts remain downloadable.',
  inputSchema: { type: 'object', properties: { sessionId: { type: 'string' }, reason: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
  schema: browserCloseSchema, permission: 'browser:read', risk: 'low', environment: 'host', timeoutMs: 30_000,
  async execute(input: z.infer<typeof browserCloseSchema>, ctx) {
    if (input.sessionId === 'local-browser' || await browserRouteLocal(ctx, input.target, input.requiredCapabilities)) {
      const local = await runLocalBrowserTool(ctx, 'browser.close', { sessionId: input.sessionId, reason: input.reason }, 30_000);
      return { ...(local.output as Record<string, unknown>), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, isolated: false };
    }
    return publicSession(await closeBrowserSession({ workspaceId: ctx.workspaceId, sessionId: input.sessionId, actor: principal(ctx), reason: input.reason }));
  },
};


const desktopListSchema = z.object({}).strict();
const desktopFocusSchema = z.object({ window: z.string().min(1).max(300) }).strict();
const desktopTypeSchema = z.object({ text: z.string().min(1).max(10_000) }).strict();
const desktopKeySchema = z.object({ key: z.string().min(1).max(100) }).strict();
const desktopClickSchema = z.object({ x: z.number().int().min(0).max(100_000), y: z.number().int().min(0).max(100_000), button: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional() }).strict();

async function runLocalDesktopTool(ctx: ToolContext, tool: string, input: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
  const local = await dispatchLocalJob({
    workspaceId: ctx.workspaceId, tool, input, requiredCapabilities: ['desktop'],
    missionId: ctx.missionId, taskId: ctx.taskId, timeoutMs,
  });
  return { ...(local.output as Record<string, unknown>), environment: 'local', provider: 'local-worker', deviceId: local.deviceId, jobId: local.jobId, isolated: false };
}

const desktopTools: ToolDefinition[] = [
  {
    id: 'desktop.list_windows', name: 'List Desktop Windows', description: 'Lists visible windows on the owner local desktop through xdotool or wmctrl. Requires a granted local desktop capability.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    schema: desktopListSchema, permission: 'desktop:read', risk: 'low', environment: 'host', timeoutMs: 25_000,
    async execute(_input, ctx) { return runLocalDesktopTool(ctx, 'desktop.list_windows', {}, 20_000); },
  },
  {
    id: 'desktop.focus', name: 'Focus Desktop Window', description: 'Focuses a local desktop window by title through the owner granted desktop capability.',
    inputSchema: { type: 'object', properties: { window: { type: 'string' } }, required: ['window'], additionalProperties: false },
    schema: desktopFocusSchema, permission: 'desktop:control', risk: 'medium', environment: 'host', timeoutMs: 25_000,
    async execute(input, ctx) { return runLocalDesktopTool(ctx, 'desktop.focus', { window: input.window }, 20_000); },
  },
  {
    id: 'desktop.type', name: 'Type on Desktop', description: 'Types text into the focused local desktop window through xdotool. No cloud equivalent is fabricated.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
    schema: desktopTypeSchema, permission: 'desktop:control', risk: 'medium', environment: 'host', timeoutMs: 25_000,
    async execute(input, ctx) { return runLocalDesktopTool(ctx, 'desktop.type', { text: input.text }, 20_000); },
  },
  {
    id: 'desktop.key', name: 'Press Desktop Key', description: 'Presses a key or key chord (for example ctrl+l) on the owner local desktop through xdotool.',
    inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'], additionalProperties: false },
    schema: desktopKeySchema, permission: 'desktop:control', risk: 'medium', environment: 'host', timeoutMs: 25_000,
    async execute(input, ctx) { return runLocalDesktopTool(ctx, 'desktop.key', { key: input.key }, 20_000); },
  },
  {
    id: 'desktop.click', name: 'Click on Desktop', description: 'Moves the owner local desktop pointer and clicks a screen coordinate through xdotool.',
    inputSchema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, button: { type: 'number' } }, required: ['x', 'y'], additionalProperties: false },
    schema: desktopClickSchema, permission: 'desktop:control', risk: 'medium', environment: 'host', timeoutMs: 25_000,
    async execute(input, ctx) { return runLocalDesktopTool(ctx, 'desktop.click', { x: input.x, y: input.y, button: input.button }, 20_000); },
  },
];

/** The `test` script a repository declares, or null when it declares no real one. */
function declaredTestScript(cwd: string): string | null {
  try {
    const manifest = JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')) as { scripts?: { test?: unknown } };
    const script = manifest.scripts?.test;
    if (typeof script === 'string' && script.trim() && !/no test specified/iu.test(script)) return script.trim();
  } catch { /* no readable manifest: there is no declared script to accept */ }
  return null;
}

/**
 * Whether a command is the repository's own declared test run. A repo whose
 * runner takes no file argument (tape, jest, mocha) cannot name the artifact in
 * its test command at all, so requiring the path there rejects a command that is
 * exactly right. The fail-then-pass pair below is what makes a trivial command
 * impossible: a command that ignores the artifact exits the same way with it and
 * without it. The path-naming rule only has to stop a command that is not the
 * repository's test run from standing in for one.
 */
function runsDeclaredTestScript(cwd: string, command: string): boolean {
  const script = declaredTestScript(cwd);
  if (!script) return false;
  const trimmed = command.trim();
  if (trimmed === script) return true;
  const npmTest = /^(?:npm|pnpm|yarn)\s+(?:run\s+)?test(?:\s+(?:--?[\w-]+|--silent))*$/u;
  return npmTest.test(trimmed);
}

const verifyArtifactTool: ToolDefinition = {
  id: 'cloud.verify_artifact', name: 'Prove an Artifact Fails Before and Passes After',
  description: 'Runs a command twice: with the artifact moved aside, where it must fail, and with it in place, where it must pass. That pair is the convergence proof. The command must reference the artifact path or be the repository declared test script.',
  inputSchema: { type: 'object', properties: { path: { type: 'string' }, command: { type: 'string' }, cwd: { type: 'string' }, sessionId: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['path', 'command'], additionalProperties: false },
  schema: verifyArtifactSchema, permission: 'runtime:execute', risk: 'low', environment: 'host', timeoutMs: 130_000,
  async execute(input, ctx) {
    const session = await ensureRuntimeSession(ctx, input.sessionId);
    const base = path.resolve(sessionWorkingDirectory(session));
    // The artifact path is relative to `cwd`, because the command runs there. A
    // repository in a subdirectory has its own package.json, so a command run at
    // the workspace root cannot run its tests at all: `npm test` there is ENOENT
    // no matter what the artifact is. Anchoring the directory makes the path and
    // the command agree about where the code is.
    const runDir = input.cwd ? path.resolve(base, input.cwd) : base;
    if (runDir !== base && !runDir.startsWith(base + path.sep)) throw new Error(`Artifact path escapes the runtime session: ${input.cwd}`);
    const absolute = path.resolve(runDir, input.path);
    if (absolute !== base && !absolute.startsWith(base + path.sep)) throw new Error(`Artifact path escapes the runtime session: ${input.path}`);
    if (!existsSync(absolute) || !statSync(absolute).isFile()) throw new Error(`Artifact not found in the session: ${input.path}`);
    if (!input.command.includes(input.path) && !runsDeclaredTestScript(runDir, input.command)) {
      throw new Error("the verification command must reference the artifact path, or run the repository's own declared test script, so a command that never inspects the artifact cannot count as proof");
    }
    const aside = `${absolute}.absent`;
    type ExecResult = Awaited<ReturnType<typeof execComputer>>;
    let before: ExecResult;
    try {
      renameSync(absolute, aside);
      before = await execComputer({ workspaceId: ctx.workspaceId, actor: principal(ctx), sessionId: session.id, command: input.command, cwd: input.cwd, timeoutMs: input.timeoutMs });
    } finally {
      if (existsSync(aside)) renameSync(aside, absolute);
    }
    const after = await execComputer({ workspaceId: ctx.workspaceId, actor: principal(ctx), sessionId: session.id, command: input.command, cwd: input.cwd, timeoutMs: input.timeoutMs });
    const proof = {
      checkId: 'fail-then-pass' as const,
      artifactPath: input.path, cwd: input.cwd ?? '.',
      command: input.command,
      beforeExitCode: before.exitCode,
      afterExitCode: after.exitCode,
      beforeFailed: before.exitCode !== 0,
      afterPassed: after.exitCode === 0,
    };
    if (!proof.beforeFailed || !proof.afterPassed) {
      throw new Error(`the artifact did not prove out: without it the command exited ${before.exitCode} (expected non-zero), with it the command exited ${after.exitCode} (expected 0)`);
    }
    return { exitCode: 0, proof, sessionId: session.id, environment: 'cloud', provider: session.provider, artifactPath: input.path, stdout: redactSecrets(after.stdout).value, stderr: redactSecrets(after.stderr).value };
  },
};

export const RUNTIME_TOOLS: ToolDefinition[] = [
  startTool, execTool, writeTool, readTool, listTool, stopTool, verifyArtifactTool,
  openTool, inspectTool, clickTool, typeTool, selectTool, scrollTool, waitTool, screenshotTool, researchTool, closeTool,
  ...desktopTools,
];

export function runtimeSessionsForWorkspace(workspaceId: string, missionId: string | undefined, actor: string) {
  return {
    computer: listComputerSessions(workspaceId, { missionId, actor }).map(publicSession),
    browser: listBrowserSessions(workspaceId, missionId, actor).map(publicSession),
  };
}

export function runtimeArtifactsForWorkspace(workspaceId: string, missionId: string | undefined, actor: string) {
  return listRuntimeArtifacts(workspaceId, { missionId, actor }).map((artifact) => ({ ...artifact, contentUrl: `/api/os/runtime/artifacts/${artifact.id}` }));
}
