/**
 * Candidate generation: several draws, each gated before it may run.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateCandidates } from './candidate-generation.js';

const base = {
  workspaceId: 'wora-candidates', objective: 'Repair the defect in src/add.mjs', tool: 'code.repair',
};

test('three draws become three candidates, each with its own id and rationale', async () => {
  const result = await generateCandidates({
    ...base, count: 3,
    draw: async ({ index }) => ({ input: { patch: `patch-${index}`, defect: 'add', testPath: 'test/add.test.mjs' }, rationale: `attempt ${index}`, provider: 'test', model: 'test' }),
  });
  assert.equal(result.candidates.length, 3);
  assert.deepEqual(result.candidates.map((candidate) => candidate.id), ['cand1', 'cand2', 'cand3']);
  assert.deepEqual(result.dropped, []);
});

test('a draw that fails a gate is dropped with its reason, never repaired into a candidate', async () => {
  const result = await generateCandidates({
    ...base, count: 3,
    draw: async ({ index }) => index === 0
      ? { input: { patch: '--- a/test/add.test.mjs\n+++ b/test/add.test.mjs', defect: 'add', testPath: 'test/add.test.mjs' } }
      : index === 1
        ? { input: { patch: 'x' } }
        : { input: { patch: '--- a/src/add.mjs\n+++ b/src/add.mjs', defect: 'add', testPath: 'test/add.test.mjs' } },
  });
  assert.equal(result.candidates.length, 1, 'only the clean candidate survives');
  assert.equal(result.candidates[0]!.id, 'cand3');
  assert.equal(result.dropped.length, 2);
  assert.match(result.dropped[0]!, /protected_write:test\/add\.test\.mjs/u);
  assert.match(result.dropped[1]!, /missing_required/u);
});

test('identical draws are collapsed so the same patch is not paid for twice', async () => {
  const result = await generateCandidates({
    ...base, count: 3,
    draw: async () => ({ input: { patch: '--- a/src/add.mjs\n+++ b/src/add.mjs', defect: 'add', testPath: 'test/add.test.mjs' } }),
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.dropped.filter((line) => /identical to an earlier candidate/u.test(line)).length, 2);
});

test('a drawer that throws is a dropped candidate, not a failed generation', async () => {
  const result = await generateCandidates({
    ...base, count: 2,
    draw: async ({ index }) => { if (index === 0) throw new Error('provider HTTP 503'); return { input: { patch: 'p', defect: 'add', testPath: 'test/add.test.mjs' } }; },
  });
  assert.equal(result.candidates.length, 1);
  assert.match(result.dropped[0]!, /provider HTTP 503/u);
});
