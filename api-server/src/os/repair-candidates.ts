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
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { generateCandidates, type CandidateDrawer, type CandidateDraw } from './candidate-generation.js';
import { run } from './code-repair.js';
import { invokeProvider, resolvePlannerConfig, type PlannerConfig } from './planner.js';
import { runParallelCandidates, type CandidateOutcome, type CandidateSpec } from './parallel-candidates.js';
import { newId } from './db.js';
import { workspacePath } from './workspace.js';
import { MAX_SOURCE_CHARS } from './patch-author.js';
import { unifiedDiffFromFiles } from './unified-diff.js';
import { shouldWave, type WaveBundle, type WaveDispatchResult } from './wave-dispatch.js';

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
  /**
   * The failing test's own title, read from the health finding.
   *
   * A lane decides red-before and green-after by that name, and it is the one thing the
   * repair input does not carry. It is kept out of every tool input on purpose: the rule
   * that nothing from the repository's own text reaches a mission input still holds, and
   * this name is only used to compare two runs of the same file.
   */
  targetTest?: string;
  /** Run the candidates as a wave, one lane each. Absent means the in-process fan-out. */
  wave?: (bundle: WaveBundle) => Promise<WaveDispatchResult>;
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
  const landing = (candidates.record['landing'] ?? null) as { applied?: boolean; stderr?: string; disagreement?: string | null; detail?: string } | null;
  const reason = landing?.disagreement?.trim() || landing?.stderr?.trim() || 'no reason recorded';
  const measured = landing?.detail?.trim() ? ` [${landing.detail}]` : '';
  return `the winning candidate's diff did not land in the mission repository: ${reason}${measured}`;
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

/** The repository-relative paths a unified diff writes. */
export function diffTargets(diff: string): string[] {
  const paths = new Set<string>();
  for (const line of diff.split('\n')) {
    const match = /^\+\+\+ (?:b\/)?(.+?)(?:\t.*)?$/u.exec(line);
    const target = match?.[1];
    if (target && target !== '/dev/null') paths.add(target);
  }
  return [...paths];
}

function contentHash(repo: string, relative: string): string {
  try { return createHash('sha256').update(readFileSync(path.join(repo, relative))).digest('hex').slice(0, 12); } catch { return 'absent'; }
}

export interface LandingResult {
  applied: boolean;
  /** The child's own exit code, kept beside the measurement rather than standing in for it. */
  exitCode: number;
  targets: string[];
  changed: string[];
  /** path:before->after for every target, so a reader sees the tree, not the exit code. */
  detail: string;
  /** Set when the two records disagree: the command failed and the tree still changed. */
  disagreement: string | null;
  stderr: string;
}

/**
 * Applies the winner's proved diff to the mission's own repository, once.
 *
 * Landing is decided by measuring the tree, not by the child's exit code. On 16 December a
 * mission recorded `landed=no` while the defect it had just repaired was gone from its
 * repository four seconds later: the work happened and the record denied it. Whichever way
 * that happened, an exit code is not evidence about a tree, so every target path is hashed
 * before and after the apply and both numbers are recorded. A command that fails while
 * changing files is a disagreement, and it is named as one instead of reading as "nothing
 * landed".
 */
