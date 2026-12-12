import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidateLogLines } from './candidate-log.js';

const base = { missionId: 'msn_1', taskId: 'tsk_1', tool: 'code.repair' };

test('a task that cannot draw candidates still prints, and says why', () => {
  const lines = candidateLogLines({ ...base, tool: 'cloud.exec', record: null });
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /fanout=not-applicable/u);
  assert.match(lines[0]!, /tool=cloud\.exec/u);
});

test('a skipped fan-out prints its reason, and an errored one prints the error', () => {
  assert.match(candidateLogLines({ ...base, record: { considered: 0, skipped: 'the task needs an approval' } })[0]!, /fanout=skipped.*approval/u);
  assert.match(candidateLogLines({ ...base, record: { considered: 0, error: 'candidate fan-out threw: x' } })[0]!, /fanout=errored.*threw/u);
});

test('every candidate prints: winner, loser with stage, one that never ran, one dropped before draw', () => {
  const lines = candidateLogLines({ ...base, record: {
    considered: 3, maxConcurrency: 2, winner: { id: 'c1' }, landing: { applied: true },
    dropped: ['draw 4 repeated draw 1'],
    candidates: [
      { id: 'c1', ok: true, reason: 'verified', stage: 'verified' },
      { id: 'c2', ok: false, reason: 'tests still failing\nline two', stage: 'verify' },
      { id: 'c3', ok: false, reason: 'not run: an earlier candidate already proved itself', rejectedBeforeRun: 'an earlier candidate already proved itself' },
    ],
  } });
  assert.match(lines[0]!, /fanout=ran considered=3 maxConcurrency=2 winner=c1 landed=yes/u);
  assert.ok(lines.some((l) => /id=- .*stage=dropped-before-draw.*repeated draw 1/u.test(l)));
  assert.ok(lines.some((l) => /id=c2 ok=no stage=verify reason=tests still failing line two/u.test(l)));
  assert.ok(lines.some((l) => /id=c3 ok=no stage=not-run reason=an earlier candidate/u.test(l)));
  assert.ok(lines.some((l) => /id=c1 ok=yes/u.test(l)));
  assert.ok(lines.every((l) => !l.includes('\n')));
});

test('a reason that carries a secret is redacted', () => {
  const lines = candidateLogLines({ ...base, record: { considered: 2, winner: null, landing: { applied: false }, candidates: [{ id: 'c1', ok: false, reason: 'failed with token ghp_abcdefghijklmnopqrstuvwxyz0123456789', stage: 'verify' }] } });
  assert.ok(!lines.join('\n').includes('ghp_abcdefghijklmnopqrstuvwxyz0123456789'));
});
