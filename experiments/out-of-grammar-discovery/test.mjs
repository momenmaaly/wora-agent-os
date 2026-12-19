// Unit tests (node test.mjs). No experiment seeds/data used here.
import assert from 'node:assert';
import {
  buildLibrary, nativeDiscovery, suppliedExhaustive, suppliedGuided,
  enumerateG0, certifyNotInG0, predictG0,
} from './lib.mjs';

const { terms } = buildLibrary();
assert.equal(terms.length, 429, 'library size');
for (const r of ['(sq(x)*z)', '(abs(x)*z)', 'sq(max(x,z))', 'sq((x*z))', 'x', 'z', '1']) {
  assert.ok(terms.some((t) => t.render === r), `library contains ${r}`);
}
let g0Count = 0;
for (const _ of enumerateG0()) g0Count += 1;
assert.equal(g0Count, 45969, 'G0 size');

// In-grammar sanity: bilinear truth, supplied exact, guided reproduces.
const ex = [];
for (let x = -4; x <= 4; x += 1) for (let z = -4; z <= 4; z += 1) {
  if ((x + z) % 2 === 0) ex.push({ x, z, y: 2 * x * z + x - z + 3 });
}
const sup = suppliedExhaustive(ex);
assert.equal(sup.status, 'exact');
assert.equal(predictG0(sup.program, 7, -5), 2 * 7 * -5 + 7 + 5 + 3);
const gui = suppliedGuided(ex);
assert.equal(gui.status, sup.status);
assert.deepEqual(gui.program, sup.program);
assert.ok(gui.evaluations <= sup.evaluations, 'guided evaluations <= exhaustive');

// Certificate: quartic truth not in G0; bilinear truth is in G0.
const certOog = certifyNotInG0((x, z) => (x * z) ** 2 + x);
assert.equal(certOog.pass, true);
assert.equal(certOog.matchingPrograms, 0);
assert.equal(certOog.programsEnumerated, 45969);
const certIn = certifyNotInG0((x, z) => 2 * x * z + x - z + 3);
assert.equal(certIn.pass, false);
assert.ok(certIn.matchingPrograms >= 1);

// Native learner on a small synthetic OOG example set (not a prereg seed).
const ex2 = [];
for (let x = -5; x <= 5; x += 1) for (let z = -5; z <= 5; z += 1) {
  if ((x * 3 + z) % 3 === 0) ex2.push({ x, z, y: Math.abs(x) * z - 2 * x + 1 });
}
const nat = nativeDiscovery(ex2.slice(0, 36));
assert.ok(['exact', 'no_exact_fit', 'ambiguous_exact_fits'].includes(nat.status));
if (nat.status === 'exact') assert.equal(nat.predict(9, -7), 9 * -7 - 18 + 1);

// Empty abstains.
const empty = nativeDiscovery([]);
assert.equal(empty.abstain, true);
assert.equal(empty.status, 'no_examples');

console.log('test.mjs: all assertions passed');
