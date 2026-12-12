/**
 * Re-planning a failed task's input instead of retrying it blind.
 *
 * A task that failed review was retried with byte-identical input, so a second
 * attempt could only fail the same way. This asks the model once, between
 * attempts, to rewrite the tool input with the failure attached, and accepts
 * the result only when it is valid for the tool and actually different from what
 * already failed. Anything else keeps the old input and records why: a re-plan
 * that changes nothing must not read as progress.
 */
import { getTool } from './tools.js';
import { protectedWriteGap } from './protected-writes.js';
import { repairContextForObjective } from './repair-context.js';
import { resolveInWorkspace, workspacePath } from './workspace.js';
import { invokeProvider, resolvePlannerConfig, type PlannerConfig } from './planner.js';

export interface TaskReplanRequest {
  workspaceId: string;
  missionId: string;
  taskId: string;
  tool: string;
  objective: string;
  previousInput: Record<string, unknown>;
  /** What the failed attempt said: tool error plus review issues. */
  failure: string[];
}

export interface TaskReplanResult {
  applied: boolean;
  input?: Record<string, unknown>;
  rationale?: string;
  provider?: string | null;
  model?: string | null;
  /** Why the re-plan did not apply. Never a success with a reason. */
  gap?: string | null;
}

export type TaskReplanner = (request: TaskReplanRequest) => Promise<TaskReplanResult>;

