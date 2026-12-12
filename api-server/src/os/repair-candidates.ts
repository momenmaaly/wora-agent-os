/**
 * Running one repair as several candidate repairs.
 *
 * This is the composition the mission path uses: draw candidates, gate them,
 * run them at once, each in its own copy of the repository, and hand back the
 * winner's result plus the record of everyone who lost. A mission that runs this way has
 * one repair outcome, and that outcome is the winner's own verification — never
 * an average, and never a candidate promoted because the others failed.
 *
 * Two things make this safe to put in front of a real mission:
 *   - `code.repair` verifies in a temporary copy but lands the proved diff in the
 *     repository it is pointed at. So each candidate is pointed at its own copy of
 *     the mission's repository: the copy is the isolation, candidates for one
 *     defect run at once, and only the winner's diff is applied to the mission's
 *     own tree afterwards, once.
 *   - An approval is bound to one payload digest. When a task needs approval,
 *     candidates are not drawn at all: a second patch could not run under an
 *     approval given for the first one, and running it anyway would be the exact
 *     self-deception this work exists to remove.
 */
import { cpSync, existsSync, mkdirSync, rmSync, statSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { generateCandidates, type CandidateDrawer, type CandidateDraw } from './candidate-generation.js';
import { run } from './code-repair.js';
import { invokeProvider, resolvePlannerConfig, type PlannerConfig } from './planner.js';
import { runParallelCandidates, type CandidateOutcome, type CandidateSpec } from './parallel-candidates.js';
import { newId } from './db.js';
import { workspacePath } from './workspace.js';

/** The shape `runTool` returns, kept structural so this module needs no tool registry. */
export interface ToolRunResult {
  ok: boolean;
  tool: string;
  output?: unknown;
  error?: string;
  durationMs: number;
}

export interface RepairCandidateInput {
  workspaceId: string;
  objective: string;
  baseInput: Record<string, unknown>;
  count: number;
  draw: CandidateDrawer;
  /** Runs one candidate input through the real tool and reports its own verdict. */
  runCandidate: (toolInput: Record<string, unknown>) => Promise<{ ok: boolean; reason?: string; result: unknown }>;
  /** The resource a candidate writes to. Two candidates with one key are serialised. */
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
    // `code.repair` verifies in its own copy but lands the proved diff in the
    // repository the mission runs against, so the repository is the resource two
    // candidates would race over. Keying on it serialises them.
    isolation: input.isolation ?? ((spec) => String(spec.toolInput['repoPath'] ?? 'default')),
    stopAfterWinner: true,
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

export interface MissionCandidateRequest {
  workspaceId: string;
  objective: string;
  tool: string;
  baseInput: Record<string, unknown>;
  /** True when the task needs an approval: candidates are then not drawn at all. */
  approvalRequired: boolean;
  /** Default from `WORA_REPAIR_CANDIDATES`, else 3. 1 disables the fan-out. */
  count?: number;
  draw?: CandidateDrawer;
  runTool: (input: Record<string, unknown>) => Promise<ToolRunResult>;
  concurrency?: number;
}

export interface MissionCandidateOutcome {
  /** True only when this call actually drew candidates and ran them. */
  used: boolean;
  /**
   * The result the mission should treat as its own: the winner's when one
   * verified, otherwise the candidate that got furthest before it stopped. Null
   * only when no candidate ran, and the caller runs the plan itself.
   */
  result: ToolRunResult | null;
  /** The input that produced `result`. */
  input: Record<string, unknown> | null;
  /** True only when `result` is a candidate that passed its own verification. */
  verified: boolean;
  /** What the mission records about the candidates, or null when none were drawn. */
  record: Record<string, unknown> | null;
}

/**
 * Why a mission whose winning candidate never reached its own tree must not be
 * reported as verified. A candidate proves itself in its own copy, so the copy's
 * checks passing says nothing about the tree the mission reports on: when the
 * landing failed, the proof is true of the copy and false of the mission.
 */
export function landingGap(candidates: { used: boolean; verified: boolean; record: Record<string, unknown> | null }): string | null {
  if (!candidates.used || !candidates.record) return null;
  if (candidates.record['winner'] == null) return null;
  if (candidates.verified) return null;
  const landing = (candidates.record['landing'] ?? null) as { applied?: boolean; stderr?: string } | null;
  const reason = landing?.stderr?.trim() || 'no reason recorded';
  return `the winning candidate's diff did not land in the mission repository: ${reason}`;
}

/** How far a `code.repair` run got, used only to choose which failure to keep. */
const STAGE_RANK: Record<string, number> = { validation: 1, reproduce: 2, apply: 3, test: 4, regression: 5, verify: 6, complete: 7 };

/**
 * How many candidates may be in flight at once. Separate from the candidate count:
 * five candidates at three at a time is a valid run, and the ladder measures each
 * level rather than assuming more candidates means more concurrency.
 */
export function candidateConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env['WORA_REPAIR_CONCURRENCY'] ?? '3');
  if (!Number.isFinite(raw)) return 3;
  return Math.min(Math.max(Math.floor(raw), 1), 5);
}

