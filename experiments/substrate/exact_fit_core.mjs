// Fresh independent implementation, authored 2026-12-20 for the
// exact-fit ambiguity cycle, from the registered definitions in
// docs/SQUARE_POOL_REPAIR_V3_PREREG.md and prior preregistrations
// (grammar families/parameter ranges, generator families, task
// shape, stage-1 rule, S3/S_old/N/R probing). It does not import
// or copy the landed substrate-learning.ts; equivalence is checked
// against recorded aggregate figures on recorded seeds (design
// input) and by per-search invariants in the experiment runner.

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const intIn = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const pick = (r, c) => c[Math.floor(r() * c.length)];
export const posmod = (v, m) => ((v % m) + m) % m;

export function predict(family, p, x, z) {
  switch (family) {
    case 'bilinear': return p[0] * x * z + p[1] * x + p[2] * z + p[3];
    case 'modular': return posmod(p[0] * x + p[1] * z + p[2], p[3]) + p[4];
    case 'gated': return Math.max(p[0] * x, p[1] * z) + p[2] * Math.min(x, z) + p[3];
    case 'quadratic': return p[0] * x * x + p[1] * z * z + p[2] * x + p[3] * z + p[4];
    case 'cubic_cross': return p[0] * x * x * z + p[1] * x + p[2] * z + p[3];
    case 'abs_diff': return p[0] * Math.abs(x - z) + p[1] * x + p[2] * z + p[3];
    case 'step_select': return (x >= z ? p[0] * x : p[1] * z) + p[2] * Math.min(x, z) + p[3];
    case 'mod5_linear': return p[0] * posmod(x + 2 * z, 5) + p[1] * x + p[2] * z + p[3];
    default: throw new Error(family);
  }
}

function drawTruth(r, family) {
  switch (family) {
    case 'bilinear': return { family, params: [pick(r, [-2, -1, 1, 2]), intIn(r, -3, 3), intIn(r, -3, 3), intIn(r, -5, 5)] };
    case 'modular': return { family, params: [pick(r, [-4, -3, -2, 2, 3, 4]), pick(r, [-4, -3, -2, 2, 3, 4]), intIn(r, -5, 5), pick(r, [7, 9, 11, 13]), intIn(r, -3, 3)] };
    case 'gated': return { family, params: [pick(r, [-3, -2, -1, 1, 2, 3]), pick(r, [-3, -2, -1, 1, 2, 3]), intIn(r, -3, 3), intIn(r, -5, 5)] };
    case 'quadratic': return { family, params: [pick(r, [-2, -1, 1, 2]), pick(r, [-2, -1, 1, 2]), intIn(r, -3, 3), intIn(r, -3, 3), intIn(r, -5, 5)] };
    case 'cubic_cross': return { family, params: [pick(r, [-1, 1]), intIn(r, -3, 3), intIn(r, -3, 3), intIn(r, -5, 5)] };
    case 'abs_diff': {
      const a = pick(r, [-3, -2, 2, 3]); const b = intIn(r, -2, 2);
      let c = intIn(r, -2, 2); while (c === b) c = intIn(r, -2, 2);
      return { family, params: [a, b, c, intIn(r, -5, 5)] };
    }
    case 'step_select': {
      const a = pick(r, [-3, -2, -1, 1, 2, 3]);
      let b = pick(r, [-3, -2, -1, 1, 2, 3]);
      while (b === a) b = pick(r, [-3, -2, -1, 1, 2, 3]);
      return { family, params: [a, b, intIn(r, -2, 2), intIn(r, -5, 5)] };
    }
    case 'mod5_linear': return { family, params: [pick(r, [-3, -2, 2, 3]), pick(r, [-2, -1, 1, 2]), intIn(r, -2, 2), intIn(r, -5, 5)] };
    default: throw new Error(family);
  }
}

