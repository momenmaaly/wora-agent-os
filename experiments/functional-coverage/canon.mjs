// Extraction canonicalisation: render parser + algebraic normal-form
// expansion + signature atom identity. Rules exactly as
// extraction-retention PREREG.md, incorporated by this PREREG.md
// (frozen alone at 999c6a6 before this code/data). Learner-side only:
// input is program term renders/coefficients; no family, truth, seed,
// or core information appears here. Generic algebra scaffolding.
import { buildLibrary, evalNode, renderNode } from './lib.mjs';

// ---------- render parser (inverse of lib renderNode) ----------
export function parseRender(str) {
  let i = 0;
  function parseExpr() {
    if (str.startsWith('abs(', i)) { i += 4; const a = parseExpr(); expect(')'); return { op: 'abs', a }; }
    if (str.startsWith('sq(', i)) { i += 3; const a = parseExpr(); expect(')'); return { op: 'sq', a }; }
    if (str.startsWith('max(', i)) {
      i += 4; const a = parseExpr(); expect(','); const b = parseExpr(); expect(')');
      return { op: 'max', a, b };
    }
    if (str.startsWith('min(', i)) {
      i += 4; const a = parseExpr(); expect(','); const b = parseExpr(); expect(')');
      return { op: 'min', a, b };
    }
    if (str[i] === '(') {
      i += 1; const a = parseExpr();
      const op = str[i]; i += 1;
      if (!['+', '-', '*'].includes(op)) throw new Error(`bad binary op ${op} in ${str}`);
      const b = parseExpr(); expect(')');
      return { op, a, b };
    }
    const leaf = str[i]; i += 1;
    if (!['x', 'z', '1'].includes(leaf)) throw new Error(`bad leaf ${leaf} in ${str}`);
    return { op: leaf };
  }
  function expect(ch) {
    if (str[i] !== ch) throw new Error(`expected ${ch} at ${i} in ${str}`);
    i += 1;
  }
  const node = parseExpr();
  if (i !== str.length) throw new Error(`trailing characters in render ${str}`);
  return node;
}

export function nodeSize(n) {
  if (!n.a) return 1;
  if (!n.b) return 1 + nodeSize(n.a);
  return 1 + nodeSize(n.a) + nodeSize(n.b);
}

// ---------- signature atom identity on [-12,12]^2 ----------
const SIG_POINTS = [];
for (let x = -12; x <= 12; x += 1) for (let z = -12; z <= 12; z += 1) SIG_POINTS.push([x, z]);

let sigIndex = null;
let sigIndexEvaluations = 0;
function signatureOf(node, counter) {
  return SIG_POINTS.map(([x, z]) => { counter.evaluations += 1; return evalNode(node, x, z); }).join(',');
}
function buildSigIndex() {
  if (sigIndex) return sigIndex;
  const counter = { evaluations: 0 };
  sigIndex = new Map();
  for (const term of buildLibrary().terms) {
    const sig = signatureOf(term.node, counter);
    if (!sigIndex.has(sig)) sigIndex.set(sig, term);
  }
  sigIndexEvaluations = counter.evaluations;
  return sigIndex;
}

const atomCache = new Map();
/** Canonical atom for a constructed node: signature-identical 429 term
 * if one exists, else the constructed node itself. Evaluations counted
 * once per distinct constructed render (cache), plus index build. */
export function canonicalAtom(node, counter) {
  const render = renderNode(node);
  if (atomCache.has(render)) return atomCache.get(render);
  const index = buildSigIndex();
  const sig = signatureOf(node, counter);
  const match = index.get(sig);
  const atom = match
    ? { render: match.render, node: match.node, size: match.size, inLibrary429: true }
    : { render, node, size: nodeSize(node), inLibrary429: false };
  atomCache.set(render, atom);
  return atom;
}

// ---------- algebraic expansion ----------
function addInto(map, atom, coeff) {
  if (coeff === 0) return;
  const prev = map.get(atom.render);
  const total = (prev ? prev.coeff : 0) + coeff;
  if (total === 0) map.delete(atom.render);
  else map.set(atom.render, { atom, coeff: total });
}
function productAtom(p, q, counter) {
  if (p.render === '1') return q;
  if (q.render === '1') return p;
  if (p.render === q.render) return canonicalAtom({ op: 'sq', a: p.node }, counter);
  const [a, b] = p.render < q.render ? [p, q] : [q, p];
  return canonicalAtom({ op: '*', a: a.node, b: b.node }, counter);
}
function absAtom(p, counter) {
  if (p.render === '1') return p;
  if (p.node.op === 'abs' || p.node.op === 'sq') return p;
  return canonicalAtom({ op: 'abs', a: p.node }, counter);
}