export function candidateCount(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env['WORA_REPAIR_CANDIDATES'] ?? '3');
  if (!Number.isFinite(raw)) return 3;
  return Math.min(Math.max(Math.floor(raw), 1), 5);
}

/**
 * One candidate's copy of the repository. `node_modules` is linked rather than
 * copied, the way `code.repair` links it, so a repository whose tests need its
 * dependencies can still be verified in the copy.
 */
function copyRepository(source: string, target: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(source, target, {
    recursive: true,
    filter: (entry) => !/(?:^|\/)(?:\.git|node_modules|\.repairs|\.candidates)(?:\/|$)/u.test(entry.slice(source.length)),
  });
  const dependencies = path.join(source, 'node_modules');
  if (existsSync(dependencies) && statSync(dependencies).isDirectory()) {
    symlinkSync(dependencies, path.join(target, 'node_modules'), 'dir');
  }
}

/** Applies the winner's proved diff to the mission's own repository, once. */
async function landDiff(repo: string, diff: string): Promise<{ applied: boolean; stderr: string }> {
  const landed = await run('git', ['apply', '-p1', '--ignore-whitespace', '--whitespace=nowarn'], { cwd: repo, timeout: 20_000, input: diff });
  return landed.code === 0 ? { applied: true, stderr: '' } : { applied: false, stderr: landed.stderr.slice(0, 400) };
}

/** `code.repair` reports its own verification in the output; that verdict is the candidate's. */
function ownVerdict(result: ToolRunResult): { ok: boolean; reason: string; stage: string | null } {
  const output = (result.output ?? null) as { ok?: unknown; stage?: unknown; error?: unknown } | null;
  const stage = typeof output?.stage === 'string' ? output.stage : null;
  if (result.ok === true && output?.ok === true) return { ok: true, reason: 'its own checks passed', stage };
  const error = result.error ?? (typeof output?.error === 'string' ? output.error : '');
  return { ok: false, reason: error || `stopped at stage ${stage ?? 'unknown'}`, stage };
}

/**
 * The mission-path entry point. Returns `used: false` whenever the fan-out does
 * not apply, so the caller keeps its existing single-run behaviour and no mission
 * changes shape because a provider was missing.
 */
