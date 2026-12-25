// Unit/equivalence tests. Smoke seed domain only; never evidence.
import assert from 'node:assert';
import { nativeDiscovery } from './lib.mjs';
import { generateAllTasks, deriveSeed, SEED_DOMAIN } from './generator.mjs';
import { discoveryBeam, residualSignature, SIGNATURE_CAP, SCAN_BOUND } from './diverse.mjs';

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
  assert.equal(full.tasks.filter((t) => t.family === 'abs_bilinear').length, 24);
  assert.equal(full.tasks.filter((t) => t.family === 'maxmin_square').length, 24);
  console.log(`generator ok (smoke ${a.tasks.length} tasks, full counts 96)`);
}

// Old-ranking replica equivalence to frozen nativeDiscovery on
// smoke-domain discovery tasks (status, program, evaluations).
{
  const { tasks } = generateAllTasks({ domain: `${SEED_DOMAIN}-smoke`, smoke: true });
  const disc = tasks.filter((t) => t.subtest === 'discovery');
  for (const t of disc) {
    const frozen = nativeDiscovery(t.training, null, {
      beamWidth: 64, maxDepth: 5, evalCap: 20_000_000, wallCapMs: 120_000,
    });
    const replica = discoveryBeam(t.training, null, {
      ranking: 'old', beamWidth: 64, maxDepth: 5,
      evalCap: 20_000_000, wallCapMs: 120_000,
    });
    assert.equal(replica.status, frozen.status, t.id);
    assert.deepEqual(replica.program, frozen.program, t.id);
    assert.equal(replica.evaluations, frozen.evaluations, t.id);
    console.log(`replica equivalence ${t.id} ${frozen.status} evals ${frozen.evaluations}`);
  }
}

// Diverse beam runs, respects caps, counts signature evaluations.
{
  const { tasks } = generateAllTasks({ domain: `${SEED_DOMAIN}-smoke`, smoke: true });
  const t = tasks.find((x) => x.family === 'maxmin_square');
  const r = discoveryBeam(t.training, null, { ranking: 'diverse', scanBound: SCAN_BOUND });
  assert.equal(SCAN_BOUND, 2048);
  assert.ok(r.maxScannedPerDepth <= SCAN_BOUND);
  // Tiny scan bound truncates and still returns a beam (fill from scanned).
  const tiny = discoveryBeam(t.training, null, { ranking: 'diverse', scanBound: 70 });
  assert.ok(tiny.maxScannedPerDepth <= 70);
  assert.ok(tiny.scanTruncations >= 1);
  assert.equal(tiny.signatureEvaluations, tiny.scannedCandidates * 36);
  console.log(`bounded scan ok truncations ${tiny.scanTruncations} scanned ${tiny.scannedCandidates} status ${tiny.status}`);
  assert.ok(r.evaluations <= 20_000_000);
  assert.ok(r.beamRendersByDepth.length >= 1);
  assert.equal(r.signatureEvaluations, r.scannedCandidates * 36);
  assert.ok(r.scannedCandidates >= 64);
  console.log(`diverse beam smoke ${t.id} ${r.status} evals ${r.evaluations} capSkips ${r.capSkips} scanned ${r.scannedCandidates}`);
}
console.log('ALL TESTS PASS');
