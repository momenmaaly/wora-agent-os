// Unit tests for the Day-6 OOG wrapper (node test-oog.mjs).
// No replication case data is generated here: seed derivation and
// statistics helpers only, plus frozen-mechanism sanity on synthetic
// non-replication inputs.
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { seedFor, wilson95, OOG_FAMILIES, ING_FAMILIES, PER_FAMILY, ING_CONTROLS } from './run-oog.mjs';
import { nativeDiscovery, buildLibrary, enumerateG0, EVAL_CAP, WALL_CAP_MS } from './lib.mjs';
import { generateCase } from './generator.mjs';

// Seed formula recomputed independently.
for (const [kind, i] of [['cubic_mixed', 0], ['quartic_interaction', 7], ['ingrammar', 3]]) {
  const expect = createHash('sha256')
    .update(`wora-sprint-day6-oog-repro-v1:${kind}:${i}`).digest().readUInt32BE(0);
  assert.equal(seedFor(kind, i), expect, `seed ${kind}:${i}`);
}
// All 40 case seeds distinct; shuffled derived seeds distinct, no collision.
const seeds = [];
for (const f of OOG_FAMILIES) for (let i = 0; i < PER_FAMILY; i += 1) seeds.push(seedFor(f, i));
for (let i = 0; i < ING_CONTROLS; i += 1) seeds.push(seedFor('ingrammar', i));
assert.equal(seeds.length, 40);
assert.equal(new Set(seeds).size, 40, 'case seeds distinct');
const shuffled = seeds.map((s) => (s + 555001) >>> 0);
assert.equal(new Set(shuffled).size, 40, 'shuffled derived distinct');
assert.ok(!shuffled.some((s) => seeds.includes(s)), 'no shuffled/case collision');
assert.equal(ING_FAMILIES.length, 4);

// Wilson95 sanity.
const w = wilson95(6, 8);
assert.ok(w.lo < 0.75 && w.hi > 0.75 && w.lo >= 0 && w.hi <= 1, 'wilson brackets rate');
assert.equal(wilson95(0, 8).lo, 0);
assert.equal(wilson95(8, 8).hi, 1);

// Frozen caps and mechanism size.
assert.equal(EVAL_CAP, 20_000_000);
assert.equal(WALL_CAP_MS, 120_000);
assert.equal(buildLibrary().terms.length, 429, 'library size');
let g0 = 0;
for (const _ of enumerateG0()) g0 += 1;
assert.equal(g0, 45969, 'G0 size');

// Empty arm abstains; synthetic case shape (non-replication seed).
const empty = nativeDiscovery([]);
assert.equal(empty.abstain, true);
assert.equal(empty.status, 'no_examples');
const synth = generateCase(1, 'cubic_mixed');
assert.equal(synth.training.length, 36);
assert.equal(synth.extrapolation.length, 24);
assert.equal(synth.composition.length, 16);

console.log('test-oog.mjs: all assertions passed');
