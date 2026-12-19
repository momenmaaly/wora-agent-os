// Sealed generator for the family-selection / program-grammar
// induction test (docs/FAMILY_SELECTION_PREREG.md, committed before
// this code). Separate from learner/solver code: the true family per
// seed, parameters, and held-out answers exist only here and in the
// runner's scoring step. The learner receives examples only — no
// seed, no seed index, no family label. Nothing in the runtime
// imports this file.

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

// Stratified by seed index (frozen in the pre-registration) so form
// selection is exercised twice per family across the 8 seeds.
const FAMILY_BY_INDEX = [
  'bilinear', 'modular', 'gated', 'quadratic',
  'bilinear', 'modular', 'gated', 'quadratic',
];

function drawTruth(rand, family) {
  switch (family) {
    case 'bilinear':
      return {
        family,
        params: [pick(rand, [-2, -1, 1, 2]), intIn(rand, -3, 3), intIn(rand, -3, 3), intIn(rand, -5, 5)],
      };
    case 'modular':
      return {
        family,
        params: [
          pick(rand, [-4, -3, -2, 2, 3, 4]),
          pick(rand, [-4, -3, -2, 2, 3, 4]),
          intIn(rand, -5, 5),
          pick(rand, [7, 9, 11, 13]),
          intIn(rand, -3, 3),
        ],
      };
    case 'gated':
      return {
        family,
        params: [
          pick(rand, [-3, -2, -1, 1, 2, 3]),
          pick(rand, [-3, -2, -1, 1, 2, 3]),
          intIn(rand, -3, 3),
          intIn(rand, -5, 5),
        ],
      };
    case 'quadratic':
      return {
        family,
        params: [
          pick(rand, [-2, -1, 1, 2]),
          pick(rand, [-2, -1, 1, 2]),
          intIn(rand, -3, 3),
          intIn(rand, -3, 3),
          intIn(rand, -5, 5),
        ],
      };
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
    default: throw new Error(`unknown family ${truth.family}`);
  }
}

export function generateFamilySelectionSet(seed, seedIndex) {
  const rand = rng(seed);
  const truth = drawTruth(rand, FAMILY_BY_INDEX[seedIndex]);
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

  // Shuffled control: same inputs, same outcome multiset, seeded
  // permutation (Fisher-Yates), relationship destroyed.
  const outcomes = acquisition.map((ex) => ex.y);
  for (let i = outcomes.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [outcomes[i], outcomes[j]] = [outcomes[j], outcomes[i]];
  }
  const shuffledAcquisition = acquisition.map((ex, i) => ({ x: ex.x, z: ex.z, y: outcomes[i] }));

  return { seed, truth, acquisition, shuffledAcquisition, heldout };
}