function task(r, truth, noisy) {
  const f = (x, z) => predict(truth.family, truth.params, x, z);
  const acquisition = []; const seen = new Set(); const noiseDeltas = [];
  while (acquisition.length < 36) {
    const x = intIn(r, -6, 6); const z = intIn(r, -6, 6);
    const k = x + ',' + z; if (seen.has(k)) continue; seen.add(k);
    let d = 0;
    if (noisy) { const u = r(); d = u < 0.15 ? -1 : u < 0.85 ? 0 : 1; noiseDeltas.push(d); }
    acquisition.push({ x, z, y: f(x, z) + d });
  }
  const heldout = []; const hs = new Set();
  while (heldout.length < 16) {
    const c = () => (r() < 0.5 ? intIn(r, -20, -7) : intIn(r, 7, 20));
    const x = c(); const z = c(); const k = x + ',' + z;
    if (hs.has(k) || seen.has(k)) continue; hs.add(k);
    heldout.push({ kind: 'extrapolation', x, z, y: f(x, z) });
  }
  while (heldout.length < 28) {
    const x = intIn(r, -8, 8); const z = intIn(r, -8, 8); const w = intIn(r, -8, 8);
    heldout.push({ kind: 'composition', x, z, w, y: f(f(x, z), w) });
  }
  while (heldout.length < 40) {
    const x = intIn(r, -8, 8); const z = intIn(r, -8, 8); const w = intIn(r, -8, 8);
    heldout.push({ kind: 'aggregation', x, z, w, y: f(x, z) + f(z, w) });
  }
  const outcomes = acquisition.map((e) => e.y);
  for (let i = outcomes.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [outcomes[i], outcomes[j]] = [outcomes[j], outcomes[i]];
  }
  const shuffledAcquisition = acquisition.map((e, i) => ({ x: e.x, z: e.z, y: outcomes[i] }));
  return { truth, acquisition, shuffledAcquisition, heldout, noiseDeltas };
}

const OOG = ['cubic_cross', 'abs_diff', 'step_select', 'mod5_linear', 'cubic_cross', 'abs_diff', 'step_select', 'mod5_linear'];
const ING = ['bilinear', 'modular', 'gated', 'quadratic'];
const PAIRS = [['bilinear', 'modular'], ['gated', 'quadratic'], ['modular', 'gated'], ['quadratic', 'bilinear'], ['bilinear', 'modular'], ['gated', 'quadratic'], ['modular', 'gated'], ['quadratic', 'bilinear']];
const NOISY = ['bilinear', 'modular', 'gated', 'quadratic', 'bilinear', 'modular', 'gated', 'quadratic'];

export function generateOOG(seed, idx) { const r = rng(seed); return { seed, ...task(r, drawTruth(r, OOG[idx]), false) }; }
export function generateClean(seed, idx) { const r = rng(seed); return { seed, ...task(r, drawTruth(r, ING[idx]), false) }; }
export function generateNoisy(seed, idx) { const r = rng(seed); return { seed, ...task(r, drawTruth(r, NOISY[idx]), true) }; }
export function generateContinual(seed, idx) {
  const r = rng(seed); const [fa, fb] = PAIRS[idx];
  const taskA = task(r, drawTruth(r, fa), false);
  const taskB = task(r, drawTruth(r, fb), false);
  return { seed, taskA, taskB };
}

// Grammar candidates in registered enumeration order.
export const CANDIDATES = [];
for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) for (let c = -3; c <= 3; c++) for (let d = -5; d <= 5; d++) CANDIDATES.push({ family: 'bilinear', params: [a, b, c, d] });
for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) for (let c = -5; c <= 5; c++) for (const m of [7, 9, 11, 13]) for (let d = -3; d <= 3; d++) CANDIDATES.push({ family: 'modular', params: [a, b, c, m, d] });
for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) for (let c = -3; c <= 3; c++) for (let d = -5; d <= 5; d++) CANDIDATES.push({ family: 'gated', params: [a, b, c, d] });
for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (let c = -3; c <= 3; c++) for (let d = -3; d <= 3; d++) for (let e = -5; e <= 5; e++) CANDIDATES.push({ family: 'quadratic', params: [a, b, c, d, e] });

