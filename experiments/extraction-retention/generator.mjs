// Evaluator/generator only. Learner receives examples only. See PREREG.md
// (frozen alone at af0a299). Copied from coverage-hybrid-reuse v2 with
// only the seed domain string changed (prereg-disclosed). Parameter and
// input draws in exactly the v2 generator order; hashed seed derivation.
import { createHash } from 'node:crypto';
import { mulberry32 } from './lib.mjs';

export const FAMILIES = ['cubic_mixed', 'abs_bilinear', 'maxmin_square', 'quartic_interaction'];
export const PAIRS = [['cubic_mixed', 'abs_bilinear'], ['cubic_mixed', 'maxmin_square'],
  ['cubic_mixed', 'quartic_interaction'], ['abs_bilinear', 'maxmin_square'],
  ['abs_bilinear', 'quartic_interaction'], ['maxmin_square', 'quartic_interaction']];

export function deriveSeed(kind, id, i) {
  const digest = createHash('sha256')
    .update(`wora-extraction-retention-v1:${kind}:${id}:${i}`).digest();
  return digest.readUInt32BE(0);
}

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

export function generateAcquisition(seed, family) {
  const rng = mulberry32(seed);
  const truth = makePhaseATruth(family, rng);
  return { seed, family, params: truth.params, fn: truth.fn, ...sampleSets(rng, truth.fn, false) };
}

export function generateComposition(seed, pair) {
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

/** Evaluator-side truth term list for an acquisition task (structural
 *  recovery check only; never given to the learner). Zero coefficients
 *  omitted, matching learner program form. */
export function acquisitionTruthTerms(family, params) {
  const [a, b, c, d, e] = params;
  const terms = [
    { render: CORES[family][0][0], coeff: a },
    { render: CORES[family][1][0], coeff: b },
  ];
  if (c !== 0) terms.push({ render: 'x', coeff: c });
  if (d !== 0) terms.push({ render: 'z', coeff: d });
  if (e !== 0) terms.push({ render: '1', coeff: e });
  return terms;
}
