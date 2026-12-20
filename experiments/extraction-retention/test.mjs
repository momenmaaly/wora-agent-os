// Assertions: seed formula + preregistration audit, library size,
// parser round-trip 429/429, expansion examples fixed in PREREG.md,
// certificate controls, hybrid invariant + custom-atom library on
// synthetic cases, cardinality adjustment. No experiment data beyond
// generator-parameter audit values published in PREREG.md.
import assert from 'node:assert';
import {
  buildLibrary, nativeDiscovery, hybridDiscovery, certifyNotInG0,
  adjustCardinality, randomLibraryRenders, wilson, renderNode,
} from './lib.mjs';
import { parseRender, expandNode, canonicalisePrograms } from './canon.mjs';
import { PAIRS, deriveSeed, generateComposition } from './generator.mjs';

const { terms } = buildLibrary();
assert.equal(terms.length, 429, 'library size');

// Parser round-trip on every library render.
for (const t of terms) {
  assert.equal(renderNode(parseRender(t.render)), t.render, `round-trip ${t.render}`);
}

// Expansion examples fixed in PREREG.md.
function expansionOf(render) {
  const counter = { evaluations: 0 };
  return [...expandNode(parseRender(render), counter).values()]
    .map(({ atom, coeff }) => [atom.render, coeff])
    .sort((p, q) => (p[0] < q[0] ? -1 : 1));
}
assert.deepEqual(expansionOf('((1+x)*z)'), [['(x*z)', 1], ['z', 1]]);
assert.deepEqual(expansionOf('((x+x)*z)'), [['(x*z)', 2]]);
assert.deepEqual(expansionOf('((x*z)-x)'), [['(x*z)', 1], ['x', -1]]);
assert.deepEqual(expansionOf('sq((abs(x)+z))'),
  [['(abs(x)*z)', 2], ['sq(x)', 1], ['sq(z)', 1]]);
assert.deepEqual(expansionOf('sq((abs(z)-x))'),
  [['(abs(z)*x)', -2], ['sq(x)', 1], ['sq(z)', 1]]);
assert.deepEqual(expansionOf('((x-1)-1)'), [['1', -2], ['x', 1]]);

// Canonicalisation of a synthetic exact program yields core atoms.
const synth = canonicalisePrograms([
  [{ render: '((1+x)*z)', coeff: 2 }, { render: 'sq((x*z))', coeff: -1 }],
]);
assert.ok(synth.renders.includes('(x*z)'), 'canonical library has (x*z)');
assert.ok(synth.renders.includes('sq((x*z))'), 'canonical library has sq((x*z))');
assert.ok(synth.evaluations > 0, 'canonicalisation evaluations counted');

// Seed audit published in PREREG.md (generator parameters only).
const expectedFirst = {
  'cubic_mixed+abs_bilinear': [1, -1, -2, 2, 2, 2, -2, -2],
  'cubic_mixed+maxmin_square': [-1, 2, 1, -2, -2, -1, -2, 2],
  'cubic_mixed+quartic_interaction': [-1, 2, 1, 1, 1, 2, -1, -2],
  'abs_bilinear+maxmin_square': [-2, -2, 2, 2, -2, -1, -1, 1],
  'abs_bilinear+quartic_interaction': [-1, 1, 1, 1, 2, -2, 2, -2],
  'maxmin_square+quartic_interaction': [-1, 1, 2, 1, 1, 2, 1, 2],
};
const allSeeds = new Set();
for (const pair of PAIRS) {
  const first = []; const tuples = new Set();
  for (let i = 0; i < 8; i += 1) {
    const seed = deriveSeed('comp', pair.join('+'), i);
    allSeeds.add(seed);
    const task = generateComposition(seed, pair);
    first.push(task.coeffs[0][0]);
    tuples.add(JSON.stringify([task.coeffs, task.constant]));
    assert.equal(task.training.length, 36);
    assert.equal(task.extrapolation.length + task.interpolation.length, 40);
  }
  assert.deepEqual(first, expectedFirst[pair.join('+')], `audit first ${pair.join('+')}`);
  assert.equal(tuples.size, 8, `audit tuples ${pair.join('+')}`);
}
for (let i = 0; i < 48; i += 1) allSeeds.add(deriveSeed('shuffle-comp', 'all', i));
allSeeds.add(deriveSeed('random-library', 'all', 0));
allSeeds.add(deriveSeed('wrong-adjust', 'all', 0));
assert.equal(allSeeds.size, 98, '98 distinct derived seeds');

// Certificate controls: G0 truth must fail, OOG cubic truth must pass.
assert.equal(certifyNotInG0((x, z) => x * z + x + 1).pass, false);
assert.equal(certifyNotInG0((x, z) => x * x * z + z * z * x + 1).pass, true);

// Cardinality adjustment.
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

// Hybrid invariant + custom atom outside the 429 set, synthetic cases.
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

// Custom atom: (sq(max(x,z))*x) is outside the 429 set by size;
// nativeDiscovery must resolve its node from the supplied library.
const customNode = parseRender('(sq(max(x,z))*x)');
const customLibrary = [
  { node: customNode, render: '(sq(max(x,z))*x)', size: 6 },
  ...['1', 'x', 'z'].map((r) => byRender.get(r)),
];
const customExamples = [];
for (let x = -3; x <= 3; x += 1) {
  for (let z = -3; z <= 3; z += 1) {
    customExamples.push({ x, z, y: Math.max(x, z) ** 2 * x + 2 });
  }
}
const customResult = nativeDiscovery(customExamples, customLibrary);
assert.equal(customResult.status, 'exact', 'custom atom exact');
assert.equal(customResult.predict(5, -2), 25 * 5 + 2, 'custom atom predict');

const [lo, hi] = wilson(0, 48);
assert.equal(lo, 0);
assert.ok(hi > 0 && hi < 0.1);
console.log('all assertions passed');
