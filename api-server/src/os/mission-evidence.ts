/**
 * WORA OS — a record for missions that end without a close-out.
 *
 * finalizeMission writes the deliverable for every mission that reaches it. Two
 * paths never get there: boot recovery (markInterruptedMissions) marks a mission
 * 'failed' because the process that was executing it is gone, and cancelMission
 * marks it 'cancelled' on the owner's instruction. Both used to leave the mission
 * with no artifact and no outcome evidence, so a proof window that included one
 * restart showed missions that existed and produced nothing.
 *
 * The record written here is deliberately honest about what it is: not a
 * deliverable, but the evidence that the mission ran, what it was trying to do,
 * what state each task was left in, and why it stopped. It never overwrites a
 * real deliverable.
 */
import { getOsDb, newId, nowIso, audit } from './db.js';
import { redactSecrets } from './secrets.js';

export interface TerminalEvidence {
  missionId: string;
  artifactId: string;
  /** False when the mission already had an artifact and only the mission row was completed. */
  created: boolean;
  reason: string;
}

function taskLines(missionId: string): string[] {
  const rows = getOsDb().prepare('SELECT title, status, detail FROM os_tasks WHERE mission_id = ? ORDER BY order_index').all(missionId) as Array<Record<string, string>>;
  if (rows.length === 0) return ['No tasks were recorded.'];
  return rows.map((row) => `- [${String(row['status'])}] ${String(row['title'])}${row['detail'] ? ` — ${String(row['detail']).slice(0, 200)}` : ''}`);
}

function runLines(missionId: string): string[] {
  const rows = getOsDb().prepare('SELECT id, status, summary, finished_at FROM os_runs WHERE mission_id = ? ORDER BY started_at DESC LIMIT 10').all(missionId) as Array<Record<string, string | null>>;
  if (rows.length === 0) return ['No run was recorded.'];
  return rows.map((row) => `- ${String(row['id'])} ${String(row['status'])}${row['finished_at'] ? ` finished ${String(row['finished_at'])}` : ' unfinished'}${row['summary'] ? `: ${String(row['summary']).slice(0, 200)}` : ''}`);
}

/**
 * Write the closing record for a mission that ended outside the normal path.
 * Idempotent: a mission that already has an artifact keeps it, and only the
 * mission row is backfilled.
 */
export function recordTerminalEvidence(input: {
  workspaceId: string; missionId: string; reason: string; actor?: string;
}): TerminalEvidence | null {
  const db = getOsDb();
  const mission = db.prepare('SELECT id, workspace_id, objective, status, created_at, artifact_id FROM os_missions WHERE workspace_id = ? AND id = ?')
    .get(input.workspaceId, input.missionId) as Record<string, string | null> | undefined;
  if (!mission) return null;
  const existing = db.prepare('SELECT id FROM os_artifacts WHERE mission_id = ? ORDER BY created_at ASC LIMIT 1').get(input.missionId) as { id?: string } | undefined;
  const actor = input.actor ?? 'system:terminal-evidence';
  const stamp = nowIso();
  const evidence = JSON.stringify({ status: 'unverified', reasons: [input.reason], recordedBy: actor, recordedAt: stamp });
  if (existing?.id) {
    db.prepare(`UPDATE os_missions SET artifact_id = COALESCE(artifact_id, ?),
      outcome_evidence = CASE WHEN outcome_evidence IS NULL OR outcome_evidence = '{}' THEN ? ELSE outcome_evidence END,
      updated_at = ? WHERE id = ?`)
      .run(existing.id, evidence, stamp, input.missionId);
    return { missionId: input.missionId, artifactId: existing.id, created: false, reason: input.reason };
  }
  const content = redactSecrets([
    '# WORA Mission Record',
    '',
    `- Mission: ${String(mission['id'])}`,
    `- Objective: ${String(mission['objective'] ?? '')}`,
    `- Final status: ${String(mission['status'] ?? 'unknown')}`,
    `- Stopped because: ${input.reason}`,
    `- Recorded: ${stamp}`,
    `- Recorded by: ${actor}`,
    '',
    '## What this record is',
    'This mission ended without reaching its normal close-out, so no deliverable',
    'was produced. This is the evidence that it existed, what it was trying to do,',
    'and what state it was left in. It is not a substitute for the work.',
    '',
    '## Tasks',
    ...taskLines(input.missionId),
    '',
    '## Runs',
    ...runLines(input.missionId),
    '',
  ].join('\n')).value;
  const artifactId = newId('art');
  db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(artifactId, input.missionId, input.workspaceId, `mission-${input.missionId}.md`, 'report', content, stamp);
  db.prepare(`UPDATE os_missions SET artifact_id = COALESCE(artifact_id, ?),
    outcome_evidence = CASE WHEN outcome_evidence IS NULL OR outcome_evidence = '{}' THEN ? ELSE outcome_evidence END,
    updated_at = ? WHERE id = ?`)
    .run(artifactId, evidence, stamp, input.missionId);
  audit(db, { workspaceId: input.workspaceId, actor, action: 'mission.evidence_recorded', subject: input.missionId, detail: { reason: input.reason, artifactId } });
  return { missionId: input.missionId, artifactId, created: true, reason: input.reason };
}

/**
 * Missions in a time window that have no artifact or no outcome evidence. An
 * empty array is what a proof window has to show.
 */
export function missionsWithoutEvidence(workspaceId: string, sinceIso: string): Array<{ id: string; status: string; createdAt: string; hasArtifact: boolean; hasEvidence: boolean }> {
  const rows = getOsDb().prepare(`SELECT id, status, created_at, artifact_id, outcome_evidence FROM os_missions
    WHERE workspace_id = ? AND created_at >= ? ORDER BY created_at ASC`).all(workspaceId, sinceIso) as Array<Record<string, string | null>>;
  return rows
    .map((row) => ({
      id: String(row['id']),
      status: String(row['status'] ?? ''),
      createdAt: String(row['created_at'] ?? ''),
      hasArtifact: Boolean(row['artifact_id']),
      hasEvidence: Boolean(row['outcome_evidence']) && row['outcome_evidence'] !== '{}',
    }))
    .filter((row) => !row.hasArtifact || !row.hasEvidence);
}
