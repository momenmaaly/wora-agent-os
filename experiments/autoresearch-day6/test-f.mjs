// Unit tests for run-f.mjs on hand cases only; does not run F1-F6 experiment data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { seed, mulberry32, entropyBits, anomalyFlag, jaccard, FAMILIES, survivorsOf,
  eigByCandidate, selectMeasured, FLAW_CHECKS } from './run-f.mjs';

// Seed formula
const expect = createHash('sha256').update('wora-sprint-day6-autoresearch-v1:test-kind:7').digest().readUInt32BE(0);
assert.equal(seed('test-kind', 7), expect);
assert.notEqual(seed('test-kind', 7), seed('test-kind', 8));
// mulberry32 deterministic, in [0,1)
const r1 = mulberry32(123), r2 = mulberry32(123);
for (let i = 0; i < 100; i++) { const v = r1(); assert.equal(v, r2()); assert.ok(v >= 0 && v < 1); }
// Entropy
assert.equal(entropyBits([1]), 0);
assert.ok(Math.abs(entropyBits([0.5, 0.5]) - 1) < 1e-12);
assert.ok(Math.abs((1 - entropyBits([0.9, 0.1])) - 0.5310044064) < 1e-9);
// F1 anomaly thresholds: drop>=0.35 and >=3*max(sd,0.05)
assert.equal(anomalyFlag({ recentRate: 0.4 }, 0.8, 0.02), true);
assert.equal(anomalyFlag({ recentRate: 0.46 }, 0.8, 0.02), false); // drop 0.34
assert.equal(anomalyFlag({ recentRate: 0.4 }, 0.8, 0.2), false); // drop 0.4 < 3*0.2
assert.equal(anomalyFlag({ recentRate: 0.45 }, 0.8, 0.05), true); // drop exactly 0.35
// Jaccard
assert.equal(jaccard('a b c', 'a b c'), 1);
assert.equal(jaccard('a b', 'c d'), 0);
// Families: truth always survives its own points; quadratic 3 distinct x -> unique survivor
const qTruth = [1, 0, 0];
assert.deepEqual(survivorsOf('quadratic', [[-1, 1], [0, 0], [1, 1]]), [qTruth]);
assert.ok(survivorsOf('quadratic', [[0, 0], [0, 0], [1, 1]]).length >= 2);
for (const fam of Object.keys(FAMILIES)) {
  const p = FAMILIES[fam].programs[0];
  const pts = [-2, 0, 3].map((x) => [x, FAMILIES[fam].eval(p, x)]);
  assert.ok(survivorsOf(fam, pts).some((s) => s.join() === p.join()), fam);
  // deduplicated by behaviour
  const vecs = FAMILIES[fam].programs.map((q) => Array.from({ length: 13 }, (_, i) => FAMILIES[fam].eval(q, i - 6)).join(','));
  assert.equal(new Set(vecs).size, vecs.length, fam);
}
// EIG zero when no disagreement; positive when survivors disagree
const surv = survivorsOf('quadratic', [[0, 0], [0, 0], [1, 1]]);
const eigs = eigByCandidate('quadratic', surv, [0, 1, 2]);
assert.equal(eigs.find((e) => e.x === 0).eig, 0);
assert.ok(eigs.find((e) => e.x === 2).eig > 0);
// Measured selection never picks EIG-0 while EIG>0 exists; selection evals counted
const sel = selectMeasured('quadratic', surv, [0, 1, 2, -2], { costWeight: 0.1 });
assert.ok(sel.eig > 0);
assert.equal(sel.selectionEvaluations, surv.length * 4);
// Cost weight can change pick only via score; tie-break smallest-|x| deterministic
const sel2 = selectMeasured('quadratic', surv, [0, 1, 2, -2], { costWeight: 0.1 });
assert.equal(sel.x, sel2.x);
// F5 checks: clean record triggers none; each planted flaw triggers exactly its check
const clean = { headlineRate: 0.8, perFamilyRates: [0.8, 0.8, 0.8, 0.8], perFamilyFailureCounts: [3, 3, 2, 2],
  controlScore: 0.2, controlBound: 0.5, distinctParams: 20, n: 20, constantScore: 0.2, modeMass: 0.65,
  exercisedCount: 16, exercisedMinimum: 8, acceptanceScope: 'full', acceptanceLabel: 'proven' };
assert.deepEqual(FLAW_CHECKS.map((c) => c.test(clean)), [false, false, false, false, false, false]);
const plants = [
  { controlScore: 0.8 }, { distinctParams: 4 }, { constantScore: 0.65 },
  { perFamilyFailureCounts: [9, 1, 0, 0] }, { exercisedCount: 0 },
  { acceptanceScope: 'subset', acceptanceLabel: 'proven' },
];
plants.forEach((patch, i) => {
  const rec = { ...clean, ...patch };
  assert.deepEqual(FLAW_CHECKS.map((c) => c.test(rec)),
    FLAW_CHECKS.map((_, j) => j === i), `plant ${i}`);
});
console.log('test-f: all assertions passed');
