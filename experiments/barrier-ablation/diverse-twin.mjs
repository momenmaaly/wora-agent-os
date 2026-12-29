// Residual-signature-diverse beam retention (the ONE frozen mechanism
// change, PREREG.md section 0) plus the retained ECC acceptance veto
// for clean-data pipeline attribution (PR #83 mechanism, not
// re-claimed here). Candidate generation/dedup/coefficients/depth/
// width/library/exact-fit/uniqueness/caps mirror frozen
// nativeDiscovery (lib.mjs); only retention differs.
import { buildLibrary, evalNode, nodeByRender, predictTerms } from './lib.mjs';

export const SIGNATURE_CAP = 8;
export const SCAN_BOUND = 2048; // 32 x beamWidth, PREREG section 0

/** ECC final acceptance over an unchanged induceProgramAcceptanceB
 *  result (copied from PR #83 ecc.mjs): accept iff B final-accepts
 *  AND training-exact AND >=8 probes AND exact on every probe. */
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

/** Octant residual signature: signs of residual sums over the eight
 *  regions index (x>=0?4:0)+(z>=0?2:0)+(|x|>=|z|?1:0). */
export function residualSignature(examples, residual) {
  const sums = new Array(8).fill(0);
  for (let i = 0; i < examples.length; i += 1) {
    const e = examples[i];
    const idx = (e.x >= 0 ? 4 : 0) + (e.z >= 0 ? 2 : 0)
      + (Math.abs(e.x) >= Math.abs(e.z) ? 1 : 0);
    sums[idx] += residual[i];
  }
  return sums.map((v) => (v > 0 ? '+' : v < 0 ? '-' : '0')).join('');
}

/** Beam search identical to frozen nativeDiscovery except retention.
 *  ranking 'diverse': greedy scan in old order (L1 asc, render asc),
 *  select iff fewer than SIGNATURE_CAP selected share the candidate
 *  signature; exact fits exempt; second pass fills regardless of
 *  signature; retained beam re-ordered (L1, render). Signature
 *  computation counted at examples.length evaluations per scanned
 *  candidate. ranking 'old': frozen retention, for divergence
 *  measurement (equivalence to nativeDiscovery asserted in test.mjs
 *  and on maxmin tasks in run.mjs). */
