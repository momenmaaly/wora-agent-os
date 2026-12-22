// Sprint Day 5 transfer T0-T3: learner, controls, supplied grammar
// G0, independent certifier. See PREREG.md (sha256 fb7d818b...,
// frozen before this code/data). Copied from functional-coverage
// lib.mjs (base b8a8670) with only prereg-disclosed changes:
// maxDepth/beamWidth options on nativeDiscovery (defaults unchanged
// 5/64), seed-domain strings (in generator.mjs), and T3/noise plus
// canonical-library/representability helpers appended below.
// Learner receives examples only (plus counted oracle probes in the
// acceptance-B stage, wired in run.mjs).

export const EVAL_CAP = 20_000_000;
export const WALL_CAP_MS = 120_000;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- generic term invention ----------
export function evalNode(n, x, z) {
  switch (n.op) {
    case 'x': return x;
    case 'z': return z;
    case '1': return 1;
    case 'abs': return Math.abs(evalNode(n.a, x, z));
    case 'sq': { const v = evalNode(n.a, x, z); return v * v; }
    case '+': return evalNode(n.a, x, z) + evalNode(n.b, x, z);
    case '-': return evalNode(n.a, x, z) - evalNode(n.b, x, z);
    case '*': return evalNode(n.a, x, z) * evalNode(n.b, x, z);
    case 'max': return Math.max(evalNode(n.a, x, z), evalNode(n.b, x, z));
    case 'min': return Math.min(evalNode(n.a, x, z), evalNode(n.b, x, z));
    default: throw new Error(`bad op ${n.op}`);
  }
}
export function renderNode(n) {
  if (!n.a) return n.op;
  if (!n.b) return `${n.op}(${renderNode(n.a)})`;
  if (n.op === 'max' || n.op === 'min') return `${n.op}(${renderNode(n.a)},${renderNode(n.b)})`;
  return `(${renderNode(n.a)}${n.op}${renderNode(n.b)})`;
}

let libraryCache = null;
/** All expressions size<=5 over {x,z,1}, unary {abs,sq}, binary
 *  {+,-,*,max,min}, deduped by signature on [-8,8]^2 step 2,
 *  smallest size then lexicographic rendering kept. */
export function buildLibrary() {
  if (libraryCache) return libraryCache;
  const probe = [];
  for (let x = -8; x <= 8; x += 2) for (let z = -8; z <= 8; z += 2) probe.push([x, z]);
  const bySize = { 1: [{ op: 'x' }, { op: 'z' }, { op: '1' }] };
  for (let s = 2; s <= 5; s += 1) {
    const arr = [];
    for (const a of bySize[s - 1]) for (const op of ['abs', 'sq']) arr.push({ op, a });
    for (let i = 1; i < s - 1; i += 1) {
      const j = s - 1 - i;
      for (const a of bySize[i]) for (const b of bySize[j]) {
        for (const op of ['+', '-', '*', 'max', 'min']) arr.push({ op, a, b });
      }
    }
    bySize[s] = arr;
  }
  let evaluations = 0;
  const seen = new Set();
  const terms = [];
  for (let s = 1; s <= 5; s += 1) {
    const arr = [...bySize[s]].sort((p, q) => (renderNode(p) < renderNode(q) ? -1 : 1));
    for (const n of arr) {
      const sig = probe.map(([x, z]) => { evaluations += 1; return evalNode(n, x, z); }).join(',');
      if (!seen.has(sig)) { seen.add(sig); terms.push({ node: n, render: renderNode(n), size: s }); }
    }
  }
  libraryCache = { terms, setupEvaluations: evaluations };
  return libraryCache;
}

export function predictTerms(termList, x, z) {
  // termList: [{node, coeff}] or [{render, coeff}] resolved by caller
  let sum = 0;
  for (const t of termList) sum += t.coeff * evalNode(t.node, x, z);
  return sum;
}
export function nodeByRender(render) {
  const { terms } = buildLibrary();
  const t = terms.find((u) => u.render === render);
  if (!t) throw new Error(`term not in library: ${render}`);
  return t.node;
}