export async function runMissionCandidates(request: MissionCandidateRequest): Promise<MissionCandidateOutcome> {
  const count = request.count ?? candidateCount();
  const skipped = (reason: string, extra: Record<string, unknown> = {}): MissionCandidateOutcome =>
    ({ used: false, result: null, input: null, verified: false, record: { considered: 0, skipped: reason, ...extra } });
  if (request.tool !== 'code.repair') return { used: false, result: null, input: null, verified: false, record: null };
  if (request.approvalRequired) return skipped('the task needs an approval, which is bound to one patch');
  if (count < 2) return skipped('candidate fan-out is disabled');

  const results = new Map<string, ToolRunResult>();
  const inputs = new Map<string, Record<string, unknown>>();
  const stages = new Map<string, string | null>();
  const generated = await generateCandidates({
    workspaceId: request.workspaceId,
    objective: request.objective,
    tool: 'code.repair',
    baseInput: request.baseInput,
    count,
    draw: request.draw ?? createModelDrawer(),
  });

  // The repair the plan itself wrote competes as the first candidate. Before this it
  // was never run when the fan-out ran, so a plan whose own repair would have passed
  // could fail because the drawn candidates did, and a drawn candidate that also passed
  // replaced it without the record saying so. Now it runs beside them, in its own copy,
  // and the record says which one won and why.
  const planned: CandidateSpec = { id: 'planned', toolInput: request.baseInput, rationale: 'the repair the plan itself wrote' };
  const lineup: CandidateSpec[] = [planned, ...generated.candidates];
  if (generated.candidates.length < 1) {
    return skipped('no drawn candidate survived the gates, so the planned repair ran instead', { considered: generated.candidates.length, dropped: generated.dropped });
  }

  // One copy of the repository per candidate. Pointed at one shared repository,
  // two candidates race over the same tree and the fan-out has to serialise; with
  // a copy each, nothing is shared, the attempts run at once, and a losing
  // candidate cannot overwrite the winner's work or replace its result.
  const runId = newId('cand');
  const workspace = workspacePath(request.workspaceId);
  const missionRepo = String(request.baseInput['repoPath'] ?? '');
  const missionRoot = path.isAbsolute(missionRepo) ? missionRepo : path.join(workspace, missionRepo);
  const copyRoot = path.join(workspace, '.candidates', runId);
  const copies = new Map<string, string>();
  try {
    for (const spec of lineup) {
      const target = path.join(copyRoot, spec.id);
      copyRepository(missionRoot, target);
      copies.set(spec.id, path.relative(workspace, target));
    }
  } catch (error) {
    rmSync(copyRoot, { recursive: true, force: true });
    return skipped(`a candidate copy could not be made: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`, { considered: lineup.length });
  }

  try {
    const run = await runParallelCandidates({
      candidates: lineup,
      concurrency: Math.min(Math.max(request.concurrency ?? candidateConcurrency(), 1), 5),
      // The copy each candidate writes to is the isolation, so two candidates for
      // one defect run at the same time instead of queueing behind one path.
      isolation: (spec) => copies.get(spec.id) ?? 'default',
      stopAfterWinner: true,
      run: async (spec) => {
        const candidateInput = { ...spec.toolInput, repoPath: copies.get(spec.id) ?? spec.toolInput['repoPath'] };
        const result = await request.runTool(candidateInput);
        results.set(spec.id, result);
        inputs.set(spec.id, { ...candidateInput, landedInto: missionRepo });
        const verdict = ownVerdict(result);
        stages.set(spec.id, verdict.stage);
        return { ok: verdict.ok, reason: verdict.reason };
      },
    });

    let landing: { applied: boolean; stderr: string } = { applied: false, stderr: 'no candidate verified, so nothing was landed' };
    if (run.winner) {
      const output = (results.get(run.winner.id)?.output ?? null) as { diff?: unknown } | null;
      const diff = typeof output?.diff === 'string' ? output.diff : '';
      landing = diff.trim()
        ? await landDiff(missionRoot, diff)
        : { applied: false, stderr: 'the winning candidate produced no diff to land' };
    }

    const record: Record<string, unknown> = {
      considered: run.considered,
      maxConcurrency: run.maxConcurrency,
      isolation: { kind: 'per-candidate-copy', copies: copies.size, landedInto: missionRepo },
      winner: run.winner ? { id: run.winner.id, rationale: run.winner.rationale ?? null } : null,
      // Which one won and why, in words, so a reader never has to infer it: the first to
      // verify in its own copy wins, and the plan's own repair was one of the contenders.
      winnerWhy: run.winner
        ? `${run.winner.id} was the first to verify in its own copy of the repository${run.winner.id === 'planned' ? ' (the plan\'s own repair)' : `; the plan's own repair ${describePlanned(run.outcomes.find((o) => o.id === 'planned'))}`}`
        : 'no candidate verified, the plan\'s own repair included',
      dropped: generated.dropped,
      candidates: run.outcomes.map((outcome) => ({
        id: outcome.id,
        ok: outcome.ok,
        reason: outcome.reason,
        stage: stages.get(outcome.id) ?? null,
        rejectedBeforeRun: outcome.rejectedBeforeRun ?? null,
        startedAt: outcome.startedAt ?? null,
        finishedAt: outcome.finishedAt ?? null,
      })),
      landing,
    };

    if (run.winner) {
      // A candidate proves itself in its own copy. It is the mission's result only
      // once its diff is in the mission's own tree: a winner that cannot be landed
      // is a conflict, and the mission must not report a fixed tree it does not have.
      return {
        used: true,
        result: results.get(run.winner.id) ?? null,
        input: inputs.get(run.winner.id) ?? run.winner.toolInput,
        verified: landing.applied,
        record,
      };
    }
    // No candidate verified. The mission keeps the one that got furthest, because
    // that run is the most evidence about where the defect actually stops; it is
    // still a failure and the mission's own review is run on it as one.
    let best: { id: string; rank: number } | null = null;
    for (const outcome of run.outcomes) {
      const rank = STAGE_RANK[stages.get(outcome.id) ?? ''] ?? 0;
      if (!best || rank > best.rank) best = { id: outcome.id, rank };
    }
    return {
      used: true,
      result: best ? results.get(best.id) ?? null : null,
      input: best ? inputs.get(best.id) ?? null : null,
      verified: false,
      record,
    };
  } finally {
    // The copies are scratch: every candidate's reason and the winner's diff are
    // in the record, so discarding the trees loses nothing that was reported.
    rmSync(copyRoot, { recursive: true, force: true });
  }
}

