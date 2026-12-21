// Assertions: seed formula + preregistration audit, library size,
// parser round-trip 429/429, expansion examples fixed in
// extraction-retention PREREG.md, functional-vs-render coverage on
// synthetic programs, certificate controls, hybrid invariant +
// custom-atom library on synthetic cases, cardinality adjustment.
// No experiment data beyond generator-parameter audit values
// published in PREREG.md.
import assert from 'node:assert';
import {
  buildLibrary, nativeDiscovery, hybridDiscovery, certifyNotInG0,
  adjustCardinality, randomLibraryRenders, wilson, renderNode,
} from './lib.mjs';
import {
  parseRender, expandNode, canonicalisePrograms, extractCanonicalAtoms,
} from './canon.mjs';
import {
  FAMILIES, PAIRS, CORES, deriveSeed, generateAcquisition,
  generateComposition,
} from './generator.mjs';

const { terms } = buildLibrary();
assert.equal(terms.length, 429, 'library size');

// Parser round-trip on every library render.
for (const t of terms) {
  assert.equal(renderNode(parseRender(t.render)), t.render, `round-trip ${t.render}`);
}

// Expansion examples fixed in extraction-retention PREREG.md.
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

// Functional vs render coverage on synthetic programs (quartic cores
// sq((x*z)) and (x*z)): compound render encodes (x*z) functionally
// but not by render; sq((x*z)) alone covers neither rule fully.
const quarticCores = CORES.quartic_interaction.map(([r]) => r);
const compound = [
  { render: '((1+x)*z)', coeff: 2 }, { render: 'sq((x*z))', coeff: -1 },
];
assert.ok(!quarticCores.every(
  (r) => compound.map((t) => t.render).includes(r)), 'render-uncovered');
const compoundAtoms = extractCanonicalAtoms(compound);
assert.ok(quarticCores.every(
  (r) => compoundAtoms.nonlinearRenders.includes(r)), 'functionally covered');
assert.ok(compoundAtoms.evaluationsDelta >= 429 * 625,
  'first extraction counts signature index');
const bare = extractCanonicalAtoms([{ render: 'sq((x*z))', coeff: 1 },
  { render: '1', coeff: 2 }]);
assert.ok(!bare.nonlinearRenders.includes('(x*z)'),
  'sq((x*z)) alone does not functionally cover quartic');
assert.ok(bare.evaluationsDelta < 429 * 625,
  'later extraction does not recount signature index');
assert.ok(bare.cumulativeEvaluations > compoundAtoms.cumulativeEvaluations
  || bare.evaluationsDelta >= 0, 'cumulative evaluations tracked');

// Canonicalisation of a synthetic exact program yields core atoms.
const synth = canonicalisePrograms([compound]);
assert.ok(synth.renders.includes('(x*z)'), 'canonical library has (x*z)');
assert.ok(synth.renders.includes('sq((x*z))'), 'canonical library has sq((x*z))');
assert.ok(synth.evaluations > 0, 'canonicalisation evaluations counted');

// Seed audit published in PREREG.md (generator parameters only).
const expectedAcqFirst = {
  cubic_mixed: [-1, -1, -2, 2, 1, -2, 2, -2],
  abs_bilinear: [-1, -2, -2, -2, -1, 1, -2, 2],
  maxmin_square: [1, -2, 1, 2, 2, 2, -1, -1],
  quartic_interaction: [-2, -2, 2, -2, 1, 2, 1, 2],
};
const expectedCompFirst = {
  'cubic_mixed+abs_bilinear': [-2, 1, -1, -1, -2, -1, 2, -2],
  'cubic_mixed+maxmin_square': [1, -1, 1, 2, 2, 2, 2, -2],
  'cubic_mixed+quartic_interaction': [-1, -1, 1, 1, -2, 1, -1, -1],
  'abs_bilinear+maxmin_square': [1, 1, -1, 1, -2, 2, 1, 1],
  'abs_bilinear+quartic_interaction': [1, -2, -1, 1, -1, -1, -1, 2],
  'maxmin_square+quartic_interaction': [1, 2, 2, 1, -1, -2, 2, 1],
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
  assert.deepEqual(first, expectedAcqFirst[family], `audit acq ${family}`);
  assert.equal(tuples.size, 8, `audit acq tuples ${family}`);
}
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
  assert.deepEqual(first, expectedCompFirst[pair.join('+')],
    `audit comp ${pair.join('+')}`);
  assert.equal(tuples.size, 8, `audit comp tuples ${pair.join('+')}`);
}
for (let i = 0; i < 32; i += 1) allSeeds.add(deriveSeed('shuffle-acq', 'all', i));
for (let i = 0; i < 48; i += 1) allSeeds.add(deriveSeed('shuffle-comp', 'all', i));
allSeeds.add(deriveSeed('random-library', 'all', 0));
allSeeds.add(deriveSeed('wrong-adjust', 'all', 0));
assert.equal(allSeeds.size, 162, '162 distinct derived seeds');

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