/** The input schema the tool declares, so a rewritten input can be checked. */
function toolSchema(workspaceId: string, tool: string): { properties: string[]; required: string[] } | null {
  const definition = getTool(tool, workspaceId);
  const schema = (definition?.inputSchema ?? null) as { properties?: Record<string, unknown>; required?: unknown } | null;
  if (!schema || typeof schema !== 'object') return null;
  const properties = Object.keys(schema.properties ?? {});
  const required = Array.isArray(schema.required) ? schema.required.filter((entry): entry is string => typeof entry === 'string') : [];
  return { properties, required };
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stable(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * The gate every re-planned input passes before it may replace the failed one.
 * Exported because the rule is what the tests hold: unknown fields, missing
 * required fields, and an unchanged input are all rejections.
 */
export function validateReplannedInput(input: {
  workspaceId: string; tool: string; previousInput: Record<string, unknown>; candidate: unknown; objective?: string;
}): { ok: true; input: Record<string, unknown> } | { ok: false; gap: string } {
  if (!input.candidate || typeof input.candidate !== 'object' || Array.isArray(input.candidate)) {
    return { ok: false, gap: 'not_an_object' };
  }
  const candidate = input.candidate as Record<string, unknown>;
  const schema = toolSchema(input.workspaceId, input.tool);
  if (!schema) return { ok: false, gap: 'tool_schema_unknown' };
  const unknown = Object.keys(candidate).filter((key) => !schema.properties.includes(key));
  if (unknown.length) return { ok: false, gap: `unknown_fields:${unknown.join(',')}` };
  const missing = schema.required.filter((key) => !(key in candidate));
  if (missing.length) return { ok: false, gap: `missing_required:${missing.join(',')}` };
  /* A correction may not delete a field the tool supports and the original input
     carried. `expect` is the case that cost a diagnosis: a repair mission declares
     the failure it means to see, the re-plan removed the declaration because the
     model believed the schema did not accept it, and the retry then read the same
     non-zero exit as a plain failure - a retry that could not pass. Dropping a
     field is refused here, with the field named, rather than run. */
  const dropped = schema.properties.filter((key) => key in input.previousInput && !(key in candidate));
  if (dropped.length) return { ok: false, gap: `dropped_supported_field:${dropped.join(',')}` };
  if (stable(candidate) === stable(input.previousInput)) return { ok: false, gap: 'identical_input' };
  // A re-plan may not write the evidence either. Refused here, not warned about,
  // so a model that decides to print the expected marker cannot get that far.
  const protectedGap = protectedWriteGap(input.objective ?? '', input.tool, candidate);
  if (protectedGap) return { ok: false, gap: protectedGap };
  return { ok: true, input: candidate };
}

export function replanMessages(request: TaskReplanRequest): { system: string; user: string } {
  const schema = toolSchema(request.workspaceId, request.tool);
  const system = 'You repair a single failed tool call. Output one JSON object with exactly two keys: "input" (the corrected tool input) and "rationale" (one sentence). No prose, no markdown, no code fences. Never invent facts the task does not supply.';
  const lines = [
    `Task: ${request.objective.slice(0, 600)}`,
    `Tool: ${request.tool}`,
    `Tool input fields: ${schema ? schema.properties.join(', ') || '(none)' : 'unknown'}`,
    `Required: ${schema ? schema.required.join(', ') || '(none)' : 'unknown'}`,
    `Input that failed: ${JSON.stringify(request.previousInput).slice(0, 2_000)}`,
    `Why it failed: ${request.failure.join(' | ').slice(0, 1_500)}`,
  ];
  // A repair is re-planned against the real file, not against a memory of it.
  // Four of five real failures wrote a hunk whose context was nowhere in the
  // checked-out tree, and the re-plan was the second chance to do the same
  // thing. Only added when the repository is actually readable: a path that
  // does not exist must not turn into "the file is missing" in the prompt.
  if (request.tool === 'code.repair') {
    const repoPath = typeof request.previousInput['repoPath'] === 'string' ? request.previousInput['repoPath'] : '';
    if (repoPath) {
      // repoPath is what the plan wrote, usually relative to the mission
      // workspace ("fixture-median"). Resolving it against the process cwd found
      // nothing, so the re-plan went out without the file - the same blind patch
      // that failed the first time, one attempt later.
      let resolved = repoPath;
      try { resolved = resolveInWorkspace(request.workspaceId, repoPath); } catch { /* an unresolvable path is reported by the context below */ }
      const context = repairContextForObjective({ workspaceRoot: workspacePath(request.workspaceId), objective: request.objective, repoPath: resolved });
      if (context.context.text) lines.push(context.context.text);
    }
  }
  lines.push('Return the smallest correction that addresses that failure.');
  const user = lines.join('\n');
  return { system, user };
}

async function defaultReplanner(request: TaskReplanRequest): Promise<TaskReplanResult> {
  const cfg = resolvePlannerConfig();
  if ('error' in cfg) return { applied: false, gap: 'no_provider', provider: null, model: null };
  const { system, user } = replanMessages(request);
  try {
    const reply = await invokeProvider(cfg as PlannerConfig, system, user);
    const text = reply.text.trim().replace(/^```(?:json)?/u, '').replace(/```$/u, '').trim();
    const parsed = JSON.parse(text) as { input?: unknown; rationale?: unknown };
    const checked = validateReplannedInput({ workspaceId: request.workspaceId, tool: request.tool, previousInput: request.previousInput, candidate: parsed.input, objective: request.objective });
    if (!checked.ok) return { applied: false, gap: checked.gap, provider: cfg.provider, model: cfg.model };
    return {
      applied: true, input: checked.input, provider: cfg.provider, model: cfg.model,
      rationale: typeof parsed.rationale === 'string' ? parsed.rationale.slice(0, 300) : 'model supplied a corrected input',
    };
  } catch (error) {
    return { applied: false, gap: `provider_failed:${error instanceof Error ? error.message.slice(0, 120) : String(error)}`, provider: cfg.provider, model: cfg.model };
  }
}

let replanner: TaskReplanner = defaultReplanner;

/** Tests inject a replanner here; production uses the model-backed default. */
export function setTaskReplanner(next: TaskReplanner | null): void {
  replanner = next ?? defaultReplanner;
}

export function activeTaskReplanner(): TaskReplanner {
  return replanner;
}

/**
 * The only way the orchestrator asks for a re-plan. The gate runs here, on
 * whatever replanner is installed, so a rule that lives in the default
 * implementation cannot be bypassed by a different one.
 */
export async function replanTaskInput(request: TaskReplanRequest): Promise<TaskReplanResult> {
  const result = await replanner(request);
  if (!result.applied || !result.input) return result;
  const checked = validateReplannedInput({
    workspaceId: request.workspaceId, tool: request.tool,
    previousInput: request.previousInput, candidate: result.input, objective: request.objective,
  });
  if (!checked.ok) return { applied: false, gap: checked.gap, provider: result.provider ?? null, model: result.model ?? null };
  return { ...result, input: checked.input };
}
