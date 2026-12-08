/**
 * WORA OS — convergence.
 *
 * The autonomy loop could spawn discovery from discovery and never have to
 * converge, because "done" only meant every task reached completed status.
 * This module defines the stricter meaning: a mission has converged when it
 * left a runnable artifact and a test that failed before the change and passed
 * after it.
 *
 * It reuses the evidence `code.repair` already produces rather than inventing a
 * parallel record: `defect-reproduced` is the failing-before half, `targeted-tests`
 * is the passing-after half, and `sourceUnchanged` proves the source repository
 * was never edited in place.
 */
import { getOsDb, parseJson } from './db.js';
import type { RepairCheck } from './code-repair.js';

/** Artifact kinds that are descriptions of work rather than something runnable. */
export const DESCRIPTIVE_ARTIFACT_KINDS = ['report'] as const;

/**
 * Tools that change code. Convergence applies to a mission only when one of its
 * tasks runs one of these; every other mission is assessed under the general
 * rule, because a solver or analysis mission was never the thing that failed to
 * converge. Add the next code-changing tool here and nowhere else.
 */
export const CODE_CHANGING_TOOLS = ['code.repair'] as const;

export type ConvergenceStandard = 'code-change' | 'general';

/** The repair checks that together prove a fail-before/pass-after change. */
export const CONVERGENCE_CHECK_IDS = ['defect-reproduced', 'targeted-tests'] as const;
/** Recorded by a repair that proved the diff in an isolated copy and left the repository alone (historical). */
export const SOURCE_UNTOUCHED_CHECK_ID = 'source-untouched';
/** Recorded by a repair that proved the diff in a copy and then applied it to the repository the mission runs in. */
export const SOURCE_LANDED_CHECK_ID = 'workspace-patched';

export interface GeneralProof {
  checkId: 'fail-then-pass';
  artifactPath: string;
  command: string;
  beforeExitCode: number;
  afterExitCode: number;
  runId: string | null;
}

export interface ConvergenceProof {
  checkIds: string[];
  before: 'failed';
  after: 'passed';
  /** True only for a historical repair that never edited the repository; a completed repair lands its diff. */
  sourceUnchanged: boolean;
  runId: string | null;
}

export interface ConvergenceArtifact { id: string; kind: string }

export interface ConvergenceAssessment {
  /** Which standard was applied, recorded so an operator never has to guess. */
  standard: ConvergenceStandard;
  converged: boolean;
  artifact: ConvergenceArtifact | null;
  proof: ConvergenceProof | GeneralProof | null;
  reasons: string[];
}

function passed(check: RepairCheck | undefined): boolean {
  return check?.status === 'passed';
}

/** Map a finished `code.repair` result onto a proof, or explain what is missing. */
export function convergenceFromRepair(
  result: { ok?: boolean; checks: RepairCheck[]; sourceUnchanged?: boolean } | null | undefined,
  runId: string | null = null,
): { proof: ConvergenceProof | null; reasons: string[] } {
  if (!result) return { proof: null, reasons: ['no code.repair result was recorded for this mission'] };
  const checks = new Map(result.checks.map((check) => [check.id, check]));
  const reasons: string[] = [];
  const carried: string[] = [];
  for (const id of CONVERGENCE_CHECK_IDS) {
    if (passed(checks.get(id))) carried.push(id);
    else reasons.push(`code.repair check ${id} did not pass (${checks.get(id)?.status ?? 'missing'})`);
  }
  // The proof requires the proved diff to be in the repository the mission runs
  // in. It used to require the opposite - that the repository was never edited -
  // and that is why a repair and its verification could never meet: the fix only
  // ever existed in an isolated copy the verifier could not see. A historical
  // result that recorded the source as untouched is still accepted as evidence
  // for the run it came from.
  const landed = passed(checks.get(SOURCE_LANDED_CHECK_ID)) || passed(checks.get(SOURCE_UNTOUCHED_CHECK_ID));
  if (!landed) reasons.push('code.repair did not record the proved diff as applied to the repository');
  if (reasons.length > 0 || carried.length !== CONVERGENCE_CHECK_IDS.length) return { proof: null, reasons };
  return { proof: { checkIds: carried, before: 'failed', after: 'passed', sourceUnchanged: result.sourceUnchanged === true, runId }, reasons: [] };
}