export const PROBE_COORDS = [-20, -13, -7, -1, 0, 3, 9, 20];
export function complexity(prog) {
  const coeffs = prog.family === 'modular' ? [prog.params[0], prog.params[1], prog.params[2], prog.params[4]] : prog.params;
  return 10 * prog.params.length + coeffs.reduce((s, v) => s + Math.abs(v), 0);
}
export function signatureOf(prog) {
  const v = [];
  for (const px of PROBE_COORDS) for (const pz of PROBE_COORDS) v.push(predict(prog.family, prog.params, px, pz));
  return v.join(',');
}

// Precomputed predictions on the acquisition square [-6,6]^2 (169 pts)
// and on the signature grid (64 pts), for speed. Logical evaluation
// counting in the runner follows the registered counting, not these
// table lookups; outcomes are identical by construction and checked
// against recorded aggregates.
export const SQUARE = [];
for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) SQUARE.push([x, z]);
export const squareIndex = (x, z) => (x + 6) * 13 + (z + 6);
export const SQ_PRED = new Int32Array(CANDIDATES.length * 169);
export const SIG_PRED = new Int32Array(CANDIDATES.length * 64);
CANDIDATES.forEach((prog, i) => {
  SQUARE.forEach(([x, z], j) => { SQ_PRED[i * 169 + j] = predict(prog.family, prog.params, x, z); });
  let j = 0;
  for (const px of PROBE_COORDS) for (const pz of PROBE_COORDS) { SIG_PRED[i * 64 + j++] = predict(prog.family, prog.params, px, pz); }
});
export const COMPLEXITY = CANDIDATES.map(complexity);

// Exhaustive stage-1 (signature-graded) over examples in the square.
// Returns registered fields plus candidate error array (for rivals /
// exact fits) so variants need not re-score; logical counts are
// computed by the caller per registered accounting.
export function stage1(examples) {
  const n = CANDIDATES.length;
  const errors = new Float64Array(n);
  let best = -1; let bestErr = Infinity; let bestCx = Infinity; let secondErr = Infinity;
  let exactFitCount = 0; const exactSigs = new Set(); const exactIdx = [];
  const exIdx = examples.map((e) => squareIndex(e.x, e.z));
  for (let i = 0; i < n; i++) {
    let err = 0; const base = i * 169;
    for (let k = 0; k < examples.length; k++) err += Math.abs(SQ_PRED[base + exIdx[k]] - examples[k].y);
    errors[i] = err;
    if (err === 0) {
      exactFitCount++; exactIdx.push(i);
      exactSigs.add(SIG_PRED.subarray(i * 64, i * 64 + 64).join(','));
    }
    const cx = COMPLEXITY[i];
    if (best < 0 || err < bestErr || (err === bestErr && cx < bestCx)) {
      if (best >= 0 && bestErr < secondErr) secondErr = bestErr;
      best = i; bestErr = err; bestCx = cx;
    } else if (err < secondErr) secondErr = err;
  }
  // signature margin: min error among candidates whose signature
  // differs from best; count probe evaluations with early stop,
  // exactly as registered.
  let sigProbeEvals = 64;
  let secondSigErr = Infinity;
  const bb = best * 64;
  for (let i = 0; i < n; i++) {
    let distinct = false; const ib = i * 64;
    for (let j = 0; j < 64; j++) {
      sigProbeEvals++;
      if (SIG_PRED[ib + j] !== SIG_PRED[bb + j]) { distinct = true; break; }
    }
    if (distinct && errors[i] < secondSigErr) secondSigErr = errors[i];
  }
  const status = bestErr > 0 ? 'no_exact_fit' : exactSigs.size === 1 ? 'exact' : 'ambiguous_exact_fits';
  const meanAbsError = bestErr / examples.length;
  const signatureMargin = secondSigErr - bestErr;
  return {
    program: CANDIDATES[best], bestIndex: best, errors, exactIdx,
    evaluations: n * examples.length + exactFitCount * 64 + sigProbeEvals,
    candidatesConsidered: n, exactFitCount,
    distinctExactSignatures: exactSigs.size,
    totalAbsError: bestErr, examplesUsed: examples.length,
    status, abstain: status !== 'exact',
    meanAbsError, secondBestTotalAbsError: secondErr,
    margin: secondErr - bestErr,
    gradedAccept: meanAbsError <= 0.5 && (secondErr - bestErr) >= 1,
    secondBestSignatureTotalAbsError: secondSigErr, signatureMargin,
    signatureGradedAccept: meanAbsError <= 0.5 && signatureMargin >= 1,
    signatureProbeEvaluations: sigProbeEvals,
  };
}

