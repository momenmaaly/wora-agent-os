// Evaluator/generator only. Learner arms receive examples only (plus
// counted oracle probes in the acceptance-B stage). See PREREG.md
// (sha256 b378aa63..., frozen before this code/data).
// Seed formula: seed(kind,i) =
// uint32BE(SHA256("wora-acceptance-discovery-repair-v1:"+kind+":"+i)).
// Smoke runs use a disjoint domain string and are never evidence.
// Truth definitions/ranges copied unchanged from Day-5 generator.mjs
// drawTruth/applyTruth (G0 + T2 families) and Day-6 OOG generator.mjs
// makeTruth (discovery families, a8a6b5c lineage). Degenerate
// constant-truth exclusion: Day-5 v2 witness-grid redraw rule,
// applied uniformly to every family.
import { createHash } from 'node:crypto';
import { mulberry32, predictG0 } from './lib.mjs';

export const SEED_DOMAIN = 'wora-acceptance-discovery-repair-v1';
export const G0_FAMILIES = ['bilinear', 'modular', 'gated', 'quadratic'];
export const T2_FAMILIES = ['cubic_cross', 'abs_diff', 'step_select', 'mod5_linear'];
export const DISCOVERY_FAMILIES = ['cubic_mixed', 'abs_bilinear', 'maxmin_square', 'quartic_interaction'];

export function deriveSeed(kind, i, domain = SEED_DOMAIN) {
  const digest = createHash('sha256').update(`${domain}:${kind}:${i}`).digest();
  return digest.readUInt32BE(0);
}

function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
function range(rng, lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); }
function posmod(v, m) { return ((v % m) + m) % m; }