function runnableArtifact(workspaceId: string, missionId: string): ConvergenceArtifact | null {
  const placeholders = DESCRIPTIVE_ARTIFACT_KINDS.map(() => '?').join(', ');
  const row = getOsDb().prepare(
    `SELECT id, kind FROM os_artifacts
     WHERE workspace_id = ? AND mission_id = ? AND kind NOT IN (${placeholders})
     ORDER BY created_at DESC LIMIT 1`,
  ).get(workspaceId, missionId, ...DESCRIPTIVE_ARTIFACT_KINDS) as { id?: string; kind?: string } | undefined;
  return row?.id ? { id: row.id, kind: String(row.kind ?? '') } : null;
}

function repairProof(workspaceId: string, missionId: string): { proof: ConvergenceProof | null; reasons: string[] } {
  const rows = getOsDb().prepare(
    `SELECT r.id AS id, r.evidence AS evidence
     FROM os_runs r JOIN os_tasks t ON t.id = r.task_id
     WHERE r.workspace_id = ? AND r.mission_id = ? AND t.tool = 'code.repair' AND r.status = 'completed'
     ORDER BY r.finished_at DESC LIMIT 5`,
  ).all(workspaceId, missionId) as Array<{ id?: string; evidence?: string }>;
  if (rows.length === 0) return { proof: null, reasons: ['no completed code.repair run was recorded for this mission'] };
  const reasons: string[] = [];
  for (const row of rows) {
    const evidence = parseJson<Array<Record<string, unknown>>>(String(row.evidence ?? '[]'), []);
    const output = evidence.find((item) => item['output'] !== undefined)?.['output'] as
      | { ok?: boolean; checks?: RepairCheck[]; sourceUnchanged?: boolean }
      | undefined;
    if (!output) { reasons.push('a code.repair run recorded no output'); continue; }
    const mapped = convergenceFromRepair({
      ok: output.ok === true,
      checks: Array.isArray(output.checks) ? output.checks : [],
      sourceUnchanged: output.sourceUnchanged === true,
    }, row.id ?? null);
    if (mapped.proof) return { proof: mapped.proof, reasons: [] };
    reasons.push(...mapped.reasons);
  }
  return { proof: null, reasons: [...new Set(reasons)] };
}

/**
 * Convergence proof from any mission, not only a code change: an artifact that a
 * command failed on when it was absent and passed on when it was present. The tool
 * that records it is `cloud.verify_artifact`; the pair is validated here rather
 * than trusted, and the command must name the artifact so a trivial check cannot
 * stand in for verifying it.
 */