/** expand(node) -> Map render -> {atom, coeff}, per PREREG.md rules. */
export function expandNode(node, counter) {
  const out = new Map();
  if (!node.a) {
    const atom = canonicalAtom(node, counter);
    addInto(out, atom, 1);
    return out;
  }
  if (node.op === '+' || node.op === '-') {
    const sign = node.op === '+' ? 1 : -1;
    for (const { atom, coeff } of expandNode(node.a, counter).values()) addInto(out, atom, coeff);
    for (const { atom, coeff } of expandNode(node.b, counter).values()) addInto(out, atom, sign * coeff);
    return out;
  }
  if (node.op === '*') {
    const ea = expandNode(node.a, counter);
    const eb = expandNode(node.b, counter);
    for (const pa of ea.values()) {
      for (const pb of eb.values()) {
        addInto(out, productAtom(pa.atom, pb.atom, counter), pa.coeff * pb.coeff);
      }
    }
    return out;
  }
  if (node.op === 'sq') {
    const e = expandNode(node.a, counter);
    for (const pa of e.values()) {
      for (const pb of e.values()) {
        addInto(out, productAtom(pa.atom, pb.atom, counter), pa.coeff * pb.coeff);
      }
    }
    return out;
  }
  if (node.op === 'abs') {
    const e = expandNode(node.a, counter);
    if (e.size === 1) {
      const [{ atom, coeff }] = [...e.values()];
      addInto(out, absAtom(atom, counter), Math.abs(coeff));
    } else {
      addInto(out, canonicalAtom(node, counter), 1);
    }
    return out;
  }
  if (node.op === 'max' || node.op === 'min') {
    if (renderNode(node.a) === renderNode(node.b)) return expandNode(node.a, counter);
    const [a, b] = renderNode(node.a) < renderNode(node.b)
      ? [node.a, node.b] : [node.b, node.a];
    addInto(out, canonicalAtom({ op: node.op, a, b }, counter), 1);
    return out;
  }
  throw new Error(`bad op ${node.op}`);
}

function expansionList(map) {
  return [...map.values()]
    .map(({ atom, coeff }) => ({ render: atom.render, coeff, inLibrary429: atom.inLibrary429 }))
    .sort((p, q) => (p.render < q.render ? -1 : 1));
}

/** Canonicalise exact programs [{render, coeff}, ...] into a retained
 * library: union of nonlinear atoms in any term expansion, plus x,z,1. */
export function canonicalisePrograms(programs) {
  const t0 = performance.now();
  buildSigIndex();
  const counter = { evaluations: sigIndexEvaluations };
  const libraryAtoms = new Map();
  for (const r of ['x', 'z', '1']) {
    const atom = canonicalAtom({ op: r }, counter);
    libraryAtoms.set(atom.render, atom);
  }
  const perProgram = programs.map((program, index) => {
    const total = new Map();
    const perTerm = program.map((term) => {
      const expansion = expandNode(parseRender(term.render), counter);
      for (const { atom, coeff } of expansion.values()) {
        if (!['x', 'z', '1'].includes(atom.render)) libraryAtoms.set(atom.render, atom);
        addInto(total, atom, term.coeff * coeff);
      }
      return { render: term.render, coeff: term.coeff, expansion: expansionList(expansion) };
    });
    return { index, perTerm, totalExpansion: expansionList(total) };
  });
  const atoms = [...libraryAtoms.values()]
    .sort((p, q) => (p.render < q.render ? -1 : 1));
  return {
    renders: atoms.map((a) => a.render),
    atoms: atoms.map((a) => ({
      render: a.render, size: a.size, inLibrary429: a.inLibrary429,
    })),
    perProgram,
    evaluations: counter.evaluations,
    wallMs: performance.now() - t0,
    signaturePoints: SIG_POINTS.length,
    definition: 'evaluations = 429-term signature index build (429*625) '
      + '+ one 625-point signature per distinct constructed atom render',
  };
}

/** Predict from a total expansion list (render/coeff), parsing renders. */
export function predictExpansion(expansion, x, z) {
  let sum = 0;
  for (const t of expansion) sum += t.coeff * evalNode(parseRender(t.render), x, z);
  return sum;
}

// ---------- per-program canonical extraction (this experiment) ----------
// Canonical extraction after each exact acquisition program, in the
// runner process: signature index built once, atom cache shared,
// evaluations counted cumulatively (index 429*625 once + one 625-point
// signature per distinct constructed atom render). Disclosed addition
// to the extraction-retention canonicaliser; expansion rules unchanged.
let cumulativeEvaluations = null;
export function extractCanonicalAtoms(program) {
  const t0 = performance.now();
  buildSigIndex();
  const firstCall = cumulativeEvaluations === null;
  if (firstCall) cumulativeEvaluations = sigIndexEvaluations;
  const counter = { evaluations: 0 };
  const atomsByRender = new Map();
  const total = new Map();
  const perTerm = program.map((term) => {
    const expansion = expandNode(parseRender(term.render), counter);
    for (const { atom, coeff } of expansion.values()) {
      atomsByRender.set(atom.render, atom);
      addInto(total, atom, term.coeff * coeff);
    }
    return { render: term.render, coeff: term.coeff, expansion: expansionList(expansion) };
  });
  cumulativeEvaluations += counter.evaluations;
  const atoms = [...atomsByRender.values()]
    .sort((p, q) => (p.render < q.render ? -1 : 1));
  return {
    atoms: atoms.map((a) => ({
      render: a.render, size: a.size, inLibrary429: a.inLibrary429,
    })),
    nonlinearRenders: atoms.map((a) => a.render)
      .filter((r) => !['x', 'z', '1'].includes(r)),
    perTerm,
    totalExpansion: expansionList(total),
    evaluationsDelta: counter.evaluations + (firstCall ? sigIndexEvaluations : 0),
    cumulativeEvaluations,
    wallMs: performance.now() - t0,
  };
}
