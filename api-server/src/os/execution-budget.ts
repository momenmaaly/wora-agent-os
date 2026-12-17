/**
 * WORA Personal — execution budget and stop conditions.
 *
 * Budgets are operational guardrails, not billing. They prevent an autonomous
 * loop from creating unbounded missions, task runs, tokens or estimated spend.
 * Owner-created missions remain available; the budget stops new autonomous work.
 */
import { getOsDb, nowIso, parseJson, audit } from './db.js';

export const EXECUTION_BUDGET_KEY = 'execution_budget';
export const EXECUTION_BUDGET_SCHEMA_VERSION = '1.0';

export interface ExecutionBudget {
  enabled: boolean;
  maxMissionsPerDay: number;
  maxTaskRunsPerMission: number;
  maxAiTokensPerDay: number;
  maxResearchRuntimeMinutesPerDay: number;
  maxCostUsdPerDay: number;
  maxCostUsdPerMonth: number;
  /** Backstop across every chain: consecutive failed autonomous missions. */
  maxConsecutiveFailures: number;
  /** A single line of follow-ups stops at this number, before the backstop speaks. */
  maxChainFailures: number;
}

export interface ExecutionBudgetSnapshot {
  schemaVersion: typeof EXECUTION_BUDGET_SCHEMA_VERSION;
  workspaceId: string;
  allowed: boolean;
  stopReason: string | null;
  limits: ExecutionBudget;
  usage: {
    missionsToday: number;
    /** What the single daily counter is made of, by the tool each mission's tasks ran. */
    missionsTodayByTool: Record<string, number>;
    taskRunsToday: number;
    aiTokensToday: number;
    researchRuntimeMinutesToday: number;
    researchRuntimeActiveMinutesToday: number;
    researchRuntimeCompletedMinutesToday: number;
    costUsdToday: number;
    costUsdThisMonth: number;
    consecutiveFailures: number;
    /** Failures from an older commit: consecutive with the live ones, but not evidence about this code. */
    consecutiveFailuresStale: number;
    /** The commit the running code says it is, as the breaker reads it. */
    headCommit: string;
    /** Where the live streak ended: the first failure recorded on a different commit. */
    commitBoundary: { missionId: string; commit: string } | null;
  };
  generatedAt: string;
  limitations: string[];
}

/* The throughput guard. On 16 December it idled the loop for sixteen hours at 24/24 while the
   money guards (tokens, cost, research minutes) sat untouched, and the owner raised it to 48 with
   that reasoning: a free-tier planner spends no money until a money guard says it does, so a
   throughput number that stops the work is a guard protecting nothing. The money guards are
   unchanged and they are the ones that would actually stop a spend. */
const DEFAULT_BUDGET: ExecutionBudget = {
  enabled: true,
  maxMissionsPerDay: 48,
  maxTaskRunsPerMission: 40,
  maxAiTokensPerDay: 2_000_000,
  maxResearchRuntimeMinutesPerDay: 180,
  maxCostUsdPerDay: 5,
  maxCostUsdPerMonth: 30,
  maxConsecutiveFailures: 10,
  maxChainFailures: 5,
};

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
}

/**
 * The operator's own throughput limit, when the runner sets one.
 *
 * A stored budget wins over the default, which is right for a workspace someone configured. A
 * runner that restores a checkpointed store cannot change a stored value from a commit, so it
 * states the limit it is running under in its own environment and that wins: the operator is
 * the one starting this block, and the number is printed with every BUDGET line either way.
 */
function envMissionsPerDay(): number | null {
  const raw = Number(process.env['WORA_BUDGET_MAX_MISSIONS_PER_DAY'] ?? '');
  if (!Number.isFinite(raw) || raw < 1) return null;
  return Math.floor(Math.min(raw, 1_000));
}

