// Evaluator/generator only. The learner (lib.mjs nativeDiscovery)
// never imports this file and receives examples only. See PREREG.md.
import { mulberry32, predictG0 } from './lib.mjs';

export const OOG_SEEDS = [20261701, 20261702, 20261703, 20261704, 20261705, 20261706, 20261707, 20261708];
export const OOG_FAMILIES = ['cubic_mixed', 'abs_bilinear', 'maxmin_square', 'quartic_interaction',
  'cubic_mixed', 'abs_bilinear', 'maxmin_square', 'quartic_interaction'];
export const ING_SEEDS = [20261711, 20261712, 20261713, 20261714];
export const ING_FAMILIES = ['bilinear', 'modular', 'gated', 'quadratic'];

function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
function range(rng, lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); }

export function makeTruth(family, rng) {
  let params; let fn; let truthTerms = null;
  if (family === 'cubic_mixed') {
    const a = pick(rng, [-2, -1, 1, 2]); const b = pick(rng, [-2, -1, 1, 2]);
    const c = range(rng, -3, 3); const d = range(rng, -3, 3); const e = range(rng, -5, 5);
    params = [a, b, c, d, e];
    fn = (x, z) => a * x * x * z + b * z * z * x + c * x + d * z + e;
    truthTerms = [
      { render: '(sq(x)*z)', coeff: a }, { render: '(sq(z)*x)', coeff: b },
      { render: 'x', coeff: c }, { render: 'z', coeff: d }, { render: '1', coeff: e },
    ].filter((t) => t.coeff !== 0);
  } else if (family === 'abs_bilinear') {
    let a; let b;
    do { a = pick(rng, [-2, -1, 1, 2]); b = pick(rng, [-2, -1, 1, 2]); } while (a + b === 0);
    const c = range(rng, -3, 3); const d = range(rng, -3, 3); const e = range(rng, -5, 5);
    params = [a, b, c, d, e];
    fn = (x, z) => a * Math.abs(x) * z + b * Math.abs(z) * x + c * x + d * z + e;
    truthTerms = [
      { render: '(abs(x)*z)', coeff: a }, { render: '(abs(z)*x)', coeff: b },
      { render: 'x', coeff: c }, { render: 'z', coeff: d }, { render: '1', coeff: e },
    ].filter((t) => t.coeff !== 0);
  } else if (family === 'maxmin_square') {
    let a; let b;
    do { a = pick(rng, [-2, -1, 1, 2]); b = pick(rng, [-2, -1, 1, 2]); } while (a === b);
    const c = range(rng, -3, 3); const d = range(rng, -3, 3); const e = range(rng, -5, 5);
    params = [a, b, c, d, e];
    fn = (x, z) => a * Math.max(x, z) ** 2 + b * Math.min(x, z) ** 2 + c * x + d * z + e;
    truthTerms = [
      { render: 'sq(max(x,z))', coeff: a }, { render: 'sq(min(x,z))', coeff: b },
      { render: 'x', coeff: c }, { render: 'z', coeff: d }, { render: '1', coeff: e },
    ].filter((t) => t.coeff !== 0);
  } else if (family === 'quartic_interaction') {
    const a = pick(rng, [-2, -1, 1, 2]); const b = range(rng, -3, 3);
    const c = range(rng, -3, 3); const d = range(rng, -3, 3); const e = range(rng, -5, 5);
    params = [a, b, c, d, e];
    fn = (x, z) => a * (x * z) ** 2 + b * x * z + c * x + d * z + e;
    truthTerms = [
      { render: 'sq((x*z))', coeff: a }, { render: '(x*z)', coeff: b },
      { render: 'x', coeff: c }, { render: 'z', coeff: d }, { render: '1', coeff: e },
    ].filter((t) => t.coeff !== 0);
  } else if (family === 'bilinear') {
    const a = pick(rng, [-3, -2, -1, 1, 2, 3]);
    params = [a, range(rng, -3, 3), range(rng, -3, 3), range(rng, -5, 5)];
    fn = (x, z) => predictG0({ family, params }, x, z);
  } else if (family === 'modular') {
    const a = pick(rng, [-4, -3, -2, -1, 1, 2, 3, 4]);
    params = [a, range(rng, -4, 4), range(rng, -5, 5), pick(rng, [7, 9, 11, 13]), range(rng, -3, 3)];
    fn = (x, z) => predictG0({ family, params }, x, z);
  } else if (family === 'gated') {
    const a = pick(rng, [-3, -2, -1, 1, 2, 3]);
    params = [a, range(rng, -3, 3), range(rng, -3, 3), range(rng, -5, 5)];
    fn = (x, z) => predictG0({ family, params }, x, z);
  } else if (family === 'quadratic') {
    const a = pick(rng, [-2, -1, 1, 2]);
    params = [a, range(rng, -2, 2), range(rng, -3, 3), range(rng, -3, 3), range(rng, -5, 5)];
    fn = (x, z) => predictG0({ family, params }, x, z);
  } else throw new Error(`unknown family ${family}`);
  return { family, params, fn, truthTerms };
}

export function generateCase(seed, family) {
  const rng = mulberry32(seed);
  const truth = makeTruth(family, rng);
  const trainKeys = new Set(); const training = [];
  while (training.length < 36) {
    const x = range(rng, -6, 6); const z = range(rng, -6, 6);
    const k = `${x},${z}`;
    if (trainKeys.has(k)) continue;
    trainKeys.add(k); training.push({ x, z, y: truth.fn(x, z) });
  }
  const extrapolation = []; const extraKeys = new Set();
  while (extrapolation.length < 24) {
    const x = range(rng, -12, 12); const z = range(rng, -12, 12);
    if (Math.max(Math.abs(x), Math.abs(z)) < 7) continue;
    const k = `${x},${z}`;
    if (trainKeys.has(k) || extraKeys.has(k)) continue;
    extraKeys.add(k); extrapolation.push({ x, z, y: truth.fn(x, z) });
  }
  const composition = [];
  while (composition.length < 16) {
    const x = range(rng, -4, 4); const z = range(rng, -4, 4); const w = range(rng, -3, 3);
    const inner = truth.fn(x, z);
    const y = truth.fn(inner, w);
    if (!Number.isSafeInteger(y) || !Number.isSafeInteger(inner)) throw new Error('unsafe integer in composition');
    composition.push({ x, z, w, inner, y });
  }
  for (const e of [...training, ...extrapolation]) {
    if (!Number.isSafeInteger(e.y)) throw new Error('unsafe integer in examples');
  }
  return { seed, family, params: truth.params, truthTerms: truth.truthTerms, fn: truth.fn, training, extrapolation, composition };
}