function stateRender(terms, library) {
  return [...terms]
    .sort((p, q) => (library[p.idx].render < library[q.idx].render ? -1 : 1))
    .map((t) => `${t.coeff}*${library[t.idx].render}`).join('+');
}

/** Native discovery learner: beam search over sparse sums of invented
 *  terms. Explicit abstention per PREREG.md. */
export function nativeDiscovery(examples, libraryOverride = null, options = {}) {
  const beamWidth = options.beamWidth ?? 64;
  const maxDepth = options.maxDepth ?? 5;
  const evalCap = options.evalCap ?? EVAL_CAP;
  const wallCapMs = options.wallCapMs ?? WALL_CAP_MS;
  const initialEvaluations = options.initialEvaluations ?? null;
  const t0 = performance.now();
  const mem0 = process.memoryUsage();
  if (examples.length === 0) {
    return {
      status: 'no_examples', abstain: true, program: null,
      evaluations: 0, wallMs: performance.now() - t0,
      memoryDeltaBytes: 0, exactFitsInBeam: 0, exactFitsFoundAtDepth: 0,
      librarySize: buildLibrary().terms.length,
      predict: () => 0,
    };
  }
  const built = buildLibrary();
  const library = libraryOverride ?? built.terms;
  // Library construction is counted in every arm-seed that builds it
  // (preregistration, cost accounting): default counts setup once.
  let evaluations = initialEvaluations ?? built.setupEvaluations;
  const n = examples.length;
  // term vectors on training inputs (counted)
  const vectors = library.map((t) => {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i += 1) { evaluations += 1; v[i] = evalNode(t.node, examples[i].x, examples[i].z); }
    return v;
  });
  const constIdx = library.findIndex((t) => t.render === '1');
  const coeffsFor = (idx) => (idx === constIdx ? [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5] : [-2, -1, 1, 2]);
  let beam = [{ terms: [], residual: Float64Array.from(examples.map((e) => e.y)), err: examples.reduce((s, e) => s + Math.abs(e.y), 0) }];
  let exactFits = [];
  let exactFitsFoundAtDepth = 0;
  let budgetExhausted = false;
  for (let depth = 1; depth <= maxDepth && exactFits.length === 0 && !budgetExhausted; depth += 1) {
    const candMap = new Map();
    for (const state of beam) {
      const used = new Set(state.terms.map((t) => t.idx));
      if (performance.now() - t0 > wallCapMs) { budgetExhausted = true; break; }
      for (let idx = 0; idx < library.length; idx += 1) {
        if (used.has(idx)) continue;
        const v = vectors[idx];
        for (const c of coeffsFor(idx)) {
          if (evaluations + n > evalCap) { budgetExhausted = true; break; }
          evaluations += n;
          let err = 0;
          const residual = new Float64Array(n);
          for (let i = 0; i < n; i += 1) {
            residual[i] = state.residual[i] - c * v[i];
            err += Math.abs(residual[i]);
          }
          const terms = [...state.terms, { idx, coeff: c }];
          const key = `${terms.map((t) => t.idx).sort((a, b) => a - b).join('.')}|${Array.from(residual).join(',')}`;
          if (!candMap.has(key)) candMap.set(key, { terms, residual, err });
        }
        if (budgetExhausted) break;
      }
      if (budgetExhausted) break;
    }
    if (budgetExhausted) break;
    if (candMap.size === 0) break; // library smaller than depth: keep prior beam
    const cands = [...candMap.values()].sort((p, q) => {
      if (p.err !== q.err) return p.err - q.err;
      const rp = stateRender(p.terms, library); const rq = stateRender(q.terms, library);
      return rp < rq ? -1 : rp > rq ? 1 : 0;
    });
    beam = cands.slice(0, beamWidth);
    exactFitsFoundAtDepth = cands.filter((c) => c.err === 0).length;
    exactFits = beam.filter((c) => c.err === 0);
  }
  let status; let chosen = null;
  if (budgetExhausted) status = 'budget_exhausted';
  else if (exactFits.length === 0) status = 'no_exact_fit';
  else {
    // probe agreement among exact fits in final beam (counted)
    const probePts = [];
    for (let x = -15; x <= 15; x += 3) for (let z = -15; z <= 15; z += 3) probePts.push([x, z]);
    const sigs = new Set();
    for (const fit of exactFits) {
      const sig = probePts.map(([x, z]) => {
        evaluations += fit.terms.length; // probe scoring, counted
        return fit.terms.reduce((s, t) => s + t.coeff * evalNode(library[t.idx].node, x, z), 0);
      }).join(',');
      sigs.add(sig);
    }
    if (sigs.size === 1) { status = 'exact'; chosen = exactFits[0]; }
    else status = 'ambiguous_exact_fits';
  }
  const best = chosen ?? beam[0];
  const program = best.terms
    .map((t) => ({ render: library[t.idx].render, coeff: t.coeff }))
    .sort((p, q) => (p.render < q.render ? -1 : 1));
  const nodes = program.map((t) => {
    const term = library.find((u) => u.render === t.render);
    return { node: term ? term.node : nodeByRender(t.render), coeff: t.coeff };
  });
  const mem1 = process.memoryUsage();
  return {
    status, abstain: status !== 'exact', program,
    evaluations, wallMs: performance.now() - t0,
    memoryDeltaBytes: Math.max(0, mem1.rss - mem0.rss),
    exactFitsInBeam: exactFits.length, exactFitsFoundAtDepth,
    librarySize: library.length,
    predict: (x, z) => predictTerms(nodes, x, z),
  };
}

