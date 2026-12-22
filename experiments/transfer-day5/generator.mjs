// Evaluator/generator only. Learner receives examples only (plus
// counted oracle probes answering the clean presented truth in the
// acceptance-B stage). See PREREG-V2.md (sha256 27911ff8..., frozen
// before v2 implementation changes/data; v1 PREREG.md fb7d818b...
// preserved, v1 hard-gate G3 failure not reinterpreted).
//
// Seed formula (prereg-v2 section 2): seed(kind,i) =
// uint32BE(SHA256("wora-sprint-day5-transfer-v2:" + kind + ":" + i)).
// Smoke runs use a disjoint domain string and are never evidence.
// Auxiliary streams derive by domain separation (kind strings
// shuffle-*, noise-*, wrong-lib, random-lib), never seed+constant.
// Per-task RNG is mulberry32 (functional-coverage generator), seeded
// only by the hashed seed; no consecutive-seed blocks.
//
// G0/OOG truth definitions copied from q1_repair_guided_generator.mjs
// drawTruth/applyTruth (non-collapse exclusions abs_diff b!=c,
// step_select a!=b, leading coefficients nonzero by range), with the
// prereg T3a constant restriction as the only range change.
// Composition cores/coefficient exclusions copied from
// functional-coverage generator.mjs CORES/generateComposition,
// generalized from pairs to pairs+triples for T1 depth-3.
import { createHash } from 'node:crypto';
import { mulberry32, CANONICAL_RENDERS } from './lib.mjs';

export const SEED_DOMAIN = 'wora-sprint-day5-transfer-v2';
export const G0_FAMILIES = ['bilinear', 'modular', 'gated', 'quadratic'];
export const OOG_FAMILIES = ['cubic_cross', 'abs_diff', 'step_select', 'mod5_linear'];
export const DISCOVERY_FAMILIES = ['cubic_mixed', 'abs_bilinear', 'maxmin_square', 'quartic_interaction'];
export const PAIRS = [['cubic_mixed', 'abs_bilinear'], ['cubic_mixed', 'maxmin_square'],
  ['cubic_mixed', 'quartic_interaction'], ['abs_bilinear', 'maxmin_square'],
  ['abs_bilinear', 'quartic_interaction'], ['maxmin_square', 'quartic_interaction']];
export const TRIPLES = [['cubic_mixed', 'abs_bilinear', 'maxmin_square'],
  ['cubic_mixed', 'abs_bilinear', 'quartic_interaction'],
  ['cubic_mixed', 'maxmin_square', 'quartic_interaction'],
  ['abs_bilinear', 'maxmin_square', 'quartic_interaction']];

export function deriveSeed(kind, i, domain = SEED_DOMAIN) {
  const digest = createHash('sha256').update(`${domain}:${kind}:${i}`).digest();
  return digest.readUInt32BE(0);
}

export const CORES = {
  cubic_mixed: [['(sq(x)*z)', (x, z) => x * x * z], ['(sq(z)*x)', (x, z) => z * z * x]],
  abs_bilinear: [['(abs(x)*z)', (x, z) => Math.abs(x) * z], ['(abs(z)*x)', (x, z) => Math.abs(z) * x]],
  maxmin_square: [['sq(max(x,z))', (x, z) => Math.max(x, z) ** 2], ['sq(min(x,z))', (x, z) => Math.min(x, z) ** 2]],
  quartic_interaction: [['sq((x*z))', (x, z) => (x * z) ** 2], ['(x*z)', (x, z) => x * z]],
};

function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
function range(rng, lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); }
function posmod(v, m) { return ((v % m) + m) % m; }

