/**
 * The producer has to be able to account for its own count.
 *
 * Block 57 printed 24 failures against block 56's 17 and named two flaky files and one
 * order-dependent file. The five files that had entered the count were inside a bucket that
 * printed a number and no names, so the total was precise, quoted, and untraceable. These tests
 * hold the line that closes that: every failure is in exactly one named category, the categories
 * cover the count by construction, a failure nobody placed is its own visible category, and the
 * count that moves between two blocks says what moved it.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-health-accounting-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';
const { fingerprintOf } = await import('./health-findings.js');
const { classifyFailures, healthDelta, produceHealth, FAILURE_CATEGORIES } = await import('./health-producer.js');
const { resetOsDbForTests } = await import('./db.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

const tap = (entries: Array<{ n: number; title: string; file: string }>): string => [
  'TAP version 13',
  ...entries.flatMap((entry) => [
    `not ok ${entry.n} - ${entry.title}`,
    '  ---',
    '  duration_ms: 2.6',
    `  location: '/home/runner/work/api-server/${entry.file}:12:3'`,
    '  error: |-',
    '    Expected values to be strictly equal:',
    '',
    '    NaN !== 0',
    '  code: ERR_ASSERTION',
    '  ...',
  ]),
  `1..${entries.length}`,
  `# tests ${entries.length}`,
  `# fail ${entries.length}`,
].join('\n');

const A1 = { n: 1, title: 'a one', file: 'src/os/a.test.ts' };
const A2 = { n: 2, title: 'a two', file: 'src/os/a.test.ts' };
const B1 = { n: 3, title: 'b one', file: 'src/os/b.test.ts' };
const C1 = { n: 4, title: 'c one', file: 'src/os/c.test.ts' };
const pass = { code: 0, output: '', timedOut: false };

/**
 * A block whose suite fails in three files: two tests in a.test.ts that pass alone (the file's
 * tests share state), one in b.test.ts that passes alone (a flake), one in c.test.ts that fails
 * alone (a defect).
 */
function runner(options: { suite?: string; alone?: Record<string, { code: number; output: string }> } = {}) {
  const suite = options.suite ?? tap([A1, A2, B1, C1]);
  const alone = options.alone ?? {
    'src/os/a.test.ts': { code: 0, output: '' },
    'src/os/b.test.ts': { code: 0, output: '' },
    'src/os/c.test.ts': { code: 1, output: tap([C1]) },
  };
  return (command: string, args: string[]) => {
    if (command === 'npx' && args[0] === 'tsc') return pass;
    if (command === 'npm' && args[0] === 'test') return { code: 1, output: suite, timedOut: false };
    if (command === 'npm' && args[0] === 'run') return pass;
    if (command === 'npx' && args.includes('--test') && args.length === 3) {
      const file = String(args[2]);
      return { code: alone[file]?.code ?? 0, output: alone[file]?.output ?? '', timedOut: false };
    }
    return pass;
  };
}

test('every measured failure is in exactly one named category, and the categories cover the count', () => {
  const report = produceHealth({
    workspaceId: 'acct-1', commit: 'c1', apiDir: '/home/runner/work/api-server', repoDir: 'repo',
    run: runner(), file: (_failure, _objective, title: string) => `bkl_${title.length}`,
  });

  assert.equal(report.failures, 4, 'the suite named four failing tests');
  assert.deepEqual(report.categories.map((entry) => entry.category), [...FAILURE_CATEGORIES],
    'all four categories are present on every run, including the ones that are empty');
  const sum = report.categories.reduce((total, entry) => total + entry.count, 0);
  assert.equal(sum, report.failures, 'the parts add up to the whole by construction, not by arithmetic on the side');
  assert.equal(report.categories.find((entry) => entry.category === 'unclassified')?.count, 0);

  assert.deepEqual(report.categories.find((entry) => entry.category === 'reproduced')?.files,
    [{ file: 'src/os/c.test.ts', count: 1 }], 'the reproduced bucket names its files');
  assert.deepEqual(report.categories.find((entry) => entry.category === 'order-dependent')?.files,
    [{ file: 'src/os/a.test.ts', count: 2 }], 'two tests failing together and passing alone is one file, named');
  assert.deepEqual(report.categories.find((entry) => entry.category === 'flaky')?.files,
    [{ file: 'src/os/b.test.ts', count: 1 }]);

  // The headline numbers are read from the partition, so they cannot disagree with it.
  assert.equal(report.reproduced, 1);
  assert.equal(report.orderDependent, 2);
  assert.equal(report.flaky, 1);
  assert.equal(report.flakyRecorded, 1, 'the store counter is reported beside the measured count, not instead of it');
});

test('a failure the producer did not place is its own category, named, never summed into the total', () => {
  const placed = { kind: 'test-assertion' as const, file: 'src/os/a.test.ts', test: 'a one', detail: 'NaN !== 0' };
  const forgotten = { kind: 'test-assertion' as const, file: 'src/os/z.test.ts', test: 'z one', detail: 'boom' };
  const classification = classifyFailures({
    failures: [placed, forgotten], reproduced: [placed], orderDependent: [], flaky: [],
  });
  assert.equal(classification.total, 2);
  assert.equal(classification.categories.find((entry) => entry.category === 'unclassified')?.count, 1);
  assert.deepEqual(classification.unclassified, [{ file: 'src/os/z.test.ts', test: 'z one', kind: 'test-assertion' }],
    'the file and the test are named, so a reader can go and look at it');
  assert.deepEqual(classification.categories.find((entry) => entry.category === 'unclassified')?.files,
    [{ file: 'src/os/z.test.ts', count: 1 }]);
});