// ---------- supplied grammar G0 (exactly as PREREG / substrate-learning.ts) ----------
function posmod(v, m) { return ((v % m) + m) % m; }
export function predictG0(program, x, z) {
  const p = program.params;
  switch (program.family) {
    case 'bilinear': return p[0] * x * z + p[1] * x + p[2] * z + p[3];
    case 'modular': return posmod(p[0] * x + p[1] * z + p[2], p[3]) + p[4];
    case 'gated': return Math.max(p[0] * x, p[1] * z) + p[2] * Math.min(x, z) + p[3];
    case 'quadratic': return p[0] * x * x + p[1] * z * z + p[2] * x + p[3] * z + p[4];
    default: throw new Error(`unknown family ${program.family}`);
  }
}
export function* enumerateG0() {
  for (let a = -3; a <= 3; a += 1) for (let b = -3; b <= 3; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -5; d <= 5; d += 1) {
      yield { family: 'bilinear', params: [a, b, c, d] };
    }
  }
  for (let a = -4; a <= 4; a += 1) for (let b = -4; b <= 4; b += 1) {
    for (let c = -5; c <= 5; c += 1) for (const m of [7, 9, 11, 13]) {
      for (let d = -3; d <= 3; d += 1) yield { family: 'modular', params: [a, b, c, m, d] };
    }
  }
  for (let a = -3; a <= 3; a += 1) for (let b = -3; b <= 3; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -5; d <= 5; d += 1) {
      yield { family: 'gated', params: [a, b, c, d] };
    }
  }
  for (let a = -2; a <= 2; a += 1) for (let b = -2; b <= 2; b += 1) {
    for (let c = -3; c <= 3; c += 1) for (let d = -3; d <= 3; d += 1) {
      for (let e = -5; e <= 5; e += 1) yield { family: 'quadratic', params: [a, b, c, d, e] };
    }
  }
}
function g0Complexity(program) {
  const coeffs = program.family === 'modular'
    ? [program.params[0], program.params[1], program.params[2], program.params[4]]
    : program.params;
  return 10 * program.params.length + coeffs.reduce((s, v) => s + Math.abs(v), 0);
}
const PROBE_COORDS = [-20, -13, -7, -1, 0, 3, 9, 20];

