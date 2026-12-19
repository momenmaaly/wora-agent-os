// Sealed generator for Q1 abstention repair + guided-search
// efficiency (docs/Q1_REPAIR_GUIDED_SEARCH_PREREG.md, frozen before
// this code; prereg sha256 7ff57345f443cc611bdf30aba409a432157e36f6b
// af08482da0e72f0d7897f2d). Separate from learner code: true
// families, parameters, and held-out answers exist only here and in
// the runner's scoring step. The learner receives examples only.
// Nothing in the runtime imports this file. Non-collapse exclusions
// from the prereg are enforced in drawTruth: abs_diff b != c,
// step_select a != b, cubic_cross/mod5_linear leading coefficient
// nonzero by range.

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function intIn(rand, lo, hi) {
  return lo + Math.floor(rand() * (hi - lo + 1));
}

function pick(rand, choices) {
  return choices[Math.floor(rand() * choices.length)];
}

function posmod(value, modulus) {
  return ((value % modulus) + modulus) % modulus;
}

const OOG_BY_INDEX = [
  'cubic_cross', 'abs_diff', 'step_select', 'mod5_linear',
  'cubic_cross', 'abs_diff', 'step_select', 'mod5_linear',
];
const IN_GRAMMAR_BY_INDEX = ['bilinear', 'modular', 'gated', 'quadratic'];
const PAIRS_BY_INDEX = [
  ['bilinear', 'modular'], ['gated', 'quadratic'],
  ['modular', 'gated'], ['quadratic', 'bilinear'],
  ['bilinear', 'modular'], ['gated', 'quadratic'],
  ['modular', 'gated'], ['quadratic', 'bilinear'],
];

function drawTruth(rand, family) {
  switch (family) {
    case 'bilinear':
      return { family, params: [pick(rand, [-2, -1, 1, 2]), intIn(rand, -3, 3), intIn(rand, -3, 3), intIn(rand, -5, 5)] };
    case 'modular':
      return { family, params: [pick(rand, [-4, -3, -2, 2, 3, 4]), pick(rand, [-4, -3, -2, 2, 3, 4]), intIn(rand, -5, 5), pick(rand, [7, 9, 11, 13]), intIn(rand, -3, 3)] };
    case 'gated':
      return { family, params: [pick(rand, [-3, -2, -1, 1, 2, 3]), pick(rand, [-3, -2, -1, 1, 2, 3]), intIn(rand, -3, 3), intIn(rand, -5, 5)] };
    case 'quadratic':
      return { family, params: [pick(rand, [-2, -1, 1, 2]), pick(rand, [-2, -1, 1, 2]), intIn(rand, -3, 3), intIn(rand, -3, 3), intIn(rand, -5, 5)] };
    case 'cubic_cross':
      return { family, params: [pick(rand, [-1, 1]), intIn(rand, -3, 3), intIn(rand, -3, 3), intIn(rand, -5, 5)] };
    case 'abs_diff': {
      // Non-collapse exclusion (prereg): b != c. With b == c the
      // truth is (a+b)*max(x,z) + (b-a)*min(x,z) + d, a gated
      // program for the in-range combinations enumerated there.
      const a = pick(rand, [-3, -2, 2, 3]);
      const b = intIn(rand, -2, 2);
      let c = intIn(rand, -2, 2);
      while (c === b) c = intIn(rand, -2, 2);
      return { family, params: [a, b, c, intIn(rand, -5, 5)] };
    }
    case 'step_select': {
      const a = pick(rand, [-3, -2, -1, 1, 2, 3]);
      let b = pick(rand, [-3, -2, -1, 1, 2, 3]);
      while (b === a) b = pick(rand, [-3, -2, -1, 1, 2, 3]);
      return { family, params: [a, b, intIn(rand, -2, 2), intIn(rand, -5, 5)] };
    }
    case 'mod5_linear':
      return { family, params: [pick(rand, [-3, -2, 2, 3]), pick(rand, [-2, -1, 1, 2]), intIn(rand, -2, 2), intIn(rand, -5, 5)] };
    default:
      throw new Error(`unknown family ${family}`);
  }
}

