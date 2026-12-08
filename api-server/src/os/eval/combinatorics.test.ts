/**
 * Field 2.3, one family end to end: generated problems, a record as section 2
 * defines it, a checker with a version, and the test that matters - a wrong
 * answer is caught by a method that does not share the generator's.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertUsableProblem, checkerHasVersion, type ProblemRecord } from './problem-record.js';
import { answerFor, closedFormCount, generateProblems, promptFor } from './combinatorics-generator.js';
import { COMBINATORICS_CHECKER_VERSION, MAX_ENUMERABLE_N, check, enumerateCount, parseProblem } from './combinatorics-checker.js';

test('every generated problem is a usable record with a versioned checker', () => {
  const problems = generateProblems({ seed: 7, count: 20 });
  assert.equal(problems.length, 20);
  for (const problem of problems) {
    assert.doesNotThrow(() => assertUsableProblem(problem));
    assert.equal(problem.field, 'field2');
    assert.equal(problem.family, 'combinatorics');
    assert.equal(problem.answer_format, 'count');
    assert.equal(problem.checker, COMBINATORICS_CHECKER_VERSION);
    assert.ok(checkerHasVersion(problem.checker), `${problem.checker} must carry a version`);
    assert.equal(problem.held_back, true);
    assert.equal(problem.generator.seed, 7);
    assert.equal(typeof problem.generator.template, 'string');
  }
});

test('the same seed makes the same problems, and a different seed does not', () => {
  const a = generateProblems({ seed: 11, count: 5 }).map((problem) => problem.prompt);
  const b = generateProblems({ seed: 11, count: 5 }).map((problem) => problem.prompt);
  const c = generateProblems({ seed: 12, count: 5 }).map((problem) => problem.prompt);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('the checker accepts the generator\'s answers, by counting them itself', () => {
  for (const problem of generateProblems({ seed: 3, count: 20 })) {
    const result = check(problem, answerFor(problem));
    assert.equal(result.ok, true, `${problem.id}: ${result.reason}`);
    assert.equal(result.counted, answerFor(problem));
  }
});

test('a wrong count is rejected, and the reason names what was enumerated', () => {
  const problem = generateProblems({ seed: 5, count: 1 })[0] as ProblemRecord;
  const right = answerFor(problem);
  const result = check(problem, right + 1);
  assert.equal(result.ok, false);
  assert.match(result.reason, /enumerated \d+ subsets/u);
  assert.equal(result.counted, right);
});

test('an answer counted the wrong way is rejected, where a checker sharing that way would accept it', () => {
  // The plausible wrong method: count every k-subset and forget the "no two
  // consecutive" rule. A checker that shares the generator's assumptions - here,
  // "the count is the binomial of the parameters" - accepts it. The enumeration
  // does not, and the two methods visibly disagree.
  const binomial = (n: number, k: number): number => {
    if (k < 0 || k > n) return 0;
    let out = 1;
    for (let i = 1; i <= k; i += 1) out = (out * (n - k + i)) / i;
    return Math.round(out);
  };
  const problems = generateProblems({ seed: 9, count: 12 });
  let disagreements = 0;
  for (const problem of problems) {
    const n = Number(problem.generator['n']);
    const k = Number(problem.generator['k']);
    const wrong = binomial(n, k);
    const verdict = check(problem, wrong);
    if (wrong !== verdict.counted) disagreements += 1;
    assert.equal(verdict.ok, false, `${problem.id}: counting all k-subsets must not pass`);
  }
  assert.ok(disagreements > 0, 'the two methods must actually disagree somewhere, or this test proves nothing');
  // The honest answer still passes, so the rejection is about the answer.
  assert.ok(problems.every((problem) => check(problem, answerFor(problem)).ok));
});

test('the checker refuses a problem it cannot enumerate instead of trusting a formula', () => {
  const tooLarge: ProblemRecord = {
    ...(generateProblems({ seed: 1, count: 1 })[0] as ProblemRecord),
    prompt: promptFor(MAX_ENUMERABLE_N + 2, 3),
  };
  const result = check(tooLarge, closedFormCount(MAX_ENUMERABLE_N + 2, 3));
  assert.equal(result.ok, false);
  assert.match(result.reason, /above the enumeration limit/u);
  assert.equal(result.counted, null);
});

test('a problem whose checker has no version is not usable', () => {
  const problem = { ...(generateProblems({ seed: 2, count: 1 })[0] as ProblemRecord), checker: 'combinatorics-bruteforce' };
  assert.throws(() => assertUsableProblem(problem), /names no checker version/u);
  assert.equal(checkerHasVersion('combinatorics-bruteforce'), false);
  assert.equal(checkerHasVersion('combinatorics-bruteforce@2'), true);
});

test('the checker reads the problem as stated, not the generator\'s internals', () => {
  const problem = generateProblems({ seed: 4, count: 1 })[0] as ProblemRecord;
  const parsed = parseProblem(problem.prompt);
  assert.deepEqual(parsed, { n: Number(problem.generator['n']), k: Number(problem.generator['k']) });
  assert.equal(enumerateCount(6, 2), 10, 'C(5,2): subsets of {1..6} of size 2 with no two consecutive');
  assert.equal(parseProblem('count the subsets please'), null);
});