export function suppliedExhaustive(examples) {
  const t0 = performance.now(); const mem0 = process.memoryUsage();
  let evaluations = 0; let candidates = 0; let exactFitCount = 0;
  const exactSigs = new Set();
  let best = null; let bestErr = Infinity; let bestCx = Infinity;
  for (const program of enumerateG0()) {
    candidates += 1;
    let err = 0;
    for (const ex of examples) { evaluations += 1; err += Math.abs(predictG0(program, ex.x, ex.z) - ex.y); }
    if (err === 0) {
      exactFitCount += 1;
      const sig = [];
      for (const px of PROBE_COORDS) for (const pz of PROBE_COORDS) {
        evaluations += 1; sig.push(predictG0(program, px, pz));
      }
      exactSigs.add(sig.join(','));
    }
    const cx = g0Complexity(program);
    if (best === null || err < bestErr || (err === bestErr && cx < bestCx)) {
      best = program; bestErr = err; bestCx = cx;
    }
  }
  const status = bestErr > 0 ? 'no_exact_fit' : exactSigs.size === 1 ? 'exact' : 'ambiguous_exact_fits';
  const mem1 = process.memoryUsage();
  return {
    status, abstain: status !== 'exact', program: best, evaluations,
    wallMs: performance.now() - t0, memoryDeltaBytes: Math.max(0, mem1.rss - mem0.rss),
    candidatesConsidered: candidates, exactFitCount, totalAbsError: bestErr,
    predict: (x, z) => predictG0(best, x, z),
  };
}

/** Guided G0: 6-example screening + incumbent pruning. A candidate is
 *  pruned only when its screening error already exceeds the incumbent
 *  full error, or equals it with complexity not lower than incumbent
 *  (enumeration order breaks remaining ties, as exhaustive). Exact-fit
 *  candidates (screening error 0, incumbent error >= 0) are never
 *  pruned before full scoring unless incumbent error is 0 and their
 *  complexity is not lower — in that case they are still fully scored
 *  for the exact-fit signature count. Returns same program/status. */
export function suppliedGuided(examples) {
  const t0 = performance.now(); const mem0 = process.memoryUsage();
  const screen = examples.slice(0, 6); const rest = examples.slice(6);
  let evaluations = 0; let candidates = 0; let pruned = 0; let exactFitCount = 0;
  const exactSigs = new Set();
  let best = null; let bestErr = Infinity; let bestCx = Infinity;
  for (const program of enumerateG0()) {
    candidates += 1;
    let err = 0;
    for (const ex of screen) { evaluations += 1; err += Math.abs(predictG0(program, ex.x, ex.z) - ex.y); }
    const cx = g0Complexity(program);
    const couldWin = best === null || err < bestErr || (err === bestErr && cx < bestCx);
    const couldBeExact = err === 0;
    if (!couldWin && !couldBeExact) { pruned += 1; continue; }
    for (const ex of rest) { evaluations += 1; err += Math.abs(predictG0(program, ex.x, ex.z) - ex.y); }
    if (err === 0) {
      exactFitCount += 1;
      const sig = [];
      for (const px of PROBE_COORDS) for (const pz of PROBE_COORDS) {
        evaluations += 1; sig.push(predictG0(program, px, pz));
      }
      exactSigs.add(sig.join(','));
    }
    if (best === null || err < bestErr || (err === bestErr && cx < bestCx)) {
      best = program; bestErr = err; bestCx = cx;
    }
  }
  const status = bestErr > 0 ? 'no_exact_fit' : exactSigs.size === 1 ? 'exact' : 'ambiguous_exact_fits';
  const mem1 = process.memoryUsage();
  return {
    status, abstain: status !== 'exact', program: best, evaluations,
    wallMs: performance.now() - t0, memoryDeltaBytes: Math.max(0, mem1.rss - mem0.rss),
    candidatesConsidered: candidates, candidatesPruned: pruned, exactFitCount, totalAbsError: bestErr,
    predict: (x, z) => predictG0(best, x, z),
  };
}

