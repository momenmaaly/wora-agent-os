import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAG_DEV_SEEDS, LAG_EVAL_SEEDS, LAG_FAMILIES, __lagInternals, evaluateLagSeed, runLagOrderEvaluation } from './causal-lag-order-lab.js';

test('Mission 7 development and evaluation seeds are fixed and disjoint', () => {
  assert.equal(LAG_DEV_SEEDS.length, 12);
  assert.equal(LAG_EVAL_SEEDS.length, 12);
  assert.equal(new Set([...LAG_DEV_SEEDS, ...LAG_EVAL_SEEDS]).size, 24);
  assert.deepEqual(LAG_FAMILIES, ['order-1', 'order-2', 'order-3', 'order-3-no-lag1']);
});

test('the candidate searches lagged parents from training observations only and is seed-deterministic', () => {
  const first = evaluateLagSeed(LAG_EVAL_SEEDS[0]!, 'order-3');
  const replay = evaluateLagSeed(LAG_EVAL_SEEDS[0]!, 'order-3');
  assert.deepEqual(first, replay);
  assert.equal(first.candidate.order, 3);
  assert.ok(first.candidate.edges.every(([, , lag]) => lag >= 1 && lag <= 3));
  assert.ok(first.candidate.mse < first.fixedLag1.mse);
  assert.ok(first.meanMse > first.candidate.mse);
  assert.equal(first.oracle.order, 3);
});

test('full frozen benchmark satisfies lag recovery, false-high-order and held-out checks', () => {
  const evaluation = runLagOrderEvaluation();
  assert.equal(evaluation.rows.length, 48);
  assert.equal(evaluation.accepted, true);
  assert.ok(evaluation.checks.every(check => check.passed));
  const order1 = evaluation.rows.filter(row => row.family === 'order-1');
  assert.ok(order1.filter(row => row.candidate.order > 1).length <= 2);
  for (const family of ['order-1', 'order-2', 'order-3', 'order-3-no-lag1']) {
    assert.ok(evaluation.rows.filter(row => row.family === family && row.candidate.order === row.trueOrder).length >= 10);
  }
});

test('lag-labelled SHD distinguishes parent edges at different temporal delays', () => {
  assert.equal(__lagInternals.shd([[0, 1, 1]], [[0, 1, 2]]), 2);
});

test('custom subsets cannot pass the preregistered evidence gate', () => {
  const partial = runLagOrderEvaluation([LAG_EVAL_SEEDS[0]!], ['order-3']);
  assert.equal(partial.accepted, false);
  assert.equal(partial.checks.find(check => check.id === 'preregistered-design')?.passed, false);
});
