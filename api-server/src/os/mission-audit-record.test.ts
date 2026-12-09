/**
 * The record is only worth having if an incomplete one is refused. These pin the
 * rules that matter: what was attempted, what ran, what came out, the join by id,
 * and that partially_verified carries its own explanation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertEvidenceRecord, type MissionAuditRecord } from './mission-audit-record.js';

const complete = (): MissionAuditRecord => ({
  version: 1,
  workspaceId: 'window',
  missionId: 'msn_one',
  backlogId: 'bkl_one',
  masterId: 'mmn_one',
  objective: 'Summarize the queued item',
  missionStatus: 'completed',
  outcomeStatus: 'verified',
  outcomeGap: [],
  tasks: [{ id: 'tsk_one', title: 'Analyze', status: 'completed', tool: 'text.extract_summary' }],
  runs: [{ id: 'run_one', taskId: 'tsk_one', status: 'completed', attempt: 1 }],
  artifact: { id: 'art_one', name: 'report.md', kind: 'report', sha256: 'a'.repeat(64), bytes: 12 },
  verifications: [{ id: 'ver_one', result: 'passed' }],
  failure: null,
  approval: null,
  authorization: null,
  attempts: [],
  generatedAt: '2026-12-09T00:00:00.000Z',
});

test('a complete record has no problems', () => {
  assert.deepEqual(assertEvidenceRecord(complete()), []);
});

test('a record with no mission is refused', () => {
  assert.deepEqual(assertEvidenceRecord(null), ['no evidence record could be built for this mission']);
});

test('a record that does not say what was attempted is refused', () => {
  assert.match(assertEvidenceRecord({ ...complete(), objective: '   ' }).join(' '), /what was attempted/u);
});

test('a record with no artifact is refused', () => {
  assert.match(assertEvidenceRecord({ ...complete(), artifact: null }).join(' '), /what came out/u);
});

test('a record with no runs is refused', () => {
  assert.match(assertEvidenceRecord({ ...complete(), runs: [] }).join(' '), /what ran/u);
});

test('a record not joined to the queue is refused', () => {
  assert.match(assertEvidenceRecord({ ...complete(), backlogId: null }).join(' '), /joined to the queue/u);
});

test('partially_verified without saying what was not verified is refused', () => {
  const record = { ...complete(), outcomeStatus: 'partially_verified', outcomeGap: [] };
  assert.match(assertEvidenceRecord(record).join(' '), /does not say what part was not verified/u);
});

test('partially_verified that names the gap is accepted', () => {
  const record = { ...complete(), outcomeStatus: 'partially_verified', outcomeGap: ['adaptive-branch-gap: no executable branch'] };
  assert.deepEqual(assertEvidenceRecord(record), []);
});

/* Stage 5: the two paths where nothing came out must read as what they are. */
const failed = (): MissionAuditRecord => ({
  ...complete(), missionStatus: 'failed', outcomeStatus: 'unverified', artifact: null,
  tasks: [{ id: 'tsk_one', title: 'Analyze', status: 'failed', tool: 'text.extract_summary' }],
  runs: [
    { id: 'run_one', taskId: 'tsk_one', status: 'retrying', attempt: 1 },
    { id: 'run_two', taskId: 'tsk_one', status: 'failed', attempt: 2 },
  ],
  failure: { reason: 'Review failed: the output did not answer the objective', attempts: 2, maxAttempts: 2, lastRunId: 'run_two', lastRunStatus: 'failed', failedTaskId: 'tsk_one' },
});

test('a failed mission with a recorded reason is a complete record, with no artifact', () => {
  assert.deepEqual(assertEvidenceRecord(failed()), []);
});

test('a failed mission with no failure block is refused', () => {
  assert.match(assertEvidenceRecord({ ...failed(), failure: null }).join(' '), /carries no failure block/u);
});

test('a failed mission with an empty reason is refused, so failed never excuses a missing record', () => {
  const record = { ...failed(), failure: { ...failed().failure!, reason: '   ' } };
  assert.match(assertEvidenceRecord(record).join(' '), /does not say why/u);
});

test('a completed mission with no artifact is still refused', () => {
  assert.match(assertEvidenceRecord({ ...complete(), artifact: null }).join(' '), /what came out/u);
});

test('a mission waiting at the gate must name the approval it is waiting for', () => {
  const waiting = { ...complete(), missionStatus: 'awaiting_approval', outcomeStatus: 'unverified', artifact: null,
    tasks: [{ id: 'tsk_one', title: 'Push the patch', status: 'blocked', tool: 'code.push' }] } as MissionAuditRecord;
  assert.match(assertEvidenceRecord(waiting).join(' '), /does not name the approval/u);
  const named = { ...waiting, approval: { id: 'apr_one', status: 'pending', toolId: 'code.push', actionClass: 'C', payloadDigest: 'b'.repeat(64), taskId: 'tsk_one' }, authorization: { agentId: 'agt_one', agentName: 'Release Engineer', tools: ['code.push'], permissions: ['workspace:write'] } } as MissionAuditRecord;
  assert.deepEqual(assertEvidenceRecord(named), []);
});

/* Stage 5: an item that took more than one attempt has to say so. */
test('an item that succeeded on a different plan than its first attempt must say so', () => {
  const record = { ...complete(), attempts: [
    { missionId: 'msn_one', tools: ['web.fetch_read'], status: 'failed', reason: 'UNSAFE_PORT', attempts: 1, differedFromFirst: false },
    { missionId: 'msn_two', tools: ['text.extract_summary'], status: 'completed', reason: '', attempts: 1, differedFromFirst: false },
  ] };
  assert.match(assertEvidenceRecord(record).join(' '), /succeeded on a different plan/u);
});

test('an item that names the difference between attempts is accepted', () => {
  const record = { ...complete(), attempts: [
    { missionId: 'msn_one', tools: ['web.fetch_read'], status: 'failed', reason: 'UNSAFE_PORT', attempts: 1, differedFromFirst: false },
    { missionId: 'msn_two', tools: ['text.extract_summary'], status: 'completed', reason: '', attempts: 1, differedFromFirst: true },
  ] };
  assert.deepEqual(assertEvidenceRecord(record), []);
});

test('an attempt that does not say what ran is refused', () => {
  const record = { ...complete(), attempts: [
    { missionId: 'msn_one', tools: [], status: 'failed', reason: 'UNSAFE_PORT', attempts: 1, differedFromFirst: false },
    { missionId: 'msn_two', tools: ['text.extract_summary'], status: 'completed', reason: '', attempts: 1, differedFromFirst: true },
  ] };
  assert.match(assertEvidenceRecord(record).join(' '), /attempt msn_one does not say what ran/u);
});