// ---------- other controls ----------
export function retrievalOnly(examples) {
  const t0 = performance.now();
  const map = new Map(examples.map((e) => [`${e.x},${e.z}`, e.y]));
  return {
    status: 'retrieval', abstain: null, program: null,
    evaluations: examples.length, wallMs: performance.now() - t0, memoryDeltaBytes: 0,
    predict: (x, z) => (map.has(`${x},${z}`) ? map.get(`${x},${z}`) : 0),
    abstainsOn: (x, z) => !map.has(`${x},${z}`),
  };
}
export function memorizationNN(examples) {
  const t0 = performance.now();
  let evaluations = 0;
  const sorted = [...examples].sort((p, q) => p.x - q.x || p.z - q.z);
  return {
    status: 'memorization', abstain: false, program: null,
    get evaluations() { return evaluations; },
    wallMs: performance.now() - t0, memoryDeltaBytes: 0,
    predict: (x, z) => {
      let bestY = 0; let bestD = Infinity;
      for (const e of sorted) {
        evaluations += 1;
        const d = Math.abs(e.x - x) + Math.abs(e.z - z);
        if (d < bestD) { bestD = d; bestY = e.y; }
      }
      return bestY;
    },
  };
}
export function randomSynthesis(examples, seed) {
  const t0 = performance.now(); const mem0 = process.memoryUsage();

  const { terms: library, setupEvaluations } = buildLibrary();
  let evaluations = setupEvaluations;
  const n = examples.length;
  const vectors = library.map((t) => {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i += 1) { evaluations += 1; v[i] = evalNode(t.node, examples[i].x, examples[i].z); }
    return v;
  });
  const constIdx = library.findIndex((t) => t.render === '1');
  const rng = mulberry32(seed);
  let found = null; let combos = 0;
  while (evaluations + n <= EVAL_CAP && !found) {
    const k = 1 + Math.floor(rng() * 5);
    const idxs = new Set();
    while (idxs.size < k) idxs.add(Math.floor(rng() * library.length));
    const terms = [...idxs].map((idx) => ({
      idx,
      coeff: idx === constIdx
        ? [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5][Math.floor(rng() * 10)]
        : [-2, -1, 1, 2][Math.floor(rng() * 4)],
    }));
    combos += 1; evaluations += n;
    let err = 0;
    for (let i = 0; i < n; i += 1) {
      let pred = 0;
      for (const t of terms) pred += t.coeff * vectors[t.idx][i];
      err += Math.abs(pred - examples[i].y);
      if (err > 0) break;
    }
    if (err === 0) found = terms;
  }
  const program = found
    ? found.map((t) => ({ render: library[t.idx].render, coeff: t.coeff }))
      .sort((p, q) => (p.render < q.render ? -1 : 1))
    : null;
  const nodes = program ? program.map((t) => ({ node: nodeByRender(t.render), coeff: t.coeff })) : null;
  const mem1 = process.memoryUsage();
  return {
    status: found ? 'exact' : 'no_exact_fit', abstain: !found, program,
    evaluations, wallMs: performance.now() - t0,
    memoryDeltaBytes: Math.max(0, mem1.rss - mem0.rss), combosTried: combos,
    predict: nodes ? (x, z) => predictTerms(nodes, x, z) : () => 0,
  };
}

// ---------- independent certifier (shares no code path with learner) ----------
/** Enumerate ALL G0 programs; a program differing from truth anywhere
 *  on witness grid W=[-15,15]^2 is not equivalent on Z^2. Pass iff no
 *  G0 program matches truth on all of W. Early exit per program once
 *  its max|diff| exceeds the best (minimum) max|diff| so far; exact
 *  matches are never early-exited. */
