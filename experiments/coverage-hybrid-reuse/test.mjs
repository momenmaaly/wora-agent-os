// Assertions: seed formula + preregistration audit, library size,
// certificate controls, hybrid invariant on synthetic cases,
// cardinality adjustment. No experiment data is generated here beyond
// generator-parameter audit values already published in PREREG.md.
import assert from 'node:assert';
import {
  buildLibrary, nativeDiscovery, hybridDiscovery, certifyNotInG0,
  extractRenders, adjustCardinality, randomLibraryRenders, wilson,
} from './lib.mjs';
import {
  FAMILIES, PAIRS, deriveSeed, generateAcquisition, generateComposition,
} from './generator.mjs';

const { terms } = buildLibrary();
assert.equal(terms.length, 429, 'library size');
const renders = new Set(terms.map((t) => t.render));
for (const r of ['(sq(x)*z)', '(sq(z)*x)', '(abs(x)*z)', '(abs(z)*x)',
  'sq(max(x,z))', 'sq(min(x,z))', 'sq((x*z))', '(x*z)', 'x', 'z', '1']) {
  assert.ok(renders.has(r), `core render present: ${r}`);
}

// Seed audit published in PREREG.md (generator parameters only).
const expectedFirst = {
  cubic_mixed: [-2, -1, 2, -2, -2, -1, 2, 2],
  abs_bilinear: [-2, -2, 1, 2, -1, -1, 2, 2],
  maxmin_square: [-1, 1, -2, 2, -2, 1, -2, 1],
  quartic_interaction: [2, -2, 2, -2, 1, -2, 2, -1],
};
const allSeeds = new Set();
for (const family of FAMILIES) {
  const first = []; const tuples = new Set();
  for (let i = 0; i < 8; i += 1) {
    const seed = deriveSeed('acq', family, i);
    allSeeds.add(seed);
    const task = generateAcquisition(seed, family);
    first.push(task.params[0]);
    tuples.add(task.params.join(','));
    assert.equal(task.training.length, 36);
    assert.equal(task.extrapolation.length, 24);
  }
  assert.deepEqual(first, expectedFirst[family], `audit first params ${family}`);
  assert.equal(tuples.size, 8, `audit tuples ${family}`);
}
for (const pair of PAIRS) {
  const tuples = new Set();
  for (let i = 0; i < 4; i += 1) {
    const seed = deriveSeed('comp', pair.join('+'), i);
    allSeeds.add(seed);
    const task = generateComposition(seed, pair);
    tuples.add(JSON.stringify([task.coeffs, task.constant]));
    assert.equal(task.training.length, 36);
    assert.equal(task.extrapolation.length + task.interpolation.length, 40);
  }
  assert.equal(tuples.size, 4, `comp tuples ${pair.join('+')}`);
}
for (let i = 0; i < 32; i += 1) allSeeds.add(deriveSeed('shuffle-acq', 'all', i));
for (let i = 0; i < 24; i += 1) allSeeds.add(deriveSeed('shuffle-comp', 'all', i));
allSeeds.add(deriveSeed('random-library', 'all', 0));
allSeeds.add(deriveSeed('wrong-adjust', 'all', 0));
assert.equal(allSeeds.size, 114, '114 distinct derived seeds');

// Certificate controls: G0 truth must fail, OOG cubic truth must pass.
assert.equal(certifyNotInG0((x, z) => x * z + x + 1).pass, false);
assert.equal(certifyNotInG0((x, z) => x * x * z + z * z * x + 1).pass, true);

// Empty / extraction / cardinality.
const empty = nativeDiscovery([], terms.slice(0, 3));
assert.equal(empty.status, 'no_examples');
assert.deepEqual(
  extractRenders([[{ render: '(x*z)', coeff: 2 }, { render: 'x', coeff: 1 }]]),
  ['(x*z)', '1', 'x', 'z']);
const reuse = ['(x*z)', '1', 'x', 'z'];
const padded = adjustCardinality(['1', 'x', 'z'], 4, reuse, 12345);
assert.equal(padded.renders.length, 4);
assert.equal(padded.action, 'pad');
assert.ok(!padded.renders.includes('(x*z)'), 'pad excludes reuse terms');
const sub = adjustCardinality(
  ['1', 'x', 'z', 'sq(x)', 'sq(z)', '(x*z)'], 4, reuse, 12345);
assert.equal(sub.renders.length, 4);
assert.equal(sub.action, 'subsample');
assert.equal(randomLibraryRenders(10, 999).length, 10);

// Hybrid invariant on synthetic cases: reuse accepts => identical
// output, no fallback; reuse abstains => fallback runs.
const byRender = new Map(terms.map((t) => [t.render, t]));
const smallLibrary = ['(x*z)', '1', 'x', 'z'].map((r) => byRender.get(r));
const examples = [];
for (let x = -3; x <= 3; x += 1) {
  for (let z = -3; z <= 3; z += 1) examples.push({ x, z, y: 2 * x * z + 1 });
}
const reuseOnly = nativeDiscovery(examples, smallLibrary);
assert.equal(reuseOnly.status, 'exact');
const hybridAccept = hybridDiscovery(examples, smallLibrary);
assert.equal(hybridAccept.fallbackTriggered, false);
assert.equal(hybridAccept.status, reuseOnly.status);
assert.deepEqual(hybridAccept.program, reuseOnly.program);
const hardExamples = examples.map((e) => ({ ...e, y: e.x * e.x * e.z + 1 }));
const hybridFallback = hybridDiscovery(hardExamples, smallLibrary);
assert.equal(hybridFallback.stage1.abstain, true);
assert.equal(hybridFallback.fallbackTriggered, true);
assert.ok(hybridFallback.evaluations > hybridFallback.stage1.evaluations);

const [lo, hi] = wilson(0, 24);
assert.equal(lo, 0);
assert.ok(hi > 0 && hi < 0.2);
console.log('all assertions passed');