export function discoveryBeam(examples, libraryOverride = null, options = {}) {
  const ranking = options.ranking ?? 'diverse';
  const beamWidth = options.beamWidth ?? 64;
  const maxDepth = options.maxDepth ?? 5;
  const evalCap = options.evalCap ?? 20_000_000;
  const scanBound = options.scanBound ?? null; // null = prior uncapped
  const wallCapMs = options.wallCapMs ?? 120_000;
  // Observation only: the rank of a correct partial in the sorted candidate pool at
  // each depth, and whether the retention step kept it. Selection is untouched.
  const refTerms = options.refTerms ?? null;
  const refKey = (render, coeff) => `${coeff}|${render}`;
  const refCounts = new Map();
  if (refTerms) for (const t of refTerms) { const k = refKey(t.render, t.coeff); refCounts.set(k, (refCounts.get(k) ?? 0) + 1); }
  const rankTrace = [];
  const stageTrace = [];
  // Registered twin-blind retention (ARMS-TWIN.md): when enabled, the diversity cap is
  // keyed by the candidate's term structure as well as its residual signature, so two
  // candidates that differ only in a coefficient are not collapsed into one. Blind: the
  // truth is never consulted here.
  const twinBlind = options.twinBlind === true;
  const structureOf = (terms) => terms.map((t) => `${t.coeff}|${library[t.idx].render}`).sort().join('+');
  const t0 = performance.now();
  const mem0 = process.memoryUsage();
  if (examples.length === 0) {
    return {
      status: 'no_examples', abstain: true, program: null, evaluations: 0,
      wallMs: performance.now() - t0, memoryDeltaBytes: 0,
      exactFitsInBeam: 0, exactFitsFoundAtDepth: 0,
      librarySize: buildLibrary().terms.length, beamRendersByDepth: [],
      capSkips: 0, scannedCandidates: 0, signatureEvaluations: 0,
      scanTruncations: 0, maxScannedPerDepth: 0, scanBound: options.scanBound ?? null,
      selectionComparisons: 0, predict: () => 0,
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
  }];
  let exactFits = [];
  let exactFitsFoundAtDepth = 0;
  let budgetExhausted = false;
  const beamRendersByDepth = [];
  let capSkips = 0;
  let scanTruncations = 0;
  let maxScannedPerDepth = 0;
  let scannedCandidates = 0;
  let signatureEvaluations = 0;
  let selectionComparisons = 0;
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
    if (candMap.size === 0) break;
    const cands = [...candMap.values()].sort((p, q) => {
      selectionComparisons += 1;
      if (p.err !== q.err) return p.err - q.err;
      const rp = stateRender(p.terms, library); const rq = stateRender(q.terms, library);
      return rp < rq ? -1 : rp > rq ? 1 : 0;
    });
    let partialFlags = null;
    if (refTerms) {
      partialFlags = cands.map((cand) => {
        const used = new Map();
        for (const t of cand.terms) {
          const k = refKey(library[t.idx].render, t.coeff);
          const u = (used.get(k) ?? 0) + 1;
          if (u > (refCounts.get(k) ?? 0)) return false;
          used.set(k, u);
        }
        return true;
      });
    }
    if (ranking === 'diverse') {
      const selected = [];
      const selectedSet = new Set();
      const skippedScanned = [];
      const sigCounts = new Map();
      let scannedThisDepth = 0;
      for (const cand of cands) {
        if (selected.length >= beamWidth) break;
        if (scanBound !== null && scannedThisDepth >= scanBound) {
          scanTruncations += 1; break;
        }
        if (evaluations + n > evalCap) { budgetExhausted = true; break; }
        evaluations += n; signatureEvaluations += n; scannedCandidates += 1;
        scannedThisDepth += 1;
        const sigBase = residualSignature(examples, cand.residual);
        const sig = twinBlind ? `${sigBase}|${structureOf(cand.terms)}` : sigBase;
        const count = sigCounts.get(sig) ?? 0;
        if (cand.err === 0 || count < SIGNATURE_CAP) {
          selected.push(cand); selectedSet.add(cand);
          sigCounts.set(sig, count + 1);
        } else {
          capSkips += 1; skippedScanned.push(cand);
        }
      }
      if (refTerms) {
        let bestRank = 0; let bestKept = 0;
        for (let i = 0; i < cands.length; i += 1) {
          if (!partialFlags[i]) continue;
          if (bestRank === 0) bestRank = i + 1;
          if (selectedSet.has(cands[i])) { bestKept = i + 1; break; }
        }
        rankTrace.push({ depth, poolSize: cands.length, partialsInPool: partialFlags.filter(Boolean).length, bestRank, bestKeptRank: bestKept, beamWidth });
      }
      maxScannedPerDepth = Math.max(maxScannedPerDepth, scannedThisDepth);
      if (!budgetExhausted && selected.length < beamWidth) {
        if (scanBound !== null) {
          // Bounded fill: already-scanned skipped candidates in old
          // order, no new signature computation or charge (PREREG 0).
          for (const cand of skippedScanned) {
            if (selected.length >= beamWidth) break;
            selected.push(cand); selectedSet.add(cand);
          }
        } else {
          for (const cand of cands) {
            if (selected.length >= beamWidth) break;
            if (selectedSet.has(cand)) continue;
            if (evaluations + n > evalCap) { budgetExhausted = true; break; }
            evaluations += n; signatureEvaluations += n; scannedCandidates += 1;
            selected.push(cand); selectedSet.add(cand);
          }
        }
      }
      if (budgetExhausted) break;
      beam = selected.sort((p, q) => {
        selectionComparisons += 1;
        if (p.err !== q.err) return p.err - q.err;
        const rp = stateRender(p.terms, library); const rq = stateRender(q.terms, library);
        return rp < rq ? -1 : rp > rq ? 1 : 0;
      });
    } else {
      beam = cands.slice(0, beamWidth);
    }
    if (refTerms) {
      const stageEntry = { depth, beamSize: beam.length, bestErr: beam.length ? Math.min(...beam.map((s2) => s2.err)) : null, terms: [] };
      for (const rt of refTerms) {
        const coeffsInBeam = new Set();
        let exact = false;
        for (const cand of beam) {
          for (const t of cand.terms) {
            if (library[t.idx].render === rt.render) {
              coeffsInBeam.add(t.coeff);
              if (t.coeff === rt.coeff) exact = true;
            }
          }
        }
        let poolRank = 0;
        for (let i = 0; i < cands.length; i += 1) {
          if (cands[i].terms.some((t) => library[t.idx].render === rt.render && t.coeff === rt.coeff)) { poolRank = i + 1; break; }
        }
        stageEntry.terms.push({ render: rt.render, truthCoeff: rt.coeff, coeffsInBeam: [...coeffsInBeam].sort((a, b) => a - b), exactInBeam: exact, poolRank });
      }
      stageTrace.push(stageEntry);
    }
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
    status, abstain: status !== 'exact', program,
    evaluations, wallMs: performance.now() - t0,
    memoryDeltaBytes: Math.max(0, mem1.rss - mem0.rss),
    exactFitsInBeam: exactFits.length, exactFitsFoundAtDepth, rankTrace, stageTrace,
    librarySize: library.length, beamRendersByDepth,
    capSkips, scannedCandidates, signatureEvaluations, selectionComparisons,
    scanTruncations, maxScannedPerDepth, scanBound,
    predict: (x, z) => predictTerms(nodes, x, z),
  };
}
