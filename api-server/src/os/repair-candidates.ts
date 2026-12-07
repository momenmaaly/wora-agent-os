/**
 * Running one repair as several candidate repairs.
 *
 * This is the composition the mission path uses: draw candidates, gate them,
 * run them one by one against isolated copies, and hand back the winner's
 * result plus the record of everyone who lost. A mission that runs this way has
 * one repair outcome, and that outcome is the winner's own verification — never
 * an average, and never a candidate promoted because the others failed.
 */
import { generateCandidates, type CandidateDrawer, type CandidateDraw } from './candidate-generation.js';
import { invokeProvider, resolvePlannerConfig, type PlannerConfig } from './planner.js';
import { runParallelCandidates, type CandidateOutcome, type CandidateSpec } from './parallel-candidates.js';

export interface RepairCandidateInput {
  workspaceId: string;
  objective: string;
  baseInput: Record<string, unknown>;
  count: number;
  draw: CandidateDrawer;
  /** Runs one candidate input through the real tool and reports its own verdict. */
  runCandidate: (toolInput: Record<string, unknown>) => Promise<{ ok: boolean; reason?: string; result: unknown }>;
  /** The workspace a candidate writes to. Defaults to its repoPath. */
  isolation?: (spec: CandidateSpec) => string;
  concurrency?: number;
}

export interface RepairCandidateResult {
  /** True only when a candidate passed its own verification. */
  ok: boolean;
  winner: { input: Record<string, unknown>; result: unknown; rationale?: string } | null;
  outcomes: CandidateOutcome[];
  dropped: string[];
  considered: number;
}

export async function runRepairWithCandidates(input: RepairCandidateInput): Promise<RepairCandidateResult> {
  const generated = await generateCandidates({
    workspaceId: input.workspaceId,
    objective: input.objective,
    tool: 'code.repair',
    baseInput: input.baseInput,
    count: input.count,
    draw: input.draw,
  });

  const results = new Map<string, { result: unknown; reason?: string }>();
  const run = await runParallelCandidates({
    candidates: generated.candidates,
    concurrency: input.concurrency ?? 3,
    isolation: input.isolation ?? ((spec) => String(spec.toolInput['repoPath'] ?? 'default')),
    run: async (spec) => {
      const outcome = await input.runCandidate(spec.toolInput);
      results.set(spec.id, { result: outcome.result, reason: outcome.reason });
      return { ok: outcome.ok === true, reason: outcome.reason };
    },
  });

  if (!run.winner) {
    return { ok: false, winner: null, outcomes: run.outcomes, dropped: generated.dropped, considered: run.considered };
  }
  const winning = results.get(run.winner.id);
  return {
    ok: true,
    winner: { input: run.winner.toolInput, result: winning?.result ?? null, rationale: run.winner.rationale },
    outcomes: run.outcomes,
    dropped: generated.dropped,
    considered: run.considered,
  };
}

/** The record a mission keeps: every candidate, in attempt order, with its reason. */
export function repairCandidateRecord(result: RepairCandidateResult): Record<string, unknown> {
  return {
    considered: result.considered,
    winner: result.winner ? { rationale: result.winner.rationale ?? null } : null,
    dropped: result.dropped,
    candidates: result.outcomes.map((outcome) => ({ id: outcome.id, ok: outcome.ok, reason: outcome.reason, rejectedBeforeRun: outcome.rejectedBeforeRun ?? null })),
  };
}

/**
 * The model-facing drawer: N different attempts at the same defect.
 *
 * The variation is deliberate rather than random: the first candidate is told to
 * make the smallest change that makes the failing test pass, the second to read
 * the failing test and derive the fix from it, later ones to consider where the
 * cause actually is. Three draws of the same question tend to return the same
 * answer, and the point of candidates is the differences.
 */
const VARIATIONS = [
  'Make the smallest change that makes the failing test pass.',
  'Read the failing test first, then derive the fix from what it asserts.',
  'Consider whether the defect is in the code the test exercises or in a helper it calls, and fix it where the cause is.',
  'Prefer a fix that keeps every other behaviour of the module unchanged.',
];

export function createModelDrawer(deps: { invoke?: (cfg: PlannerConfig, system: string, user: string) => Promise<{ text: string }> } = {}): CandidateDrawer {
  const invoke = deps.invoke ?? invokeProvider;
  return async ({ objective, tool, baseInput, index, count }): Promise<CandidateDraw> => {
    const cfg = resolvePlannerConfig();
    if ('error' in cfg) return { error: 'no_provider' };
    const variation = VARIATIONS[index % VARIATIONS.length]!;
    const system = 'You write one candidate repair. Output one JSON object with exactly two keys: "input" (the tool input for the repair tool) and "rationale" (one sentence). No prose, no markdown, no code fences. The patch is a unified diff with a/ and b/ path prefixes relative to the repository root. Never edit a test or the harness.';
    const user = [
      `Task: ${objective.slice(0, 800)}`,
      `Tool: ${tool}`,
      `Tool input so far: ${JSON.stringify(baseInput).slice(0, 2_000)}`,
      `This is candidate ${index + 1} of ${count}. ${variation}`,
    ].join('\n');
    try {
      const reply = await invoke(cfg as PlannerConfig, system, user);
      const text = reply.text.trim().replace(/^```(?:json)?/u, '').replace(/```$/u, '').trim();
      const parsed = JSON.parse(text) as { input?: unknown; rationale?: unknown };
      if (!parsed || typeof parsed !== 'object' || !parsed.input || typeof parsed.input !== 'object') {
        return { error: 'the model returned no input object' };
      }
      return {
        input: parsed.input as Record<string, unknown>,
        rationale: typeof parsed.rationale === 'string' ? parsed.rationale.slice(0, 300) : undefined,
        provider: cfg.provider, model: cfg.model,
      };
    } catch (error) {
      return { error: `provider_failed:${error instanceof Error ? error.message.slice(0, 160) : String(error)}` };
    }
  };
}
