/**
 * Asking the model for several candidate repairs instead of one.
 *
 * Three draws are three chances, and the differences between them are what the
 * attempt ledger later learns from. Every candidate passes the same gates a
 * re-plan does (the tool's schema, and the rule that a repair may not write its
 * own evidence) before it is allowed to run, and identical candidates are
 * collapsed so the same patch is not paid for twice.
 */
import { validateReplannedInput } from './task-replan.js';
import type { CandidateSpec } from './parallel-candidates.js';

export interface CandidateDraw {
  input?: Record<string, unknown>;
  rationale?: string;
  provider?: string | null;
  model?: string | null;
  error?: string;
}

export type CandidateDrawer = (request: { objective: string; tool: string; baseInput: Record<string, unknown>; index: number; count: number }) => Promise<CandidateDraw>;

export interface GenerateCandidatesInput {
  workspaceId: string;
  objective: string;
  tool: string;
  baseInput?: Record<string, unknown>;
  count: number;
  draw: CandidateDrawer;
}

export interface GeneratedCandidates {
  candidates: CandidateSpec[];
  /** One line per draw that did not become a candidate, with the reason. */
  dropped: string[];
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
 * Draws `count` candidates and returns only the ones that pass the gates. A draw
 * that fails a gate is dropped with its reason, never repaired into a candidate.
 */
export async function generateCandidates(input: GenerateCandidatesInput): Promise<GeneratedCandidates> {
  const count = Math.max(1, Math.min(Math.floor(input.count) || 3, 8));
  const baseInput = input.baseInput ?? {};
  const candidates: CandidateSpec[] = [];
  const dropped: string[] = [];
  const seen = new Set<string>();

  const draws = await Promise.all(Array.from({ length: count }, async (_unused, offset) => {
    try {
      return { index: offset, draw: await input.draw({ objective: input.objective, tool: input.tool, baseInput, index: offset, count }) };
    } catch (error) {
      return { index: offset, draw: { error: `the drawer threw: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}` } as CandidateDraw };
    }
  }));

  for (const { index, draw } of draws) {
    const label = `candidate ${index + 1}`;
    if (draw.error) { dropped.push(`${label}: ${draw.error}`); continue; }
    if (!draw.input) { dropped.push(`${label}: the drawer returned no input`); continue; }
    const checked = validateReplannedInput({
      workspaceId: input.workspaceId, tool: input.tool,
      previousInput: baseInput, candidate: draw.input, objective: input.objective,
    });
    if (!checked.ok) { dropped.push(`${label}: ${checked.gap}`); continue; }
    const key = stable(checked.input);
    if (seen.has(key)) { dropped.push(`${label}: identical to an earlier candidate`); continue; }
    seen.add(key);
    candidates.push({
      id: `cand${index + 1}`,
      toolInput: checked.input,
      rationale: draw.rationale,
      provider: draw.provider ?? null,
      model: draw.model ?? null,
    });
  }
  return { candidates, dropped };
}