// Truth definitions copied from q1_repair_guided_generator.mjs.
// constantRange overrides only the constant draw (T3a restriction).
export function drawTruth(rng, family, constantRange = null) {
  const cst = (lo, hi) => (constantRange
    ? range(rng, constantRange[0], constantRange[1]) : range(rng, lo, hi));
  switch (family) {
    case 'bilinear':
      return { family, params: [pick(rng, [-2, -1, 1, 2]), range(rng, -3, 3), range(rng, -3, 3), cst(-5, 5)] };
    case 'modular':
      return { family, params: [pick(rng, [-4, -3, -2, 2, 3, 4]), pick(rng, [-4, -3, -2, 2, 3, 4]), range(rng, -5, 5), pick(rng, [7, 9, 11, 13]), cst(-3, 3)] };
    case 'gated':
      return { family, params: [pick(rng, [-3, -2, -1, 1, 2, 3]), pick(rng, [-3, -2, -1, 1, 2, 3]), range(rng, -3, 3), cst(-5, 5)] };
    case 'quadratic':
      return { family, params: [pick(rng, [-2, -1, 1, 2]), pick(rng, [-2, -1, 1, 2]), range(rng, -3, 3), range(rng, -3, 3), cst(-5, 5)] };
    case 'cubic_cross':
      return { family, params: [pick(rng, [-1, 1]), range(rng, -3, 3), range(rng, -3, 3), range(rng, -5, 5)] };
    case 'abs_diff': {
      const a = pick(rng, [-3, -2, 2, 3]);
      const b = range(rng, -2, 2);
      let c = range(rng, -2, 2);
      while (c === b) c = range(rng, -2, 2);
      return { family, params: [a, b, c, range(rng, -5, 5)] };
    }
    case 'step_select': {
      const a = pick(rng, [-3, -2, -1, 1, 2, 3]);
      let b = pick(rng, [-3, -2, -1, 1, 2, 3]);
      while (b === a) b = pick(rng, [-3, -2, -1, 1, 2, 3]);
      return { family, params: [a, b, range(rng, -2, 2), range(rng, -5, 5)] };
    }
    case 'mod5_linear':
      return { family, params: [pick(rng, [-3, -2, 2, 3]), pick(rng, [-2, -1, 1, 2]), range(rng, -2, 2), range(rng, -5, 5)] };
    default:
      throw new Error(`unknown family ${family}`);
  }
}

