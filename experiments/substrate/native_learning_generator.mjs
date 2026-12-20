// Sealed generator for the native-learning transfer test
// (docs/NATIVE_LEARNING_PREREG.md, committed before this code).
// Separate from learner/solver code: coefficients, seeds' data, and
// held-out answers exist only here and in the runner's scoring step.
// Nothing in the runtime imports this file.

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

export function generateNativeLearningSet(seed) {
  const rand = rng(seed);
  const aChoices = [-2, -1, 1, 2];
  const truth = {
    a: aChoices[Math.floor(rand() * aChoices.length)],
    b: intIn(rand, -3, 3),
    c: intIn(rand, -3, 3),
    d: intIn(rand, -5, 5),
  };
  const f = (x, z) => truth.a * x * z + truth.b * x + truth.c * z + truth.d;

  const acquisition = [];
  const seen = new Set();
  while (acquisition.length < 24) {
    const x = intIn(rand, -5, 5);
    const z = intIn(rand, -5, 5);
    const key = `${x},${z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    acquisition.push({ x, z, y: f(x, z) });
  }

  const heldout = [];
  const heldSeen = new Set();
  while (heldout.length < 24) {
    const pick = () => (rand() < 0.5 ? intIn(rand, -20, -6) : intIn(rand, 6, 20));
    const x = pick();
    const z = pick();
    const key = `${x},${z}`;
    if (heldSeen.has(key) || seen.has(key)) continue;
    heldSeen.add(key);
    heldout.push({ kind: 'extrapolation', x, z, y: f(x, z) });
  }
  while (heldout.length < 40) {
    const x = intIn(rand, -8, 8);
    const z = intIn(rand, -8, 8);
    const w = intIn(rand, -8, 8);
    heldout.push({ kind: 'composition', x, z, w, y: f(f(x, z), w) });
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
