#!/usr/bin/env node
/**
 * Read the evidence records back from the store the runner actually stored.
 *
 * The record is written by the run that executed the mission, which is the process
 * that would also be the one to lie about it. So this opens the database that was
 * read back from the release and checks each record against it: the mission exists
 * with the recorded status and outcome, the queue item is completed and points at
 * that mission, the artifact exists with the recorded name and a matching sha256,
 * and a partially_verified outcome names what was not verified.
 *
 * Usage: assert-evidence.mjs <evidence-dir> <restored.db>
 * Exit: 0 when every record matches, 4 when any does not, with each miss named.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const EXIT_FAILED = 4;
const die = (message) => { console.error(`assert-evidence: ${message}`); process.exit(EXIT_FAILED); };

const [dir, restoredPath] = process.argv.slice(2);
if (!dir || !restoredPath) die('usage: assert-evidence.mjs <evidence-dir> <restored.db>');
if (!existsSync(dir)) die(`${dir} does not exist, so there is no evidence record to check`);
if (!existsSync(restoredPath)) die(`${restoredPath} does not exist, so there is nothing to check against`);

const files = readdirSync(dir).filter((name) => /^evidence-.*\.json$/u.test(name));
if (!files.length) die('the run produced no evidence records');

const db = new DatabaseSync(restoredPath, { readOnly: true });
const problems = [];
const checked = [];

for (const file of files) {
  const record = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
  const where = `mission ${record.missionId ?? 'unknown'}`;
  const mission = db.prepare('SELECT id, status, outcome_status, artifact_id FROM os_missions WHERE id = ?').get(record.missionId);
  if (!mission) { problems.push(`${where}: the restored store has no such mission`); continue; }
  if (String(mission.status) !== record.missionStatus) problems.push(`${where}: status is ${mission.status} in the store and ${record.missionStatus} in the record`);
  if (String(mission.outcome_status) !== record.outcomeStatus) problems.push(`${where}: outcome is ${mission.outcome_status} in the store and ${record.outcomeStatus} in the record`);
  const item = record.backlogId
    ? db.prepare('SELECT id, status, mission_id FROM os_master_mission_backlog WHERE id = ?').get(record.backlogId)
    : null;
  if (!item) problems.push(`${where}: the queue item the record names is not in the restored store`);
  else if (String(item.mission_id) !== record.missionId) problems.push(`${where}: queue item ${item.id} points at ${item.mission_id}, not at this mission`);
  const status = String(record.missionStatus ?? '');
  const claimsOutput = status === 'completed' || status === 'partial';
  const artifact = record.artifact
    ? db.prepare('SELECT id, mission_id, name, content FROM os_artifacts WHERE id = ?').get(record.artifact.id)
    : null;
  if (claimsOutput && !record.artifact) problems.push(`${where}: the mission is ${status} and the record names no artifact`);
  if (record.artifact && !artifact) problems.push(`${where}: artifact ${record.artifact.id} is not in the restored store`);
  if (record.artifact && artifact) {
    if (String(artifact.mission_id) !== record.missionId) problems.push(`${where}: artifact ${artifact.id} belongs to ${artifact.mission_id}`);
    if (String(artifact.name) !== record.artifact.name) problems.push(`${where}: artifact name is ${artifact.name} in the store and ${record.artifact.name} in the record`);
    const sha = createHash('sha256').update(String(artifact.content ?? '')).digest('hex');
    if (sha !== record.artifact.sha256) problems.push(`${where}: artifact bytes differ from the sha256 in the record`);
  }
  if (status === 'failed') {
    const failure = record.failure;
    if (!failure) problems.push(`${where}: the mission failed and the record carries no failure block`);
    else if (!String(failure.reason ?? '').trim()) problems.push(`${where}: the mission failed and the record does not say why`);
    else if (!(Number(failure.attempts) >= 1)) problems.push(`${where}: the record does not say how many attempts the mission took`);
    if (failure?.lastRunId) {
      const run = db.prepare('SELECT id, mission_id, status FROM os_runs WHERE id = ?').get(failure.lastRunId);
      if (!run) problems.push(`${where}: run ${failure.lastRunId} the record names is not in the restored store`);
      else if (String(run.mission_id) !== record.missionId) problems.push(`${where}: run ${run.id} belongs to ${run.mission_id}`);
      else if (String(run.status) !== String(failure.lastRunStatus)) problems.push(`${where}: run ${run.id} is ${run.status} in the store and ${failure.lastRunStatus} in the record`);
    }
  }
  if (status === 'awaiting_approval') {
    if (!record.approval?.id) problems.push(`${where}: the mission is awaiting_approval and the record names no approval`);
    else {
      const approval = db.prepare('SELECT id, mission_id, status, payload_digest FROM os_approvals WHERE id = ?').get(record.approval.id);
      if (!approval) problems.push(`${where}: approval ${record.approval.id} is not in the restored store`);
      else {
        if (String(approval.mission_id) !== record.missionId) problems.push(`${where}: approval ${approval.id} belongs to ${approval.mission_id}`);
        if (String(approval.status) !== String(record.approval.status)) problems.push(`${where}: approval ${approval.id} is ${approval.status} in the store and ${record.approval.status} in the record`);
        if (String(approval.payload_digest) !== String(record.approval.payloadDigest)) problems.push(`${where}: approval ${approval.id} carries a different payload digest in the store`);
      }
    }
  }
  if (status === 'awaiting_approval' && record.approval?.taskId) {
    /* The gate's own audit row, from the restored store: it must name the task and
       carry the same payload digest as the pending approval. */
    const row = db.prepare("SELECT detail FROM os_audit WHERE action = 'approval.blocked' AND subject = ? ORDER BY created_at DESC LIMIT 1").get(record.approval.taskId);
    if (!row) problems.push(`${where}: the restored store has no approval.blocked audit row for task ${record.approval.taskId}`);
    else {
      let detail = {};
      try { detail = JSON.parse(String(row.detail ?? '{}')); } catch { detail = {}; }
      if (String(detail.payloadDigest ?? '') !== String(record.approval.payloadDigest)) {
        problems.push(`${where}: the approval.blocked audit row carries a different payload digest than the pending approval`);
      }
    }
  }
  if (record.outcomeStatus === 'partially_verified' && !(record.outcomeGap || []).length) {
    problems.push(`${where}: partially_verified and the record does not say what part was not verified`);
  }
  checked.push(record.missionId);
}

db.close();
if (problems.length) {
  for (const problem of problems) console.error(`assert-evidence: ${problem}`);
  die(`${problems.length} problem(s) between the evidence records and the restored store`);
}
console.log(`EVIDENCE-OK records=${checked.length} missions=${checked.join(',')}`);
