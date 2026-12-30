// Unit/equivalence tests. Smoke seed domain only; never evidence.
import assert from 'node:assert';
import { nativeDiscovery, buildLibrary } from './lib.mjs';
import { generateAllTasks, deriveSeed, SEED_DOMAIN, inRangeStratum } from './generator.mjs';
import {
  discoveryBeam, residualSignature, coeffsForRender, SIGNATURE_CAP, SCAN_BOUND,
} from './diverse.mjs';

// Residual signature: octant region signs, empty regions are 0.
{
  const examples = [
    { x: 2, z: 1, y: 0 }, { x: -2, z: 1, y: 0 },
    { x: 1, z: -3, y: 0 }, { x: -1, z: -1, y: 0 },
  ];
  const sig = residualSignature(examples, Float64Array.from([5, -5, 0, 3]));
  assert.equal(sig.length, 8);
  assert.equal(sig[7], '+'); // x>=0,z>=0,|x|>=|z|
  assert.equal(sig[3], '-'); // x<0,z>=0,|x|>=|z|
  assert.equal(SIGNATURE_CAP, 8);
  console.log('residualSignature ok', sig);
}

// Coefficient sets (PREREG section 1): expandedXZ allows +-3 only for
// renders exactly 'x'/'z'; other non-constant terms and constant
// unchanged; base default unchanged everywhere.
{
  assert.deepEqual(coeffsForRender('x', true), [-3, -2, -1, 1, 2, 3]);
  assert.deepEqual(coeffsForRender('z', true), [-3, -2, -1, 1, 2, 3]);
  assert.deepEqual(coeffsForRender('x', false), [-2, -1, 1, 2]);
  assert.deepEqual(coeffsForRender('z'), [-2, -1, 1, 2]);
  for (const render of ['abs(x)', '(x*z)', 'sq(x)', 'max(x,z)', '(abs(x)*z)']) {
    assert.deepEqual(coeffsForRender(render, true), [-2, -1, 1, 2], render);
    assert.deepEqual(coeffsForRender(render, false), [-2, -1, 1, 2], render);
  }
  assert.deepEqual(coeffsForRender('1', true), [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5]);
  assert.deepEqual(coeffsForRender('1', false), [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5]);
  // Every library term: expanded differs from base only for x/z.
  const { terms } = buildLibrary();
  assert.equal(terms.length, 429);
  for (const t of terms) {
    const base = coeffsForRender(t.render, false);
    const expanded = coeffsForRender(t.render, true);
    if (t.render === 'x' || t.render === 'z') {
      assert.ok(expanded.includes(3) && expanded.includes(-3), t.render);
    } else {
      assert.deepEqual(expanded, base, t.render);
    }
  }
  console.log(`coeffsForRender ok (library ${terms.length} terms)`);
}

// Stratum definition.
{
  assert.equal(inRangeStratum([1, 1, 2, -2]), true);
  assert.equal(inRangeStratum([1, 1, 3, 0]), false);
  assert.equal(inRangeStratum([1, 1, 0, -3]), false);
  assert.equal(inRangeStratum([1, 1, 0, 0]), true);
  console.log('inRangeStratum ok');
}

// Generator determinism + seed formula + counts + shuffled permutation.
{
  const a = generateAllTasks({ domain: `${SEED_DOMAIN}-smoke`, smoke: true });
  const b = generateAllTasks({ domain: `${SEED_DOMAIN}-smoke`, smoke: true });
  assert.equal(a.tasks.length, b.tasks.length);
  for (let i = 0; i < a.tasks.length; i += 1) {
    assert.equal(a.tasks[i].seed, b.tasks[i].seed);
    assert.equal(a.tasks[i].seed, deriveSeed(a.tasks[i].seedKind, a.tasks[i].index, `${SEED_DOMAIN}-smoke`));
    assert.deepEqual(a.tasks[i].training, b.tasks[i].training);
    const ys = a.tasks[i].training.map((e) => e.y).sort((p, q) => p - q);
    const sh = a.tasks[i].shuffledTraining.map((e) => e.y).sort((p, q) => p - q);
    assert.deepEqual(ys, sh);
    assert.equal(a.tasks[i].training.length, 36);
    assert.equal(a.tasks[i].heldout.length, 40);
    assert.equal(a.tasks[i].noisy, false);
  }
  const full = generateAllTasks({ domain: `${SEED_DOMAIN}-smoke-counts`, smoke: false });
  assert.equal(full.tasks.length, 96);
  assert.equal(full.tasks.filter((t) => t.family === 'abs_bilinear').length, 48);
  assert.equal(full.tasks.filter((t) => t.family === 'maxmin_square').length, 24);
  assert.equal(full.tasks.filter((t) => t.family === 'step_select').length, 24);
  assert.equal(full.tasks.filter((t) => t.family === 'step_select')
    .every((t) => t.group === 'step_guard'), true);
  console.log(`generator ok (smoke ${a.tasks.length} tasks, full counts 48/24/24)`);
}

