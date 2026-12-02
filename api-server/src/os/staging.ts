/**
 * WORA Personal — staging promotion and rollback proof.
 *
 * A candidate is copied into a staging slot only after its engineering cycle
 * has a passed benchmark comparison. A failed canary removes the slot and
 * records the rollback. This never overwrites the live API process.
 */
import { cpSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { resolveInWorkspace, workspacePath } from './workspace.js';
import { listEngineeringCycles } from './engineering.js';

export const STAGING_SCHEMA_VERSION = '1.0';
export type StagingStatus = 'promoted_staging' | 'rolled_back';

export interface CanaryCheck { id: string; status: 'passed' | 'failed'; evidence: string }
export interface StagingPromotion {
  schemaVersion: typeof STAGING_SCHEMA_VERSION;
  id: string;
  workspaceId: string;
  cycleId: string;
  candidatePath: string;
  stagingPath: string;
  status: StagingStatus;
  canaryChecks: CanaryCheck[];
  rollbackReason: string;
  createdAt: string;
  updatedAt: string;
}

export interface CanaryProbe { ok: boolean; checks: CanaryCheck[]; reason?: string }

const rowView = (row: Record<string, unknown>): StagingPromotion => ({
  schemaVersion: STAGING_SCHEMA_VERSION,
  id: String(row['id']), workspaceId: String(row['workspace_id']), cycleId: String(row['cycle_id']),
  candidatePath: String(row['candidate_path']), stagingPath: String(row['staging_path']),
  status: String(row['status']) as StagingStatus,
  canaryChecks: parseJson<CanaryCheck[]>(String(row['canary_checks'] ?? '[]'), []),
  rollbackReason: String(row['rollback_reason'] ?? ''),
  createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
});

export function listStagingPromotions(workspaceId: string, limit = 20): StagingPromotion[] {
  const rows = getOsDb().prepare('SELECT * FROM os_staging_promotions WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, Math.min(Math.max(limit, 1), 100)) as Array<Record<string, unknown>>;
  return rows.map(rowView);
}

function defaultCanary(cycle: ReturnType<typeof listEngineeringCycles>[number], candidatePath: string): CanaryProbe {
  const checks: CanaryCheck[] = [];
  checks.push({ id: 'cycle-status', status: cycle.status === 'failed' ? 'failed' : 'passed', evidence: `cycle status=${cycle.status}` });
  const comparison = cycle.benchmark?.comparison;
  checks.push({ id: 'benchmark-comparison', status: comparison?.passed ? 'passed' : 'failed', evidence: comparison ? `baseline=${comparison.baseline}, candidate=${comparison.candidate}, delta=${comparison.delta}, required=${comparison.spec.minDelta}` : 'no benchmark comparison recorded' });
  checks.push({ id: 'candidate-present', status: existsSync(candidatePath) ? 'passed' : 'failed', evidence: `candidate path ${existsSync(candidatePath) ? 'exists' : 'is missing'}` });
  checks.push({ id: 'changed-files', status: cycle.changedFiles.length ? 'passed' : 'failed', evidence: `${cycle.changedFiles.length} changed files recorded` });
  const ok = checks.every((check) => check.status === 'passed');
  return { ok, checks, reason: ok ? undefined : checks.filter((check) => check.status === 'failed').map((check) => `${check.id}: ${check.evidence}`).join('; ') };
}

/** Promote a verified candidate to a staging slot. A failed canary rolls back immediately. */
export function promoteToStaging(input: { workspaceId: string; cycleId: string; actor?: string; canary?: (candidatePath: string) => CanaryProbe }): StagingPromotion {
  const cycle = listEngineeringCycles(input.workspaceId, 100).find((entry) => entry.id === input.cycleId);
  if (!cycle) throw new Error('Engineering cycle not found');
  if (cycle.status === 'failed') throw new Error('A failed engineering cycle cannot be promoted');
  if (!cycle.candidatePath) throw new Error('Engineering cycle has no candidate path');
  const candidatePath = resolveInWorkspace(input.workspaceId, cycle.candidatePath);
  const id = newId('stg');
  const stagingPath = path.join(workspacePath(input.workspaceId), '.staging', id);
  mkdirSync(path.dirname(stagingPath), { recursive: true });
  cpSync(candidatePath, stagingPath, { recursive: true, filter: (file) => !/(?:^|\/)(?:node_modules|\.git|\.engineering|\.staging)(?:\/|$)/u.test(file.slice(candidatePath.length)) });
  const probe = input.canary ? input.canary(candidatePath) : defaultCanary(cycle, candidatePath);
  const now = nowIso();
  if (!probe.ok) {
    rmSync(stagingPath, { recursive: true, force: true });
    const failed: StagingPromotion = {
      schemaVersion: STAGING_SCHEMA_VERSION, id, workspaceId: input.workspaceId, cycleId: cycle.id,
      candidatePath: cycle.candidatePath, stagingPath: path.relative(workspacePath(input.workspaceId), stagingPath),
      status: 'rolled_back', canaryChecks: probe.checks, rollbackReason: (probe.reason ?? 'canary failed').slice(0, 1_000), createdAt: now, updatedAt: now,
    };
    persist(failed);
    audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor ?? 'staging', action: 'staging.rollback', subject: id, detail: { cycleId: cycle.id, reason: failed.rollbackReason, automatic: true } });
    return failed;
  }
  const promoted: StagingPromotion = {
    schemaVersion: STAGING_SCHEMA_VERSION, id, workspaceId: input.workspaceId, cycleId: cycle.id,
    candidatePath: cycle.candidatePath, stagingPath: path.relative(workspacePath(input.workspaceId), stagingPath),
    status: 'promoted_staging', canaryChecks: probe.checks, rollbackReason: '', createdAt: now, updatedAt: now,
  };
  persist(promoted);
  audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor ?? 'staging', action: 'staging.promote', subject: id, detail: { cycleId: cycle.id, stagingPath: promoted.stagingPath } });
  return promoted;
}

function persist(promotion: StagingPromotion): void {
  getOsDb().prepare(`INSERT INTO os_staging_promotions (id, workspace_id, cycle_id, candidate_path, staging_path, status, canary_checks, rollback_reason, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(promotion.id, promotion.workspaceId, promotion.cycleId, promotion.candidatePath, promotion.stagingPath, promotion.status,
      JSON.stringify(promotion.canaryChecks), promotion.rollbackReason, promotion.createdAt, promotion.updatedAt);
}

/** Explicit rollback removes the staging slot; it does not touch the live process. */
export function rollbackStaging(workspaceId: string, promotionId: string, actor: string, reason: string): StagingPromotion {
  const row = getOsDb().prepare('SELECT * FROM os_staging_promotions WHERE workspace_id = ? AND id = ?').get(workspaceId, promotionId) as Record<string, unknown> | undefined;
  if (!row) throw new Error('Staging promotion not found');
  const current = rowView(row);
  if (current.status !== 'promoted_staging') throw new Error('Only a promoted staging slot can be rolled back');
  rmSync(resolveInWorkspace(workspaceId, current.stagingPath), { recursive: true, force: true });
  getOsDb().prepare("UPDATE os_staging_promotions SET status = 'rolled_back', rollback_reason = ?, updated_at = ? WHERE workspace_id = ? AND id = ?")
    .run(reason.slice(0, 1_000), nowIso(), workspaceId, promotionId);
  audit(getOsDb(), { workspaceId, actor, action: 'staging.rollback', subject: promotionId, detail: { reason: reason.slice(0, 300), automatic: false } });
  return listStagingPromotions(workspaceId, 100).find((entry) => entry.id === promotionId)!;
}
