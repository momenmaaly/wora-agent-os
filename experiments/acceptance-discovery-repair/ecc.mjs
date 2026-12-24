// Exact-consistency criterion (ECC), the ONE frozen mechanism change
// in PREREG.md section 0. Two application sites, same criterion:
// exact consistency replaces aggregate-L1 tolerance as the deciding
// quantity. Everything else mirrors the frozen mechanisms.
import { buildLibrary, evalNode, nodeByRender, predictTerms } from './lib.mjs';

/** Acceptance site: ECC final acceptance over an unchanged
 *  induceProgramAcceptanceB result. Accept iff B final-accepts AND
 *  the accepted program is exact on every training example AND at
 *  least 8 probes were spent AND the accepted program exactly
 *  matches the oracle answer on every probe. Extra counted
 *  evaluations = training size + probe count (re-scoring). */
export function eccAcceptance(bResult, examples, predictProgramFn) {
  let extraEvaluations = 0;
  let trainAbsError = 0;
  for (const ex of examples) {
    extraEvaluations += 1;
    trainAbsError += Math.abs(predictProgramFn(bResult.program, ex.x, ex.z) - ex.y);
  }
  let probesExact = true;
  for (const probe of bResult.probes) {
    extraEvaluations += 1;
    if (predictProgramFn(bResult.program, probe.x, probe.z) !== probe.oracleAnswer) {
      probesExact = false;
    }
  }
  const accept = bResult.finalAccept === true
    && trainAbsError === 0
    && bResult.probes.length >= 8
    && probesExact;
  return {
    accept, extraEvaluations, trainAbsError, probesExact,
    probeCount: bResult.probes.length,
  };
}

function stateRender(terms, library) {
  return [...terms]
    .sort((p, q) => (library[p.idx].render < library[q.idx].render ? -1 : 1))
    .map((t) => `${t.coeff}*${library[t.idx].render}`).join('+');
}

/** Discovery site: beam search identical to frozen nativeDiscovery
 *  (lib.mjs) except beam retention ranking. ranking 'ecc':
 *  lexicographic (exact-zero residual count desc, L1 residual asc,
 *  state render asc). ranking 'old': (L1 asc, render asc), the
 *  frozen rule, used only to measure beam divergence on
 *  maxmin_square (equivalence to nativeDiscovery asserted in
 *  test.mjs on smoke-domain tasks). Returns beam state renders per
 *  depth for the divergence gate. */
export function discoveryBeam(examples, libraryOverride = null, options = {}) {
  const ranking = options.ranking ?? 'ecc';
  const beamWidth = options.beamWidth ?? 64;
  const maxDepth = options.maxDepth ?? 5;
  const evalCap = options.evalCap ?? 20_000_000;
  const wallCapMs = options.wallCapMs ?? 120_000;
  const t0 = performance.now();
  const mem0 = process.memoryUsage();
  if (examples.length === 0) {
    return {
      status: 'no_examples', abstain: true, program: null, evaluations: 0,
      wallMs: performance.now() - t0, memoryDeltaBytes: 0,
      exactFitsInBeam: 0, exactFitsFoundAtDepth: 0,
      librarySize: buildLibrary().terms.length, beamRendersByDepth: [],
      predict: () => 0,
    };
  }
  const built = buildLibrary();
  const library = libraryOverride ?? built.terms;
  let evaluations = built.setupEvaluations;
  const n = examples.length;
  const vectors = library.map((t) => {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i += 1) { evaluations += 1; v[i] = evalNode(t.node, examples[i].x, examples[i].z); }
    return v;
  });
  const constIdx = library.findIndex((t) => t.render === '1');
  const coeffsFor = (idx) => (idx === constIdx ? [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5] : [-2, -1, 1, 2]);
  let beam = [{
    terms: [],
    residual: Float64Array.from(examples.map((e) => e.y)),
    err: examples.reduce((s, e) => s + Math.abs(e.y), 0),
    zeros: examples.filter((e) => e.y === 0).length,
  }];
  let exactFits = [];
  let exactFitsFoundAtDepth = 0;
  let budgetExhausted = false;
  const beamRendersByDepth = [];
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
          let err = 0; let zeros = 0;
          const residual = new Float64Array(n);
          for (let i = 0; i < n; i += 1) {
            residual[i] = state.residual[i] - c * v[i];
            err += Math.abs(residual[i]);
            if (residual[i] === 0) zeros += 1;
          }
          const terms = [...state.terms, { idx, coeff: c }];
          const key = `${terms.map((t) => t.idx).sort((a, b) => a - b).join('.')}|${Array.from(residual).join(',')}`;
          if (!candMap.has(key)) candMap.set(key, { terms, residual, err, zeros });
        }
        if (budgetExhausted) break;
      }
      if (budgetExhausted) break;
    }
    if (budgetExhausted) break;
    if (candMap.size === 0) break;
    const cands = [...candMap.values()].sort((p, q) => {
      if (ranking === 'ecc' && p.zeros !== q.zeros) return q.zeros - p.zeros;
      if (p.err !== q.err) return p.err - q.err;
      const rp = stateRender(p.terms, library); const rq = stateRender(q.terms, library);
      return rp < rq ? -1 : rp > rq ? 1 : 0;
    });
    beam = cands.slice(0, beamWidth);
    beamRendersByDepth.push(beam.map((s) => stateRender(s.terms, library)).sort());
    exactFitsFoundAtDepth = cands.filter((c) => c.err === 0).length;
    exactFits = beam.filter((c) => c.err === 0);
  }
  let status; let chosen = null;
  if (budgetExhausted) status = 'budget_exhausted';
  else if (exactFits.length === 0) status = 'no_exact_fit';
  else {
    const probePts = [];
    for (let x = -15; x <= 15; x += 3) for (let z = -15; z <= 15; z += 3) probePts.push([x, z]);
    const sigs = new Set();
    for (const fit of exactFits) {
      const sig = probePts.map(([x, z]) => {
        evaluations += fit.terms.length;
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
    status, abstain: status !== 'exact', program, evaluations,
    wallMs: performance.now() - t0,
    memoryDeltaBytes: Math.max(0, mem1.rss - mem0.rss),
    exactFitsInBeam: exactFits.length, exactFitsFoundAtDepth,
    librarySize: library.length, beamRendersByDepth,
    predict: (x, z) => predictTerms(nodes, x, z),
  };
}
