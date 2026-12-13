/**
 * WORA OS — model-backed patch author.
 *
 * Takes a described defect and a failing test, asks the configured model for a
 * unified diff, and validates that diff against the same rules `code.repair`
 * enforces. It never touches a repository: the diff is text. `code.repair`
 * stays the safety net, because it reproduces the failure, applies the diff,
 * reruns the tests and discards the copy.
 *
 * No provider configured is an error, never a guess.
 */
import { createHash } from 'node:crypto';
import { resolvePlannerConfig, invokeProvider, type PlannerConfig, type ProviderReply } from './planner.js';
import { recordAiUsage } from './usage.js';
import { validatePatch } from './code-repair.js';
import { redactSecrets } from './secrets.js';

export interface PatchAuthorSource {
  /** Path relative to the repository root, as the patch must name it. */
  path: string;
  /** The faulty contents themselves: the preimage the author is repairing. */
  content: string;
}

export interface PatchAuthorInput {
  workspaceId: string;
  repoPath: string;
  defect: string;
  testPath?: string;
  failingOutput?: string;
  maxFiles?: number;
  /**
   * The faulty source, by value. A path alone is not enough: the branch the author is
   * pointed at may already carry the fixed file, and an author that has to guess the
   * preimage writes a diff against code that is not there.
   */
  sources?: PatchAuthorSource[];
}

/** Bounds on what enters the prompt, so one call cannot cost an unbounded amount. */
export const MAX_SOURCE_CHARS = 24_000;
export const MAX_SOURCES = 4;

export type PatchAuthorReason = 'provider_not_configured' | 'invalid_source' | 'provider_error' | 'invalid_model_output' | 'invalid_patch';

export interface PatchAuthorResult {
  ok: boolean;
  reason?: PatchAuthorReason;
  patch: string;
  /**
   * What the model actually said, when it did not say a diff. Without this a refusal is
   * unreadable: a model that declined, a model that answered in the wrong shape and a
   * transport that returned nothing all looked identical from the outside. Redacted and
   * capped, because it goes into a log and an artifact.
   */
  rawReply?: { chars: number; empty: boolean; text: string };
  /** The provider's own counts, kept even when the reply was refused. */
  replyUsage?: { inputTokens: number | null; outputTokens: number | null };
  provider: string | null;
  model: string | null;
  promptHash: string;
  usage: { inputTokens: number; outputTokens: number };
  validation: { ok: boolean; issues: string[] };
}

export interface PatchAuthorDeps {
  /** Injected in tests. Defaults to the real provider call. */
  invoke?: (cfg: PlannerConfig, system: string, user: string, options?: { responseMode?: 'json' | 'text'; maxTokens?: number }) => Promise<ProviderReply>;
  env?: NodeJS.ProcessEnv;
}

const MAX_FILES_DEFAULT = 12;

const SYSTEM = [
  'You repair software defects by returning a unified diff and nothing else.',
  'Rules:',
  '- Output only a unified diff. No prose, no markdown fences, no explanation.',
  '- Every file hunk starts with "--- a/<path>" and "+++ b/<path>", paths relative to the repository root.',
  '- Change the smallest number of files and lines that makes the failing test pass.',
  '- Never touch .git, node_modules, .env files, credentials, keys or certificates.',
  '- Never invent new files unless the defect cannot be fixed without one.',
].join('\n');

/** Reasons the supplied source cannot be sent, in plain words, before a call is spent. */
export function checkSources(sources: PatchAuthorSource[] | undefined): string[] {
  const issues: string[] = [];
  const list = sources ?? [];
  if (list.length > MAX_SOURCES) issues.push(`${list.length} source files given; at most ${MAX_SOURCES} are accepted`);
  let total = 0;
  for (const source of list) {
    if (!source.path.trim()) issues.push('a source file has no path');
    if (!source.content.trim()) issues.push(`the source for ${source.path || '(no path)'} is empty`);
    total += source.content.length;
  }
  if (total > MAX_SOURCE_CHARS) issues.push(`the source files total ${total} characters; at most ${MAX_SOURCE_CHARS} are accepted`);
  return issues;
}

/** The user message the author sees. Exported so a test can read exactly what is sent. */
export function buildUserMessage(input: PatchAuthorInput): string {
  const lines = [
    `Repository root: ${input.repoPath}`,
    ...(input.testPath?.trim() ? [`Failing test: ${input.testPath}`] : []),
    `Defect: ${input.defect}`,
  ];
  if (input.failingOutput?.trim()) {
    lines.push('Failing output (truncated):', '```', redactSecrets(input.failingOutput).value.slice(0, 6_000), '```');
  }
  for (const source of input.sources ?? []) {
    lines.push(
      `Current contents of ${source.path} - this is the code as it is now, and the diff must apply to it:`,
      '```',
      redactSecrets(source.content).value,
      '```',
    );
  }
  lines.push(`At most ${input.maxFiles ?? MAX_FILES_DEFAULT} files.`);
  return lines.join('\n');
}