// Old-ranking base equivalence to frozen nativeDiscovery on one
// smoke-domain maxmin task (status, program, evaluations).
{
  const { tasks } = generateAllTasks({ domain: `${SEED_DOMAIN}-smoke`, smoke: true });
  const t = tasks.find((x) => x.family === 'maxmin_square');
  const frozen = nativeDiscovery(t.training, null, {
    beamWidth: 64, maxDepth: 5, evalCap: 20_000_000, wallCapMs: 120_000,
  });
  const replica = discoveryBeam(t.training, null, {
    ranking: 'old', beamWidth: 64, maxDepth: 5,
    evalCap: 20_000_000, wallCapMs: 120_000, expandedXZ: false,
  });
  assert.equal(replica.status, frozen.status, t.id);
  assert.deepEqual(replica.program, frozen.program, t.id);
  assert.equal(replica.evaluations, frozen.evaluations, t.id);
  console.log(`replica equivalence ${t.id} ${frozen.status} evals ${frozen.evaluations}`);
}

// Diverse bounded scan respects bound at cap 8 (default) and cap 2;
// default signatureCap reproduces explicit cap 8 exactly (status,
// program, evaluations, capSkips); signature evaluations counted
// 36/scanned; caps respected; base range only.
{
  const { tasks } = generateAllTasks({ domain: `${SEED_DOMAIN}-smoke`, smoke: true });
  const t = tasks.find((x) => x.family === 'abs_bilinear');
  const byDefault = discoveryBeam(t.training, null, {
    ranking: 'diverse', scanBound: SCAN_BOUND,
  });
  const explicit8 = discoveryBeam(t.training, null, {
    ranking: 'diverse', scanBound: SCAN_BOUND, signatureCap: 8,
  });
  assert.equal(byDefault.signatureCap, 8);
  assert.equal(explicit8.signatureCap, 8);
  assert.equal(byDefault.status, explicit8.status);
  assert.deepEqual(byDefault.program, explicit8.program);
  assert.equal(byDefault.evaluations, explicit8.evaluations);
  assert.equal(byDefault.capSkips, explicit8.capSkips);
  assert.deepEqual(byDefault.beamRendersByDepth, explicit8.beamRendersByDepth);
  console.log(`cap8 default equivalence ${t.id} ${byDefault.status} evals ${byDefault.evaluations}`);
  for (const signatureCap of [8, 2]) {
    const r = discoveryBeam(t.training, null, {
      ranking: 'diverse', scanBound: SCAN_BOUND, signatureCap,
    });
    assert.equal(SCAN_BOUND, 2048);
    assert.equal(r.signatureCap, signatureCap);
    assert.equal(r.expandedXZ, false);
    assert.ok(r.maxScannedPerDepth <= SCAN_BOUND);
    assert.ok(r.evaluations <= 20_000_000);
    assert.ok(r.beamRendersByDepth.length >= 1);
    assert.equal(r.signatureEvaluations, r.scannedCandidates * 36);
    assert.ok(r.scannedCandidates >= 64);
    // Base range: no non-constant term may carry |coeff| 3.
    for (const term of r.program) {
      if (Math.abs(term.coeff) === 3) {
        assert.equal(term.render, '1', JSON.stringify(term));
      }
    }
    console.log(`diverse beam cap=${signatureCap} ${t.id} ${r.status} evals ${r.evaluations} capSkips ${r.capSkips} scanned ${r.scannedCandidates} maxScanned ${r.maxScannedPerDepth} truncations ${r.scanTruncations}`);
  }
  const tiny = discoveryBeam(t.training, null, {
    ranking: 'diverse', scanBound: 70, signatureCap: 2,
  });
  assert.ok(tiny.maxScannedPerDepth <= 70);
  assert.ok(tiny.scanTruncations >= 1);
  assert.equal(tiny.signatureEvaluations, tiny.scannedCandidates * 36);
  console.log(`bounded scan cap2 ok truncations ${tiny.scanTruncations} scanned ${tiny.scannedCandidates} status ${tiny.status}`);
}
console.log('ALL TESTS PASS');
