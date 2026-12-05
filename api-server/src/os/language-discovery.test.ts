import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LANGUAGE_TASKS,
  decode,
  encode,
  executeOps,
  executeRepresentation,
  runLanguageBenchmark,
  validateOps,
  type LanguageRepresentation,
} from './language-discovery.js';

const REPRESENTATIONS: LanguageRepresentation[] = ['json-plan', 'wora-sx', 'wora-graph'];

test('every representation round-trips every declared task without changing the plan', () => {
  for (const representation of REPRESENTATIONS) {
    for (const task of LANGUAGE_TASKS) {
      const encoded = encode(representation, task.ops);
      const decoded = decode(representation, encoded);
      assert.deepEqual(decoded, task.ops, `${representation} round-trip failed for ${task.id}`);
      const result = executeOps(decoded);
      assert.equal(result.ok, true, `${representation} execution failed for ${task.id}: ${result.error}`);
      assert.deepEqual(result.memory, task.expected.memory, `${representation} memory mismatch for ${task.id}`);
      assert.deepEqual(result.emitted, task.expected.emitted, `${representation} emitted mismatch for ${task.id}`);
    }
  }
});

test('the interpreter is a bounded VM and does not expose shell, filesystem or network operations', () => {
  const result = executeRepresentation('wora-sx', '(seq (shell rm -rf /))');
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /unknown operation/u);
  assert.equal(executeRepresentation('json-plan', JSON.stringify([{ op: 'eval', name: 'x' }])).ok, false);
  assert.throws(() => validateOps([{ op: 'set', name: 'x', value: 1e12 }]), /bounded/u);
  assert.throws(() => validateOps([{ op: 'set', name: '__proto__', value: 1 }]), /reserved|invalid/u);
});

test('malformed inputs are rejected before execution', () => {
  const malformed = [
    ['wora-sx', '(seq (set x))'],
    ['wora-sx', '(seq (set x 2)'],
    ['wora-graph', JSON.stringify({ v: 'wora-graph/1', nodes: [{ id: 'n1', op: 'emit', args: { name: 'x' } }, { id: 'n2', op: 'emit', args: { name: 'y' } }], edges: [['n1', 'n2'], ['n2', 'n1']] })],
    ['json-plan', JSON.stringify([{ op: 'set', name: 'x', value: 1e12 }])],
  ] as const;
  for (const [representation, text] of malformed) {
    assert.throws(() => decode(representation, text), `${representation} accepted malformed input`);
  }
});

test('development and held-out tasks are disjoint and the benchmark is honest about size', () => {
  const dev = new Set(LANGUAGE_TASKS.filter((task) => task.split === 'dev').map((task) => task.id));
  const heldout = LANGUAGE_TASKS.filter((task) => task.split === 'heldout').map((task) => task.id);
  assert.ok(dev.size > 0);
  assert.ok(heldout.length > 0);
  assert.ok(heldout.every((id) => !dev.has(id)));

  const report = runLanguageBenchmark();
  assert.equal(report.metrics['json-plan'].heldoutAccuracy, 1);
  assert.equal(report.metrics['wora-sx'].heldoutAccuracy, 1);
  assert.equal(report.metrics['wora-graph'].heldoutAccuracy, 1);
  assert.equal(report.metrics['wora-sx'].roundTripRate, 1);
  assert.equal(report.metrics['wora-graph'].roundTripRate, 1);
  assert.ok(report.metrics['wora-sx'].meanBytes < report.metrics['json-plan'].meanBytes);
  assert.ok(report.metrics['wora-graph'].meanBytes > report.metrics['json-plan'].meanBytes);
  assert.equal(report.comparisons.find((entry) => entry.candidate === 'wora-sx')?.supported, true);
  assert.equal(report.comparisons.find((entry) => entry.candidate === 'wora-graph')?.supported, false);
  assert.equal(report.recommendation, 'continue-research');
  assert.ok(report.limitations.some((entry) => entry.includes('not evidence')));
});
