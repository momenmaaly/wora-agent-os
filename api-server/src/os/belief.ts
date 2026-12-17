/**
 * The belief's key, and the one reader a decision is allowed to use.
 *
 * The signature is type-level: the item's kind and whether retrieval hit. It is computed by one function, used
 * at the drain where the route is chosen and at finalisation where the outcome is recorded, so the thing the
 * decision read and the thing the outcome updates cannot drift apart.
 *
 * `readMeasuredBelief` queries `belief_measured` and nothing else. That is the whole isolation rule: there is no
 * code path from `belief_inferred` to a decision, and P1 proves it by filling the inferred table and asserting the
 * decision still reports `default`.
 */
'use strict';

import { createHash } from 'node:crypto';
import { getOsDb } from './db.js';
import { isRepairObjective } from './repair-plan-guard.js';

export type EvidenceClass = 'hit' | 'miss';

/** Hit or miss, defined once: a retrieved-memory entry in the problem model's evidence. */
export function evidenceClassFor(model: { evidence?: Array<{ provenance?: string }> } | null | undefined): EvidenceClass {
  const evidence = model?.evidence ?? [];
  return evidence.some((entry) => entry.provenance === 'retrieved-memory') ? 'hit' : 'miss';
}

/**
 * What kind of work the item is, as far as a plan track is concerned.
 *
 * `change` is work whose success condition is that source changed; `produce` is work whose success condition is that
 * something was produced and recorded. The two have different failure modes and a different plan that can succeed:
 * a deterministic plan can summarise correctly and still be incapable of repairing anything. A row learned on one
 * says nothing about the other, which is why this is in the key rather than in a comment.
 */
export type ObjectiveType = 'change' | 'produce';

export function objectiveTypeFor(objective: string, itemKind: string | null | undefined): ObjectiveType {
  const kind = String(itemKind ?? '').trim().toLowerCase();
  if (kind === 'recovery') return 'change';
  return isRepairObjective(objective) ? 'change' : 'produce';
}

/** `<objective_type>|<item_kind>|<evidence_class>`, the key of both tables. */
export function beliefSignature(objectiveType: ObjectiveType, itemKind: string, evidenceClass: EvidenceClass): string {
  return `${objectiveType}|${String(itemKind || 'unknown').trim().toLowerCase()}|${evidenceClass}`;
}

/** The fixed Laplace rule. No free parameter, no tuning step, no configuration. */
export function laplaceExpectedSuccess(nSupport: number, nRefute: number): number {
  return (nSupport + 1) / (nSupport + nRefute + 2);
}

export interface MeasuredBelief {
  signature: string;
  expectedSuccess: number;
  nSupport: number;
  nRefute: number;
  /** A hash of the row as it was read, recorded on the plan so a replay can tell which table state it saw. */
  hash: string;
}

export function beliefRowHash(row: { signature: string; n_support: number; n_refute: number; expected_success: number }): string {
  return createHash('sha256')
    .update(`${row.signature}|${row.n_support}|${row.n_refute}|${row.expected_success}`)
    .digest('hex');
}

/**
 * The three populations a belief must report beside its numbers.
 *
 * `rule_fired` is the mission the deterministic-plan rule judged rather than the world: a model-required item
 * planned deterministically. Its terminal status is the rule's verdict, so counting it as a refutation would
 * teach the belief the rule instead of the outcome. `interrupted` and `cancelled` never reached a verdict on
 * their merits. `followups` are missions created inside execution, which had no route decision and so are not
 * evidence about one.
 */
export function beliefExclusions(workspaceId: string): { rule_fired: number; interrupted: number; cancelled: number; followups: number } {
  const db = getOsDb();
  const one = (sql: string) => Number((db.prepare(sql).get(workspaceId) as { n: number }).n);
  return {
    rule_fired: one(`SELECT COUNT(*) AS n FROM os_missions m
      WHERE m.workspace_id = ? AND EXISTS (SELECT 1 FROM os_master_mission_backlog b WHERE b.workspace_id = m.workspace_id AND b.mission_id = m.id AND b.requires_model = 1)
        AND EXISTS (SELECT 1 FROM os_plan_versions p WHERE p.workspace_id = m.workspace_id AND p.mission_id = m.id AND json_extract(p.planner, '$.source') = 'deterministic')`),
    interrupted: one("SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND summary LIKE 'Interrupted by a process restart%'"),
    cancelled: one("SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND status = 'cancelled'"),
    followups: one(`SELECT COUNT(*) AS n FROM os_missions m WHERE m.workspace_id = ?
      AND NOT EXISTS (SELECT 1 FROM os_plan_versions p WHERE p.workspace_id = m.workspace_id AND p.mission_id = m.id AND json_extract(p.planner, '$.beliefSignature') IS NOT NULL)`),
  };
}

/** The only reader of the measured table. A decision that needs a belief calls this and nothing else. */
export function readMeasuredBelief(workspaceId: string, signature: string): MeasuredBelief | null {
  let row: { signature: string; n_support: number; n_refute: number; expected_success: number } | undefined;
  try {
    row = getOsDb().prepare(
      'SELECT signature, n_support, n_refute, expected_success FROM belief_measured WHERE workspace_id = ? AND signature = ?',
    ).get(workspaceId, signature) as typeof row;
  } catch (err) {
    /* Only one failure is a fallback: the table not existing yet, because this runs inside the drain on every
       mission and a store that has not applied the migration would otherwise fail the tick instead of choosing
       the default route. Anything else - a column that is not there, a malformed query, a locked database -
       is a real bug and must not be swallowed into a silent default, which is the same class of defect as a
       count that reads zero because the query was wrong. */
    const message = err instanceof Error ? err.message : '';
    if (/no such table:\s*belief_measured/iu.test(message)) return null;
    throw err;
  }
  if (!row) return null;
  return {
    signature: String(row.signature),
    expectedSuccess: Number(row.expected_success),
    nSupport: Number(row.n_support),
    nRefute: Number(row.n_refute),
    hash: beliefRowHash(row),
  };
}