export async function landDiff(repo: string, diff: string): Promise<LandingResult> {
  const targets = diffTargets(diff);
  const before = new Map(targets.map((target) => [target, contentHash(repo, target)]));
  const landed = await run('git', ['apply', '-p1', '--ignore-whitespace', '--whitespace=nowarn'], { cwd: repo, timeout: 20_000, input: diff });
  const changed = targets.filter((target) => before.get(target) !== contentHash(repo, target));
  const detail = targets.map((target) => `${target}:${before.get(target)}->${contentHash(repo, target)}`).join(' ');
  const disagreement = landed.code !== 0 && changed.length > 0
    ? `git apply exited ${landed.code} but ${changed.length} file(s) changed in the mission repository (${changed.join(', ')})`
    : null;
  const applied = changed.length > 0 || (landed.code === 0 && targets.length > 0);
  return {
    applied,
    exitCode: landed.code,
    targets,
    changed,
    detail,
    disagreement,
    stderr: landed.code === 0 ? '' : landed.stderr.slice(0, 400),
  };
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

  // Which tree the candidates read the file out of: the mission's own repository, which is
  // what each candidate's copy is made from a few lines later. Nothing is read from the
  // copy before it exists, and nothing is read from anywhere else.
  const authorMode = repairAuthorMode();
  const sourcePath = typeof request.baseInput['sourcePath'] === 'string' ? request.baseInput['sourcePath'].trim() : '';
  // The refusal is about the drawer that authors a candidate from a description: that is
  // the model drawer, and it is the one that would otherwise write a diff blind. A caller
  // that brings its own drawer brings its own source of candidates.
  if (!request.draw && authorMode === 'file' && !sourcePath) {
    // Refused before a call is spent, and the reason says why. The plan's own repair still
    // runs below as it always did; what does not happen is a candidate authored blind.
    return skipped('the plan named no sourcePath, so no candidate was drawn: a repair is not authored from a description alone');
  }
  const missionRepo = String(request.baseInput['repoPath'] ?? '');
  const missionRoot = path.isAbsolute(missionRepo) ? missionRepo : path.join(workspacePath(request.workspaceId), missionRepo);

  const results = new Map<string, ToolRunResult>();
  const inputs = new Map<string, Record<string, unknown>>();
  const stages = new Map<string, string | null>();
  const generated = await generateCandidates({
    workspaceId: request.workspaceId,
    objective: request.objective,
    tool: 'code.repair',
    baseInput: request.baseInput,
    count,
    draw: request.draw ?? createModelDrawer({ root: missionRoot, mode: authorMode }),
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

  /* A wave, when the caller asked for one and there is something for a lane to compare.
     The drawn candidates go to their own runners, one each, and the winner the wave chose is
     the only one this mission then runs - so the work that lands is the work that proved
     itself in a lane, and the mission still gets its own review and verification on top.
     Any failure here falls through to the in-process fan-out below, which is what every
     mission did before this existed. */
  const waveRefusal = request.wave && request.targetTest
    ? shouldWave(process.env, { candidates: lineup.length, approvalRequired: request.approvalRequired })
    : 'no wave runner or no target test';
  if (request.wave && request.targetTest && !waveRefusal) {
    const withPatches = lineup
      .map((spec) => ({ id: spec.id, patch: typeof spec.toolInput['patch'] === 'string' ? String(spec.toolInput['patch']) : '' }))
      .filter((spec) => spec.patch);
    if (withPatches.length >= 2) {
      const dispatched = await request.wave({
        commit: process.env['WORA_BLOCK_COMMIT'] ?? 'HEAD',
        testPath: String(request.baseInput['testPath'] ?? ''),
        target: request.targetTest,
        candidates: withPatches,
      });
      const winner = dispatched.choice.winnerId;
      const winnerSpec = winner ? lineup.find((spec) => spec.id === winner) : null;
      if (!dispatched.failure && winnerSpec) {
        const winnerInput = { ...winnerSpec.toolInput };
        const result = await request.runTool(winnerInput);
        const verdict = ownVerdict(result);
        return {
          used: true, result, input: { ...winnerInput, landedInto: missionRepo }, verified: verdict.ok,
          record: {
            considered: lineup.length, wave: true, runId: dispatched.runId, branch: dispatched.branch,
            choice: dispatched.choice,
            verdicts: dispatched.verdicts.map((entry: { id: string; ok: boolean; reason?: string }) => ({ id: entry.id, ok: entry.ok, reason: entry.reason })),
          },
        };
      }
    }
  }

  // One copy of the repository per candidate. Pointed at one shared repository,
  // two candidates race over the same tree and the fan-out has to serialise; with
  // a copy each, nothing is shared, the attempts run at once, and a losing
  // candidate cannot overwrite the winner's work or replace its result.
  const runId = newId('cand');
  const workspace = workspacePath(request.workspaceId);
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

    let landing: LandingResult = { applied: false, exitCode: -1, targets: [], changed: [], detail: '', disagreement: null, stderr: 'no candidate verified, so nothing was landed' };
    if (run.winner) {
      const output = (results.get(run.winner.id)?.output ?? null) as { diff?: unknown } | null;
      const diff = typeof output?.diff === 'string' ? output.diff : '';
      landing = diff.trim()
        ? await landDiff(missionRoot, diff)
        : { applied: false, exitCode: -1, targets: [], changed: [], detail: '', disagreement: null, stderr: 'the winning candidate produced no diff to land' };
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
      // How the candidates were authored, and which file each one had in front of it. A
      // later reader can then tell a model that could not fix the code from a model that
      // never saw it; before this field the record could not say which.
      author: { mode: authorMode, sourcePath: sourcePath || null },
      candidates: run.outcomes.map((outcome) => ({
        id: outcome.id,
        ok: outcome.ok,
        reason: outcome.reason,
        sourcePath: (() => {
          const input = inputs.get(outcome.id) ?? lineup.find((spec) => spec.id === outcome.id)?.toolInput ?? null;
          const value = input ? input['sourcePath'] : undefined;
          return typeof value === 'string' ? value : null;
        })(),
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
 * How a repair candidate is authored. `file` returns the whole corrected module and the
 * pipeline builds the diff from it; `diff` is the older blind request, kept as the control
 * so the same defect can be run both ways and the difference shown rather than asserted.
 */
export function repairAuthorMode(env: NodeJS.ProcessEnv = process.env): 'file' | 'diff' {
  return (env['WORA_REPAIR_AUTHOR_MODE'] ?? 'file').trim().toLowerCase() === 'diff' ? 'diff' : 'file';
}

const SYSTEM_FILE = [
  'You repair software defects by returning the corrected file and nothing else.',
  'Rules:',
  '- Output only the complete corrected file: start at its first line, end at its last. No prose, no markdown fences, no explanation.',
  '- Every line of the file must be present, including the lines you did not change, in their original order.',
  '- Change only what the defect requires. Keep the existing indentation, quoting and line endings.',
  '- Never invent new files and never touch .git, node_modules, .env files, credentials, keys or certificates.',
].join('\n');

/**
 * The model-facing drawer: N different attempts at the same defect.
 *
 * The variation is deliberate rather than random: the first candidate is told to
 * make the smallest change that makes the failing test pass, the second to read
 * the failing test and derive the fix from it, later ones to consider where the
 * cause actually is. Three draws of the same question tend to return the same
 * answer, and the point of candidates is the differences.
 *
 * In file mode the candidate is shown the file it is repairing, read from the tree its
 * own copy is made from, and returns the corrected file; the diff is built here. Without
 * that, a candidate is written from a defect description and a test name - which is what
 * this path did for its whole life, and it never saw the code.
 */
const VARIATIONS = [
  'Make the smallest change that makes the failing test pass.',
  'Read the failing test first, then derive the fix from what it asserts.',
  'Consider whether the defect is in the code the test exercises or in a helper it calls, and fix it where the cause is.',
  'Prefer a fix that keeps every other behaviour of the module unchanged.',
];

export function createModelDrawer(deps: {
  invoke?: (cfg: PlannerConfig, system: string, user: string, options?: { responseMode?: 'json' | 'text'; maxTokens?: number }) => Promise<{ text: string }>;
  /** The repository tree a candidate's copy is made from. Required by file mode. */
  root?: string;
  mode?: 'file' | 'diff';
} = {}): CandidateDrawer {
  const invoke = deps.invoke ?? invokeProvider;
  const mode = deps.mode ?? repairAuthorMode();
  return async ({ objective, tool, baseInput, index, count }): Promise<CandidateDraw> => {
    const cfg = resolvePlannerConfig();
    if ('error' in cfg) return { error: 'no_provider' };
    const variation = VARIATIONS[index % VARIATIONS.length]!;
    if (mode === 'file') {
      // A refusal, never a guess: a candidate is not drawn without the file in front of it,
      // and it does not fall back to the blind request, because that would restore the
      // exact defect this mode exists to remove and leave no trace in the record.
      const sourcePath = typeof baseInput['sourcePath'] === 'string' ? baseInput['sourcePath'] : '';
      if (!sourcePath) return { error: 'no_source_path: the plan named no sourcePath, so the candidate was not drawn' };
      const root = deps.root ?? '';
      if (!root) return { error: 'no_repository_root: the candidate drawer was given no tree to read from' };
      const resolvedRoot = path.resolve(root);
      const abs = path.resolve(resolvedRoot, sourcePath);
      if (abs !== resolvedRoot && !abs.startsWith(`${resolvedRoot}${path.sep}`)) {
        return { error: `source_path_escapes_repository:${sourcePath}` };
      }
      if (!existsSync(abs)) return { error: `source_path_missing:${sourcePath}` };
      const preimage = readFileSync(abs, 'utf8');
      if (!preimage.trim()) return { error: `source_path_empty:${sourcePath}` };
      if (preimage.length > MAX_SOURCE_CHARS) {
        return { error: `source_path_too_large:${sourcePath}:${preimage.length}:${MAX_SOURCE_CHARS}` };
      }
      const user = [
        `Repository file: ${sourcePath}`,
        'The file as it is now:',
        '```',
        preimage,
        '```',
        `Defect: ${objective.slice(0, 800)}`,
        `Failing test: ${String(baseInput['testPath'] ?? '(none given)')}`,
        `This is candidate ${index + 1} of ${count}. ${variation}`,
        `Return ${sourcePath} corrected in full.`,
      ].join('\n');
      try {
        const reply = await invoke(cfg as PlannerConfig, SYSTEM_FILE, user, { responseMode: 'text', maxTokens: 8_000 });
        // Exactly as returned: no trim, no fence stripping, no completion. The diff below
        // describes what the model actually wrote, so a tidy-up cannot hide a failure.
        const candidate = reply.text;
        if (!candidate.trim()) return { error: 'empty_file: the model returned an empty file' };
        if (candidate === preimage) return { error: `no_change: the returned file is identical to ${sourcePath}` };
        if (candidate.length < preimage.length && preimage.startsWith(candidate)) {
          return { error: `truncated_file:${sourcePath}: the returned file ends before the preimage does, ${candidate.split('\n').length} of ${preimage.split('\n').length} lines, and it is a strict prefix of it` };
        }
        const built = unifiedDiffFromFiles(sourcePath, preimage, candidate);
        if (!built.diff.trim()) return { error: `no_change: the returned file is identical to ${sourcePath}` };
        return {
          input: { ...carryBaseFields(baseInput, {}), patch: built.diff, sourcePath },
          rationale: `returned ${sourcePath} corrected (${built.added} added, ${built.removed} removed)`,
          provider: cfg.provider, model: cfg.model,
        };
      } catch (error) {
        return { error: `provider_failed:${error instanceof Error ? error.message.slice(0, 160) : String(error)}` };
      }
    }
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