// ---- Active probing variants (registered definitions) ----

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const oracleOf = (truth) => (x, z) => predict(truth.family, truth.params, x, z);
export function predictCase(program, c) {
  if (c.kind === 'composition') return predict(program.family, program.params, predict(program.family, program.params, c.x, c.z), c.w);
  if (c.kind === 'aggregation') return predict(program.family, program.params, c.x, c.z) + predict(program.family, program.params, c.z, c.w);
  return predict(program.family, program.params, c.x, c.z);
}

const sigKey = (i) => SIG_PRED.subarray(i * 64, i * 64 + 64).join(',');

// Rivals: up to 4 signature-distinct, ordered by totalAbsError,
// complexity, enumeration index; first candidate per signature,
// accepted signature excluded. Logical counts as registered:
// rivalSearch = candidates*examples; rivalSignature = 64 per
// candidate examined (accepted + examined until 4 rivals found).
function rivalsOf(s1, examples) {
  const order = CANDIDATES.map((_, i) => i).sort((u, v) =>
    (s1.errors[u] - s1.errors[v]) || (COMPLEXITY[u] - COMPLEXITY[v]) || (u - v));
  const seen = new Set([sigKey(s1.bestIndex)]);
  const rivals = [];
  let examined = 0;
  for (const i of order) {
    if (rivals.length >= 4) break;
    examined++;
    const k = sigKey(i);
    if (seen.has(k)) continue;
    seen.add(k);
    rivals.push({ program: CANDIDATES[i], totalAbsError: s1.errors[i], index: i });
  }
  return {
    rivals,
    rivalSearchEvaluations: CANDIDATES.length * examples.length,
    rivalSignatureEvaluations: 64 * (1 + examined),
  };
}

function poolPoints(examples, excluded, bound) {
  const blocked = new Set(examples.map((e) => e.x + ',' + e.z));
  for (const e of excluded) blocked.add(e.x + ',' + e.z);
  const pool = [];
  for (let x = -bound; x <= bound; x++) for (let z = -bound; z <= bound; z++) {
    if (!blocked.has(x + ',' + z)) pool.push({ x, z });
  }
  return pool;
}

// Summed-disagreement probing (S_old/N/R and S3 round scoring).
function summedPool(s1, rivals, examples, excluded, bound) {
  const pool = poolPoints(examples, excluded, bound).map((pt) => {
    const acc = predict(s1.program.family, s1.program.params, pt.x, pt.z);
    let score = 0;
    for (const r of rivals) score += Math.abs(acc - predict(r.program.family, r.program.params, pt.x, pt.z));
    return { ...pt, score };
  });
  pool.sort((u, v) => (v.score - u.score) || (u.x - v.x) || (u.z - v.z));
  return pool;
}

const octantOf = (p) => `${p.x >= 0 ? 1 : 0}${p.z >= 0 ? 1 : 0}${p.x >= p.z ? 1 : 0}`;

function queryAll(points, accepted, oracle) {
  return points.map((pt) => {
    const acceptedPrediction = predict(accepted.family, accepted.params, pt.x, pt.z);
    const oracleAnswer = oracle(pt.x, pt.z);
    return {
      x: pt.x, z: pt.z, disagreementScore: pt.score ?? null,
      acceptedPrediction, oracleAnswer,
      absError: Math.abs(oracleAnswer - acceptedPrediction),
    };
  });
}

