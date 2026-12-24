// Unit/equivalence tests. Smoke seed domain only; never evidence.
import assert from 'node:assert';
import { nativeDiscovery } from './lib.mjs';
import { generateAllTasks, deriveSeed, SEED_DOMAIN } from './generator.mjs';
import { eccAcceptance, discoveryBeam, residualSignature, SIGNATURE_CAP } from './diverse.mjs';

// ECC acceptance veto unit checks (retained pipeline criterion).
{
  const examples = [{ x: 0, z: 0, y: 1 }, { x: 1, z: 0, y: 2 }];
  const predict = (p, x, z) => p.params[0] * x + p.params[3];
  const probes = Array.from({ length: 8 }, (_, i) => ({ x: i, z: 0, oracleAnswer: i + 1 }));
  const exact = { finalAccept: true, program: { params: [1, 0, 0, 1] }, probes };
  assert.equal(eccAcceptance(exact, examples, predict).accept, true);
  const nearFit = { finalAccept: true, program: { params: [1, 0, 0, 2] }, probes };
  assert.equal(eccAcceptance(nearFit, examples, predict).accept, false);
  const fewProbes = { ...exact, probes: probes.slice(0, 7) };
  assert.equal(eccAcceptance(fewProbes, examples, predict).accept, false);
  console.log('eccAcceptance ok');
}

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
  assert.equal(full.tasks.length, 196);
  assert.equal(full.tasks.filter((t) => t.subtest === 'discovery').length, 84);
  assert.equal(full.tasks.filter((t) => t.subtest === 'pipeline').length, 112);
  console.log(`generator ok (smoke ${a.tasks.length} tasks, full counts 196)`);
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
  const r = discoveryBeam(t.training, null, { ranking: 'diverse' });
  assert.ok(r.evaluations <= 20_000_000);
  assert.ok(r.beamRendersByDepth.length >= 1);
  assert.equal(r.signatureEvaluations, r.scannedCandidates * 36);
  assert.ok(r.scannedCandidates >= 64);
  console.log(`diverse beam smoke ${t.id} ${r.status} evals ${r.evaluations} capSkips ${r.capSkips} scanned ${r.scannedCandidates}`);
}
console.log('ALL TESTS PASS');
