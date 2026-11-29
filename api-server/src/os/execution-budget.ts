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
  maxCostUsdPerDay: number;
  maxConsecutiveFailures: number;
}

export interface ExecutionBudgetSnapshot {
  schemaVersion: typeof EXECUTION_BUDGET_SCHEMA_VERSION;
  workspaceId: string;
  allowed: boolean;
  stopReason: string | null;
  limits: ExecutionBudget;
  usage: {
    missionsToday: number;
    taskRunsToday: number;
    aiTokensToday: number;
    costUsdToday: number;
    consecutiveFailures: number;
  };
  generatedAt: string;
  limitations: string[];
}

const DEFAULT_BUDGET: ExecutionBudget = {
  enabled: true,
  maxMissionsPerDay: 24,
  maxTaskRunsPerMission: 40,
  maxAiTokensPerDay: 2_000_000,
  maxCostUsdPerDay: 5,
  maxConsecutiveFailures: 5,
};

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
}

export function getExecutionBudget(workspaceId: string): ExecutionBudget {
  const row = getOsDb().prepare('SELECT value FROM os_settings WHERE workspace_id = ? AND key = ?').get(workspaceId, EXECUTION_BUDGET_KEY) as { value?: string } | undefined;
  const parsed = parseJson<Partial<ExecutionBudget>>(row?.value, {});
  return {
    enabled: parsed.enabled !== false,
    maxMissionsPerDay: Math.floor(boundedNumber(parsed.maxMissionsPerDay, DEFAULT_BUDGET.maxMissionsPerDay, 1, 1_000)),
    maxTaskRunsPerMission: Math.floor(boundedNumber(parsed.maxTaskRunsPerMission, DEFAULT_BUDGET.maxTaskRunsPerMission, 1, 10_000)),
    maxAiTokensPerDay: Math.floor(boundedNumber(parsed.maxAiTokensPerDay, DEFAULT_BUDGET.maxAiTokensPerDay, 1_000, 1_000_000_000)),
    maxCostUsdPerDay: boundedNumber(parsed.maxCostUsdPerDay, DEFAULT_BUDGET.maxCostUsdPerDay, 0, 1_000_000),
    maxConsecutiveFailures: Math.floor(boundedNumber(parsed.maxConsecutiveFailures, DEFAULT_BUDGET.maxConsecutiveFailures, 1, 1_000)),
  };
}

export function setExecutionBudget(workspaceId: string, budget: Partial<ExecutionBudget>, actor: string): ExecutionBudget {
  const next = { ...getExecutionBudget(workspaceId), ...budget };
  if (!Number.isFinite(next.maxMissionsPerDay) || next.maxMissionsPerDay < 1) throw new Error('maxMissionsPerDay must be at least 1');
  if (!Number.isFinite(next.maxTaskRunsPerMission) || next.maxTaskRunsPerMission < 1) throw new Error('maxTaskRunsPerMission must be at least 1');
  if (!Number.isFinite(next.maxAiTokensPerDay) || next.maxAiTokensPerDay < 1_000) throw new Error('maxAiTokensPerDay must be at least 1000');
  if (!Number.isFinite(next.maxCostUsdPerDay) || next.maxCostUsdPerDay < 0) throw new Error('maxCostUsdPerDay must be non-negative');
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
    maxCostUsdPerDay: boundedNumber(value.maxCostUsdPerDay, DEFAULT_BUDGET.maxCostUsdPerDay, 0, 1_000_000),
    maxConsecutiveFailures: Math.floor(boundedNumber(value.maxConsecutiveFailures, DEFAULT_BUDGET.maxConsecutiveFailures, 1, 1_000)),
  };
}

function dayStartIso(): string {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  return date.toISOString();
}

export function executionBudgetSnapshot(workspaceId: string): ExecutionBudgetSnapshot {
  const db = getOsDb();
  const limits = getExecutionBudget(workspaceId);
  const since = dayStartIso();
  const one = (sql: string, ...params: Array<string | number>): number => Number((db.prepare(sql).get(...params) as { n?: number } | undefined)?.n ?? 0);
  // Only autonomous missions consume the autonomous mission budget. Owner
  // missions must remain available even when the autonomous loop is stopped.
  const missionsToday = one("SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND requested_by = 'autonomy' AND created_at >= ?", workspaceId, since);
  const taskRunsToday = one("SELECT COUNT(*) AS n FROM os_runs r JOIN os_missions m ON m.id = r.mission_id WHERE r.workspace_id = ? AND r.started_at >= ? AND m.requested_by = 'autonomy'", workspaceId, since);
  const usage = db.prepare(`SELECT COALESCE(SUM(input_tokens_est + output_tokens_est), 0) AS tokens, COALESCE(SUM(cost_usd), 0) AS cost
    FROM os_ai_usage WHERE created_at >= ? AND workspace_id = ?`).get(since, workspaceId) as { tokens?: number; cost?: number };
  const recentMissions = db.prepare("SELECT status FROM os_missions WHERE workspace_id = ? AND requested_by = 'autonomy' ORDER BY created_at DESC LIMIT 50").all(workspaceId) as Array<{ status: string }>;
  let consecutiveFailures = 0;
  for (const mission of recentMissions) {
    if (mission.status !== 'failed') break;
    consecutiveFailures += 1;
  }
  const usageView = {
    missionsToday, taskRunsToday,
    aiTokensToday: Number(usage.tokens ?? 0),
    costUsdToday: Number(Number(usage.cost ?? 0).toFixed(6)),
    consecutiveFailures,
  };
  const stopReason = !limits.enabled ? 'execution budget is disabled by the owner'
    : usageView.missionsToday >= limits.maxMissionsPerDay ? `daily mission limit reached (${usageView.missionsToday}/${limits.maxMissionsPerDay})`
      : usageView.taskRunsToday >= limits.maxMissionsPerDay * limits.maxTaskRunsPerMission ? `daily task-run limit reached (${usageView.taskRunsToday})`
        : usageView.aiTokensToday >= limits.maxAiTokensPerDay ? `daily AI token limit reached (${usageView.aiTokensToday}/${limits.maxAiTokensPerDay})`
          : usageView.costUsdToday >= limits.maxCostUsdPerDay ? `daily estimated cost limit reached (${usageView.costUsdToday}/${limits.maxCostUsdPerDay})`
            : usageView.consecutiveFailures >= limits.maxConsecutiveFailures ? `consecutive failure limit reached (${usageView.consecutiveFailures}/${limits.maxConsecutiveFailures})`
              : null;
  return {
    schemaVersion: EXECUTION_BUDGET_SCHEMA_VERSION, workspaceId, allowed: stopReason === null, stopReason, limits, usage: usageView,
    generatedAt: nowIso(),
    limitations: [
      'Token and cost figures are estimates from text length and an approximate price catalog; they are not billing-grade.',
      'The budget stops new autonomous work. Owner-created missions and explicit recovery remain available.',
      'Only missions created by the autonomy loop consume the autonomous mission/task-run budget; owner-created missions do not.',
      'A daily task-run limit is derived from maxMissionsPerDay × maxTaskRunsPerMission; per-mission enforcement is applied by the worker.',
    ],
  };
}
