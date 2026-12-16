/**
 * The per-test JSON is written by the run, not parsed out of its log.
 *
 * The 15 December export had 147 failing-test occurrences and 73 of them carried no
 * exception type and no in-repo frame, because those came from the runner's "failing
 * tests:" list, which repeats a test's name without its detail block. A second reporter
 * on the same run has the error object itself, so nothing has to be inferred from text.
 *
 * What these tests pin:
 *  - one row per test, pass and fail, with the fields the export was missing;
 *  - the exception's own name and code, and the innermost frame that belongs to the repo;
 *  - a group that failed only because its children failed is marked aggregate, so it is
 *    never counted as a separate defect;
 *  - the run's exit code and its normal output are unchanged - the reporter adds an
 *    artifact and must not be able to turn a green run red.
 *
 * The reporter is run against a fixture in a temp directory, through the same node
 * binary running this file, with WORA_TEST_REPO_ROOT set to that directory so the frame
 * lookup has a repo to be inside of.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPORTER = path.join(HERE, '..', 'scripts', 'test-json-reporter.mjs');

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-test-json-'));
const FIXTURE = path.join(TMP, 'fixture.test.mjs');
const OUT = path.join(TMP, 'results.jsonl');

const FIXTURE_SOURCE = [
  "import test from 'node:test';",
  "import assert from 'node:assert/strict';",
  "test('passes here', () => { assert.equal(1, 1); });",
  "test('throws a TypeError', () => { throw new TypeError('boom: detail'); });",
  "test('fails an assertion', () => { assert.equal(2, 3, 'two is not three'); });",
  "test('group with a failing child', async (t) => { await t.test('inner fails', () => { throw new Error('inner-bad'); }); });",
  '',
].join('\n');

const THROW_LINE = FIXTURE_SOURCE.split('\n').findIndex((l) => l.includes('boom: detail')) + 1;
const ASSERT_LINE = FIXTURE_SOURCE.split('\n').findIndex((l) => l.includes('two is not three')) + 1;
const INNER_LINE = FIXTURE_SOURCE.split('\n').findIndex((l) => l.includes('inner-bad')) + 1;

// The child run's result, kept loose on purpose: spawnSync's overloads tie the return type
// to the encoding, and only status and the captured output are read here.
let run: any;
let rows: any[] = [];

before(() => {
  writeFileSync(FIXTURE, FIXTURE_SOURCE, 'utf8');
  // node sets NODE_TEST_CONTEXT in the environment of anything a test spawns, so that a
  // child process reports to the runner. A child asked to run files itself refuses:
  // "node:test run() is being called recursively within a test file". This child is a
  // whole separate run, so the marker goes.
  const env: NodeJS.ProcessEnv = { ...process.env, WORA_TEST_REPO_ROOT: TMP };
  delete env['NODE_TEST_CONTEXT'];
  run = spawnSync(
    process.execPath,
    [
      '--test',
      '--test-reporter=spec',
      '--test-reporter-destination=stdout',
      `--test-reporter=${REPORTER}`,
      `--test-reporter-destination=${OUT}`,
      FIXTURE,
    ],
    // The child is a whole node run of its own, and the suite runs many files at once: 60 s was
    // enough alone and not enough under load, so all seven tests in this file failed together
    // whenever the box was busy. The failure named "no rows were written", which described the
    // symptom. A longer wall and a named cause is the fix: a killed child says it was killed.
    { encoding: 'utf8', env, timeout: 240_000 },
  );
  rows = existsSync(OUT)
    ? readFileSync(OUT, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
});

after(() => {
  rmSync(TMP, { recursive: true, force: true });
});

const tests = () => rows.filter((r) => r.type === 'test');
const byName = (name: string) => tests().find((r) => r.name === name);

test('the reporter writes a file without changing the run result or its normal output', () => {
  // The fixture fails three leaf tests, so the run must still exit non-zero: a reporter
  // that swallowed a failure would be worse than no reporter.
  assert.notEqual(run.status, 0, 'the run must still exit non-zero when a test fails');
  if (run.signal || run.error) {
    assert.fail(`the child run did not finish: signal ${String(run.signal)}, error ${String(run.error?.message ?? run.error)}; stderr: ${String(run.stderr).slice(0, 500)}`);
  }
  assert.ok(rows.length > 0, `no rows were written; stderr: ${String(run.stderr).slice(0, 500)}`);
  // The spec reporter still produced its normal output on stdout.
  assert.match(String(run.stdout), /throws a TypeError/);
});

test('the file opens with a run row and closes with a summary whose counts match its rows', () => {
  assert.equal(rows[0].type, 'run');
  assert.equal(rows[0].schema, 1);
  assert.equal(rows[0].repo_root, TMP);
  const last = rows[rows.length - 1];
  assert.equal(last.type, 'summary');
  assert.equal(last.tests, tests().length);
  assert.equal(last.passed, tests().filter((r) => r.outcome === 'pass').length);
  assert.equal(last.failed, tests().filter((r) => r.outcome === 'fail').length);
  assert.equal(last.aggregates, tests().filter((r) => r.aggregate).length);
});

test('a passing test is a pass row with no exception and its own location', () => {
  const row = byName('passes here');
  assert.ok(row, 'no row for the passing test');
  assert.equal(row.outcome, 'pass');
  assert.equal(row.aggregate, false);
  assert.equal(row.exception, null);
  assert.equal(row.file, 'fixture.test.mjs');
  assert.equal(row.line, 3);
  assert.equal(row.node_id, 'passes here');
});

test('a thrown error keeps its own name and message, and the innermost in-repo frame', () => {
  const row = byName('throws a TypeError');
  assert.ok(row, 'no row for the throwing test');
  assert.equal(row.outcome, 'fail');
  assert.equal(row.exception.name, 'TypeError');
  assert.equal(row.exception.message, 'boom: detail');
  assert.equal(row.exception.failure_type, 'testCodeFailure');
  // A plain throw has no code of its own. The runner wraps every failure in an Error whose
  // code is ERR_TEST_FAILURE, which says only "a test failed" and would make every thrown
  // error look like the same class, so it must never become the exception's code.
  assert.equal(row.exception.code, null);
  assert.ok(row.exception.first_in_repo_frame, 'no in-repo frame was found');
  assert.equal(row.exception.first_in_repo_frame.file, 'fixture.test.mjs');
  assert.equal(
    row.exception.first_in_repo_frame.line,
    THROW_LINE,
    'the frame must point at the line that threw',
  );
});

test('a failed assertion keeps its code, so two failures can be told apart by class', () => {
  const row = byName('fails an assertion');
  assert.ok(row, 'no row for the asserting test');
  assert.equal(row.exception.name, 'AssertionError');
  assert.equal(row.exception.code, 'ERR_ASSERTION');
  assert.equal(row.exception.message, 'two is not three');
  assert.equal(row.exception.first_in_repo_frame.line, ASSERT_LINE);
});

test('a subtest is named with its parent, and the group it fails is marked aggregate', () => {
  const inner = byName('inner fails');
  assert.ok(inner, 'no row for the failing subtest');
  assert.deepEqual(inner.ancestors, ['group with a failing child']);
  assert.equal(inner.node_id, 'group with a failing child > inner fails');
  assert.equal(inner.exception.message, 'inner-bad');
  assert.equal(inner.exception.first_in_repo_frame.line, INNER_LINE);

  const group = byName('group with a failing child');
  assert.ok(group, 'no row for the group');
  assert.equal(group.outcome, 'fail');
  assert.equal(
    group.aggregate,
    true,
    'a group that failed only because its children failed is not a separate defect',
  );
  assert.equal(group.exception.failure_type, 'subtestsFailed');
});

test('no row is a group counted twice as a test of its own', () => {
  const leaves = tests().filter((r) => !r.aggregate);
  assert.equal(leaves.length, 4, 'four leaf tests: one pass, three fails');
  assert.equal(leaves.filter((r) => r.outcome === 'pass').length, 1);
  assert.equal(leaves.filter((r) => r.outcome === 'fail').length, 3);
});