export function applyTruth(truth, x, z) {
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

/** Serializable truth descriptor -> clean presented truth function.
 *  Descriptors exist only in generator/scoring/oracle wiring; learner
 *  arms receive examples and an oracle callback, never a descriptor. */
export function truthFnFromDescriptor(desc) {
  if (desc.type === 'g0oog') return (x, z) => applyTruth(desc, x, z);
  if (desc.type === 't3a') {
    // Presented inputs (u,v)=(z,x), presented output y' = y + 1.
    return (u, v) => applyTruth(desc, v, u) + 1;
  }
  if (desc.type === 'composition') {
    return (x, z) => {
      let s = desc.constant;
      desc.families.forEach((fam, i) => {
        CORES[fam].forEach(([, f], j) => { s += desc.coeffs[i][j] * f(x, z); });
      });
      return s;
    };
  }
  throw new Error(`unknown descriptor type ${desc.type}`);
}

/** PREREG-V2 registered change 2: degenerate constant-truth
 *  exclusion. A drawn truth constant on witness grid [-15,15]^2 is
 *  excluded and params redrawn within the same task stream (next
 *  draws, no outcome selection; learner outputs never consulted).
 *  Applies every tier/family, including T1 compositions and the T3a
 *  presented surface. Excluded draw counts are reported per family
 *  in the design-input table. */
export function isConstantOnWitness(fn) {
  const v = fn(-15, -15);
  for (let x = -15; x <= 15; x += 1) {
    for (let z = -15; z <= 15; z += 1) {
      if (fn(x, z) !== v) return false;
    }
  }
  return true;
}

/** Draw a G0/OOG truth, redrawing within the same rng stream while
 *  the (presented, for T3a) truth is constant on the witness grid. */
export function drawNonDegenerateTruth(rng, family, constantRange = null, presented = false) {
  let excludedDraws = 0;
  for (;;) {
    const truth = drawTruth(rng, family, constantRange);
    const desc = { type: presented ? 't3a' : 'g0oog', ...truth };
    const fn = truthFnFromDescriptor(desc);
    if (!isConstantOnWitness(fn)) return { truth, desc, fn, excludedDraws };
    excludedDraws += 1;
  }
}

function sampleTraining(rng, fn, bound = 6) {
  const seen = new Set(); const training = [];
  while (training.length < 36) {
    const x = range(rng, -bound, bound); const z = range(rng, -bound, bound);
    const k = `${x},${z}`;
    if (seen.has(k)) continue;
    seen.add(k); training.push({ x, z, y: fn(x, z) });
  }
  return { training, trainKeys: seen };
}

/** Misspecification-style held-out (T0/T2/T3a): 16 extrapolation
 *  (both |.| in [7,20]), 12 composition f(f(x,z),w), 12 aggregation
 *  f(x,z)+f(z,w), inputs in [-8,8]. Draw order as in
 *  q1_repair_guided_generator.mjs generateTask. */
function misspecHeldout(rng, fn, trainKeys) {
  const heldout = [];
  const heldSeen = new Set();
  while (heldout.length < 16) {
    const pickCoord = () => (rng() < 0.5 ? range(rng, -20, -7) : range(rng, 7, 20));
    const x = pickCoord(); const z = pickCoord();
    const k = `${x},${z}`;
    if (heldSeen.has(k) || trainKeys.has(k)) continue;
    heldSeen.add(k);
    heldout.push({ kind: 'extrapolation', x, z, y: fn(x, z) });
  }
  while (heldout.length < 28) {
    const x = range(rng, -8, 8); const z = range(rng, -8, 8); const w = range(rng, -8, 8);
    heldout.push({ kind: 'composition', x, z, w, y: fn(fn(x, z), w) });
  }
  while (heldout.length < 40) {
    const x = range(rng, -8, 8); const z = range(rng, -8, 8); const w = range(rng, -8, 8);
    heldout.push({ kind: 'aggregation', x, z, w, y: fn(x, z) + fn(z, w) });
  }
  return heldout;
}

/** T1/T3b-style held-out: 24 extrapolation + 16 interpolation disjoint
 *  from training. Bounds parameterised for T3b ([10,15] / [-9,9]). */
function extrapInterpHeldout(rng, fn, trainKeys, {
  extrapLo = 7, extrapHi = 12, interpBound = 6,
} = {}) {
  const heldout = [];
  const used = new Set(trainKeys);
  while (heldout.filter((e) => e.kind === 'extrapolation').length < 24) {
    const x = range(rng, -extrapHi, extrapHi); const z = range(rng, -extrapHi, extrapHi);
    if (Math.max(Math.abs(x), Math.abs(z)) < extrapLo) continue;
    const k = `${x},${z}`;
    if (used.has(k)) continue;
    used.add(k); heldout.push({ kind: 'extrapolation', x, z, y: fn(x, z) });
  }
  while (heldout.length < 40) {
    const x = range(rng, -interpBound, interpBound);
    const z = range(rng, -interpBound, interpBound);
    const k = `${x},${z}`;
    if (used.has(k)) continue;
    used.add(k); heldout.push({ kind: 'interpolation', x, z, y: fn(x, z) });
  }
  return heldout;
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

function compositionTask(seed, families, { excludeDegenerate = true } = {}) {
  const rng = mulberry32(seed);
  let coeffs; let constant; let desc; let fn;
  let excludedDraws = 0;
  for (;;) {
    coeffs = [];
    for (const fam of families) {
      let a; let b;
      if (fam === 'abs_bilinear') {
        do { a = pick(rng, [-2, -1, 1, 2]); b = pick(rng, [-2, -1, 1, 2]); } while (a + b === 0);
      } else if (fam === 'maxmin_square') {
        do { a = pick(rng, [-2, -1, 1, 2]); b = pick(rng, [-2, -1, 1, 2]); } while (a === b);
      } else { a = pick(rng, [-2, -1, 1, 2]); b = pick(rng, [-2, -1, 1, 2]); }
      coeffs.push([a, b]);
    }
    constant = range(rng, -5, 5);
    desc = { type: 'composition', families, coeffs, constant };
    fn = truthFnFromDescriptor(desc);
    if (!excludeDegenerate || !isConstantOnWitness(fn)) break;
    excludedDraws += 1;
  }
  const { training, trainKeys } = sampleTraining(rng, fn, 6);
  const heldout = extrapInterpHeldout(rng, fn, trainKeys);
  const truthTerms = [];
  families.forEach((fam, i) => {
    CORES[fam].forEach(([render], j) => truthTerms.push({ render, coeff: coeffs[i][j] }));
  });
  if (constant !== 0) truthTerms.push({ render: '1', coeff: constant });
  // Representability certificate (prereg T1): every core render in the
  // canonical library, term count <=7, coefficients in range.
  const representable = truthTerms.length <= 7
    && truthTerms.every((t) => CANONICAL_RENDERS.includes(t.render))
    && truthTerms.every((t) => (t.render === '1'
      ? t.coeff >= -5 && t.coeff <= 5 && t.coeff !== 0
      : [-2, -1, 1, 2].includes(t.coeff)));
  return { desc, fn, training, heldout, truthTerms, representable, excludedDraws };
}

/** Disjoint acquisition task for wrong-library construction
 *  (functional-coverage pattern): single discovery family, shuffled
 *  by the caller with a hashed shuffle stream before discovery. */
export function generateWrongLibAcquisition(seed, family) {
  const built = compositionTask(seed, [family], { excludeDegenerate: false });
  return { descriptor: built.desc, training: built.training };
}

const T3A_CONSTANT_RANGES = {
  bilinear: [-5, 4], gated: [-5, 4], modular: [-3, 2], quadratic: [-5, 4],
};

/** Generate all tasks. Frozen counts: T0 64 (16/family), T1 32
 *  (20 depth-2 cycling 6 pairs + 12 depth-3 cycling 4 triples),
 *  T2 96 (24/family), T3a 32 (8/family), T3b 32 (8/family).
 *  Smoke scale reduces counts proportionally and must use a disjoint
 *  seed domain; smoke output is pipeline validation, never evidence. */
export function generateAllTasks({ domain = SEED_DOMAIN, smoke = false } = {}) {
  const tasks = [];
  const derivedSeeds = []; // {kind, i, seed} for distinctness gate
  const seedOf = (kind, i) => {
    const seed = deriveSeed(kind, i, domain);
    derivedSeeds.push({ kind, i, seed });
    return seed;
  };
  const addTask = (tier, family, indexInTier, kind, i, built, extra = {}) => {
    const seed = seedOf(kind, i);
    const shuffleSeed = seedOf(`shuffle-${tier}`, indexInTier);
    const task = {
      id: `${tier}-${indexInTier}`, tier, family, indexInTier,
      seedKind: kind, seedIndex: i, seed, shuffleSeed,
      descriptor: built.desc, training: built.training,
      shuffledTraining: shuffledExamples(built.training, shuffleSeed),
      heldout: built.heldout, ...extra,
    };
    tasks.push(task);
    return task;
  };

  // T0: same-family new instances, G0 families.
  const t0Per = smoke ? 2 : 16;
  let idx = 0;
  for (const family of G0_FAMILIES) {
    for (let i = 0; i < t0Per; i += 1) {
      const seed = deriveSeed(`t0-${family}`, i, domain);
      const rng = mulberry32(seed);
      const { desc, fn, excludedDraws } = drawNonDegenerateTruth(rng, family);
      const { training, trainKeys } = sampleTraining(rng, fn, 6);
      const heldout = misspecHeldout(rng, fn, trainKeys);
      addTask('t0', family, idx, `t0-${family}`, i, { desc, training, heldout },
        { excludedDraws });
      idx += 1;
    }
  }

  // T1: unseen compositions of acquired primitives.
  const t1Depth2 = smoke ? 6 : 20;
  const t1Depth3 = smoke ? 4 : 12;
  idx = 0;
  for (let i = 0; i < t1Depth2; i += 1) {
    const families = PAIRS[i % PAIRS.length];
    const seed = deriveSeed('t1', idx, domain);
    const built = compositionTask(seed, families);
    addTask('t1', families.join('+'), idx, 't1', idx, built, {
      depth: 2, families, truthTerms: built.truthTerms,
      representable: built.representable, excludedDraws: built.excludedDraws,
    });
    idx += 1;
  }
  for (let i = 0; i < t1Depth3; i += 1) {
    const families = TRIPLES[i % TRIPLES.length];
    const seed = deriveSeed('t1', idx, domain);
    const built = compositionTask(seed, families);
    addTask('t1', families.join('+'), idx, 't1', idx, built, {
      depth: 3, families, truthTerms: built.truthTerms,
      representable: built.representable, excludedDraws: built.excludedDraws,
    });
    idx += 1;
  }

  // T2: unfamiliar structures outside supplied grammar G0.
  const t2Per = smoke ? 2 : 24;
  idx = 0;
  for (const family of OOG_FAMILIES) {
    for (let i = 0; i < t2Per; i += 1) {
      const seed = deriveSeed(`t2-${family}`, i, domain);
      const rng = mulberry32(seed);
      const { desc, fn, excludedDraws } = drawNonDegenerateTruth(rng, family);
      const { training, trainKeys } = sampleTraining(rng, fn, 6);
      const heldout = misspecHeldout(rng, fn, trainKeys);
      addTask('t2', family, idx, `t2-${family}`, i, { desc, training, heldout },
        { excludedDraws });
      idx += 1;
    }
  }

  // T3a: surface change, variable permutation + output shift, no adapter.
  const t3Per = smoke ? 2 : 8;
  idx = 0;
  for (const family of G0_FAMILIES) {
    for (let i = 0; i < t3Per; i += 1) {
      const seed = deriveSeed(`t3a-${family}`, i, domain);
      const rng = mulberry32(seed);
      const { truth, desc, fn, excludedDraws } = drawNonDegenerateTruth(
        rng, family, T3A_CONSTANT_RANGES[family], true);
      const { training, trainKeys } = sampleTraining(rng, fn, 6);
      const heldout = misspecHeldout(rng, fn, trainKeys);
      // Surface-changed check: presented truth function vs source truth
      // function on the [-15,15]^2 witness grid.
      let identical = true;
      for (let x = -15; x <= 15 && identical; x += 1) {
        for (let z = -15; z <= 15; z += 1) {
          if (fn(x, z) !== applyTruth(truth, x, z)) { identical = false; break; }
        }
      }
      addTask('t3a', family, idx, `t3a-${family}`, i, { desc, training, heldout }, {
        surfaceIdentical: identical, excludedDraws,
      });
      idx += 1;
    }
  }

  // T3b: domain shift, training in [-9,9]^2 with hashed-stream noise
  // delta in {-1,0,+1} p={0.15,0.70,0.15}; held-out clean.
  idx = 0;
  for (const family of G0_FAMILIES) {
    for (let i = 0; i < t3Per; i += 1) {
      const seed = deriveSeed(`t3b-${family}`, i, domain);
      const rng = mulberry32(seed);
      const { desc, fn, excludedDraws } = drawNonDegenerateTruth(rng, family);
      const { training: clean, trainKeys } = sampleTraining(rng, fn, 9);
      const noiseSeed = seedOf('noise-t3b', idx);
      const noiseRng = mulberry32(noiseSeed);
      let noisyCount = 0;
      const training = clean.map((e) => {
        const r = noiseRng();
        const delta = r < 0.15 ? -1 : r < 0.85 ? 0 : 1;
        if (delta !== 0) noisyCount += 1;
        return { x: e.x, z: e.z, y: e.y + delta };
      });
      const heldout = extrapInterpHeldout(rng, fn, trainKeys, {
        extrapLo: 10, extrapHi: 15, interpBound: 9,
      });
      addTask('t3b', family, idx, `t3b-${family}`, i, { desc, training, heldout }, {
        noiseSeed, noisyCount, excludedDraws,
      });
      idx += 1;
    }
  }

  return { tasks, derivedSeeds, seedOf };
}
