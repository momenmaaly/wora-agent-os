import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const { EVAL_HARNESS_VERSION, freezeEvalSuite, loadFrozenSuite, runEvalSuite, compareEvalRuns, evalScorecard, listEvalRuns } = await import('./eval-harness.js');
const { getOsDb } = await import('./db.js');

function makeSuite(items: unknown[], name = 'unit-suite'): string {
  const dir = mkdtempSync(join(tmpdir(), 'wora-eval-'));
  writeFileSync(join(dir, 'suite.json'), JSON.stringify({ name, version: 1, items }));
  return dir;
}

test('freezing records a tree hash and loading the unchanged suite returns it', () => {
  const dir = makeSuite([{ id: 'ok', command: 'true' }]);
  const frozen = freezeEvalSuite(dir);
  assert.equal(frozen.name, 'unit-suite');
  assert.match(frozen.treeHash, /^[0-9a-f]{64}$/);
  const loaded = loadFrozenSuite(dir);
  assert.equal(loaded.treeHash, frozen.treeHash);
  assert.equal(loaded.items.length, 1);
});

test('a suite edited after freezing is refused instead of silently rescored', () => {
  const dir = makeSuite([{ id: 'ok', command: 'true' }]);
  freezeEvalSuite(dir);
  const definition = JSON.parse(readFileSync(join(dir, 'suite.json'), 'utf8'));
  definition.items[0].command = 'false';
  writeFileSync(join(dir, 'suite.json'), JSON.stringify(definition));
  assert.throws(() => loadFrozenSuite(dir), /frozen suite changed/u);
});

test('an unfrozen suite is refused', () => {
  const dir = makeSuite([{ id: 'ok', command: 'true' }]);
  assert.throws(() => loadFrozenSuite(dir), /not frozen/u);
});

test('a run executes every item, keeps the raw output and records the verdict', () => {
  const dir = makeSuite([
    { id: 'passes', command: 'echo fine' },
    { id: 'fails-as-expected', command: 'exit 3', expectExit: 3 },
    { id: 'fails-unexpectedly', command: 'echo broken; exit 1' },
  ]);
  freezeEvalSuite(dir);
  const run = runEvalSuite({ workspaceId: 'ws-eval-test', suiteDir: dir, kind: 'smoke', commit: 'deadbeef' });
  assert.equal(run.summary.harnessVersion, EVAL_HARNESS_VERSION);
  assert.equal(run.summary.total, 3);
  assert.equal(run.summary.passed, 2);
  assert.equal(run.summary.verdict, 'fail');
  assert.equal(run.summary.commit, 'deadbeef');
  assert.match(run.suiteVersion, /^unit-suite@[0-9a-f]{16}$/u);
  const unexpected = run.results.find((row: { id: string }) => row.id === 'fails-unexpectedly');
  assert.ok(unexpected, 'the failing item must be present in the run results');
  assert.equal(unexpected.status, 'failed');
  const stored = getOsDb().prepare('SELECT COUNT(*) AS n FROM os_benchmark_runs WHERE id = ?').get(run.id) as { n: number };
  assert.equal(Number(stored.n), 1);
  const card = evalScorecard(run);
  assert.match(card, /verdict: \*\*fail\*\*/u);
  assert.match(card, /fails-unexpectedly/u);
  assert.equal(listEvalRuns('ws-eval-test').length, 1);
});

function seedRun(id: string, score: number, failing: string[]): void {
  const results = ['a', 'b'].map((item) => ({ id: item, status: failing.includes(item) ? 'failed' : 'passed', exitCode: failing.includes(item) ? 1 : 0, seconds: 0.1, output: '' }));
  const summary = { harnessVersion: EVAL_HARNESS_VERSION, kind: 'selfimprove', commit: '', seeds: [], suite: 'seed', suiteHash: 'x', total: 2, passed: 2 - failing.length, failed: failing.length, score, verdict: failing.length ? 'fail' : 'pass', startedAt: '', finishedAt: '', seconds: 0.2 };
  getOsDb().prepare('INSERT INTO os_benchmark_runs (id, workspace_id, suite_version, results, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, 'ws-compare', 'seed@x', JSON.stringify(results), JSON.stringify(summary), new Date().toISOString());
}

test('a candidate inside the noise band is inconclusive, not a win', () => {
  seedRun('base-1', 0.9, ['b']);
  seedRun('base-2', 0.95, ['b']);
  seedRun('cand-1', 0.93, ['b']);
  const comparison = compareEvalRuns(['base-1', 'base-2'], ['cand-1']);
  assert.equal(comparison.verdict, 'inconclusive');
  assert.equal(comparison.regressions.length, 0);
});

test('an unchanged candidate is inconclusive, not a win and not a loss', () => {
  seedRun('base-5', 1, []);
  seedRun('base-6', 1, []);
  seedRun('cand-4', 1, []);
  const comparison = compareEvalRuns(['base-5', 'base-6'], ['cand-4']);
  assert.equal(comparison.verdict, 'inconclusive');
  assert.equal(comparison.delta, 0);
});

test('a candidate that breaks an item the baseline passed fails regardless of score', () => {
  seedRun('base-3', 0.5, ['b']);
  seedRun('cand-2', 0.5, ['a']);
  const comparison = compareEvalRuns(['base-3'], ['cand-2']);
  assert.equal(comparison.verdict, 'fail');
  assert.deepEqual(comparison.regressions, ['a']);
});

test('a candidate whose worst run beats the best baseline passes', () => {
  seedRun('base-4', 0.5, ['a', 'b']);
  seedRun('cand-3', 1, []);
  const comparison = compareEvalRuns(['base-4'], ['cand-3']);
  assert.equal(comparison.verdict, 'pass');
  assert.equal(comparison.delta, 0.5);
});
