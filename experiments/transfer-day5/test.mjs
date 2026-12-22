// Synthetic / disjoint-seed pipeline tests for transfer-day5 v2.
// Never touches the frozen seed set outcomes. See PREREG-V2.md.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  buildLibrary, nativeDiscovery, libraryFromRenders, libraryRepresentability,
  certifyNotInG0, CANONICAL_RENDERS, emptyMode, mulberry32,
} from './lib.mjs';
import {
  deriveSeed, generateAllTasks, truthFnFromDescriptor, SEED_DOMAIN,
  isConstantOnWitness, drawNonDegenerateTruth, applyTruth,
} from './generator.mjs';
import { runPipeline, runReuseOnly, STAGE_EVAL_CAP } from './run.mjs';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${name}`);
}

// Seed formula exact.
check('seed formula', () => {
  const expect = createHash('sha256')
    .update('wora-sprint-day5-transfer-v2:t0-bilinear:0').digest().readUInt32BE(0);
  assert.equal(deriveSeed('t0-bilinear', 0), expect);
  assert.equal(SEED_DOMAIN, 'wora-sprint-day5-transfer-v2');
  assert.notEqual(deriveSeed('t0-bilinear', 0), deriveSeed('t0-bilinear', 1));
  assert.notEqual(deriveSeed('shuffle-t0', 0), deriveSeed('t0-bilinear', 0));
});

// Smoke-domain generation: counts, overlap, held-out kinds.
check('smoke generation counts and overlap', () => {
  const { tasks, derivedSeeds } = generateAllTasks({
    domain: 'wora-sprint-day5-transfer-test-v2', smoke: true,
  });
  assert.equal(tasks.filter((t) => t.tier === 't0').length, 8);
  assert.equal(tasks.filter((t) => t.tier === 't1').length, 10);
  assert.equal(tasks.filter((t) => t.tier === 't2').length, 8);
  assert.equal(tasks.filter((t) => t.tier === 't3a').length, 8);
  assert.equal(tasks.filter((t) => t.tier === 't3b').length, 8);
  assert.equal(new Set(derivedSeeds.map((d) => d.seed)).size, derivedSeeds.length);
  for (const t of tasks) {
    assert.equal(t.training.length, 36, t.id);
    assert.equal(t.heldout.length, 40, t.id);
    const trainKeys = new Set(t.training.map((e) => `${e.x},${e.z}`));
    assert.equal(trainKeys.size, 36, t.id);
    for (const h of t.heldout) {
      if (h.kind === 'extrapolation' || h.kind === 'interpolation') {
        assert.ok(!trainKeys.has(`${h.x},${h.z}`), `${t.id} overlap`);
      }
      const fn = truthFnFromDescriptor(t.descriptor);
      const y = h.kind === 'composition' ? fn(fn(h.x, h.z), h.w)
        : h.kind === 'aggregation' ? fn(h.x, h.z) + fn(h.z, h.w)
          : fn(h.x, h.z);
      assert.equal(h.y, y, `${t.id} heldout y`);
    }
    if (t.tier === 't1') assert.equal(t.representable, true, t.id);
    if (t.tier === 't3b') {
      for (const e of t.training) {
        assert.ok(Math.abs(e.x) <= 9 && Math.abs(e.z) <= 9);
      }
    }
  }
});

// Library: 429 terms, canonical 11 present.
check('library 429 and canonical 11', () => {
  const { terms } = buildLibrary();
  assert.equal(terms.length, 429);
  assert.equal(CANONICAL_RENDERS.length, 11);
  for (const r of CANONICAL_RENDERS) {
    assert.ok(terms.some((t) => t.render === r), r);
  }
});

// maxDepth option: depth-7 reuse solves a 7-term composition that
// depth-5 cannot represent exactly (synthetic examples).
check('reuse maxDepth 7 vs 5', () => {
  const fn = (x, z) => x * x * z - z * z * x + Math.abs(x) * z
    + Math.abs(z) * x + Math.max(x, z) ** 2 - Math.min(x, z) ** 2 + 3;
  const examples = [];
  const seen = new Set();
  const rng = mulberry32(12345);
  while (examples.length < 36) {
    const x = Math.floor(rng() * 13) - 6;
    const z = Math.floor(rng() * 13) - 6;
    const k = `${x},${z}`;
    if (seen.has(k)) continue;
    seen.add(k);
    examples.push({ x, z, y: fn(x, z) });
  }
  const deep = runReuseOnly(examples, CANONICAL_RENDERS);
  assert.equal(deep.accepted, true, JSON.stringify(deep.program));
  const shallow = nativeDiscovery(examples, libraryFromRenders(CANONICAL_RENDERS), {
    beamWidth: 64, maxDepth: 5, evalCap: STAGE_EVAL_CAP, wallCapMs: 120_000,
  });
  assert.equal(shallow.abstain, true);
});

// Representability subset check: cubic_cross representable,
// mod5_linear not; G0 certificate for an OOG truth.
check('representability and certificate', () => {
  const cubic = libraryRepresentability((x, z) => x * x * z - 2 * x + z - 4);
  assert.equal(cubic.representable, true);
  const mod5 = libraryRepresentability(
    (x, z) => 2 * (((x + 2 * z) % 5 + 5) % 5) + x - z + 1);
  assert.equal(mod5.representable, false);
  assert.equal(mod5.subsetsChecked, 1816);
  const cert = certifyNotInG0((x, z) => 2 * Math.abs(x - z) + x);
  assert.equal(cert.pass, true);
  assert.equal(cert.programsEnumerated, 45969);
  assert.equal(cert.matchingPrograms, 0);
});

// Acceptance B through the pipeline on synthetic in-grammar and OOG
// examples: oracle counted, probe inputs disjoint from exclusions.
check('pipeline acceptance synthetic', () => {
  const fn = (x, z) => 2 * x * z + x - z + 3;
  const examples = [];
  const seen = new Set();
  const rng = mulberry32(67890);
  while (examples.length < 36) {
    const x = Math.floor(rng() * 13) - 6;
    const z = Math.floor(rng() * 13) - 6;
    const k = `${x},${z}`;
    if (seen.has(k)) continue;
    seen.add(k);
    examples.push({ x, z, y: fn(x, z) });
  }
  const excluded = [{ x: 0, z: 1 }, { x: 1, z: 0 }];
  const full = runPipeline(examples, fn, excluded, { useLibrary: true });
  assert.equal(full.accepted, true);
  assert.equal(full.mechanism, 'acceptance');
  assert.ok(full.oracleQueries > 0);
  const trainKeys = new Set(examples.map((e) => `${e.x},${e.z}`));
  for (const p of full.stages.acceptance.probeInputs) {
    assert.ok(!trainKeys.has(`${p.x},${p.z}`));
    assert.ok(!excluded.some((e) => e.x === p.x && e.z === p.z));
  }
  const oogFn = (x, z) => 2 * Math.abs(x - z) + x - 2 * z + 5;
  const oogExamples = examples.map((e) => ({ x: e.x, z: e.z, y: oogFn(e.x, e.z) }));
  const oog = runPipeline(oogExamples, oogFn, excluded, { useLibrary: true });
  // Whatever the outcome, a final acceptance must be grid-correct here
  // or counted a false acceptance by scoring; pipeline must not crash
  // and stage evaluations respect the cap accounting.
  assert.ok(oog.evaluations > 0);
  if (oog.stages.discovery) {
    assert.ok(oog.stages.discovery.evaluations <= STAGE_EVAL_CAP + 36 * 64);
  }
});

// Empty mode tie break.
check('empty mode', () => {
  assert.equal(emptyMode([{ y: 2 }, { y: 1 }, { y: 2 }, { y: 1 }]).mode, 1);
  assert.equal(emptyMode([{ y: 5 }, { y: 5 }, { y: 1 }]).mode, 5);
});

// Degenerate constant-truth exclusion (PREREG-V2 registered change 2):
// the v1 failure shape gated [-1,-1,1,5] is constant on the witness
// grid; redraw within the same stream excludes it and counts it;
// every generated (smoke-domain) task truth is non-constant on the
// witness grid, including T1 compositions and T3a presented surface.
check('degenerate constant-truth exclusion', () => {
  const constantFn = (x, z) => applyTruth(
    { family: 'gated', params: [-1, -1, 1, 5] }, x, z);
  assert.equal(isConstantOnWitness(constantFn), true);
  assert.equal(isConstantOnWitness((x, z) => x + z), false);
  // Stub rng: first gated draw [-1,-1,1,5] (constant), second [1,2,0,0].
  const seq = [0.34, 0.34, 0.58, 0.95, 0.51, 0.68, 0.43, 0.46];
  let i = 0;
  const stub = () => seq[i++];
  const drawn = drawNonDegenerateTruth(stub, 'gated');
  assert.equal(drawn.excludedDraws, 1);
  assert.deepEqual(drawn.truth.params, [1, 2, 0, 0]);
  assert.equal(isConstantOnWitness(drawn.fn), false);
  const { tasks } = generateAllTasks({
    domain: 'wora-sprint-day5-transfer-test-v2', smoke: true,
  });
  for (const t of tasks) {
    assert.equal(typeof t.excludedDraws, 'number', t.id);
    assert.ok(t.excludedDraws >= 0, t.id);
    assert.equal(
      isConstantOnWitness(truthFnFromDescriptor(t.descriptor)), false, t.id);
  }
});

console.log(`test.mjs: ${passed} checks passed`);
