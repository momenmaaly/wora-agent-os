/**
 * The one writer of the measured belief, and it is imported by finalisation alone.
 *
 * The write takes the mission's own terminal status and verification result and nothing else. It does not read a
 * planner summary, a model verdict or the plan's rationale, because a belief taught by a planner's opinion learns
 * the planner's opinion rather than what happened.
 *
 * The `writer` column carries a CHECK constraint so a second writer fails loudly instead of quietly; and P2 asserts
 * that this module is imported only by the finalisation module, which is what makes the exclusion structural
 * rather than a promise.
 */
'use strict';

import { getOsDb, nowIso } from './db.js';
import { laplaceExpectedSuccess } from './belief.js';

export interface MeasuredWriteResult {
  signature: string;
  nSupport: number;
  nRefute: number;
  expectedSuccess: number;
  writer: 'finalisation';
}

export function writeMeasuredBelief(input: {
  workspaceId: string;
  signature: string;
  missionId: string;
  supported: boolean;
}): MeasuredWriteResult {
  const db = getOsDb();
  const existing = db.prepare('SELECT n_support, n_refute FROM belief_measured WHERE workspace_id = ? AND signature = ?')
    .get(input.workspaceId, input.signature) as { n_support: number; n_refute: number } | undefined;
  const nSupport = Number(existing?.n_support ?? 0) + (input.supported ? 1 : 0);
  const nRefute = Number(existing?.n_refute ?? 0) + (input.supported ? 0 : 1);
  const expectedSuccess = laplaceExpectedSuccess(nSupport, nRefute);
  db.prepare(`INSERT INTO belief_measured (workspace_id, signature, n_support, n_refute, expected_success, updated_at, last_mission_id, writer)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'finalisation')
    ON CONFLICT(workspace_id, signature) DO UPDATE SET
      n_support = excluded.n_support, n_refute = excluded.n_refute, expected_success = excluded.expected_success,
      updated_at = excluded.updated_at, last_mission_id = excluded.last_mission_id, writer = 'finalisation'`)
    .run(input.workspaceId, input.signature, nSupport, nRefute, expectedSuccess, nowIso(), input.missionId);
  return { signature: input.signature, nSupport, nRefute, expectedSuccess, writer: 'finalisation' };
}