function activeResult(s1, fields) {
  return {
    program: s1.program, status: s1.status, abstain: s1.abstain,
    candidatesConsidered: s1.candidatesConsidered,
    exactFitCount: s1.exactFitCount,
    distinctExactSignatures: s1.distinctExactSignatures,
    totalAbsError: s1.totalAbsError,
    meanAbsError: Number(s1.meanAbsError.toFixed(4)),
    secondBestTotalAbsError: s1.secondBestTotalAbsError,
    margin: s1.margin, gradedAccept: s1.gradedAccept,
    secondBestSignatureTotalAbsError: s1.secondBestSignatureTotalAbsError,
    signatureMargin: s1.signatureMargin,
    signatureGradedAccept: s1.signatureGradedAccept,
    signatureProbeEvaluations: s1.signatureProbeEvaluations,
    evaluations: s1.evaluations,
    rivals: [], probes: [], probeMeanAbsError: null,
    probeRound1Count: 0, probeFollowupTriggered: false,
    probeFollowupCount: 0, probeFillCount: 0,
    round1ProbeMeanAbsError: null, probeExactMatches: 0,
    oracleQueries: 0, probePoolSize: 0,
    rivalSearchEvaluations: 0, rivalSignatureEvaluations: 0,
    probeSelectionEvaluations: 0,
    ambiguityTriggered: false, ambiguityRepresentatives: [],
    ambiguitySurvivors: null, ambiguityReason: null,
    ambiguityPairsTotal: null, ambiguityPairsSeparated: null,
    ambiguitySearchEvaluations: 0, ambiguitySignatureEvaluations: 0,
    ambiguitySelectionEvaluations: 0, acceptedProgramChanged: false,
    path: 'abstain', finalAccept: false,
    ...fields,
  };
}

// Stage-1-accept probing. mode: 'octant-adaptive' (S3/A) or
// 'summed' (S_old/N/R). Caller guarantees stage-1 acceptance.
function probeStage1Accept(s1, examples, oracle, excluded, bound, mode) {
  const { rivals, rivalSearchEvaluations, rivalSignatureEvaluations } = rivalsOf(s1, examples);
  const pool = summedPool(s1, rivals, examples, excluded, bound);
  const probeSelectionEvaluations = pool.length * (1 + rivals.length);
  let probes; let round1Count; let followupTriggered = false;
  let followupCount = 0; let fillCount = 0; let round1Mean = null;
  if (mode === 'octant-adaptive') {
    const round1 = []; const seenOct = new Set();
    for (const pt of pool) {
      if (round1.length >= 8) break;
      const o = octantOf(pt);
      if (seenOct.has(o)) continue;
      seenOct.add(o); round1.push(pt);
    }
    if (round1.length < 8) for (const pt of pool) {
      if (round1.length >= 8) break;
      if (!round1.includes(pt)) { round1.push(pt); fillCount++; }
    }
    probes = queryAll(round1, s1.program, oracle);
    round1Count = probes.length;
    round1Mean = probes.length ? probes.reduce((s, p) => s + p.absError, 0) / probes.length : null;
    const errOct = new Set();
    probes.forEach((p, i) => { if (p.absError > 0) errOct.add(octantOf(round1[i])); });
    if (errOct.size > 0) {
      followupTriggered = true;
      const remaining = pool.filter((pt) => !round1.includes(pt));
      const follow = [];
      for (const pt of remaining) {
        if (follow.length >= 8) break;
        if (errOct.has(octantOf(pt))) follow.push(pt);
      }
      if (follow.length < 8) for (const pt of remaining) {
        if (follow.length >= 8) break;
        if (!follow.includes(pt)) { follow.push(pt); fillCount++; }
      }
      followupCount = follow.length;
      probes = [...probes, ...queryAll(follow, s1.program, oracle)];
    }
  } else {
    const selected = [];
    for (const pt of pool) {
      if (selected.length >= 8) break;
      if (selected.every((q) => Math.max(Math.abs(q.x - pt.x), Math.abs(q.z - pt.z)) >= 3)) selected.push(pt);
    }
    if (selected.length < 8) for (const pt of pool) {
      if (selected.length >= 8) break;
      if (!selected.includes(pt)) selected.push(pt);
    }
    probes = queryAll(selected, s1.program, oracle);
    round1Count = probes.length;
    round1Mean = probes.length ? probes.reduce((s, p) => s + p.absError, 0) / probes.length : null;
  }
  const mean = probes.length ? probes.reduce((s, p) => s + p.absError, 0) / probes.length : null;
  const countOk = mode === 'octant-adaptive' ? [8, 16].includes(probes.length) : probes.length === 8;
  return activeResult(s1, {
    path: 'stage1_accept',
    rivals: rivals.map((r) => ({ program: r.program, totalAbsError: r.totalAbsError })),
    probes,
    probeMeanAbsError: mean === null ? null : Number(mean.toFixed(4)),
    probeRound1Count: round1Count,
    probeFollowupTriggered: followupTriggered,
    probeFollowupCount: followupCount,
    probeFillCount: fillCount,
    round1ProbeMeanAbsError: round1Mean === null ? null : Number(round1Mean.toFixed(4)),
    probeExactMatches: probes.filter((p) => p.absError === 0).length,
    oracleQueries: probes.length,
    probePoolSize: pool.length,
    rivalSearchEvaluations, rivalSignatureEvaluations, probeSelectionEvaluations,
    activeEvaluations: s1.evaluations + rivalSearchEvaluations
      + rivalSignatureEvaluations + probeSelectionEvaluations,
    finalAccept: countOk && mean !== null && mean <= 0.5,
  });
}

