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
  runs: [{ id: 'run_one', taskId: 'tsk_one', status: 'completed' }],
  artifact: { id: 'art_one', name: 'report.md', kind: 'report', sha256: 'a'.repeat(64), bytes: 12 },
  verifications: [{ id: 'ver_one', result: 'passed' }],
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
