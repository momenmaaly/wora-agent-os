/**
 * The ledger keyed by defect type: the same kind of failure is findable from a
 * different mission, on a different repo, in a different block.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyDefect, DEFECT_TYPES, unknownClusters } from './defect-type.js';
import { failureBrief, ledgerSummary, priorAttemptsOfType, recordAttempt, type AttemptRecord } from './attempt-ledger.js';

const base = { mission: 'm1', attempt: 1, diff: '--- a/x\n+++ b/x', verdict: 'degraded' as const, block: 'block-1', at: '2026-12-07T22:00:00Z' };

test('each failure lands in a stable defect type, and an unmatched one stays unknown', () => {
  assert.equal(classifyDefect({ failureReason: 'Cannot find module ./helper.mjs' }), 'runtime-dependency-absent');
  assert.equal(classifyDefect({ failureReason: 'targeted test timed out after 60000ms' }), 'timeout-under-load');
  assert.equal(classifyDefect({ failureReason: 'x is not a function' }), 'interface-mismatch');
  assert.equal(classifyDefect({ failureReason: 'expected [] to be undefined on an empty array' }), 'missing-edge-guard');
  assert.equal(classifyDefect({ failureReason: 'the test asserts the implementation' }), 'test-asserts-implementation');
  assert.equal(classifyDefect({ failureReason: 'something nobody has a name for' }), 'unknown');
  assert.equal(classifyDefect({}), 'unknown');
  assert.ok(!(DEFECT_TYPES as readonly string[]).includes('patch-format'), 'a gate refusal is not a defect type');
  assert.ok(!(DEFECT_TYPES as readonly string[]).includes('protected-write'), 'a gate refusal is not a defect type');
});

test('a gate refusal is recorded as a verdict, never as a defect type', () => {
  const record = recordAttempt({ ...base, verdict: 'rejected', gateCode: 'protected_write', signals: { failureReason: 'refused: protected_write:test/add.test.mjs' } });
  assert.equal(record.defectType, null);
  assert.equal(record.verdict, 'rejected');
  assert.equal(record.gateCode, 'protected_write');
  assert.match(record.rawFailureReason ?? '', /protected_write/u, 'the raw reason is kept even when it is not classified');
  const summary = ledgerSummary([record]);
  assert.equal(summary.rejected, 1);
  assert.deepEqual(summary.byType, {}, 'a refusal must not appear as a defect attempt');
});

test('a second mission on another repo and block finds the first failure by type alone', () => {
  const records: AttemptRecord[] = [
    recordAttempt({ ...base, repo: 'fixture-add', workspaceId: 'w1', signals: { failureReason: 'Patch did not apply cleanly: cannot find file to patch' } }),
    recordAttempt({ ...base, mission: 'm2', repo: 'fixture-slice', workspaceId: 'w2', block: 'block-2', at: '2026-12-08T02:00:00Z', signals: { failureReason: 'cannot find file to patch in src/slice.mjs' } }),
  ];
  assert.equal(records[0]!.defectType, 'unknown', 'an unmatched reason is not guessed into patch-format');
  const typed: AttemptRecord[] = [
    recordAttempt({ ...base, repo: 'fixture-add', signals: { failureReason: 'Cannot find module ./helper.mjs' } }),
    recordAttempt({ ...base, mission: 'm2', repo: 'fixture-slice', block: 'block-2', at: '2026-12-08T02:00:00Z', signals: { failureReason: 'Cannot find module ./slice-helper.mjs' } }),
  ];
  const found = priorAttemptsOfType(typed, 'runtime-dependency-absent');
  assert.equal(found.length, 2);
  assert.equal(found[0]!.block, 'block-2', 'newest first');
  assert.equal(found[1]!.repo, 'fixture-add', 'found from the other repo');
  const brief = failureBrief(typed, 'runtime-dependency-absent', { excludeMission: 'm2' });
  assert.equal(brief.length, 1);
  assert.match(brief[0]!, /block-1 attempt 1/u, 'the reader is handed the earlier attempt, not its own');
});

test('the summary keeps passed and failed apart per type and reports the unknown tail', () => {
  const records = [
    recordAttempt({ ...base, defectType: 'interface-mismatch', verdict: 'degraded' }),
    recordAttempt({ ...base, attempt: 2, defectType: 'interface-mismatch', verdict: 'converged' }),
    recordAttempt({ ...base, attempt: 3, signals: { failureReason: 'nobody has named this one' } }),
  ];
  const summary = ledgerSummary(records);
  assert.deepEqual(summary.byType['interface-mismatch'], { attempts: 2, passed: 1, failed: 1 });
  assert.equal(summary.unknown, 1, 'the honest tail is a number, not a silence');
});

test('repeated raw reasons under unknown are the case for a new type', () => {
  const records = [
    recordAttempt({ ...base, signals: { failureReason: 'the fixture has no package.json' } }),
    recordAttempt({ ...base, attempt: 2, signals: { failureReason: 'the fixture has no package.json' } }),
    recordAttempt({ ...base, attempt: 3, signals: { failureReason: 'something else entirely' } }),
  ];
  const clusters = unknownClusters(records);
  assert.equal(clusters[0]!.reason, 'the fixture has no package.json');
  assert.equal(clusters[0]!.count, 2);
});