/** Strip fences and leading prose, keeping the diff itself. */
function extractDiff(text: string): string {
  let body = text.trim();
  const fenced = /```(?:diff|patch)?\s*\n([\s\S]*?)```/u.exec(body);
  if (fenced?.[1]) body = fenced[1].trim();
  const first = body.search(/^(?:--- |diff --git )/mu);
  if (first > 0) body = body.slice(first);
  const trimmed = body.trim();
  // A unified diff has to end with a newline or it will not apply cleanly.
  return trimmed ? `${trimmed}\n` : '';
}

function filesIn(patch: string): string[] {
  const files = new Set<string>();
  for (const line of patch.split(/\r?\n/u)) {
    if (!line.startsWith('+++ ')) continue;
    const raw = line.slice(4).trim().split(/\s+/u)[0] ?? '';
    const normalized = raw.replace(/^[ab]\//u, '');
    if (normalized && normalized !== '/dev/null') files.add(normalized);
  }
  return [...files];
}

export async function authorPatch(input: PatchAuthorInput, deps: PatchAuthorDeps = {}): Promise<PatchAuthorResult> {
  const env = deps.env ?? process.env;
  const cfg = resolvePlannerConfig(env);
  const empty: PatchAuthorResult = {
    ok: false, patch: '', provider: null, model: null, promptHash: '',
    usage: { inputTokens: 0, outputTokens: 0 }, validation: { ok: false, issues: [] },
  };
  if ('error' in cfg) {
    return { ...empty, reason: 'provider_not_configured', validation: { ok: false, issues: [cfg.error] } };
  }
  // Refuse a source that cannot be sent before a call is spent, and say which one.
  const sourceIssues = checkSources(input.sources);
  if (sourceIssues.length > 0) {
    return { ...empty, reason: 'invalid_source', validation: { ok: false, issues: sourceIssues } };
  }

  const user = buildUserMessage(input);
  const promptHash = createHash('sha256').update(`${SYSTEM}\n${user}`).digest('hex').slice(0, 16);
  const base = { provider: cfg.provider as string, model: cfg.model as string, promptHash };

  let reply: ProviderReply;
  try {
    // Text mode: the prompt asks for a unified diff, so the request must not carry the
    // planner's JSON schema.
    // 8000 tokens, the transport's own ceiling: a diff that is cut off is an invalid
    // reply, and the old 3000 could truncate one without saying so.
    reply = await (deps.invoke ?? invokeProvider)(cfg, SYSTEM, user, { responseMode: 'text', maxTokens: 8_000 });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ...empty, ...base, reason: 'provider_error', validation: { ok: false, issues: [redactSecrets(detail).value.slice(0, 500)] } };
  }

  const inputTokens = reply.inputTokens ?? Math.ceil((SYSTEM.length + user.length) / 4);
  const outputTokens = reply.outputTokens ?? Math.ceil(reply.text.length / 4);
  recordAiUsage({
    workspaceId: input.workspaceId, provider: cfg.provider, model: cfg.model,
    agentId: 'patch-author', auditId: `patch:${promptHash}`, inputTokens, outputTokens,
  });

  const patch = extractDiff(reply.text);
  if (!patch || !/^(?:--- |diff --git )/mu.test(patch)) {
    // Capture only: what came back, and what the provider said it cost. Nothing about
    // the request changes here.
    return {
      ...empty,
      ...base,
      reason: 'invalid_model_output',
      validation: { ok: false, issues: ['the model did not return a unified diff'] },
      usage: { inputTokens, outputTokens },
      rawReply: { chars: reply.text.length, empty: reply.text.trim().length === 0, text: redactSecrets(reply.text).value.slice(0, 2_000) },
      replyUsage: { inputTokens: reply.inputTokens, outputTokens: reply.outputTokens },
    };
  }

  const issues = validatePatch(patch);
  const limit = input.maxFiles ?? MAX_FILES_DEFAULT;
  const files = filesIn(patch);
  if (files.length > limit) issues.push(`patch touches ${files.length} files (limit ${limit})`);
  if (issues.length > 0) {
    return {
      ok: false, ...base, reason: 'invalid_patch', patch: '',
      usage: { inputTokens, outputTokens }, validation: { ok: false, issues },
    };
  }

  return {
    ok: true, ...base, patch, usage: { inputTokens, outputTokens }, validation: { ok: true, issues: [] },
  };
}