export function getExecutionBudget(workspaceId: string): ExecutionBudget {
  const row = getOsDb().prepare('SELECT value FROM os_settings WHERE workspace_id = ? AND key = ?').get(workspaceId, EXECUTION_BUDGET_KEY) as { value?: string } | undefined;
  const parsed = parseJson<Partial<ExecutionBudget>>(row?.value, {});
  const envMissions = envMissionsPerDay();
  return {
    enabled: parsed.enabled !== false,
    maxMissionsPerDay: envMissions ?? Math.floor(boundedNumber(parsed.maxMissionsPerDay, DEFAULT_BUDGET.maxMissionsPerDay, 1, 1_000)),
    maxTaskRunsPerMission: Math.floor(boundedNumber(parsed.maxTaskRunsPerMission, DEFAULT_BUDGET.maxTaskRunsPerMission, 1, 10_000)),
    maxAiTokensPerDay: Math.floor(boundedNumber(parsed.maxAiTokensPerDay, DEFAULT_BUDGET.maxAiTokensPerDay, 1_000, 1_000_000_000)),
    maxResearchRuntimeMinutesPerDay: Math.floor(boundedNumber(parsed.maxResearchRuntimeMinutesPerDay, DEFAULT_BUDGET.maxResearchRuntimeMinutesPerDay, 1, 1_440)),
    maxCostUsdPerDay: boundedNumber(parsed.maxCostUsdPerDay, DEFAULT_BUDGET.maxCostUsdPerDay, 0, 1_000_000),
    maxCostUsdPerMonth: boundedNumber(parsed.maxCostUsdPerMonth, DEFAULT_BUDGET.maxCostUsdPerMonth, 0, 1_000_000),
    maxConsecutiveFailures: Math.floor(boundedNumber(parsed.maxConsecutiveFailures, DEFAULT_BUDGET.maxConsecutiveFailures, 1, 1_000)),
    maxChainFailures: Math.floor(boundedNumber(parsed.maxChainFailures, DEFAULT_BUDGET.maxChainFailures, 1, 1_000)),
  };
}