test('a bucket entry that never reached the count is a stray, and it is visible', () => {
  const counted = { kind: 'test-assertion' as const, file: 'src/os/a.test.ts', test: 'a one', detail: 'NaN !== 0' };
  const uncounted = { kind: 'test-assertion' as const, file: 'src/os/b.test.ts', test: 'b one', detail: 'boom' };
  const classification = classifyFailures({
    failures: [counted], reproduced: [counted, uncounted], orderDependent: [], flaky: [],
  });
  assert.equal(classification.total, 1, 'a failure that is not in the count is not added to it');
  assert.equal(classification.strays.length, 1);
  assert.equal(classification.strays[0]?.file, 'src/os/b.test.ts');
  assert.equal(classification.strays[0]?.category, 'reproduced');
});

test('the delta names which files entered, which left, which changed in place, and whether the code changed', () => {
  const delta = healthDelta(
    { commit: 'c1', at: '2026-12-17T05:00:00Z', failures: 3, files: [{ file: 'src/os/a.test.ts', count: 2 }, { file: 'src/os/gone.test.ts', count: 1 }] },
    { commit: 'c2', at: '2026-12-17T10:00:00Z', failures: 4, files: [{ file: 'src/os/a.test.ts', count: 1 }, { file: 'src/os/new.test.ts', count: 3 }] },
  );
  assert.equal(delta.codeChanged, true, 'two different commits are a code change');
  assert.deepEqual(delta.entered, [{ file: 'src/os/new.test.ts', count: 3 }]);
  assert.deepEqual(delta.left, [{ file: 'src/os/gone.test.ts', count: 1 }]);
  assert.deepEqual(delta.changedInPlace, [{ file: 'src/os/a.test.ts', before: 2, after: 1 }]);
  assert.equal(delta.stayed, 1);
  assert.equal(delta.previousFailures, 3);
  assert.equal(delta.failures, 4);
  assert.equal(delta.unexplained, false);
});

test('a count that moved with nothing to explain it says so instead of reading as understood', () => {
  const sameCommit = healthDelta(
    { commit: 'c1', at: 't1', failures: 2, files: [{ file: 'src/os/a.test.ts', count: 2 }] },
    { commit: 'c1', at: 't2', failures: 5, files: [{ file: 'src/os/a.test.ts', count: 2 }] },
  );
  assert.equal(sameCommit.codeChanged, false);
  assert.equal(sameCommit.unexplained, true,
    'the count moved, the code did not, and no file entered, left or changed: the line cannot explain it');

  const firstBlock = healthDelta(null, { commit: 'c1', at: 't1', failures: 2, files: [{ file: 'src/os/a.test.ts', count: 2 }] });
  assert.equal(firstBlock.previousCommit, null);
  assert.equal(firstBlock.firstMeasurement, true);
  assert.deepEqual(firstBlock.entered, [], 'nothing entered on the only measurement there has been');
  assert.equal(firstBlock.unexplained, false, 'a first block has nothing to compare with, which is not a mystery');
});

test('a second block reports what entered since the first, read from the stored measurement', () => {
  const input = {
    workspaceId: 'acct-2', apiDir: '/home/runner/work/api-server', repoDir: 'repo',
    file: (_failure: unknown, _objective: string, title: string) => `bkl_${title.length}`,
  };
  const first = produceHealth({ ...input, commit: 'c1', run: runner() });
  assert.equal(first.delta.previousCommit, null, 'the first block has no previous measurement');
  assert.equal(first.delta.firstMeasurement, true);
  assert.deepEqual(first.delta.entered, []);
  assert.equal(first.delta.failures, 4);

  const second = produceHealth({
    ...input, commit: 'c2',
    run: runner({
      suite: tap([A1, A2, B1, C1, { n: 5, title: 'd one', file: 'src/os/d.test.ts' }]),
      alone: {
        'src/os/a.test.ts': { code: 0, output: '' },
        'src/os/b.test.ts': { code: 0, output: '' },
        'src/os/c.test.ts': { code: 1, output: tap([C1]) },
        'src/os/d.test.ts': { code: 1, output: tap([{ n: 5, title: 'd one', file: 'src/os/d.test.ts' }]) },
      },
    }),
  });
  assert.equal(second.failures, 5);
  assert.equal(second.delta.previousCommit, 'c1');
  assert.equal(second.delta.codeChanged, true);
  assert.deepEqual(second.delta.entered, [{ file: 'src/os/d.test.ts', count: 1 }],
    'the file that entered the count is named, which is what block 57 could not do');
  assert.deepEqual(second.delta.left, []);
  assert.equal(second.delta.unexplained, false);
  const move = second.delta;
  const deltaSum = move.entered.reduce((sum: number, entry: { count: number }) => sum + entry.count, 0)
    + move.changedInPlace.reduce((sum: number, entry: { after: number; before: number }) => sum + (entry.after - entry.before), 0)
    - move.left.reduce((sum: number, entry: { count: number }) => sum + entry.count, 0);
  assert.equal((move.previousFailures ?? 0) + deltaSum, second.failures, 'entered and changed-in-place account for the whole move');
});