export function certifyNotInG0(truthFn) {
  const t0 = performance.now();
  const W = [];
  for (let x = -15; x <= 15; x += 1) for (let z = -15; z <= 15; z += 1) W.push([x, z, truthFn(x, z)]);
  let evaluations = 0; let programs = 0; let matching = 0;
  let minMaxDiff = Infinity; let closest = null;
  for (const program of enumerateG0()) {
    programs += 1;
    let maxDiff = 0;
    for (const [x, z, y] of W) {
      evaluations += 1;
      const d = Math.abs(predictG0(program, x, z) - y);
      if (d > maxDiff) maxDiff = d;
      if (maxDiff > minMaxDiff) break;
    }
    if (maxDiff === 0) matching += 1;
    if (maxDiff < minMaxDiff) { minMaxDiff = maxDiff; closest = program; }
  }
  return {
    programsEnumerated: programs, witnessPoints: W.length,
    matchingPrograms: matching, minMaxAbsDiff: minMaxDiff, closestProgram: closest,
    evaluations, wallMs: performance.now() - t0, pass: matching === 0,
  };
}

// ---------- v2 helpers (extraction, cardinality, hybrid, Wilson) ----------
export function extractRenders(programs) {
  const renders = new Set(['x', 'z', '1']);
  for (const p of programs) {
    if (!p) continue;
    for (const t of p) if (!['x', 'z', '1'].includes(t.render)) renders.add(t.render);
  }
  return [...renders].sort();
}
function seededShuffle(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
/** Adjust wrong-library renders to exactly target cardinality:
 *  seeded subsample of nonlinear terms if larger, seeded padding from
 *  terms not in the reuse library if smaller. x, z, 1 always kept. */
export function adjustCardinality(renders, target, reuseRenders, seed) {
  const rng = mulberry32(seed);
  const base = ['1', 'x', 'z'];
  let nonlinear = renders.filter((r) => !base.includes(r));
  let action = 'none';
  if (renders.length > target) {
    nonlinear = seededShuffle(nonlinear, rng).slice(0, target - 3);
    action = 'subsample';
  } else if (renders.length < target) {
    const pool = buildLibrary().terms.map((t) => t.render)
      .filter((r) => !base.includes(r) && !reuseRenders.includes(r) && !nonlinear.includes(r));
    nonlinear = [...nonlinear, ...seededShuffle(pool, rng).slice(0, target - renders.length)];
    action = 'pad';
  }
  return { renders: [...base, ...nonlinear].sort(), action };
}
export function randomLibraryRenders(target, seed) {
  const rng = mulberry32(seed);
  const pool = buildLibrary().terms.map((t) => t.render)
    .filter((r) => !['x', 'z', '1'].includes(r));
  return ['1', 'x', 'z', ...seededShuffle(pool, rng).slice(0, target - 3)].sort();
}
/** Hybrid: reuse library first; iff it abstains, full-library discovery
 *  on the same examples with the remaining evaluation budget. Library
 *  setup counted once (stage 1); stage 2 counts vectors + search. */
export function hybridDiscovery(examples, reuseLibrary, options = {}) {
  const evalCap = options.evalCap ?? EVAL_CAP;
  const wallCapMs = options.wallCapMs ?? WALL_CAP_MS;
  const t0 = performance.now();
  const stage1 = nativeDiscovery(examples, reuseLibrary,
    { evalCap, wallCapMs });
  if (!stage1.abstain) {
    return { stage1, stage2: null, fallbackTriggered: false,
      status: stage1.status, abstain: false, program: stage1.program,
      evaluations: stage1.evaluations, wallMs: performance.now() - t0,
      predict: stage1.predict, exactFitsInBeam: stage1.exactFitsInBeam,
      librarySize: reuseLibrary.length };
  }
  const remainingWall = Math.max(0, wallCapMs - (performance.now() - t0));
  const stage2 = nativeDiscovery(examples, null, {
    evalCap,
    wallCapMs: remainingWall,
    initialEvaluations: stage1.evaluations,
  });
  return { stage1, stage2, fallbackTriggered: true,
    status: stage2.status, abstain: stage2.abstain, program: stage2.program,
    evaluations: stage2.evaluations, wallMs: performance.now() - t0,
    predict: stage2.predict, exactFitsInBeam: stage2.exactFitsInBeam,
    librarySize: stage2.librarySize };
}
export function wilson(k, n) {
  if (n === 0) return [0, 1];
  const z = 1.959963984540054; const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  const lo = Math.max(0, c - h); const hi = Math.min(1, c + h);
  return [lo < 1e-12 ? 0 : lo, hi > 1 - 1e-12 ? 1 : hi];
}

// ---------- Day-5 helpers (prereg-disclosed additions) ----------
export const CANONICAL_RENDERS = [
  '(abs(x)*z)', '(abs(z)*x)', '(sq(x)*z)', '(sq(z)*x)', '(x*z)', '1',
  'sq((x*z))', 'sq(max(x,z))', 'sq(min(x,z))', 'x', 'z',
];
export const ACQUISITION_FIXED_COST_EVALUATIONS = 45_020_896;

export function libraryFromRenders(renders) {
  const { terms } = buildLibrary();
  const byRender = new Map(terms.map((t) => [t.render, t]));
  return renders.map((r) => {
    const t = byRender.get(r);
    if (!t) throw new Error(`term not in 429 library: ${r}`);
    return t;
  });
}

/** Empty arm: constant mode predictor of training outputs.
 *  Tie break: smallest value among modes (disclosed). */
export function emptyMode(examples) {
  const t0 = performance.now();
  const counts = new Map();
  for (const e of examples) counts.set(e.y, (counts.get(e.y) ?? 0) + 1);
  let mode = 0; let best = -1;
  for (const [y, c] of counts) {
    if (c > best || (c === best && y < mode)) { best = c; mode = y; }
  }
  return {
    status: 'empty_mode', abstain: false, program: null, mode,
    evaluations: examples.length, wallMs: performance.now() - t0,
    memoryDeltaBytes: 0, predict: () => mode,
  };
}

// Exact rational arithmetic on [num, den] pairs (small magnitudes).
function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { [a, b] = [b, a % b]; } return a || 1; }
function frac(num, den = 1) {
  if (den < 0) { num = -num; den = -den; }
  const g = gcd(num, den);
  return [num / g, den / g];
}
const fAdd = (p, q) => frac(p[0] * q[1] + q[0] * p[1], p[1] * q[1]);
const fMul = (p, q) => frac(p[0] * q[0], p[1] * q[1]);
const fNeg = (p) => [-p[0], p[1]];
const fIsZero = (p) => p[0] === 0;