// Day-5 drawTruth/applyTruth verbatim (G0 + T2 families).
export function drawTruth(rng, family) {
  switch (family) {
    case 'bilinear':
      return { family, params: [pick(rng, [-2, -1, 1, 2]), range(rng, -3, 3), range(rng, -3, 3), range(rng, -5, 5)] };
    case 'modular':
      return { family, params: [pick(rng, [-4, -3, -2, 2, 3, 4]), pick(rng, [-4, -3, -2, 2, 3, 4]), range(rng, -5, 5), pick(rng, [7, 9, 11, 13]), range(rng, -3, 3)] };
    case 'gated':
      return { family, params: [pick(rng, [-3, -2, -1, 1, 2, 3]), pick(rng, [-3, -2, -1, 1, 2, 3]), range(rng, -3, 3), range(rng, -5, 5)] };
    case 'quadratic':
      return { family, params: [pick(rng, [-2, -1, 1, 2]), pick(rng, [-2, -1, 1, 2]), range(rng, -3, 3), range(rng, -3, 3), range(rng, -5, 5)] };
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

// Day-6 OOG makeTruth verbatim for discovery families.
export function makeDiscoveryTruth(family, rng) {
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
  } else throw new Error(`unknown discovery family ${family}`);
  return { family, params, fn, truthTerms };
}

export function isConstantOnWitness(fn) {
  const v = fn(-15, -15);
  for (let x = -15; x <= 15; x += 1) {
    for (let z = -15; z <= 15; z += 1) {
      if (fn(x, z) !== v) return false;
    }
  }
  return true;
}

function sampleTraining(rng, fn) {
  const seen = new Set(); const training = [];
  while (training.length < 36) {
    const x = range(rng, -6, 6); const z = range(rng, -6, 6);
    const k = `${x},${z}`;
    if (seen.has(k)) continue;
    seen.add(k); training.push({ x, z, y: fn(x, z) });
  }
  return { training, trainKeys: seen };
}

// Acceptance held-out (Day-5 misspec style): 16 extrapolation +
// 12 composition + 12 aggregation.
function acceptanceHeldout(rng, fn, trainKeys) {
  const heldout = []; const heldSeen = new Set();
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

// Discovery held-out (Day-6 OOG style): 24 extrapolation + 16 composition.
function discoveryHeldout(rng, fn, trainKeys) {
  const heldout = []; const used = new Set(trainKeys);
  while (heldout.filter((e) => e.kind === 'extrapolation').length < 24) {
    const x = range(rng, -12, 12); const z = range(rng, -12, 12);
    if (Math.max(Math.abs(x), Math.abs(z)) < 7) continue;
    const k = `${x},${z}`;
    if (used.has(k)) continue;
    used.add(k); heldout.push({ kind: 'extrapolation', x, z, y: fn(x, z) });
  }
  while (heldout.length < 40) {
    const x = range(rng, -4, 4); const z = range(rng, -4, 4); const w = range(rng, -3, 3);
    const inner = fn(x, z);
    heldout.push({ kind: 'composition', x, z, w, y: fn(inner, w) });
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

export function generateAllTasks({ domain = SEED_DOMAIN, smoke = false } = {}) {
  const tasks = []; const derivedSeeds = [];
  const seedOf = (kind, i) => {
    const seed = deriveSeed(kind, i, domain);
    derivedSeeds.push({ kind, i, seed });
    return seed;
  };
  const add = (task) => { tasks.push(task); };

  // Acceptance sub-test.
  const accCounts = smoke
    ? { step_select: 2, cubic_cross: 1, abs_diff: 1, mod5_linear: 1 }
    : { step_select: 48, cubic_cross: 24, abs_diff: 24, mod5_linear: 24 };
  for (const family of T2_FAMILIES) {
    for (let i = 0; i < accCounts[family]; i += 1) {
      const seed = seedOf(`acc-${family}`, i);
      const shuffleSeed = seedOf('shuffle-acc', tasks.length);
      const rng = mulberry32(seed);
      let excludedDraws = 0; let truth; let fn;
      for (;;) {
        truth = drawTruth(rng, family);
        fn = (x, z) => applyTruth(truth, x, z);
        if (!isConstantOnWitness(fn)) break;
        excludedDraws += 1;
      }
      const { training, trainKeys } = sampleTraining(rng, fn);
      const heldout = acceptanceHeldout(rng, fn, trainKeys);
      add({
        id: `acc-${family}-${i}`, subtest: 'acceptance', group: 't2', family,
        index: i, seedKind: `acc-${family}`, seed, shuffleSeed,
        params: truth.params, truthTerms: null, fn, training,
        shuffledTraining: shuffledExamples(training, shuffleSeed),
        heldout, excludedDraws, noisy: false,
      });
    }
  }
  for (const family of G0_FAMILIES) {
    const n = smoke ? 1 : 16;
    for (let i = 0; i < n; i += 1) {
      const seed = seedOf(`acc-${family}`, i);
      const shuffleSeed = seedOf('shuffle-acc', tasks.length);
      const rng = mulberry32(seed);
      let excludedDraws = 0; let truth; let fn;
      for (;;) {
        truth = drawTruth(rng, family);
        fn = (x, z) => applyTruth(truth, x, z);
        if (!isConstantOnWitness(fn)) break;
        excludedDraws += 1;
      }
      const { training, trainKeys } = sampleTraining(rng, fn);
      const heldout = acceptanceHeldout(rng, fn, trainKeys);
      add({
        id: `acc-${family}-${i}`, subtest: 'acceptance', group: 'g0', family,
        index: i, seedKind: `acc-${family}`, seed, shuffleSeed,
        params: truth.params, truthTerms: null, fn, training,
        shuffledTraining: shuffledExamples(training, shuffleSeed),
        heldout, excludedDraws, noisy: false,
      });
    }
    const nn = smoke ? 1 : 8;
    for (let i = 0; i < nn; i += 1) {
      const seed = seedOf(`acc-noisy-${family}`, i);
      const shuffleSeed = seedOf('shuffle-acc', tasks.length);
      const noiseSeed = seedOf('noise', tasks.length);
      const rng = mulberry32(seed);
      let excludedDraws = 0; let truth; let fn;
      for (;;) {
        truth = drawTruth(rng, family);
        fn = (x, z) => applyTruth(truth, x, z);
        if (!isConstantOnWitness(fn)) break;
        excludedDraws += 1;
      }
      const { training: clean, trainKeys } = sampleTraining(rng, fn);
      const noiseRng = mulberry32(noiseSeed);
      let noisyCount = 0;
      const training = clean.map((e) => {
        const r = noiseRng();
        const delta = r < 0.15 ? -1 : r < 0.85 ? 0 : 1;
        if (delta !== 0) noisyCount += 1;
        return { x: e.x, z: e.z, y: e.y + delta };
      });
      const heldout = acceptanceHeldout(rng, fn, trainKeys);
      add({
        id: `acc-noisy-${family}-${i}`, subtest: 'acceptance', group: 'g0_noisy',
        family, index: i, seedKind: `acc-noisy-${family}`, seed, shuffleSeed,
        noiseSeed, noisyCount, params: truth.params, truthTerms: null, fn,
        training, shuffledTraining: shuffledExamples(training, shuffleSeed),
        heldout, excludedDraws, noisy: true,
      });
    }
  }

  // Discovery sub-test.
  const discCounts = smoke
    ? { maxmin_square: 2, cubic_mixed: 1, abs_bilinear: 1, quartic_interaction: 1 }
    : { maxmin_square: 24, cubic_mixed: 12, abs_bilinear: 12, quartic_interaction: 12 };
  for (const family of DISCOVERY_FAMILIES) {
    for (let i = 0; i < discCounts[family]; i += 1) {
      const seed = seedOf(`disc-${family}`, i);
      const shuffleSeed = seedOf('shuffle-disc', tasks.length);
      const rng = mulberry32(seed);
      let excludedDraws = 0; let truth;
      for (;;) {
        truth = makeDiscoveryTruth(family, rng);
        if (!isConstantOnWitness(truth.fn)) break;
        excludedDraws += 1;
      }
      const { training, trainKeys } = sampleTraining(rng, truth.fn);
      const heldout = discoveryHeldout(rng, truth.fn, trainKeys);
      add({
        id: `disc-${family}-${i}`, subtest: 'discovery', group: 'discovery',
        family, index: i, seedKind: `disc-${family}`, seed, shuffleSeed,
        params: truth.params, truthTerms: truth.truthTerms, fn: truth.fn,
        training, shuffledTraining: shuffledExamples(training, shuffleSeed),
        heldout, excludedDraws, noisy: false,
      });
    }
  }
  const stepN = smoke ? 1 : 24;
  for (let i = 0; i < stepN; i += 1) {
    const seed = seedOf('disc-step_select', i);
    const shuffleSeed = seedOf('shuffle-disc', tasks.length);
    const rng = mulberry32(seed);
    let excludedDraws = 0; let truth; let fn;
    for (;;) {
      truth = drawTruth(rng, 'step_select');
      fn = (x, z) => applyTruth(truth, x, z);
      if (!isConstantOnWitness(fn)) break;
      excludedDraws += 1;
    }
    const { training, trainKeys } = sampleTraining(rng, fn);
    const heldout = discoveryHeldout(rng, fn, trainKeys);
    add({
      id: `disc-step_select-${i}`, subtest: 'discovery', group: 'step_guard',
      family: 'step_select', index: i, seedKind: 'disc-step_select', seed,
      shuffleSeed, params: truth.params, truthTerms: null, fn, training,
      shuffledTraining: shuffledExamples(training, shuffleSeed),
      heldout, excludedDraws, noisy: false,
    });
  }
  return { tasks, derivedSeeds };
}