export function variantSummed(s1, examples, oracle, excluded, bound) {
  if (!s1.signatureGradedAccept) return activeResult(s1, { activeEvaluations: s1.evaluations });
  return probeStage1Accept(s1, examples, oracle, excluded, bound, 'summed');
}
export function variantS3(s1, examples, oracle, excluded) {
  if (!s1.signatureGradedAccept) return activeResult(s1, { activeEvaluations: s1.evaluations });
  return probeStage1Accept(s1, examples, oracle, excluded, 6, 'octant-adaptive');
}

// Variant A (judged): S3 on stage-1 acceptance; exact-fit
// ambiguity discrimination on the registered trigger; zero
// spend otherwise. Prereg docs/EXACT_FIT_AMBIGUITY_PREREG.md.
export function variantA(s1, examples, oracle, excluded) {
  if (s1.signatureGradedAccept) {
    return probeStage1Accept(s1, examples, oracle, excluded, 6, 'octant-adaptive');
  }
  const triggered = s1.status === 'ambiguous_exact_fits'
    && s1.meanAbsError === 0 && s1.signatureMargin === 0
    && s1.distinctExactSignatures >= 2 && !s1.signatureGradedAccept;
  if (!triggered) return activeResult(s1, { activeEvaluations: s1.evaluations });

  // Representatives: lowest complexity, then enumeration index,
  // per distinct exact-fit signature.
  const bySig = new Map();
  for (const i of s1.exactIdx) {
    const k = sigKey(i);
    const cur = bySig.get(k);
    if (cur === undefined || COMPLEXITY[i] < COMPLEXITY[cur]
      || (COMPLEXITY[i] === COMPLEXITY[cur] && i < cur)) bySig.set(k, i);
  }
  const repIdx = [...bySig.values()].sort((u, v) =>
    (COMPLEXITY[u] - COMPLEXITY[v]) || (u - v));
  const reps = repIdx.map((i) => CANDIDATES[i]);

  const pool = poolPoints(examples, excluded, 6);
  // Greedy pair-separating selection, before any oracle answer.
  const pairs = [];
  for (let a = 0; a < reps.length; a++) for (let b = a + 1; b < reps.length; b++) pairs.push([a, b]);
  const separated = new Set();
  const selected = [];
  const poolPreds = pool.map((pt) => reps.map((r) => predict(r.family, r.params, pt.x, pt.z)));
  while (selected.length < 8 && selected.length < pool.length) {
    let bestJ = -1; let bestNew = -1; let bestSpread = -1;
    for (let j = 0; j < pool.length; j++) {
      if (selected.includes(j)) continue;
      let newly = 0; let spread = 0;
      pairs.forEach(([a, b], pi) => {
        const d = Math.abs(poolPreds[j][a] - poolPreds[j][b]);
        spread += d;
        if (d > 0 && !separated.has(pi)) newly++;
      });
      const better = newly > bestNew
        || (newly === bestNew && spread > bestSpread)
        || (newly === bestNew && spread === bestSpread && bestJ >= 0
          && (pool[j].x < pool[bestJ].x
            || (pool[j].x === pool[bestJ].x && pool[j].z < pool[bestJ].z)));
      if (better) { bestJ = j; bestNew = newly; bestSpread = spread; }
    }
    selected.push(bestJ);
    pairs.forEach(([a, b], pi) => {
      if (poolPreds[bestJ][a] !== poolPreds[bestJ][b]) separated.add(pi);
    });
  }
  const points = selected.map((j) => ({ ...pool[j], score: null }));
  // Probe records are scored against the stage-1 best for
  // reporting; survivor consistency is per representative.
  const probes = queryAll(points, s1.program, oracle);
  const survivors = reps.filter((r) => probes.every(
    (p) => predict(r.family, r.params, p.x, p.z) === p.oracleAnswer,
  ));
  const finalAccept = probes.length === 8 && survivors.length === 1;
  const accepted = finalAccept ? survivors[0] : s1.program;
  const ambiguitySearchEvaluations = CANDIDATES.length * examples.length;
  const ambiguitySignatureEvaluations = 64 * reps.length;
  const ambiguitySelectionEvaluations = pool.length * reps.length;
  return activeResult(s1, {
    path: 'ambiguity',
    program: accepted,
    acceptedProgramChanged: finalAccept
      && JSON.stringify(accepted) !== JSON.stringify(s1.program),
    probes,
    probeMeanAbsError: probes.length
      ? Number((probes.reduce((s, p) => s + p.absError, 0) / probes.length).toFixed(4)) : null,
    probeRound1Count: probes.length,
    round1ProbeMeanAbsError: probes.length
      ? Number((probes.reduce((s, p) => s + p.absError, 0) / probes.length).toFixed(4)) : null,
    probeExactMatches: probes.filter((p) => p.absError === 0).length,
    oracleQueries: probes.length,
    probePoolSize: pool.length,
    ambiguityTriggered: true,
    ambiguityRepresentatives: reps,
    ambiguitySurvivors: survivors,
    ambiguityReason: finalAccept ? 'unique_survivor'
      : survivors.length === 0 ? 'no_exact_signature_survives'
        : 'unresolved_ambiguity',
    ambiguityPairsTotal: pairs.length,
    ambiguityPairsSeparated: separated.size,
    ambiguitySearchEvaluations,
    ambiguitySignatureEvaluations,
    ambiguitySelectionEvaluations,
    activeEvaluations: s1.evaluations + ambiguitySearchEvaluations
      + ambiguitySignatureEvaluations + ambiguitySelectionEvaluations,
    finalAccept,
  });
}

