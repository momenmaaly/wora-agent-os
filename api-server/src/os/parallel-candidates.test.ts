/**
 * Parallel candidates: several repairs for one defect, each verified alone.
 *
 * The rules that must hold are the ones a pass rate depends on: a failing
 * candidate is never a pass, a pass is never blocked by an earlier failure, two
 * candidates never write the same workspace at once, and every loser is kept
 * with its reason.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidateSummary, runParallelCandidates, type CandidateSpec } from './parallel-candidates.js';

const spec = (id: string, repo = 'fixture-add'): CandidateSpec => ({ id, toolInput: { repoPath: repo, patch: `# ${id}` } });

test('the first candidate that verifies wins, and every loser keeps its reason', async () => {
  const result = await runParallelCandidates({
    candidates: [spec('c1'), spec('c2'), spec('c3')],
    isolation: (candidate) => String(candidate.toolInput['repoPath']),
    run: async (candidate) => candidate.id === 'c2'
      ? { ok: true, reason: 'targeted and regression tests passed' }
      : { ok: false, reason: `${candidate.id} patch did not apply` },
  });
  assert.equal(result.winner?.id, 'c2', 'a passing candidate must win even though an earlier one failed');
  assert.equal(result.considered, 3);
  assert.deepEqual(result.outcomes.map((outcome) => [outcome.id, outcome.ok]), [['c1', false], ['c2', true], ['c3', false]]);
  assert.match(result.outcomes[0]!.reason, /did not apply/u, 'the loser keeps the reason it failed');
  assert.equal(candidateSummary(result).length, 3);
});

test('nothing that fails its own verification is ever reported as a pass', async () => {
  const result = await runParallelCandidates({
    candidates: [spec('c1'), spec('c2')],
    isolation: (candidate) => String(candidate.toolInput['repoPath']),
    run: async () => ({ ok: false, reason: 'targeted tests failed after the patch' }),
  });
  assert.equal(result.winner, null, 'no pass means no winner, even when every candidate ran');
  assert.equal(result.outcomes.every((outcome) => outcome.ok === false), true);
  assert.ok(result.outcomes.every((outcome) => outcome.reason.length > 0));
});

test('a candidate that throws is a failure with the error, never a pass', async () => {
  const result = await runParallelCandidates({
    candidates: [spec('c1')],
    isolation: (candidate) => String(candidate.toolInput['repoPath']),
    run: async () => { throw new Error('patch(1) exited 1'); },
  });
  assert.equal(result.winner, null);
  assert.equal(result.outcomes[0]!.ok, false);
  assert.match(result.outcomes[0]!.reason, /patch\(1\) exited 1/u);
});

test('two candidates never write the same workspace at the same time', async () => {
  let active = 0;
  let maxActive = 0;
  const result = await runParallelCandidates({
    candidates: [spec('c1'), spec('c2'), spec('c3'), spec('c4')],
    isolation: () => 'fixture-add',
    concurrency: 4,
    run: async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return { ok: true };
    },
  });
  assert.equal(maxActive, 1, 'four candidates on one workspace must serialise');
  assert.ok(result.winner);
});

test('different workspaces do run in parallel, up to the concurrency limit', async () => {
  let active = 0;
  let maxActive = 0;
  await runParallelCandidates({
    candidates: [spec('c1', 'a'), spec('c2', 'b'), spec('c3', 'c'), spec('c4', 'd')],
    isolation: (candidate) => String(candidate.toolInput['repoPath']),
    concurrency: 3,
    run: async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return { ok: false, reason: 'failed' };
    },
  });
  assert.equal(maxActive, 3, 'three candidates on three workspaces must overlap, and never more than the limit');
});

test('a candidate refused before it runs is recorded and never occupies a slot', async () => {
  let ran = 0;
  const result = await runParallelCandidates({
    candidates: [spec('c1'), spec('c2')],
    isolation: (candidate) => String(candidate.toolInput['repoPath']),
    reject: (candidate) => candidate.id === 'c1' ? 'protected_write:test/add.test.mjs' : null,
    run: async () => { ran += 1; return { ok: true }; },
  });
  assert.equal(ran, 1, 'a refused candidate must not run');
  assert.equal(result.outcomes[0]!.id, 'c1');
  assert.equal(result.outcomes[0]!.rejectedBeforeRun, 'protected_write:test/add.test.mjs');
  assert.equal(result.winner?.id, 'c2');
});

test('a duplicate candidate id is considered once', async () => {
  let ran = 0;
  const result = await runParallelCandidates({
    candidates: [spec('c1'), spec('c1')],
    isolation: () => 'fixture-add',
    run: async () => { ran += 1; return { ok: false, reason: 'failed' }; },
  });
  assert.equal(ran, 1);
  assert.equal(result.considered, 1);
});
