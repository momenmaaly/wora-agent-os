/**
 * Field 2.3 calibration: the rules a recorded pass has to satisfy.
 *
 * Two things are tested here that a green run alone would not show: that a wrong
 * answer is caught (so a pass means something), and that every mismatch with the
 * preregistration is a refusal rather than a warning.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASELINE_SOLVER, closedForm, solve } from './eval/combinatorics-baseline.js';
import { runCalibration, seedCommitment, sha256Hex, verifyPrereg, type Prereg } from './eval/field23-run.js';
import { COMBINATORICS_CHECKER_VERSION } from './eval/combinatorics-checker.js';
import { COMBINATORICS_GENERATOR } from './eval/combinatorics-generator.js';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const repoRoot = path.resolve(apiRoot, '..');
const preregFile = path.join(repoRoot, 'docs/eval/prereg-field2.3-baseline-2026-12-09.json');
const committed = JSON.parse(readFileSync(preregFile, 'utf8')) as Prereg;

const baselineRelative = 'api-server/src/os/eval/combinatorics-baseline.ts';
const baselineSha256 = sha256Hex(readFileSync(path.join(repoRoot, baselineRelative)));
const realHashes: Record<string, string> = {};
for (const relative of Object.keys(committed.pinned_files)) {
  realHashes[relative] = sha256Hex(readFileSync(path.join(repoRoot, relative)));
}

/** The committed prereg with the baseline pinned to the source that is on disk. */
function pinned(): Prereg {
  return { ...committed, baseline_sha256: baselineSha256 };
}

test('the committed prereg verifies against the code and the pinned files', () => {
  const prereg = pinned();
  assert.doesNotThrow(() => verifyPrereg({ prereg, seed: 20261209, fileHashes: realHashes, baselineSha256 }));
  assert.equal(prereg.generator, COMBINATORICS_GENERATOR);
  assert.equal(prereg.checker, COMBINATORICS_CHECKER_VERSION);
  assert.equal(prereg.seed_set.commitment_sha256, seedCommitment(20261209));
});

test('a seed that does not match the commitment is refused', () => {
  const prereg = pinned();
  assert.throws(
    () => verifyPrereg({ prereg, seed: 20261210, fileHashes: realHashes, baselineSha256 }),
    /does not match the commitment/u,
  );
});

test('a checker whose version moved after preregistration is refused', () => {
  const prereg: Prereg = { ...pinned(), checker: 'combinatorics-bruteforce@2' };
  assert.throws(
    () => verifyPrereg({ prereg, seed: 20261209, fileHashes: realHashes, baselineSha256 }),
    /names checker combinatorics-bruteforce@2/u,
  );
});

test('a pinned file whose sha256 changed is refused', () => {
  const prereg = pinned();
  const first = Object.keys(prereg.pinned_files)[0] as string;
  const moved = { ...realHashes, [first]: sha256Hex('the checker was edited after preregistration') };
  assert.throws(
    () => verifyPrereg({ prereg, seed: 20261209, fileHashes: moved, baselineSha256 }),
    /changed after preregistration/u,
  );
});

test('an unpinned baseline, or a different solver, is refused', () => {
  const unpinned: Prereg = { ...committed, baseline_sha256: null };
  assert.throws(
    () => verifyPrereg({ prereg: unpinned, seed: 20261209, fileHashes: realHashes, baselineSha256 }),
    /not pinned in the prereg/u,
  );
  assert.throws(
    () => verifyPrereg({ prereg: pinned(), seed: 20261209, fileHashes: realHashes, baselineSha256: sha256Hex('another solver') }),
    /is not the pinned/u,
  );
});

test('the baseline is accepted on every problem the generator makes under the committed seed', () => {
  const record = runCalibration({
    prereg: pinned(),
    seed: 20261209,
    solver: { id: BASELINE_SOLVER, solve },
    baselineSha256,
    preregSha256: sha256Hex(readFileSync(preregFile)),
    startedAt: '2026-12-09T00:00:00.000Z',
    finishedAt: '2026-12-09T00:00:00.000Z',
    nodeVersion: 'test',
  });
  assert.equal(record.counts.problems, 30);
  assert.equal(record.counts.accepted, 30, JSON.stringify(record.problems.filter((problem) => !problem.accepted)));
  assert.equal(record.score, 1);
  assert.equal(record.threshold_met, true);
  assert.equal(record.verdict, 'calibrated');
  assert.match(record.reading, /not a capability result/u);
});

test('an answer one away from the count is rejected, so a pass is not automatic', () => {
  const offByOne = {
    id: 'baseline-off-by-one@test',
    solve: (prompt: string) => {
      const answer = solve(prompt);
      return { ...answer, answer: answer.answer === null ? null : answer.answer + 1 };
    },
  };
  const record = runCalibration({
    prereg: pinned(),
    seed: 20261209,
    solver: offByOne,
    baselineSha256,
    preregSha256: sha256Hex(readFileSync(preregFile)),
    startedAt: '2026-12-09T00:00:00.000Z',
    finishedAt: '2026-12-09T00:00:00.000Z',
    nodeVersion: 'test',
  });
  assert.equal(record.counts.accepted, 0);
  assert.equal(record.threshold_met, false);
  assert.equal(record.verdict, 'harness-defect');
  assert.match(record.reading, /no reroll/u);
});

test('the same seed makes the same answers twice', () => {
  const run = () => runCalibration({
    prereg: pinned(),
    seed: 20261209,
    solver: { id: BASELINE_SOLVER, solve },
    baselineSha256,
    preregSha256: sha256Hex(readFileSync(preregFile)),
    startedAt: '2026-12-09T00:00:00.000Z',
    finishedAt: '2026-12-09T00:00:00.000Z',
    nodeVersion: 'test',
  });
  assert.deepEqual(run().problems.map((problem) => [problem.prompt, problem.answer]), run().problems.map((problem) => [problem.prompt, problem.answer]));
});

test('the closed form is the family\'s count, checked against a case counted by hand', () => {
  // {1..6}, size 2, no two consecutive: 12,13,14,15,16,24,25,26,35,36,46 = 10.
  assert.equal(closedForm(6, 2), 10);
  assert.equal(closedForm(5, 2), 6);
  assert.equal(closedForm(8, 3), 20);
});
