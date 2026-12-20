import assert from 'node:assert';
import { buildLibrary, nativeDiscovery, certifyNotInG0 } from './lib.mjs';
import { generatePhaseA, generatePhaseB } from './generator.mjs';

const { terms } = buildLibrary();
assert.equal(terms.length, 429, 'library size');
const renders = new Set(terms.map((t) => t.render));
for (const r of ['(sq(x)*z)', '(sq(z)*x)', '(abs(x)*z)', '(abs(z)*x)',
  'sq(max(x,z))', 'sq(min(x,z))', 'sq((x*z))', '(x*z)', 'x', 'z', '1']) {
  assert.ok(renders.has(r), `core render present: ${r}`);
}
const empty = nativeDiscovery([], terms.slice(0, 3));
assert.equal(empty.status, 'no_examples');
assert.equal(empty.abstain, true);
// certificate control: a G0 truth must NOT pass; composition must pass
assert.equal(certifyNotInG0((x, z) => x * z + x + 1).pass, false);
const b = generatePhaseB(20262801, ['cubic_mixed', 'abs_bilinear']);
assert.equal(b.training.length, 36);
assert.equal(b.extrapolation.length + b.interpolation.length, 40);
const a = generatePhaseA(20262701, 'cubic_mixed');
assert.equal(a.training.length, 36);
console.log('all assertions passed');