/**
 * The fields a candidate does not get to choose. They say which defect this is, which
 * repository it is in and which test judges it, so a candidate that changed them would
 * be a different repair, or one that rewrote its own evidence.
 */
const BASE_OWNED_FIELDS = ['defect', 'testPath', 'repoPath'] as const;

/**
 * What the model returns is only its attempt: in production it returned the patch and
 * left out `defect` (and once `testPath`), so the gate refused all three draws with
 * missing_required and the fan-out never ran. The base plan already carries those
 * fields, so the candidate is built from the base input, the model's own fields go on
 * top, and the fields the model does not own are taken back from the base. This fills
 * what the model omitted; it does not loosen the gate, which still refuses unknown
 * fields, an identical input, a dropped supported field and a protected write.
 */
export function carryBaseFields(baseInput: Record<string, unknown>, drawn: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...baseInput, ...drawn };
  for (const key of BASE_OWNED_FIELDS) if (key in baseInput) merged[key] = baseInput[key];
  return merged;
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
        input: carryBaseFields(baseInput, parsed.input as Record<string, unknown>),
        rationale: typeof parsed.rationale === 'string' ? parsed.rationale.slice(0, 300) : undefined,
        provider: cfg.provider, model: cfg.model,
      };
    } catch (error) {
      return { error: `provider_failed:${error instanceof Error ? error.message.slice(0, 160) : String(error)}` };
    }
  };
}

function describePlanned(outcome: { ok: boolean; reason: string; rejectedBeforeRun?: string | null } | undefined): string {
  if (!outcome) return 'was not in the lineup';
  if (outcome.rejectedBeforeRun) return `did not run (${outcome.rejectedBeforeRun})`;
  return outcome.ok ? 'also verified' : `failed (${outcome.reason.slice(0, 120)})`;
}
