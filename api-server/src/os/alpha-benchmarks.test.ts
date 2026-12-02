import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-alpha-bench-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');

test('alpha benchmark set covers research, planning, coding and debugging with real code paths', async () => {
  const { runAlphaBenchmarkSuite, ALPHA_BENCHMARK_SUITE_VERSION } = await import('./alpha-benchmarks.js');
  const { listBenchmarkRuns } = await import('./benchmarks.js');
  const run = await runAlphaBenchmarkSuite('alpha-bench-test');
  assert.equal(run.suiteVersion, ALPHA_BENCHMARK_SUITE_VERSION);
  assert.equal(run.summary.total, 4);
  assert.equal(run.summary.passed, 4);
  assert.equal(run.summary.failed, 0);
  assert.deepEqual(run.results.map((entry) => entry.problemClass).sort(), ['coding', 'debugging', 'planning', 'research']);
  assert.ok(run.results.every((entry) => entry.correctness));
  assert.equal(listBenchmarkRuns('alpha-bench-test', 5)[0]?.suiteVersion, ALPHA_BENCHMARK_SUITE_VERSION);
  rmSync(TMP, { recursive: true, force: true });
});