/** Exact subset representability of truthFn by the canonical library:
 *  all subsets of the 11 terms of size <=7, rational solve on witness
 *  points ([-6,6]^2 step 2, a subset of the [-15,15]^2 witness grid),
 *  integer coefficients in the learner ranges (non-constant
 *  [-2,-1,1,2], constant [-5..5] excluding 0), candidate verified on
 *  the full [-15,15]^2 grid. Inconsistency on the witness subset
 *  implies no representation on the full grid. */
export function libraryRepresentability(truthFn, renders = CANONICAL_RENDERS) {
  const t0 = performance.now();
  const library = libraryFromRenders(renders);
  const subsetPts = [];
  for (let x = -6; x <= 6; x += 2) for (let z = -6; z <= 6; z += 2) subsetPts.push([x, z]);
  let evaluations = 0;
  const termVecs = library.map((t) => subsetPts.map(([x, z]) => {
    evaluations += 1; return evalNode(t.node, x, z);
  }));
  const truthVec = subsetPts.map(([x, z]) => { evaluations += 1; return truthFn(x, z); });
  const allowed = (render) => (render === '1'
    ? [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5] : [-2, -1, 1, 2]);
  const n = renders.length;
  let subsetsChecked = 0;
  const combinations = [];
  const choose = (start, left, acc) => {
    if (left === 0) { combinations.push([...acc]); return; }
    for (let i = start; i <= n - left; i += 1) { acc.push(i); choose(i + 1, left - 1, acc); acc.pop(); }
  };
  for (let k = 0; k <= 7; k += 1) choose(0, k, []);
  for (const subset of combinations) {
    subsetsChecked += 1;
    const k = subset.length;
    if (k === 0) {
      if (truthVec.every((y) => y === 0)) {
        return { representable: true, terms: [], subsetsChecked, evaluations,
          wallMs: performance.now() - t0 };
      }
      continue;
    }
    // Incremental exact Gaussian elimination over witness rows.
    const pivots = []; // {col, row: fractions length k+1, pivot coeff 1}
    let inconsistent = false;
    for (let r = 0; r < subsetPts.length && !inconsistent; r += 1) {
      let row = subset.map((idx) => frac(termVecs[idx][r]));
      row.push(frac(truthVec[r]));
      for (const p of pivots) {
        if (!fIsZero(row[p.col])) {
          const factor = row[p.col];
          row = row.map((v, j) => fAdd(v, fNeg(fMul(factor, p.row[j]))));
        }
      }
      const col = row.findIndex((v, j) => j < k && !fIsZero(v));
      if (col === -1) {
        if (!fIsZero(row[k])) inconsistent = true;
        continue;
      }
      const inv = frac(row[col][1], row[col][0]);
      row = row.map((v) => fMul(v, inv));
      for (const p of pivots) {
        if (!fIsZero(p.row[col])) {
          const factor = p.row[col];
          p.row = p.row.map((v, j) => fAdd(v, fNeg(fMul(factor, row[j]))));
        }
      }
      pivots.push({ col, row });
      pivots.sort((a, b) => a.col - b.col);
    }
    if (inconsistent) continue;
    const pivotCols = new Set(pivots.map((p) => p.col));
    const freeCols = [];
    for (let j = 0; j < k; j += 1) if (!pivotCols.has(j)) freeCols.push(j);
    // Enumerate free variables over allowed coefficient sets.
    const assignments = [[]];
    for (const fc of freeCols) {
      const next = [];
      for (const a of assignments) {
        for (const v of allowed(renders[subset[fc]])) next.push([...a, v]);
      }
      assignments.length = 0; assignments.push(...next);
    }
    for (const assign of assignments) {
      const coeffs = new Array(k).fill(null);
      freeCols.forEach((fc, i) => { coeffs[fc] = assign[i]; });
      let ok = true;
      for (const p of pivots) {
        let v = p.row[k];
        for (const fc of freeCols) {
          if (!fIsZero(p.row[fc])) v = fAdd(v, fNeg(fMul(p.row[fc], frac(coeffs[fc]))));
        }
        if (v[1] !== 1 || !allowed(renders[subset[p.col]]).includes(v[0])) { ok = false; break; }
        coeffs[p.col] = v[0];
      }
      if (!ok) continue;
      const terms = subset.map((idx, j) => ({ render: renders[idx], coeff: coeffs[j] }));
      const nodes = terms.map((t) => ({ node: library[renders.indexOf(t.render)].node, coeff: t.coeff }));
      let verified = true;
      for (let x = -15; x <= 15 && verified; x += 1) {
        for (let z = -15; z <= 15; z += 1) {
          evaluations += terms.length + 1;
          if (predictTerms(nodes, x, z) !== truthFn(x, z)) { verified = false; break; }
        }
      }
      if (verified) {
        return { representable: true, terms, subsetsChecked, evaluations,
          wallMs: performance.now() - t0 };
      }
    }
  }
  return { representable: false, terms: null, subsetsChecked, evaluations,
    wallMs: performance.now() - t0 };
}