export function setExecutionBudget(workspaceId: string, budget: Partial<ExecutionBudget>, actor: string): ExecutionBudget {
  const next = { ...getExecutionBudget(workspaceId), ...budget };
  if (!Number.isFinite(next.maxMissionsPerDay) || next.maxMissionsPerDay < 1) throw new Error('maxMissionsPerDay must be at least 1');
  if (!Number.isFinite(next.maxTaskRunsPerMission) || next.maxTaskRunsPerMission < 1) throw new Error('maxTaskRunsPerMission must be at least 1');
  if (!Number.isFinite(next.maxAiTokensPerDay) || next.maxAiTokensPerDay < 1_000) throw new Error('maxAiTokensPerDay must be at least 1000');
  if (!Number.isFinite(next.maxResearchRuntimeMinutesPerDay) || next.maxResearchRuntimeMinutesPerDay < 1) throw new Error('maxResearchRuntimeMinutesPerDay must be at least 1');
  if (!Number.isFinite(next.maxCostUsdPerDay) || next.maxCostUsdPerDay < 0) throw new Error('maxCostUsdPerDay must be non-negative');
  if (!Number.isFinite(next.maxCostUsdPerMonth) || next.maxCostUsdPerMonth < 0) throw new Error('maxCostUsdPerMonth must be non-negative');
  if (!Number.isFinite(next.maxConsecutiveFailures) || next.maxConsecutiveFailures < 1) throw new Error('maxConsecutiveFailures must be at least 1');
  const normalized = getExecutionBudgetFrom(next);
  const db = getOsDb();
  db.prepare('INSERT INTO os_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(workspaceId, EXECUTION_BUDGET_KEY, JSON.stringify(normalized), nowIso());
  audit(db, { workspaceId, actor, action: 'settings.execution_budget', subject: EXECUTION_BUDGET_KEY, detail: normalized });
  return normalized;
}

function getExecutionBudgetFrom(value: Partial<ExecutionBudget>): ExecutionBudget {
  return {
    enabled: value.enabled !== false,
    maxMissionsPerDay: Math.floor(boundedNumber(value.maxMissionsPerDay, DEFAULT_BUDGET.maxMissionsPerDay, 1, 1_000)),
    maxTaskRunsPerMission: Math.floor(boundedNumber(value.maxTaskRunsPerMission, DEFAULT_BUDGET.maxTaskRunsPerMission, 1, 10_000)),
    maxAiTokensPerDay: Math.floor(boundedNumber(value.maxAiTokensPerDay, DEFAULT_BUDGET.maxAiTokensPerDay, 1_000, 1_000_000_000)),
    maxResearchRuntimeMinutesPerDay: Math.floor(boundedNumber(value.maxResearchRuntimeMinutesPerDay, DEFAULT_BUDGET.maxResearchRuntimeMinutesPerDay, 1, 1_440)),
    maxCostUsdPerDay: boundedNumber(value.maxCostUsdPerDay, DEFAULT_BUDGET.maxCostUsdPerDay, 0, 1_000_000),
    maxCostUsdPerMonth: boundedNumber(value.maxCostUsdPerMonth, DEFAULT_BUDGET.maxCostUsdPerMonth, 0, 1_000_000),
    maxConsecutiveFailures: Math.floor(boundedNumber(value.maxConsecutiveFailures, DEFAULT_BUDGET.maxConsecutiveFailures, 1, 1_000)),
    maxChainFailures: Math.floor(boundedNumber(value.maxChainFailures, DEFAULT_BUDGET.maxChainFailures, 1, 1_000)),
  };
}

function dayStartMs(nowMs: number): number {
  const date = new Date(nowMs);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

function monthStartMs(nowMs: number): number {
  const date = new Date(nowMs);
  date.setUTCDate(1);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

function overlapMs(startMs: number, endMs: number, sinceMs: number, nowMs: number): number {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0;
  const from = Math.max(startMs, sinceMs);
  const to = Math.min(endMs, nowMs);
  return Math.max(0, to - from);
}

function completedResearchRuntimeMs(workspaceId: string, sinceMs: number, nowMs: number): number {
  const row = getOsDb().prepare(`SELECT COALESCE(SUM(
    MAX(0, MIN(CAST(strftime('%s', created_at) AS INTEGER) * 1000 + duration_ms, ?) -
           MAX(CAST(strftime('%s', created_at) AS INTEGER) * 1000, ?))
  ), 0) AS n FROM os_research_runs WHERE workspace_id = ?`).get(nowMs, sinceMs, workspaceId) as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

/**
 * Active runtime is capped at the lease expiry. A killed worker can therefore
 * be charged for the time it was actually alive, but an abandoned lease cannot
 * count forever or evade the daily limit.
 */
function activeResearchRuntimeMs(workspaceId: string, sinceMs: number, nowMs: number): number {
  const db = getOsDb();
  const cycle = db.prepare(`SELECT c.started_at, l.expires_at
    FROM os_research_cycles c
    JOIN os_research_workspace_leases l ON l.workspace_id = c.workspace_id AND l.cycle_id = c.id
    WHERE c.workspace_id = ? AND c.status = 'started'
    ORDER BY c.started_at ASC LIMIT 1`).get(workspaceId) as { started_at?: string; expires_at?: number } | undefined;
  const run = db.prepare(`SELECT created_at, expires_at FROM os_research_run_leases
    WHERE workspace_id = ? AND status = 'running' ORDER BY created_at ASC LIMIT 1`).get(workspaceId) as { created_at?: string; expires_at?: number } | undefined;
  const cycleMs = cycle?.started_at
    ? overlapMs(Date.parse(cycle.started_at), Number(cycle.expires_at), sinceMs, nowMs)
    : 0;
  const runMs = run?.created_at
    ? overlapMs(Date.parse(run.created_at), Number(run.expires_at), sinceMs, nowMs)
    : 0;
  return Math.max(cycleMs, runMs);
}

function budgetStopReason(limits: ExecutionBudget, usage: ExecutionBudgetSnapshot['usage']): string | null {
  if (!limits.enabled) return 'execution budget is disabled by the owner';
  if (usage.missionsToday >= limits.maxMissionsPerDay) return `daily mission limit reached (${usage.missionsToday}/${limits.maxMissionsPerDay})`;
  if (usage.taskRunsToday >= limits.maxMissionsPerDay * limits.maxTaskRunsPerMission) return `daily task-run limit reached (${usage.taskRunsToday})`;
  if (usage.aiTokensToday >= limits.maxAiTokensPerDay) return `daily AI token limit reached (${usage.aiTokensToday}/${limits.maxAiTokensPerDay})`;
  if (usage.researchRuntimeMinutesToday >= limits.maxResearchRuntimeMinutesPerDay) return `daily research runtime limit reached (${usage.researchRuntimeMinutesToday}/${limits.maxResearchRuntimeMinutesPerDay} minutes)`;
  // A zero cost limit means "no estimated spend", not "stop zero-cost work".
  if (limits.maxCostUsdPerDay === 0 ? usage.costUsdToday > 0 : usage.costUsdToday >= limits.maxCostUsdPerDay) {
    return `daily estimated cost limit reached (${usage.costUsdToday}/${limits.maxCostUsdPerDay})`;
  }
  if (limits.maxCostUsdPerMonth === 0 ? usage.costUsdThisMonth > 0 : usage.costUsdThisMonth >= limits.maxCostUsdPerMonth) {
    return `monthly estimated cost limit reached (${usage.costUsdThisMonth}/${limits.maxCostUsdPerMonth})`;
  }
  if (usage.consecutiveFailures >= limits.maxConsecutiveFailures) return `consecutive failure limit reached (${usage.consecutiveFailures}/${limits.maxConsecutiveFailures})`;
  return null;
}

/**
 * The commit the running code was built from, as the breaker has to read it.
 *
 * The block workflow passes it as WORA_BLOCK_COMMIT; the proof scripts pass
 * WORA_GIT_COMMIT. A runner with none of them says `unknown`, and `unknown`
 * matches `unknown`: a missing variable must not switch the breaker off.
 */
export function currentCommit(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env['WORA_GIT_COMMIT'] ?? env['GIT_COMMIT'] ?? env['WORA_BLOCK_COMMIT'] ?? '').trim();
  return raw || 'unknown';
}

export interface ConsecutiveFailureStreak {
  headCommit: string;
  /** Failures in a row that the commit currently running produced. These are the ones that count. */
  counted: number;
  /** Failures in the same run that an older (or unrecorded) commit produced. These are not. */
  discarded: number;
  /** The first failure the live streak stopped at, named so a reader can see where the line was drawn. */
  boundary: { missionId: string; commit: string } | null;
  limit: number;
}

/**
 * Consecutive failed autonomous missions, split by the commit that produced them.
 *
 * This counter measures the code under test, not all history. Ten failures left by a
 * build that is no longer running say nothing about the build that is: on 14 December
 * they latched the loop shut for good, because the drain is refused before it can
 * create the mission that would clear the streak. So the walk stops counting at the
 * first failure whose commit differs from the running commit, and what it skipped is
 * reported instead of silently dropped.
 */
export function consecutiveFailureStreak(workspaceId: string, options: { headCommit?: string } = {}): ConsecutiveFailureStreak {
  const headCommit = options.headCommit ?? currentCommit();
  const limit = getExecutionBudget(workspaceId).maxConsecutiveFailures;
  const rows = getOsDb().prepare(`SELECT id, status, commit_sha FROM os_missions
    WHERE workspace_id = ? AND requested_by IN ('autonomy','mission-runtime')
    ORDER BY created_at DESC LIMIT 50`).all(workspaceId) as Array<{ id: string; status?: string; commit_sha?: string | null }>;
  let counted = 0;
  let discarded = 0;
  let boundary: { missionId: string; commit: string } | null = null;
  for (const row of rows) {
    if (row.status !== 'failed') break;
    const commit = String(row.commit_sha ?? '').trim() || 'unknown';
    if (boundary === null && commit === headCommit) { counted += 1; continue; }
    if (boundary === null) boundary = { missionId: row.id, commit };
    discarded += 1;
  }
  return { headCommit, counted, discarded, boundary, limit };
}

export interface ChainBudgetStatus {
  chainId: string;
  allowed: boolean;
  stopReason: string | null;
  consecutiveFailures: number;
  limit: number;
}

/**
 * Consecutive missions in one chain that ended without converging, newest
 * first, stopping at the first mission that did converge. It uses the same
 * `maxConsecutiveFailures` value as the workspace-wide counter: one number
 * governs both, so they cannot disagree about how many failures are too many.
 */
export function chainBudgetStatus(workspaceId: string, chainId: string): ChainBudgetStatus {
  const limits = getExecutionBudget(workspaceId);
  const rows = getOsDb().prepare(`SELECT status, outcome_evidence FROM os_missions
    WHERE workspace_id = ? AND chain_id = ? AND requested_by IN ('autonomy','mission-runtime')
    ORDER BY created_at DESC LIMIT 100`).all(workspaceId, chainId) as Array<{ status?: string; outcome_evidence?: string }>;
  let consecutiveFailures = 0;
  for (const row of rows) {
    // `partial` is terminal and it is non-convergence: a mission that read some
    // sources and missed others still counts against its chain.
    const terminal = row.status === 'completed' || row.status === 'failed' || row.status === 'canceled' || row.status === 'partial';
    if (!terminal) continue;
    const evidence = parseJson<Record<string, unknown>>(String(row.outcome_evidence ?? '{}'), {});
    const convergence = evidence['convergence'] as { converged?: boolean } | undefined;
    if (convergence?.converged === true) break;
    consecutiveFailures += 1;
  }
  // The chain answers to its own number, not to the workspace backstop: a bad
  // line dies at its own limit and is attributed to itself.
  const limit = limits.maxChainFailures;
  const stopReason = consecutiveFailures >= limit
    ? `chain limit reached (${consecutiveFailures}/${limit}) for chain ${chainId}`
    : null;
  return { chainId, allowed: stopReason === null, stopReason, consecutiveFailures, limit };
}

export function executionBudgetSnapshot(workspaceId: string, options: { nowMs?: number } = {}): ExecutionBudgetSnapshot {
  const db = getOsDb();
  const limits = getExecutionBudget(workspaceId);
  const nowMs = options.nowMs ?? Date.now();
  const sinceMs = dayStartMs(nowMs);
  const since = new Date(sinceMs).toISOString();
  const monthSince = new Date(monthStartMs(nowMs)).toISOString();
  const one = (sql: string, ...params: Array<string | number>): number => Number((db.prepare(sql).get(...params) as { n?: number } | undefined)?.n ?? 0);
  // Only autonomous missions consume the autonomous mission budget. Owner
  // missions must remain available even when the autonomous loop is stopped.
  const autonomousRequesters = "('autonomy','mission-runtime')";
  const missionsToday = one(`SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND requested_by IN ${autonomousRequesters} AND created_at >= ?`, workspaceId, since);
  /* What the single counter is made of.
     The cap is one number across every kind of work: a text.extract_summary mission and a repair
     mission each spend exactly one of the 48. On 17 December 36 of the day's missions went to the
     summary path and the drain stopped at 48/48 with repair work parked behind it, and neither of
     us could say what the rest of the 48 were, because the counter does not carry its own
     composition. This is a GROUP BY over the tool of each mission's tasks - a mission with no
     tasks is counted as '(no task)'. Measurements only: the cap is not changed by this. */
  const byToolRows = db.prepare(
    `SELECT COALESCE(NULLIF(t.tool, ''), '(no task)') AS tool, COUNT(DISTINCT m.id) AS n
       FROM os_missions m
       LEFT JOIN os_tasks t ON t.mission_id = m.id
      WHERE m.workspace_id = ? AND m.requested_by IN ${autonomousRequesters} AND m.created_at >= ?
      GROUP BY 1 ORDER BY n DESC`,
  ).all(workspaceId, since) as Array<{ tool?: string; n?: number }>;
  const missionsTodayByTool: Record<string, number> = {};
  for (const row of byToolRows) missionsTodayByTool[String(row.tool ?? '(no task)')] = Number(row.n ?? 0);
  const taskRunsToday = one(`SELECT COUNT(*) AS n FROM os_runs r JOIN os_missions m ON m.id = r.mission_id WHERE r.workspace_id = ? AND r.started_at >= ? AND m.requested_by IN ${autonomousRequesters}`, workspaceId, since);
  const usage = db.prepare(`SELECT COALESCE(SUM(input_tokens_est + output_tokens_est), 0) AS tokens, COALESCE(SUM(cost_usd), 0) AS cost
    FROM os_ai_usage WHERE created_at >= ? AND workspace_id = ?`).get(since, workspaceId) as { tokens?: number; cost?: number };
  const monthlyUsage = db.prepare('SELECT COALESCE(SUM(cost_usd), 0) AS cost FROM os_ai_usage WHERE created_at >= ? AND workspace_id = ?').get(monthSince, workspaceId) as { cost?: number };
  const completedResearchMs = completedResearchRuntimeMs(workspaceId, sinceMs, nowMs);
  const activeResearchMs = activeResearchRuntimeMs(workspaceId, sinceMs, nowMs);
  const researchRuntimeMs = completedResearchMs + activeResearchMs;
  const streak = consecutiveFailureStreak(workspaceId);
  const usageView = {
    missionsToday, missionsTodayByTool, taskRunsToday,
    aiTokensToday: Number(usage.tokens ?? 0),
    researchRuntimeMinutesToday: Number((researchRuntimeMs / 60_000).toFixed(2)),
    researchRuntimeActiveMinutesToday: Number((activeResearchMs / 60_000).toFixed(2)),
    researchRuntimeCompletedMinutesToday: Number((completedResearchMs / 60_000).toFixed(2)),
    costUsdToday: Number(Number(usage.cost ?? 0).toFixed(6)),
    costUsdThisMonth: Number(Number(monthlyUsage.cost ?? 0).toFixed(6)),
    consecutiveFailures: streak.counted,
    consecutiveFailuresStale: streak.discarded,
    headCommit: streak.headCommit,
    commitBoundary: streak.boundary,
  };
  const stopReason = budgetStopReason(limits, usageView);
  return {
    schemaVersion: EXECUTION_BUDGET_SCHEMA_VERSION, workspaceId, allowed: stopReason === null, stopReason, limits, usage: usageView,
    generatedAt: nowIso(),
    limitations: [
      'Token and cost figures are estimates from text length and an approximate price catalog; they are not billing-grade.',
      'The budget stops new autonomous work. Owner-created missions and explicit recovery remain available.',
      'Missions created by the autonomy loop or the durable master-mission runtime consume the autonomous mission/task-run budget; owner-created missions do not.',
      'A daily task-run limit is derived from maxMissionsPerDay × maxTaskRunsPerMission; per-mission enforcement is applied by the worker.',
      'The consecutive-failure breaker counts only failures recorded on the commit that is running; failures left by an older commit are reported as stale and do not arm it.',
      'Research runtime includes completed run durations and active lease time, capped at lease expiry. A zero cost limit blocks only actual estimated spend; it does not block free deterministic work.',
      'The monthly cost cap is enforced over the current UTC calendar month and defaults to USD 30; it is an estimated-spend guardrail, not a billing system.',
    ],
  };
}