function generalProof(workspaceId: string, missionId: string): { proof: GeneralProof | null; reasons: string[] } {
  const rows = getOsDb().prepare(
    `SELECT r.id AS id, r.evidence AS evidence
     FROM os_runs r JOIN os_tasks t ON t.id = r.task_id
     WHERE r.workspace_id = ? AND r.mission_id = ? AND t.tool = 'cloud.verify_artifact' AND r.status = 'completed'
     ORDER BY r.finished_at DESC LIMIT 5`,
  ).all(workspaceId, missionId) as Array<{ id?: string; evidence?: string }>;
  if (rows.length === 0) return { proof: null, reasons: ['no artifact was proven to fail before and pass after (no cloud.verify_artifact run was recorded)'] };
  const reasons: string[] = [];
  for (const row of rows) {
    const evidence = parseJson<Array<Record<string, unknown>>>(String(row.evidence ?? '[]'), []);
    const output = evidence.find((item) => item['output'] !== undefined)?.['output'] as
      | { proof?: Partial<GeneralProof> }
      | undefined;
    const proof = output?.proof;
    if (!proof) { reasons.push('a cloud.verify_artifact run recorded no proof'); continue; }
    const artifactPath = String(proof.artifactPath ?? '');
    const command = String(proof.command ?? '');
    const before = Number(proof.beforeExitCode);
    const after = Number(proof.afterExitCode);
    if (!artifactPath || !command.includes(artifactPath)) { reasons.push('the verification command did not name the artifact'); continue; }
    if (!Number.isFinite(before) || !Number.isFinite(after)) { reasons.push('the proof did not record both exit codes'); continue; }
    if (before === 0) { reasons.push(`the check passed without the artifact (exit ${before}), so it proves nothing`); continue; }
    if (after !== 0) { reasons.push(`the check failed with the artifact in place (exit ${after})`); continue; }
    return { proof: { checkId: 'fail-then-pass', artifactPath, command, beforeExitCode: before, afterExitCode: after, runId: row.id ?? null }, reasons: [] };
  }
  return { proof: null, reasons: [...new Set(reasons)] };
}

/** Which code-changing tools, if any, this mission ran. */
export function codeChangingToolsIn(workspaceId: string, missionId: string): string[] {
  const placeholders = CODE_CHANGING_TOOLS.map(() => '?').join(', ');
  const rows = getOsDb().prepare(
    `SELECT DISTINCT tool FROM os_tasks WHERE workspace_id = ? AND mission_id = ? AND tool IN (${placeholders})`,
  ).all(workspaceId, missionId, ...CODE_CHANGING_TOOLS) as Array<{ tool?: string }>;
  return rows.map((row) => String(row.tool ?? '')).filter(Boolean);
}

/** Decide whether a mission converged. Reads stored evidence; it never trusts a status field. */
export function assessConvergence(workspaceId: string, missionId: string): ConvergenceAssessment {
  const changesCode = codeChangingToolsIn(workspaceId, missionId).length > 0;
  const artifact = runnableArtifact(workspaceId, missionId);
  const reasons: string[] = [];
  if (!artifact) reasons.push(`no runnable artifact: every artifact for this mission is ${DESCRIPTIVE_ARTIFACT_KINDS.join(' or ')}`);
  const repair = repairProof(workspaceId, missionId);
  const general = generalProof(workspaceId, missionId);
  // A code change proves out through code.repair's checks; any other mission proves
  // out through a command that failed without its artifact and passed with it.
  const proof = repair.proof ?? general.proof;
  reasons.push(...(proof ? [] : [...repair.reasons, ...general.reasons]));
  const converged = Boolean(artifact) && Boolean(proof);
  // The standard is recorded, not used as an exemption: every mission has to show
  // an artifact and a fail-then-pass proof, whatever kind of work it did.
  return { standard: changesCode ? 'code-change' : 'general', converged, artifact, proof, reasons: [...new Set(reasons)] };
}

/**
 * Apply the convergence requirement to an outcome that was already computed.
 * It can only downgrade, never upgrade.
 */
export function applyConvergenceRequirement<T extends { status: string; reasons: string[] }>(outcome: T, assessment: ConvergenceAssessment): T {
  if (outcome.status !== 'verified' || assessment.converged) return outcome;
  // The agreed rule is not conditional on the mission changing code: a mission is
  // verified only with a runnable artifact and a test that failed before the change
  // and passed after it. A report-only mission that settles for a summary reads
  // unverified, which is the honest signal rather than a regression.
  const reasons = assessment.standard === 'code-change'
    ? assessment.reasons.map((reason) => `convergence: ${reason}`)
    : ['convergence: this mission left no runnable artifact and no test that failed before the change and passed after it'];
  return {
    ...outcome,
    status: 'unverified',
    reasons: [
      ...outcome.reasons,
      ...reasons,
      'convergence: a mission is verified only with a runnable artifact and a test that failed before the change and passed after it',
    ],
  };
}
