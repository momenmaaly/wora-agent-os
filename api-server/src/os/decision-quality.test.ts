/**
 * WORA OS — decision-quality benchmark.
 *
 * This suite runs the real catalog, real tools and real independent checks. It
 * compares the contextual policy with fixed and first-compatible baselines on
 * the same fixed cases and reports both wins and non-differences.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-v23-quality-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { runDecisionQualityBenchmark, DECISION_QUALITY_CASES, DECISION_QUALITY_SUITE_VERSION } = await import('./decision-quality.js');
const { ensureSeedAgents } = await import('./registry.js');

const WS = 'wora-v23-quality';
ensureSeedAgents(WS);

test('the fixed suite is inspectable and covers selection, gaps and execution', () => {
  assert.equal(DECISION_QUALITY_SUITE_VERSION, 'wora-decision-quality-v1');
  assert.ok(DECISION_QUALITY_CASES.length >= 10);
  assert.ok(DECISION_QUALITY_CASES.some((entry) => entry.research === 'missing-inputs'));
  assert.ok(DECISION_QUALITY_CASES.some((entry) => entry.research === 'research-required'));
  assert.ok(DECISION_QUALITY_CASES.some((entry) => entry.ordinary === true));
  assert.ok(DECISION_QUALITY_CASES.filter((entry) => entry.execute).length >= 6);
});

test('adaptive policy is never worse than the fixed baseline on the measured suite', async () => {
  const report = await runDecisionQualityBenchmark({ workspaceId: WS, actor: 'test' });
  const adaptive = report.policies.adaptive;
  const fixed = report.policies.fixed;
  const first = report.policies['first-compatible'];
  assert.equal(report.policies.adaptive.cases, DECISION_QUALITY_CASES.length);
  assert.ok(adaptive.selectionAccuracy >= fixed.selectionAccuracy);
  assert.ok(adaptive.constraintPreservationRate >= fixed.constraintPreservationRate);
  assert.ok((adaptive.executionSuccessRate ?? 0) >= (fixed.executionSuccessRate ?? 0));
  assert.ok((adaptive.verifiedRate ?? 0) >= (fixed.verifiedRate ?? 0));
  assert.ok((adaptive.brier ?? 1) <= (fixed.brier ?? 1));
  assert.ok(adaptive.executionAttempts >= 6);
  assert.equal(adaptive.verifiedRate, 1);
  assert.equal(adaptive.executionSuccessRate, 1);
  assert.ok(first.selectionAccuracy >= adaptive.selectionAccuracy, 'the first-compatible baseline is expected to be strong on this small suite');
  assert.ok(Math.abs(Number(report.comparison.adaptiveVsFixed['selectionAccuracy']) - (adaptive.selectionAccuracy - fixed.selectionAccuracy)) < 0.001);
  assert.ok(report.limitations.some((line) => /not a production capacity benchmark/u.test(line)));
  assert.doesNotMatch(JSON.stringify(report), /api[_-]?key|secret|password|sk-live/iu);
});

test('selection is deterministic even though execution durations vary', async () => {
  const first = await runDecisionQualityBenchmark({ workspaceId: WS, actor: 'test' });
  const second = await runDecisionQualityBenchmark({ workspaceId: WS, actor: 'test' });
  const selections = (report: typeof first) => report.results.adaptive.map((entry) => `${entry.caseId}:${entry.selectedTool ?? 'none'}:${entry.acceptable}`);
  assert.deepEqual(selections(first), selections(second));
  assert.deepEqual(first.results.adaptive.map((entry) => entry.constraintPreserved), second.results.adaptive.map((entry) => entry.constraintPreserved));
});