function applyTruth(truth, x, z) {
  const p = truth.params;
  switch (truth.family) {
    case 'bilinear': return p[0] * x * z + p[1] * x + p[2] * z + p[3];
    case 'modular': return posmod(p[0] * x + p[1] * z + p[2], p[3]) + p[4];
    case 'gated': return Math.max(p[0] * x, p[1] * z) + p[2] * Math.min(x, z) + p[3];
    case 'quadratic': return p[0] * x * x + p[1] * z * z + p[2] * x + p[3] * z + p[4];
    case 'cubic_cross': return p[0] * x * x * z + p[1] * x + p[2] * z + p[3];
    case 'abs_diff': return p[0] * Math.abs(x - z) + p[1] * x + p[2] * z + p[3];
    case 'step_select': return (x >= z ? p[0] * x : p[1] * z) + p[2] * Math.min(x, z) + p[3];
    case 'mod5_linear': return p[0] * posmod(x + 2 * z, 5) + p[1] * x + p[2] * z + p[3];
    default: throw new Error(`unknown family ${truth.family}`);
  }
}

function generateTask(rand, truth) {
  const f = (x, z) => applyTruth(truth, x, z);
  const acquisition = [];
  const seen = new Set();
  while (acquisition.length < 36) {
    const x = intIn(rand, -6, 6);
    const z = intIn(rand, -6, 6);
    const key = `${x},${z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    acquisition.push({ x, z, y: f(x, z) });
  }
  const heldout = [];
  const heldSeen = new Set();
  while (heldout.length < 16) {
    const pickCoord = () => (rand() < 0.5 ? intIn(rand, -20, -7) : intIn(rand, 7, 20));
    const x = pickCoord();
    const z = pickCoord();
    const key = `${x},${z}`;
    if (heldSeen.has(key) || seen.has(key)) continue;
    heldSeen.add(key);
    heldout.push({ kind: 'extrapolation', x, z, y: f(x, z) });
  }
  while (heldout.length < 28) {
    const x = intIn(rand, -8, 8);
    const z = intIn(rand, -8, 8);
    const w = intIn(rand, -8, 8);
    heldout.push({ kind: 'composition', x, z, w, y: f(f(x, z), w) });
  }
  while (heldout.length < 40) {
    const x = intIn(rand, -8, 8);
    const z = intIn(rand, -8, 8);
    const w = intIn(rand, -8, 8);
    heldout.push({ kind: 'aggregation', x, z, w, y: f(x, z) + f(z, w) });
  }
  const outcomes = acquisition.map((ex) => ex.y);
  for (let i = outcomes.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [outcomes[i], outcomes[j]] = [outcomes[j], outcomes[i]];
  }
  const shuffledAcquisition = acquisition.map((ex, i) => ({ x: ex.x, z: ex.z, y: outcomes[i] }));
  return { truth, acquisition, shuffledAcquisition, heldout };
}

export function generateMisspecSet(seed, seedIndex) {
  const rand = rng(seed);
  return { seed, ...generateTask(rand, drawTruth(rand, OOG_BY_INDEX[seedIndex])) };
}

export function generateInGrammarSet(seed, seedIndex) {
  const rand = rng(seed);
  return { seed, ...generateTask(rand, drawTruth(rand, IN_GRAMMAR_BY_INDEX[seedIndex])) };
}

export function generateContinualSet(seed, seedIndex) {
  const rand = rng(seed);
  const [familyA, familyB] = PAIRS_BY_INDEX[seedIndex];
  const taskA = generateTask(rand, drawTruth(rand, familyA));
  const taskB = generateTask(rand, drawTruth(rand, familyB));
  return { seed, taskA, taskB };
}
