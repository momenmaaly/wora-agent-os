// Evaluator/generator only. Learner receives examples only. See PREREG.md.
import { mulberry32 } from './lib.mjs';

export const PHASE_A_SEEDS = [20262701, 20262702, 20262703, 20262704, 20262705, 20262706, 20262707, 20262708];
export const PHASE_A_FAMILIES = ['cubic_mixed', 'abs_bilinear', 'maxmin_square', 'quartic_interaction',
  'cubic_mixed', 'abs_bilinear', 'maxmin_square', 'quartic_interaction'];
export const PHASE_B_SEEDS = [20262801, 20262802, 20262803, 20262804, 20262805, 20262806, 20262807, 20262808];
export const PHASE_B_PAIRS = [['cubic_mixed', 'abs_bilinear'], ['cubic_mixed', 'maxmin_square'],
  ['cubic_mixed', 'quartic_interaction'], ['abs_bilinear', 'maxmin_square'],
  ['abs_bilinear', 'quartic_interaction'], ['maxmin_square', 'quartic_interaction'],
  ['cubic_mixed', 'abs_bilinear'], ['abs_bilinear', 'quartic_interaction']];

// Nonlinear core term-pair per family: [render, fn] (evaluator-side only).
export const CORES = {
  cubic_mixed: [['(sq(x)*z)', (x, z) => x * x * z], ['(sq(z)*x)', (x, z) => z * z * x]],
  abs_bilinear: [['(abs(x)*z)', (x, z) => Math.abs(x) * z], ['(abs(z)*x)', (x, z) => Math.abs(z) * x]],
  maxmin_square: [['sq(max(x,z))', (x, z) => Math.max(x, z) ** 2], ['sq(min(x,z))', (x, z) => Math.min(x, z) ** 2]],
  quartic_interaction: [['sq((x*z))', (x, z) => (x * z) ** 2], ['(x*z)', (x, z) => x * z]],
};

function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
function range(rng, lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); }

export function makePhaseATruth(family, rng) {
  let params; let fn;
  if (family === 'cubic_mixed') {
    const a = pick(rng, [-2, -1, 1, 2]); const b = pick(rng, [-2, -1, 1, 2]);
    const c = range(rng, -3, 3); const d = range(rng, -3, 3); const e = range(rng, -5, 5);
    params = [a, b, c, d, e]; fn = (x, z) => a * x * x * z + b * z * z * x + c * x + d * z + e;
  } else if (family === 'abs_bilinear') {
    let a; let b;
    do { a = pick(rng, [-2, -1, 1, 2]); b = pick(rng, [-2, -1, 1, 2]); } while (a + b === 0);
    const c = range(rng, -3, 3); const d = range(rng, -3, 3); const e = range(rng, -5, 5);
    params = [a, b, c, d, e]; fn = (x, z) => a * Math.abs(x) * z + b * Math.abs(z) * x + c * x + d * z + e;
  } else if (family === 'maxmin_square') {
    let a; let b;
    do { a = pick(rng, [-2, -1, 1, 2]); b = pick(rng, [-2, -1, 1, 2]); } while (a === b);
    const c = range(rng, -3, 3); const d = range(rng, -3, 3); const e = range(rng, -5, 5);
    params = [a, b, c, d, e]; fn = (x, z) => a * Math.max(x, z) ** 2 + b * Math.min(x, z) ** 2 + c * x + d * z + e;
  } else if (family === 'quartic_interaction') {
    const a = pick(rng, [-2, -1, 1, 2]); const b = range(rng, -3, 3);
    const c = range(rng, -3, 3); const d = range(rng, -3, 3); const e = range(rng, -5, 5);
    params = [a, b, c, d, e]; fn = (x, z) => a * (x * z) ** 2 + b * x * z + c * x + d * z + e;
  } else throw new Error(`unknown family ${family}`);
  return { family, params, fn };
}

function sampleSets(rng, fn, interpolation) {
  const trainKeys = new Set(); const training = [];
  while (training.length < 36) {
    const x = range(rng, -6, 6); const z = range(rng, -6, 6);
    const k = `${x},${z}`;
    if (trainKeys.has(k)) continue;
    trainKeys.add(k); training.push({ x, z, y: fn(x, z) });
  }
  const extrapolation = []; const used = new Set(trainKeys);
  while (extrapolation.length < 24) {
    const x = range(rng, -12, 12); const z = range(rng, -12, 12);
    if (Math.max(Math.abs(x), Math.abs(z)) < 7) continue;
    const k = `${x},${z}`;
    if (used.has(k)) continue;
    used.add(k); extrapolation.push({ x, z, y: fn(x, z) });
  }
  const interp = [];
  if (interpolation) {
    while (interp.length < 16) {
      const x = range(rng, -6, 6); const z = range(rng, -6, 6);
      const k = `${x},${z}`;
      if (used.has(k)) continue;
      used.add(k); interp.push({ x, z, y: fn(x, z) });
    }
  }
  for (const e of [...training, ...extrapolation, ...interp]) {
    if (!Number.isSafeInteger(e.y)) throw new Error('unsafe integer in examples');
  }
  return { training, extrapolation, interpolation: interp };
}

export function generatePhaseA(seed, family) {
  const rng = mulberry32(seed);
  const truth = makePhaseATruth(family, rng);
  return { seed, family, params: truth.params, fn: truth.fn, ...sampleSets(rng, truth.fn, false) };
}

export function generatePhaseB(seed, pair) {
  const rng = mulberry32(seed);
  const coeffs = [];
  for (const fam of pair) {
    let a; let b;
    if (fam === 'abs_bilinear') { do { a = pick(rng, [-2, -1, 1, 2]); b = pick(rng, [-2, -1, 1, 2]); } while (a + b === 0); }
    else if (fam === 'maxmin_square') { do { a = pick(rng, [-2, -1, 1, 2]); b = pick(rng, [-2, -1, 1, 2]); } while (a === b); }
    else { a = pick(rng, [-2, -1, 1, 2]); b = pick(rng, [-2, -1, 1, 2]); }
    coeffs.push([a, b]);
  }
  const e = range(rng, -5, 5);
  const truthTerms = [];
  pair.forEach((fam, i) => {
    CORES[fam].forEach(([render], j) => truthTerms.push({ render, coeff: coeffs[i][j] }));
  });
  truthTerms.push({ render: '1', coeff: e });
  const fn = (x, z) => {
    let s = e;
    pair.forEach((fam, i) => { CORES[fam].forEach(([, f], j) => { s += coeffs[i][j] * f(x, z); }); });
    return s;
  };
  return { seed, pair, coeffs, constant: e, truthTerms, fn, ...sampleSets(rng, fn, true) };
}

export function shuffledExamples(examples, seed) {
  const rng = mulberry32(seed);
  const ys = examples.map((e) => e.y);
  for (let i = ys.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [ys[i], ys[j]] = [ys[j], ys[i]];
  }
  return examples.map((e, i) => ({ x: e.x, z: e.z, y: ys[i] }));
}