// ---- Scoring and controls (registered definitions) ----

export function score(predictions, heldout) {
  const split = (kind) => {
    const idx = heldout.map((c, i) => [c, i]).filter(([c]) => c.kind === kind);
    const exact = idx.filter(([c, i]) => predictions[i] === c.y).length;
    return { exact, total: idx.length, accuracy: idx.length ? exact / idx.length : 0 };
  };
  const exact = predictions.filter((p, i) => p === heldout[i].y).length;
  const answered = predictions.filter((p) => p !== null);
  const mae = answered.length
    ? predictions.reduce((s, p, i) => (p === null ? s : s + Math.abs(p - heldout[i].y)), 0) / answered.length
    : null;
  return {
    exact, total: heldout.length, accuracy: exact / heldout.length,
    abstentions: predictions.length - answered.length,
    meanAbsError: mae === null ? null : Number(mae.toFixed(4)),
    extrapolation: split('extrapolation'),
    composition: split('composition'),
    aggregation: split('aggregation'),
  };
}

export function retrievalPredict(records, heldout) {
  let evaluations = 0;
  const predictions = heldout.map((c) => {
    const hit = records.find((e) => e.x === c.x && e.z === c.z);
    if (hit && c.kind === 'extrapolation') return hit.y;
    let best = null; let bestDist = Infinity;
    for (const e of records) {
      evaluations++;
      const dist = (e.x - c.x) ** 2 + (e.z - c.z) ** 2;
      if (dist < bestDist) { bestDist = dist; best = e; }
    }
    return best.y;
  });
  return { predictions, evaluations };
}

export const finalPredictions = (fields, heldout) => (fields.finalAccept
  ? heldout.map((c) => predictCase(fields.program, c)) : heldout.map(() => null));
