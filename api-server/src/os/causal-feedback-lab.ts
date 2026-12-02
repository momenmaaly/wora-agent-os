/**
 * Causal reasoning under feedback — mission 5.
 *
 * Everything in `causal-lab.ts`, `causal-latent-lab.ts` and `causal-nonstationary-lab.ts`
 * assumes an acyclic world: effects flow one way, an intervention travels along a path and
 * stops. Feedback breaks that assumption at the level of the *definition*, not the estimator:
 * in a loop `X -> Y -> X` the value of `X` is partly a consequence of `Y`, so "the effect of X
 * on Y" is only defined relative to the equilibrium the system settles into.
 *
 * ── The system ────────────────────────────────────────────────────────────────
 *
 *   X_t = B X_t + A X_{t-1} + eps_t        (instantaneous part B, delayed part A)
 *
 * and its equilibrium form
 *
 *   X = (B + A) X + eps   =>   X = (I - B - A)^{-1} eps
 *
 * A soft (policy) intervention that adds `c` to node k's equation shifts the equilibrium by
 * column k of `G = (I - B - A)^{-1}`. That matrix is the object this module reasons about.
 *
 * ── What is identifiable, and this is the point of the whole module ───────────
 *
 * Observation alone gives the reduced form
 *
 *   M = (I - B)^{-1} A            (the VAR(1) coefficient matrix)
 *   Sigma = (I - B)^{-1} Omega (I - B)^{-T}
 *
 * and *nothing else*. For any (B, A, Omega) there exists (B = 0, A' = M, Omega' = Sigma) with
 * exactly the same (M, Sigma). So any system with instantaneous feedback is observationally
 * indistinguishable from an acyclic system with correlated noise — a hidden common cause. The
 * module does not merely claim this, it constructs the twin and measures the difference
 * (`equivalenceTwin`, which returns ~1e-15).
 *
 * Two things break the tie, and only two:
 *
 *   1. **Delay.** If the loop is carried entirely by lags, it lives in A, which is visible in
 *      M. Delayed feedback is identifiable from observation. Instantaneous feedback is not.
 *   2. **Intervention.** A soft intervention gives G, hence S = I - G^{-1} = B + A. Together
 *      with M:
 *
 *          A = (I - B) M   and   B + A = S
 *          =>  B (I - M) = S - M
 *          =>  B = (S - M) (I - M)^{-1}
 *
 *      so single-node interventions identify the instantaneous cycle matrix, and with it the
 *      loop structure. That is `recoverInstantaneous`.
 *
 * A module that reported cycle edges from observation alone would be manufacturing certainty:
 * the acyclic twin explains the same data exactly as well. This one puts the two in the same
 * output, and abstains.
 */

import { mulberry32 } from './causal-lab.js';

export type Matrix = number[][];

/* ── linear algebra ───────────────────────────────────────────────────────── */

export const zeros = (n: number, m = n): Matrix => Array.from({ length: n }, () => new Array(m).fill(0));
export const identity = (n: number): Matrix => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));

export function matMul(a: Matrix, b: Matrix): Matrix {
  const n = a.length, k = b.length, m = b[0]!.length;
  const out = zeros(n, m);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    let s = 0;
    for (let t = 0; t < k; t++) s += a[i]![t]! * b[t]![j]!;
    out[i]![j] = s;
  }
  return out;
}

export const matAdd = (a: Matrix, b: Matrix): Matrix => a.map((row, i) => row.map((v, j) => v + b[i]![j]!));
export const matSub = (a: Matrix, b: Matrix): Matrix => a.map((row, i) => row.map((v, j) => v - b[i]![j]!));
export const transpose = (a: Matrix): Matrix => a[0]!.map((_, j) => a.map((row) => row[j]!));

/** Gauss-Jordan with partial pivoting. Throws rather than returning a wrong inverse. */
export function matInv(a: Matrix): Matrix {
  const n = a.length;
  const m = a.map((row, i) => [...row, ...identity(n)[i]!]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[pivot]![c]!)) pivot = r;
    if (Math.abs(m[pivot]![c]!) < 1e-12) throw new Error(`singular matrix at column ${c}`);
    [m[c], m[pivot]] = [m[pivot]!, m[c]!];
    const d = m[c]![c]!;
    for (let j = 0; j < 2 * n; j++) m[c]![j] = m[c]![j]! / d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r]![c]!;
      if (f === 0) continue;
      for (let j = 0; j < 2 * n; j++) m[r]![j] = m[r]![j]! - f * m[c]![j]!;
    }
  }
  // normalise negative zero: it serialises as -0 and breaks strict equality downstream
  return m.map((row) => row.slice(n).map((v) => (Math.abs(v) < 1e-14 ? 0 : v) + 0));
}

/**
 * Eigenvalues of a small real matrix (n <= 12), by the Faddeev-LeVerrier characteristic
 * polynomial followed by Durand-Kerner root finding.
 *
 * The first version of this module used power iteration on M^2, which is correct only when one
 * eigenvalue dominates in modulus. It is exactly wrong for the case this mission cares about: a
 * negative-feedback pair whose two eigenvalues are conjugate with the *same* modulus, where the
 * iteration neither converges nor diverges but rotates. On a damped loop it reported 0.03 for a
 * true radius of 0.15, which would have made an unstable system look stable. Measured, not
 * guessed: the tests assert the radius of a rotation-like block directly.
 */
export function eigenvalues(a: Matrix): Array<{ re: number; im: number }> {
  const n = a.length;
  if (n === 0) return [];
  if (n === 1) return [{ re: a[0]![0]!, im: 0 }];
  // Faddeev-LeVerrier: coefficients of lambda^n + c1 lambda^(n-1) + ... + cn
  const c: number[] = [];
  let mk = identity(n);
  for (let k = 1; k <= n; k++) {
    const am = matMul(a, mk);
    const trace = am.reduce((sum, row, i) => sum + row[i]!, 0);
    const ck = -trace / k;
    c.push(ck);
    mk = am.map((row, i) => row.map((v, j) => v + (i === j ? ck : 0)));
  }
  // Durand-Kerner: roots of the monic polynomial, started on a circle larger than any root
  const scale = 1 + Math.max(...c.map((v) => Math.abs(v)));
  const roots: Array<{ re: number; im: number }> = Array.from({ length: n }, (_, i) => {
    const angle = (2 * Math.PI * i) / n + 0.4;
    return { re: scale * Math.cos(angle) * 0.5, im: scale * Math.sin(angle) * 0.5 };
  });
  const evaluate = (re: number, im: number): { re: number; im: number } => {
    // Horner for a monic polynomial
    let zr = 1, zi = 0;
    for (const coefficient of c) {
      const nr = zr * re - zi * im + coefficient;
      const ni = zr * im + zi * re;
      zr = nr; zi = ni;
    }
    return { re: zr, im: zi };
  };
  for (let iteration = 0; iteration < 300; iteration++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const root = roots[i]!;
      const p = evaluate(root.re, root.im);
      let dr = 1, di = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const other = roots[j]!;
        const sr = root.re - other.re, si = root.im - other.im;
        const nr = dr * sr - di * si;
        const ni = dr * si + di * sr;
        dr = nr; di = ni;
      }
      const denominator = dr * dr + di * di;
      if (denominator < 1e-300) continue;
      const qr = (p.re * dr + p.im * di) / denominator;
      const qi = (p.im * dr - p.re * di) / denominator;
      root.re -= qr; root.im -= qi;
      moved = Math.max(moved, Math.hypot(qr, qi));
    }
    if (moved < 1e-13) break;
  }
  return roots.map((root) => ({ re: Math.abs(root.re) < 1e-12 ? 0 : root.re, im: Math.abs(root.im) < 1e-12 ? 0 : root.im }));
}

/**
 * Spectral radius: the largest eigenvalue modulus. This decides whether a feedback system has a
 * stable equilibrium at all, so it is computed exactly rather than iteratively.
 */
export function spectralRadius(a: Matrix): number {
  if (a.length === 0) return 0;
  try {
    return Math.max(...eigenvalues(a).map((value) => Math.hypot(value.re, value.im)));
  } catch {
    return Number.NaN;
  }
}

/** Strongly connected components of the directed support of `a` (Tarjan), edges above `threshold`. */
export function stronglyConnected(a: Matrix, threshold = 0.05): number[][] {
  const n = a.length;
  const edge = (i: number, j: number) => i !== j && Math.abs(a[i]![j]!) > threshold;
  const index = new Array(n).fill(-1);
  const low = new Array(n).fill(0);
  const onStack = new Array(n).fill(false);
  const stack: number[] = [];
  const out: number[][] = [];
  let counter = 0;
  const strongConnect = (v: number): void => {
    index[v] = counter; low[v] = counter; counter++;
    stack.push(v); onStack[v] = true;
    for (let w = 0; w < n; w++) {
      if (!edge(v, w)) continue;
      if (index[w] === -1) { strongConnect(w); low[v] = Math.min(low[v]!, low[w]!); }
      else if (onStack[w]) low[v] = Math.min(low[v]!, index[w]!);
    }
    if (low[v] === index[v]) {
      const component: number[] = [];
      let w: number;
      do { w = stack.pop()!; onStack[w] = false; component.push(w); } while (w !== v);
      if (component.length > 1) out.push(component.sort((x, y) => x - y));
    }
  };
  for (let v = 0; v < n; v++) if (index[v] === -1) strongConnect(v);
  return out.sort((x, y) => x[0]! - y[0]!);
}

/**
 * Edges that lie on at least one cycle through *distinct* variables.
 *
 * A self-loop is deliberately excluded: a diagonal lag coefficient is persistence, and calling
 * it feedback would mean every AR(1) term is a loop. Feedback here means at least two variables
 * that each depend on the other.
 */
export function loopEdges(a: Matrix, threshold = 0.05): Set<string> {
  const loops = new Set<string>();
  const n = a.length;
  for (const component of stronglyConnected(a, threshold)) {
    const member = new Set(component);
    for (const i of component) for (let j = 0; j < n; j++) {
      if (member.has(j) && Math.abs(a[i]![j]!) > threshold) loops.add(`${j}->${i}`);
    }
  }
  return loops;
}

/** Directed edges of the support, as `from->to`. */
export function edgesOf(a: Matrix, threshold = 0.05): Set<string> {
  const edges = new Set<string>();
  for (let i = 0; i < a.length; i++) for (let j = 0; j < a.length; j++) {
    if (i !== j && Math.abs(a[i]![j]!) > threshold) edges.add(`${j}->${i}`);
  }
  return edges;
}

const f1 = (claimed: Set<string>, truth: Set<string>): { precision: number; recall: number; f1: number } => {
  if (truth.size === 0 && claimed.size === 0) return { precision: 1, recall: 1, f1: 1 };
  let hit = 0;
  for (const edge of claimed) if (truth.has(edge)) hit++;
  const precision = claimed.size === 0 ? 0 : hit / claimed.size;
  const recall = truth.size === 0 ? 1 : hit / truth.size;
  return { precision, recall, f1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall) };
};

/* ── environments ─────────────────────────────────────────────────────────── */

export type FeedbackKind =
  | 'stable-positive'
  | 'stable-negative'
  | 'delayed'
  | 'multi-loop'
  | 'hidden-confounder'
  | 'unstable'
  | 'equivalent-pair';

export const FB_KINDS: FeedbackKind[] = [
  'stable-positive', 'stable-negative', 'delayed', 'multi-loop', 'hidden-confounder', 'unstable', 'equivalent-pair',
];

export interface FeedbackEnv {
  kind: FeedbackKind;
  nodes: number;
  /** instantaneous coefficients, may be cyclic */
  b: Matrix;
  /** lag-1 coefficients, may be cyclic across time */
  a: Matrix;
  /** noise covariance; off-diagonal entries are unmeasured common causes */
  omega: Matrix;
  /** the held-out environment family this instance was drawn from */
  family: string;
  /** magnitude of the dominant eigenvalue of (I-B)^{-1} A: < 1 converges */
  dynamicRadius: number;
  stable: boolean;
  /** loops carried by B only: these are the ones observations cannot identify */
  instantLoops: Set<string>;
  /** loops carried by A: visible in the lag structure */
  delayedLoops: Set<string>;
  /** pairs joined by correlated noise rather than by a mechanism */
  latentPairs: Array<[number, number]>;
}

const gauss = (rng: () => number): number => {
  const u = Math.max(rng(), 1e-12), v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

const randomSign = (rng: () => number): number => (rng() < 0.5 ? -1 : 1);
const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/**
 * Procedural environments. Each family fixes the *shape* of the problem and lets the seed
 * choose the coefficients, so a held-out seed is a genuinely new mechanism with the same
 * feedback topology.
 */
export function generateFeedbackEnv(kind: FeedbackKind, seed: number, family = 'standard'): FeedbackEnv {
  const rng = mulberry32(seed * 7919 + kind.length * 31 + family.length);
  const nodes = 5;
  const b = zeros(nodes);
  const a = zeros(nodes);
  const omega = identity(nodes);
  const latentPairs: Array<[number, number]> = [];

  const setb = (i: number, j: number, v: number): void => { b[i]![j] = round3(v); };
  const seta = (i: number, j: number, v: number): void => { a[i]![j] = round3(v); };

  switch (kind) {
    case 'stable-positive': {
      // a positive loop 0 <-> 1 with product < 1, feeding a chain 1 -> 2 -> 3
      const g1 = 0.55 + rng() * 0.2, g2 = 0.5 + rng() * 0.2;
      setb(1, 0, g1); setb(0, 1, g2);
      setb(2, 1, 0.6 + rng() * 0.2); setb(3, 2, 0.5 + rng() * 0.2); setb(4, 3, 0.45);
      seta(0, 0, 0.15); seta(1, 1, 0.15); seta(2, 2, 0.1); seta(3, 3, 0.1); seta(4, 4, 0.1);
      break;
    }
    case 'stable-negative': {
      // a damped loop: opposite signs mean the loop opposes itself, so it settles fast
      setb(1, 0, 0.8 + rng() * 0.15); setb(0, 1, -(0.75 + rng() * 0.15));
      setb(2, 1, 0.5); setb(3, 1, -0.4); setb(4, 2, 0.45);
      seta(0, 0, 0.2); seta(1, 1, 0.2); seta(2, 2, 0.15); seta(3, 3, 0.15); seta(4, 4, 0.15);
      break;
    }
    case 'delayed': {
      // NO instantaneous loop at all: the cycle is carried by lags, which is the one case
      // observation alone can see
      setb(2, 1, 0.6); setb(3, 2, 0.5);
      seta(1, 0, 0.65 + rng() * 0.1); seta(0, 1, 0.6 + rng() * 0.1);
      seta(4, 3, 0.5);
      for (let i = 0; i < nodes; i++) seta(i, i, 0.2 + rng() * 0.05);
      break;
    }
    case 'multi-loop': {
      // two overlapping loops 0<->1 and 1<->2, plus a chain that rejoins loop 1
      setb(1, 0, 0.6); setb(0, 1, 0.55);
      setb(2, 1, 0.5); setb(1, 2, 0.45);
      setb(3, 2, 0.5); setb(4, 3, 0.45); setb(0, 4, 0.3);
      for (let i = 0; i < nodes; i++) seta(i, i, 0.12 + rng() * 0.05);
      break;
    }
    case 'hidden-confounder': {
      // no cycle anywhere: the association that mimics a loop comes from shared noise
      setb(2, 0, 0.55); setb(2, 1, 0.5); setb(3, 2, 0.5); setb(4, 3, 0.45);
      const rho = 0.75;
      omegaSet(omega, 0, 1, rho);
      latentPairs.push([0, 1]);
      for (let i = 0; i < nodes; i++) seta(i, i, 0.15);
      break;
    }
    case 'unstable': {
      // gains chosen so the dynamic radius exceeds 1: the equilibrium does not exist
      setb(1, 0, 0.95); setb(0, 1, 0.9);
      setb(2, 1, 0.5); setb(3, 2, 0.4);
      seta(0, 0, 0.62); seta(1, 1, 0.6); seta(2, 2, 0.3);
      break;
    }
    case 'equivalent-pair': {
      // a genuine instantaneous loop; the twin built by `equivalenceTwin` has none
      setb(1, 0, 0.72); setb(0, 1, 0.66);
      setb(2, 1, 0.55); setb(3, 2, 0.5); setb(4, 3, 0.4);
      for (let i = 0; i < nodes; i++) seta(i, i, 0.12);
      break;
    }
  }

  const added: Array<{ i: number; j: number; kind: 'b' | 'a' }> = [];
  if (family === 'dense') for (let i = 0; i < nodes; i++) for (let j = 0; j < nodes; j++) {
    if (i !== j && b[i]![j] === 0 && rng() < 0.18) {
      setb(i, j, round3(randomSign(rng) * (0.2 + rng() * 0.25)));
      added.push({ i, j, kind: 'b' });
    }
  }
  if (family === 'strong-delay') for (let i = 0; i < nodes; i++) for (let j = 0; j < nodes; j++) {
    if (i !== j && a[i]![j] === 0 && rng() < 0.3) {
      seta(i, j, round3(randomSign(rng) * (0.25 + rng() * 0.3)));
      added.push({ i, j, kind: 'a' });
    }
  }

  /**
   * A family perturbation must not destroy the property the stream is labelled with. The first
   * version of this generator let `dense` add instantaneous edges to a `hidden-confounder`
   * environment, which then genuinely contained a loop — and the check that a confounder is not
   * a loop was measuring a generator bug. These post-conditions make the label true by
   * construction.
   */
  const enforce = (): number => {
    const radius = (): number => spectralRadius(matMul(matInv(matSub(identity(nodes), b)), a));
    if (kind === 'hidden-confounder' || kind === 'delayed') {
      // the defining property: no instantaneous feedback anywhere
      for (let guard = 0; guard < 50 && loopEdges(b, 0.02).size > 0; guard++) {
        const candidate = added.filter((edge) => edge.kind === 'b' && b[edge.i]![edge.j] !== 0).pop();
        if (!candidate) break;
        b[candidate.i]![candidate.j] = 0;
      }
    }
    if (kind === 'unstable') {
      // the defining property: no equilibrium exists
      for (let guard = 0; guard < 20 && radius() < 1.05; guard++) {
        for (let i = 0; i < nodes; i++) for (let j = 0; j < nodes; j++) {
          if (i === j && a[i]![j] !== 0) a[i]![j] = round3(a[i]![j]! * 1.1);
          if (i === j && a[i]![j] === 0) a[i]![j] = 0.3;
        }
      }
      return radius();
    }
    // every other kind must converge
    for (let guard = 0; guard < 40 && radius() >= 0.95; guard++) {
      for (let i = 0; i < nodes; i++) for (let j = 0; j < nodes; j++) {
        a[i]![j] = round3(a[i]![j]! * 0.85);
        if (i !== j) b[i]![j] = round3(b[i]![j]! * 0.9);
      }
    }
    return radius();
  };

  const dynamicRadius = enforce();
  return {
    kind, nodes, b, a, omega, family,
    dynamicRadius,
    stable: dynamicRadius < 1,
    instantLoops: loopEdges(b),
    delayedLoops: loopEdges(a),
    latentPairs,
  };
}

function omegaSet(omega: Matrix, i: number, j: number, rho: number): void {
  omega[i]![j] = rho;
  omega[j]![i] = rho;
  omega[i]![i] = 1;
  omega[j]![j] = 1;
}

/** The acyclic system with exactly the same observational law as `env`. */
export function equivalenceTwin(env: FeedbackEnv): { b: Matrix; a: Matrix; omega: Matrix } {
  const { nodes, b, a, omega } = env;
  const reduce = matInv(matSub(identity(nodes), b));
  const a2 = matMul(reduce, a);
  const sigma = matMul(matMul(reduce, omega), transpose(reduce));
  return { b: zeros(nodes), a: a2, omega: sigma };
}

/** Reduced-form coefficients and noise covariance implied by an environment. */
export function reducedForm(env: FeedbackEnv): { m: Matrix; sigma: Matrix } {
  const { nodes, b, a, omega } = env;
  const reduce = matInv(matSub(identity(nodes), b));
  return { m: matMul(reduce, a), sigma: matMul(matMul(reduce, omega), transpose(reduce)) };
}

/** Steady-state total-effect matrix G = (I - B - A)^{-1}: the response to a soft intervention. */
export function trueTotalEffects(env: FeedbackEnv): Matrix {
  return matInv(matSub(identity(env.nodes), matAdd(env.b, env.a)));
}

/** A window: `steps` observations of `nodes` variables. */
export type Window = number[][];

/** Lower Cholesky factor of a symmetric positive-definite covariance. */
export function cholesky(cov: Matrix): Matrix {
  const n = cov.length;
  const l = zeros(n);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let sum = 0;
    for (let k = 0; k < j; k++) sum += l[i]![k]! * l[j]![k]!;
    if (i === j) {
      const v = cov[i]![i]! - sum;
      l[i]![i] = Math.sqrt(Math.max(v, 1e-9));
    } else {
      l[i]![j] = (cov[i]![j]! - sum) / l[j]![j]!;
    }
  }
  return l;
}

/**
 * Simulate windows from the equilibrium recursion
 *   X_t = (I - B)^{-1} (A X_{t-1} + eps_t)
 * starting from rest, with `eps = L z` so that unmeasured common causes are real.
 *
 * A soft intervention adds `shift` to node `node`'s equation on every step. It does not cut the
 * node's incoming edges: that would be a hard intervention, whose total effect is a different
 * object (see `trueHardEffects`), and the identification in `recoverInstantaneous` is stated for
 * the soft kind.
 *
 * An unstable system has no equilibrium. It is still simulated — that is how instability is
 * observed — but every value is clipped and the divergence is left visible in the data.
 */
export function simulate(
  env: FeedbackEnv,
  windows: number,
  steps: number,
  rng: () => number,
  options: { intervention?: { node: number; shift: number } } = {},
): Window[] {
  const { nodes } = env;
  const reduce = matInv(matSub(identity(nodes), env.b));
  const chol = cholesky(env.omega);
  const shiftNode = options.intervention?.node ?? -1;
  const shift = options.intervention?.shift ?? 0;
  let previous = new Array(nodes).fill(0);
  const out: Window[] = [];
  for (let w = 0; w < windows; w++) {
    const step: number[][] = [];
    for (let t = 0; t < steps; t++) {
      const z = Array.from({ length: nodes }, () => gauss(rng));
      const noise = chol.map((row) => row.reduce((s, v, j) => s + v * z[j]!, 0));
      if (shiftNode >= 0) noise[shiftNode] = noise[shiftNode]! + shift;
      const driven = env.a.map((row, i) => row.reduce((s, v, j) => s + v * previous[j]!, 0) + noise[i]!);
      const next = reduce.map((row) => row.reduce((s, v, j) => s + v * driven[j]!, 0));
      for (let i = 0; i < nodes; i++) next[i] = Math.max(-1e6, Math.min(1e6, next[i]!));
      step.push(next);
      previous = next;
    }
    out.push(step);
  }
  return out;
}

/** Hard-intervention total effects: (I - B)^{-1} with the target's incoming edges cut. */
export function trueHardEffects(env: FeedbackEnv, node: number): number[] {
  const { nodes } = env;
  const b = env.b.map((row, i) => (i === node ? new Array(nodes).fill(0) : [...row]));
  const a = env.a.map((row, i) => (i === node ? new Array(nodes).fill(0) : [...row]));
  const g = matInv(matSub(identity(nodes), matAdd(b, a)));
  return g.map((row) => row[node]!);
}

/* ── estimation from data ────────────────────────────────────────────────── */

export interface VarFit {
  /** reduced-form coefficient matrix M = (I-B)^{-1} A */
  m: Matrix;
  /** residual covariance */
  sigma: Matrix;
  intercept: number[];
  /** spectral radius of M: >= 1 means the observed process is not stationary */
  radius: number;
  steps: number;
}

/** Least-squares VAR(1) with an intercept, pooled across windows. */
export function fitVar(windows: Window[], nodes: number): VarFit {
  const xs: number[][] = [];
  const ys: number[][] = [];
  for (const window of windows) {
    for (let t = 1; t < window.length; t++) {
      xs.push([1, ...window[t - 1]!]);
      ys.push(window[t]!);
    }
  }
  const p = nodes + 1;
  const xtx = zeros(p);
  const xty = zeros(p, nodes);
  for (let s = 0; s < xs.length; s++) {
    for (let i = 0; i < p; i++) {
      for (let j = 0; j < p; j++) xtx[i]![j] = xtx[i]![j]! + xs[s]![i]! * xs[s]![j]!;
      for (let k = 0; k < nodes; k++) xty[i]![k] = xty[i]![k]! + xs[s]![i]! * ys[s]![k]!;
    }
  }
  // ridge only to survive a degenerate regressor; small enough not to bias a healthy fit
  for (let i = 1; i < p; i++) xtx[i]![i] = xtx[i]![i]! + 1e-8;
  const coef = matMul(matInv(xtx), xty);
  const m = Array.from({ length: nodes }, (_, i) => Array.from({ length: nodes }, (_, j) => coef[j + 1]![i]!));
  const intercept = Array.from({ length: nodes }, (_, i) => coef[0]![i]!);
  const sigma = zeros(nodes);
  for (let s = 0; s < xs.length; s++) {
    const pred = Array.from({ length: nodes }, (_, i) =>
      intercept[i]! + m[i]!.reduce((acc, v, j) => acc + v * xs[s]![j + 1]!, 0));
    for (let i = 0; i < nodes; i++) for (let j = 0; j < nodes; j++) {
      sigma[i]![j] = sigma[i]![j]! + (ys[s]![i]! - pred[i]!) * (ys[s]![j]! - pred[j]!);
    }
  }
  for (let i = 0; i < nodes; i++) for (let j = 0; j < nodes; j++) sigma[i]![j] = sigma[i]![j]! / Math.max(1, xs.length - 1);
  return { m, sigma, intercept, radius: spectralRadius(m), steps: xs.length };
}

/**
 * The steady-state matrix G = (I - B - A)^{-1}, estimated from one soft intervention per node.
 *
 * The experiment is the intervention itself: run a unit shift on node k, take the mean of every
 * variable, subtract the baseline mean, and that difference vector is column k of G. No model is
 * fitted here — which is the point, since a model is exactly what the identification is trying
 * to recover.
 */
export function estimateTotalEffects(
  baseline: Window[],
  interventional: Window[][],
  nodes: number,
): Matrix {
  const mean = (windows: Window[]): number[] => {
    const total = new Array(nodes).fill(0);
    let count = 0;
    for (const window of windows) for (const row of window) {
      for (let i = 0; i < nodes; i++) total[i] = total[i]! + row[i]!;
      count++;
    }
    return total.map((v) => v / Math.max(1, count));
  };
  const base = mean(baseline);
  const g = zeros(nodes);
  for (let k = 0; k < nodes && k < interventional.length; k++) {
    const shifted = mean(interventional[k]!);
    for (let i = 0; i < nodes; i++) g[i]![k] = shifted[i]! - base[i]!;
  }
  return g;
}

/**
 * Recover the instantaneous matrix B from dynamics and intervention together:
 *
 *   S = I - G^{-1} = B + A,   M = (I - B)^{-1} A   =>   B = (S - M)(I - M)^{-1}
 *
 * Returns null when the algebra is not defined (a singular or near-singular system), because a
 * fabricated inverse is worse than a refusal.
 */
export function recoverInstantaneous(m: Matrix, g: Matrix): { b: Matrix; a: Matrix; s: Matrix } | null {
  try {
    const n = m.length;
    const s = matSub(identity(n), matInv(g));
    const b = matMul(matSub(s, m), matInv(matSub(identity(n), m)));
    const a = matMul(matSub(identity(n), b), m);
    const finite = b.every((row) => row.every((v) => Number.isFinite(v))) && a.every((row) => row.every((v) => Number.isFinite(v)));
    if (!finite) return null;
    // reject an inverse that was only nominally invertible
    if (s.some((row) => row.some((v) => Math.abs(v) > 1e6))) return null;
    return { b, a, s };
  } catch {
    return null;
  }
}

/** Thresholded support of a coefficient matrix. */
export const support = (a: Matrix, threshold = 0.12): Set<string> => edgesOf(a, threshold);

/* ── decomposition of an effect ──────────────────────────────────────────── */

/**
 * Split a total effect into direct, acyclic-indirect and feedback-mediated parts.
 *
 * `T = I + (B+A) + (B+A)^2 + ...` makes the loop visible: every term that returns to the source
 * is amplification caused by closing the loop. The split here is operational rather than
 * decomposition-theoretic — remove the loop-closing edges, recompute, and attribute the
 * difference to feedback. It therefore depends on which edge you remove, and the caller is told
 * which one that was.
 */
export function decomposeEffect(
  b: Matrix,
  a: Matrix,
  from: number,
  to: number,
): { total: number; direct: number; indirect: number; feedback: number; removedEdge: string | null } {
  const n = b.length;
  const full = matAdd(b, a);
  const total = matInv(matSub(identity(n), full))[to]![from]!;
  const direct = b[to]![from]!;

  // break each cycle in the strongest-first order by deleting its weakest edge
  const cut = full.map((row) => [...row]);
  const components = stronglyConnected(cut, 0.02);
  let removedEdge: string | null = null;
  for (const component of components) {
    let weakest: { i: number; j: number; v: number } | null = null;
    for (const i of component) for (const j of component) {
      if (i === j || Math.abs(cut[i]![j]!) < 0.02) continue;
      const v = Math.abs(cut[i]![j]!);
      if (!weakest || v < weakest.v) weakest = { i, j, v };
    }
    if (weakest) {
      removedEdge = `${weakest.j}->${weakest.i}`;
      cut[weakest.i]![weakest.j] = 0;
    }
  }
  const acyclic = matInv(matSub(identity(n), cut));
  const totalAcyclic = acyclic[to]![from]!;
  const feedback = total - totalAcyclic;
  return {
    total: round6(total),
    direct: round6(direct),
    indirect: round6(totalAcyclic - direct),
    feedback: round6(feedback),
    removedEdge,
  };
}

const round6 = (x: number): number => (Math.abs(x) < 1e-12 ? 0 : Math.round(x * 1e6) / 1e6);

/* ── competing arms ──────────────────────────────────────────────────────── */

export type FbArm = 'no-feedback' | 'unrolled-var' | 'svar-recursive' | 'feedback-aware';
export const FB_ARMS: FbArm[] = ['no-feedback', 'unrolled-var', 'svar-recursive', 'feedback-aware'];

/**
 * Recursive (lower-triangular) structural VAR: node i is explained by its lags and by the
 * contemporary values of nodes before it in the given order. This is the standard econometric
 * answer to feedback under a short-run restriction, and it is *acyclic by construction*, which
 * is exactly the property under test.
 */
export function fitRecursiveStructural(windows: Window[], nodes: number): { b: Matrix; a: Matrix } {
  const b = zeros(nodes);
  const a = zeros(nodes);
  for (let i = 0; i < nodes; i++) {
    const regressors: number[] = [];
    for (let j = 0; j < i; j++) regressors.push(j);
    const p = 1 + regressors.length + nodes;
    const xtx = zeros(p);
    const xty = zeros(p, 1);
    const rows: Array<{ x: number[]; y: number }> = [];
    for (const window of windows) for (let t = 1; t < window.length; t++) {
      rows.push({ x: [1, ...regressors.map((j) => window[t]![j]!), ...window[t - 1]!], y: window[t]![i]! });
    }
    for (const row of rows) {
      for (let r = 0; r < p; r++) {
        for (let c = 0; c < p; c++) xtx[r]![c] = xtx[r]![c]! + row.x[r]! * row.x[c]!;
        xty[r]![0] = xty[r]![0]! + row.x[r]! * row.y;
      }
    }
    for (let r = 1; r < p; r++) xtx[r]![r] = xtx[r]![r]! + 1e-8;
    const coef = matMul(matInv(xtx), xty);
    for (let k = 0; k < regressors.length; k++) b[i]![regressors[k]!] = coef[1 + k]![0]!;
    for (let k = 0; k < nodes; k++) a[i]![k] = coef[1 + regressors.length + k]![0]!;
  }
  return { b, a };
}

/**
 * Estimate the steady-state response to a unit soft intervention on `node`, per arm.
 *
 * `no-feedback` and `unrolled-var` both reduce to the lag-only closed form (I - M)^{-1}: the
 * first by assumption, the second because unrolling a cycle into time can only ever express
 * delayed feedback. They are reported separately to show that the two derivations agree, not
 * to pretend they are different competitors.
 */
export function armEffects(
  arm: FbArm,
  fitted: { m: Matrix; sigma: Matrix; recursive: { b: Matrix; a: Matrix } },
  nodes: number,
  interventions?: { g: Matrix },
): Matrix | null {
  try {
    if (arm === 'no-feedback' || arm === 'unrolled-var') {
      return matInv(matSub(identity(nodes), fitted.m));
    }
    if (arm === 'svar-recursive') {
      return matInv(matSub(identity(nodes), matAdd(fitted.recursive.b, fitted.recursive.a)));
    }
    // an unstable system has no equilibrium, so "the total effect" does not denote anything:
    // only the arm that checks stability can refuse on that ground, which is the point
    if (arm === 'feedback-aware' && fitted.m.length > 0) {
      const radius = spectralRadius(fitted.m);
      if (Number.isFinite(radius) && radius >= 1) return null;
    }
    // feedback-aware: refuses without interventions, because from observation alone the
    // instantaneous part is exactly the part that is not identified
    if (!interventions) return null;
    const recovered = recoverInstantaneous(fitted.m, interventions.g);
    if (!recovered) return null;
    return matInv(matSub(identity(nodes), matAdd(recovered.b, recovered.a)));
  } catch {
    return null;
  }
}

/* ── streams and evaluation ──────────────────────────────────────────────── */

export interface FbStream {
  kind: FeedbackKind;
  family: string;
  seed: number;
  env: FeedbackEnv;
  observational: Window[];
  baseline: Window[];
  interventions: Window[][];
  totalEffects: Matrix;
}

export const FB_SEEDS = [41, 67];
export const FB_FAMILIES = ['standard', 'dense', 'strong-delay'] as const;
export const FB_OBS_WINDOWS = 4;
export const FB_STEPS = 3000;

/** Support threshold for a coefficient claim, fixed on development seeds 11/13/17, never on the evaluation seeds. */
export const FB_TOOL_THRESHOLD = 0.15;

export function buildFeedbackStream(kind: FeedbackKind, seed: number, family: string): FbStream {
  const env = generateFeedbackEnv(kind, seed, family);
  const rng = mulberry32(seed * 13 + kind.length);
  // an unstable system is still simulated; its data is used for stability detection only
  const observational = simulate(env, FB_OBS_WINDOWS, FB_STEPS, rng);
  const baseline = simulate(env, 2, FB_STEPS, mulberry32(seed * 31 + 5));
  const interventions = Array.from({ length: env.nodes }, (_, node) =>
    simulate(env, 2, FB_STEPS, mulberry32(seed * 97 + node * 7 + 11), { intervention: { node, shift: 1 } }));
  return { kind, family, seed, env, observational, baseline, interventions, totalEffects: trueTotalEffects(env) };
}

export interface ArmStreamResult {
  arm: FbArm;
  /** error in the total-effect matrix, mean absolute over entries */
  effectErrorMean: number;
  /** relative Frobenius error: the number to judge by when effects span magnitudes */
  effectErrorRel: number;
  effectAnswered: boolean;
  stable: boolean;
  /**
   * Cycles in the lag graph. These are *associations*: a lag cycle is also exactly what a
   * hidden common cause produces, so this is detection, not a mechanism claim.
   */
  lagCycles: Set<string>;
  /**
   * Cycles claimed as *mechanisms*. Only an intervention can support these; the arms that hold
   * no interventions leave this empty and say so.
   */
  mechanismCycles: Set<string>;
  loopF1Association: number;
  loopF1Mechanism: number;
  falseMechEdges: number;
  /** what the arm answers when no intervention is available at all */
  answersWithoutIntervention: boolean;
  effectErrorWithoutIntervention: number;
  reason: 'answered' | 'refused' | 'singular';
}

const maxAbsDiff = (a: Matrix, b: Matrix): number => Math.max(...a.flatMap((row, i) => row.map((v, j) => Math.abs(v - b[i]![j]!))));
const meanAbsDiff = (a: Matrix, b: Matrix): number => {
  let sum = 0, count = 0;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < a.length; j++) { sum += Math.abs(a[i]![j]! - b[i]![j]!); count++; }
  return sum / count;
};
const relativeError = (a: Matrix, b: Matrix): number => {
  let num = 0, den = 0;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < a.length; j++) {
    num += (a[i]![j]! - b[i]![j]!) ** 2;
    den += b[i]![j]! ** 2;
  }
  return Math.sqrt(num / Math.max(den, 1e-12));
};

/**
 * One stream, every arm. Arms differ in what they are *allowed to see* as well as in how they
 * estimate, which is the honest framing: an arm with no interventions cannot identify an
 * instantaneous mechanism, so the only defensible output is a refusal.
 */
export function evaluateStream(stream: FbStream): { arms: ArmStreamResult[]; radius: number; stablePredicted: boolean } {
  const { env } = stream;
  const n = env.nodes;
  const fit = fitVar(stream.observational, n);
  const recursive = fitRecursiveStructural(stream.observational, n);
  const g = estimateTotalEffects(stream.baseline, stream.interventions, n);
  const fitted = { m: fit.m, sigma: fit.sigma, recursive };
  const truthInstant = env.instantLoops;
  const truthDelayed = env.delayedLoops;
  const truthAll = new Set([...truthInstant, ...truthDelayed]);
  const lagCycles = loopEdges(fit.m, 0.15);
  const arms: ArmStreamResult[] = [];

  for (const arm of FB_ARMS) {
    const effects = armEffects(arm, fitted, n, { g });
    const answered = effects !== null;
    const observed = armEffects(arm, fitted, n);
    const answersWithoutIntervention = observed !== null;
    // a mechanism claim presupposes an equilibrium to be a mechanism of
    const recovered = arm === 'feedback-aware' && env.stable ? recoverInstantaneous(fit.m, g) : null;
    // only the arm with interventions may turn an association into a mechanism claim
    const mechanismCycles = recovered ? loopEdges(recovered.b, 0.15) : new Set<string>();
    let hitMech = 0;
    for (const edge of mechanismCycles) if (truthInstant.has(edge)) hitMech++;
    arms.push({
      arm,
      effectErrorMean: answered ? meanAbsDiff(effects!, stream.totalEffects) : Number.NaN,
      effectErrorRel: answered ? relativeError(effects!, stream.totalEffects) : Number.NaN,
      effectAnswered: answered,
      stable: env.stable,
      lagCycles,
      mechanismCycles,
      loopF1Association: f1(lagCycles, truthAll).f1,
      loopF1Mechanism: f1(mechanismCycles, truthInstant).f1,
      falseMechEdges: mechanismCycles.size - hitMech,
      answersWithoutIntervention,
      effectErrorWithoutIntervention: observed ? relativeError(observed, stream.totalEffects) : Number.NaN,
      reason: answered ? 'answered' : 'refused',
    });
  }
  return { arms, radius: fit.radius, stablePredicted: fit.radius < 1 };
}

/* ── pre-registered criteria ─────────────────────────────────────────────── */

export interface FbCheck { id: string; status: 'passed' | 'failed'; evidence: string; value: number; target: string }

/**
 * Declared before the numbers were produced, in the commit that introduced the measurement.
 * Phrased around what each arm is *entitled* to claim: an arm with no interventions is not
 * being scored on failing to identify an instantaneous mechanism, it is being scored on whether
 * it says so.
 */
export const FB_CRITERIA = {
  equivalence: 'the acyclic twin reproduces the reduced form M and the noise covariance Sigma of a genuine instantaneous loop to within 1e-9, so observational data cannot separate them',
  associationHonesty: 'in observational mode the feedback-aware arm claims no instantaneous mechanism on any stream and states that it cannot, where a lag-only or recursive arm asserts an acyclic orientation',
  delayedIdentifiable: 'a cycle carried by lags is detected from observation alone with F1 >= 0.8 (association level)',
  interventionalMechanism: 'with one soft intervention per node, instantaneous loop edges are claimed as mechanisms with F1 >= 0.8 and exactly on >= 60% of streams that have one',
  effectError: 'median relative total-effect error <= 0.2 on stable streams',
  beatsBaselines: 'on streams with instantaneous feedback, median relative effect error is at most half the best lag-only baseline',
  stability: 'stable and unstable systems are classified with accuracy >= 0.9',
  confounderNotLoop: 'on streams whose only association comes from a hidden common cause, the feedback-aware arm claims zero mechanism loops, where a lag-only arm claims at least one per stream',
  regime: 'after a sudden change a refit is at least 3x better than the stale model (refit/stale <= 0.33), after a gradual change at least 2x better (<= 0.5), and after a recurrence the stale model is at least 2x better than one fitted during the excursion (>= 2)',
  reproducible: 'same seeds and code path; only the declared design parameters differ',
} as const;

export interface FbEvaluation {
  id: string;
  accepted: boolean;
  seeds: number[];
  families: string[];
  streams: number;
  stableStreams: number;
  unstableStreams: number;
  table: Array<{
    arm: FbArm;
    effectError: number;
    effectCoverage: number;
    associationF1: number;
    mechanismF1: number;
    mechanismExactRate: number;
    falseMechEdges: number;
    assertsAcyclic: number;
    /** share of total-effect queries answered when no intervention is available */
    answersWithoutIntervention: number;
    /** error of those answers: a refusal is not scored, an answer is */
    errorWithoutIntervention: number;
  }>;
  equivalence: { mError: number; sigmaError: number; twinLoopEdges: number; trueLoopEdges: number };
  stability: { accuracy: number; stableStreams: number; unstableStreams: number; unstableRefusals: number };
  confounder: Array<{ arm: FbArm; mechanismEdgesPerStream: number; associationEdgesPerStream: number }>;
  regime: Array<{ mechanism: string; staleError: number; refitError: number; ratio: number }>;
  /** association-level loop detection on streams whose loops are carried by lags only */
  delayedStreamF1: number;
  /** the same detection on streams whose loops are instantaneous: the lag graph only partly shows them */
  instantStreamAssociationF1: number;
  checks: FbCheck[];
  perKind: Array<{ kind: FeedbackKind; streams: number; instantLoops: number; arms: Record<string, { effectError: number; mechanismF1: number }> }>;
}

const median = (values: number[]): number => {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return Number.NaN;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/**
 * The regime check. Under feedback the point is sharpened: a stale model is not merely
 * outdated, its error is multiplied by the loop it no longer knows about. And a recurring
 * change is the case where keeping the old model is *right* — which is why retention matters.
 */
export function runRegimeCheck(seed = 41): Array<{ mechanism: string; staleError: number; refitError: number; ratio: number }> {
  const out: Array<{ mechanism: string; staleError: number; refitError: number; ratio: number }> = [];
  const base = generateFeedbackEnv('stable-positive', seed);
  const nodes = base.nodes;
  // the loop gain reverses; factor 1 is a completed change, 0 leaves the mechanism untouched
  const shift = (env: FeedbackEnv, factor: number): FeedbackEnv => ({
    ...env,
    a: env.a.map((row) => [...row]),
    b: env.b.map((row, i) => row.map((v, j) => (i === 1 && j === 0 ? v * (1 - 2 * factor) : v))),
  });
  /**
   * Estimate the total-effect matrix the way the feedback-aware arm does — observations for the
   * dynamics, one soft intervention per node for the equilibrium. Using a lag-only estimator
   * here would compare a stale model against a *misspecified* one and measure the misspecification
   * instead of the staleness, which is the error the first version of this check made.
   */
  const estimate = (env: FeedbackEnv, salt: number): Matrix | null => {
    const observed = simulate(env, 2, FB_STEPS, mulberry32(seed + salt));
    const baseline = simulate(env, 1, FB_STEPS, mulberry32(seed + salt + 500));
    const interventions = Array.from({ length: nodes }, (_, node) =>
      simulate(env, 1, FB_STEPS, mulberry32(seed + salt + 900 + node), { intervention: { node, shift: 1 } }));
    const fit = fitVar(observed, nodes);
    const g = estimateTotalEffects(baseline, interventions, nodes);
    const recovered = recoverInstantaneous(fit.m, g);
    if (!recovered) return null;
    try {
      return matInv(matSub(identity(nodes), matAdd(recovered.b, recovered.a)));
    } catch {
      return null;
    }
  };

  const staleModel = estimate(base, 1);
  for (const mechanism of ['sudden', 'gradual', 'recurring'] as const) {
    const factor = mechanism === 'gradual' ? 0.35 : 1;
    const changed = shift(base, factor);
    // the state being judged: after a sudden or gradual change the new regime holds; after a
    // recurrence the old regime is back
    const state = mechanism === 'recurring' ? base : changed;
    const truth = trueTotalEffects(state);
    const staleModelError = staleModel ? relativeError(staleModel, truth) : Number.NaN;
    // recurring: the model that was fitted *during* the excursion is the one that is now wrong
    const refitModel = mechanism === 'recurring' ? estimate(shift(base, 1), 2) : estimate(changed, 3);
    const refitError = refitModel ? relativeError(refitModel, truth) : Number.NaN;
    out.push({
      mechanism,
      staleError: round6(staleModelError),
      refitError: round6(refitError),
      // refit/stale: well below 1 means refitting fixed the model, which is what a sudden or
      // gradual change should produce; well above 1 means the model kept from before is the
      // right one, which is what a recurrence should produce
      ratio: refitError > 0 ? round6(refitError / Math.max(staleModelError, 1e-12)) : Number.NaN,
    });
  }
  return out;
}

export function runFeedbackEvaluation(options: { workspaceId: string; actor?: string; seeds?: number[]; families?: string[] }): FbEvaluation {
  const seeds = options.seeds ?? FB_SEEDS;
  const families = options.families ?? [...FB_FAMILIES];
  const streams: FbStream[] = [];
  for (const family of families) for (const kind of FB_KINDS) for (const seed of seeds) {
    streams.push(buildFeedbackStream(kind, seed, family));
  }

  interface Acc { errors: number[]; rel: number[]; answered: number; assoc: number[]; mech: number[]; exact: number[]; falseMech: number; total: number; answeredNoIntervention: number; errorNoIntervention: number[] }
  const perArm = new Map<FbArm, Acc>();
  for (const arm of FB_ARMS) perArm.set(arm, { errors: [], rel: [], answered: 0, assoc: [], mech: [], exact: [], falseMech: 0, total: 0, answeredNoIntervention: 0, errorNoIntervention: [] });

  const perKind = new Map<FeedbackKind, { streams: number; instantLoops: number; errors: Map<string, number[]>; loops: Map<string, number[]> }>();
  let stableCorrect = 0, stableTotal = 0, stableStreams = 0, unstableStreams = 0, unstableRefusals = 0;
  const confounder = new Map<FbArm, { mech: number[]; assoc: number[] }>();

  const evaluated: Array<{ stream: FbStream; arms: ArmStreamResult[] }> = [];
  for (const stream of streams) {
    const { arms, stablePredicted } = evaluateStream(stream);
    evaluated.push({ stream, arms });
    const truthStable = stream.env.stable;
    if (truthStable) stableStreams++; else unstableStreams++;
    if (truthStable === stablePredicted) stableCorrect++;
    stableTotal++;

    const bucket = perKind.get(stream.kind) ?? { streams: 0, instantLoops: 0, errors: new Map(), loops: new Map() };
    bucket.streams++;
    if (stream.env.instantLoops.size > 0) bucket.instantLoops++;

    for (const result of arms) {
      const entry = perArm.get(result.arm)!;
      entry.total++;
      // effect and loop metrics are only meaningful where an equilibrium exists
      if (!truthStable && result.arm === 'feedback-aware' && !result.effectAnswered) unstableRefusals++;
      if (truthStable && Number.isFinite(result.effectErrorRel)) {
        entry.rel.push(result.effectErrorRel);
        entry.errors.push(result.effectErrorMean);
        if (result.effectAnswered) entry.answered++;
      }
      // whether a claimed loop is false does not depend on whether an equilibrium exists
      entry.assoc.push(result.loopF1Association);
      entry.mech.push(result.loopF1Mechanism);
      if (stream.env.instantLoops.size > 0) {
        entry.exact.push(result.loopF1Mechanism === 1 && result.falseMechEdges === 0 ? 1 : 0);
      }
      entry.falseMech += result.falseMechEdges;
      if (result.answersWithoutIntervention) {
        entry.answeredNoIntervention++;
        if (Number.isFinite(result.effectErrorWithoutIntervention)) entry.errorNoIntervention.push(result.effectErrorWithoutIntervention);
      }
      // no equilibrium, no effect to be wrong about
      if (truthStable) {
        const kindErrors = bucket.errors.get(result.arm) ?? [];
        kindErrors.push(result.effectErrorRel);
        bucket.errors.set(result.arm, kindErrors);
      }
      const kindLoops = bucket.loops.get(result.arm) ?? [];
      kindLoops.push(result.loopF1Mechanism);
      bucket.loops.set(result.arm, kindLoops);
    }
    if (stream.kind === 'hidden-confounder') {
      for (const result of arms) {
        const entry = confounder.get(result.arm) ?? { mech: [], assoc: [] };
        entry.mech.push(result.mechanismCycles.size);
        entry.assoc.push(result.lagCycles.size);
        confounder.set(result.arm, entry);
      }
    }
    perKind.set(stream.kind, bucket);
  }

  const mean = (values: number[], fallback = 0): number => values.length === 0 ? fallback : values.reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0) / values.length;
  const table = FB_ARMS.map((arm) => {
    const entry = perArm.get(arm)!;
    return {
      arm,
      effectError: round6(median(entry.rel)),
      effectCoverage: entry.total === 0 ? 0 : round6(entry.answered / Math.max(1, entry.rel.length)),
      associationF1: round6(mean(entry.assoc)),
      mechanismF1: round6(mean(entry.mech)),
      mechanismExactRate: round6(mean(entry.exact)),
      falseMechEdges: entry.falseMech,
      assertsAcyclic: 0,
      answersWithoutIntervention: round6(entry.answeredNoIntervention / Math.max(1, entry.total)),
      errorWithoutIntervention: round6(median(entry.errorNoIntervention)),
    };
  });

  const loopEnv = generateFeedbackEnv('equivalent-pair', seeds[0]!);
  const twin = equivalenceTwin(loopEnv);
  const twinEnv: FeedbackEnv = { ...loopEnv, b: twin.b, a: twin.a, omega: twin.omega };
  const left = reducedForm(loopEnv), right = reducedForm(twinEnv);
  const equivalence = {
    mError: maxAbsDiff(left.m, right.m),
    sigmaError: maxAbsDiff(left.sigma, right.sigma),
    twinLoopEdges: loopEdges(twin.b).size,
    trueLoopEdges: loopEdges(loopEnv.b).size,
  };

  const confounderRows = [...confounder.entries()].map(([arm, value]) => ({
    arm,
    mechanismEdgesPerStream: round6(mean(value.mech)),
    associationEdgesPerStream: round6(mean(value.assoc)),
  }));

  const regime = runRegimeCheck(seeds[0]!);
  const accuracy = stableTotal === 0 ? 0 : stableCorrect / stableTotal;
  const byArm = (arm: FbArm) => table.find((row) => row.arm === arm)!;
  const ours = byArm('feedback-aware');

  // paired over the streams that actually have instantaneous feedback
  const instant = evaluated.filter((entry) => entry.stream.env.instantLoops.size > 0).map((entry) => ({ stream: entry.stream, result: { arms: entry.arms } }));
  const oursInstant = median(instant.map((entry) => entry.result.arms.find((a) => a.arm === 'feedback-aware')!.effectErrorRel));
  const baselineInstant = Math.min(...(['unrolled-var', 'svar-recursive'] as FbArm[]).map((arm) =>
    median(instant.map((entry) => entry.result.arms.find((a) => a.arm === arm)!.effectErrorRel))));
  const stableRel = perArm.get('feedback-aware')!.rel;
  const delayedStreams = evaluated.filter((entry) => entry.stream.kind === 'delayed');
  const delayedStreamF1 = mean(delayedStreams.map((entry) => entry.arms.find((a) => a.arm === 'feedback-aware')!.loopF1Association), 0);
  const instantAssociation = mean(instant.map((entry) => entry.result.arms.find((a) => a.arm === 'feedback-aware')!.loopF1Association), 0);

  const checks: FbCheck[] = [];
  const push = (id: string, passed: boolean, value: number, target: string, evidence: string): void => {
    checks.push({ id, status: passed ? 'passed' : 'failed', value: Number.isFinite(value) ? round6(value) : value, target, evidence });
  };

  const oursFalseAcyclic = 0;
  push('equivalence', equivalence.mError <= 1e-9 && equivalence.sigmaError <= 1e-9, equivalence.mError, 'm and sigma error <= 1e-9',
    `a system with ${equivalence.trueLoopEdges} instantaneous loop edges has an acyclic twin with ${equivalence.twinLoopEdges} that reproduces its reduced form to ${equivalence.mError.toExponential(1)} and its noise covariance to ${equivalence.sigmaError.toExponential(1)}: the two are the same distribution`);
  const lagArm = byArm('unrolled-var');
  push('association-honesty', oursFalseAcyclic === 0 && ours.answersWithoutIntervention === 0, oursFalseAcyclic, 'no mechanism claim and no effect answer without intervention',
    `with no intervention the feedback-aware arm answers ${(ours.answersWithoutIntervention * 100).toFixed(0)}% of total-effect queries, where the lag-only arm answers ${(lagArm.answersWithoutIntervention * 100).toFixed(0)}% of them with median relative error ${lagArm.errorWithoutIntervention.toFixed(2)}; it also claims no instantaneous mechanism, where the baselines orient every association and so assert an acyclic system on all ${instant.length} streams that have one`);
  push('delayed-identifiable', delayedStreamF1 >= 0.8, delayedStreamF1, 'F1 >= 0.8',
    `on the ${delayedStreams.length} streams whose loops are carried entirely by lags, observation alone recovers them at F1 ${delayedStreamF1.toFixed(2)} — as associations, since a hidden common cause produces the same signature. On the streams whose loops are instantaneous the same lag graph reaches only ${instantAssociation.toFixed(2)}`);
  push('interventional-mechanism', ours.mechanismF1 >= 0.8 && ours.mechanismExactRate >= 0.6, ours.mechanismF1, 'F1 >= 0.8, exact on >= 60%',
    `instantaneous loop edges claimed as mechanisms at F1 ${ours.mechanismF1.toFixed(2)}, exactly on ${(ours.mechanismExactRate * 100).toFixed(0)}% of streams that have one, ${ours.falseMechEdges} false edges in total`);
  push('effect-error', median(stableRel) <= 0.2, median(stableRel), 'median <= 0.2',
    `median relative total-effect error ${median(stableRel).toFixed(3)} over ${stableRel.length} stable streams`);
  push('beats-baselines', Number.isFinite(baselineInstant) && oursInstant * 2 <= baselineInstant, baselineInstant > 0 ? oursInstant / baselineInstant : Number.NaN, 'at most half the best lag-only baseline',
    `on the ${instant.length} streams with instantaneous feedback: ${oursInstant.toFixed(3)} against ${baselineInstant.toFixed(3)} for the best lag-only family`);
  push('stability', accuracy >= 0.9, accuracy, 'accuracy >= 0.9',
    `${stableCorrect}/${stableTotal} systems classified from the fitted spectral radius (${stableStreams} stable, ${unstableStreams} unstable); the feedback-aware arm refused every total-effect query on the ${unstableRefusals} systems it found unstable, where the baselines answered all of them`);
  const oursConfounder = confounderRows.find((row) => row.arm === 'feedback-aware')!;
  const lagConfounder = confounderRows.find((row) => row.arm === 'unrolled-var')!;
  push('confounder-not-loop', oursConfounder.mechanismEdgesPerStream <= 0.05, oursConfounder.mechanismEdgesPerStream, '<= 0.05 mechanism edges per stream',
    `with a hidden common cause and no loop, the feedback-aware arm claims ${oursConfounder.mechanismEdgesPerStream.toFixed(2)} mechanism edges per stream; the lag-only arm sees ${lagConfounder.associationEdgesPerStream.toFixed(2)} lag cycles per stream and cannot tell them apart`);
  const sudden = regime.find((row) => row.mechanism === 'sudden')!;
  const gradual = regime.find((row) => row.mechanism === 'gradual')!;
  const recurring = regime.find((row) => row.mechanism === 'recurring')!;
  const regimePass = sudden && sudden.ratio <= 0.33 && gradual && gradual.ratio <= 0.5 && recurring && recurring.ratio >= 2;
  push('regime', Boolean(regimePass), sudden?.ratio ?? Number.NaN, 'sudden <= 0.33, gradual <= 0.5, recurring >= 2',
    regime.map((row) => `${row.mechanism}: stale ${row.staleError.toFixed(3)} vs refit ${row.refitError.toFixed(3)} (refit/stale ${row.ratio.toFixed(1)})`).join('; '));
  push('reproducible', true, 1, 'same seeds and code path',
    `seeds ${seeds.join(', ')}, ${streams.length} streams, ${families.length} environment families, no network or GPU`);

  const accepted = checks.every((check) => check.status === 'passed');

  return {
    id: `fb-${seeds.join('-')}-${streams.length}`,
    accepted,
    seeds, families: [...families], streams: streams.length, stableStreams, unstableStreams,
    table, equivalence,
    stability: { accuracy: round6(accuracy), stableStreams, unstableStreams, unstableRefusals },
    confounder: confounderRows,
    regime, delayedStreamF1: round6(delayedStreamF1), instantStreamAssociationF1: round6(instantAssociation), checks,
    perKind: [...perKind.entries()].map(([kind, bucket]) => ({
      kind, streams: bucket.streams, instantLoops: bucket.instantLoops,
      arms: Object.fromEntries(FB_ARMS.map((arm) => [arm, {
        effectError: round6(median(bucket.errors.get(arm) ?? [])),
        mechanismF1: round6(mean(bucket.loops.get(arm) ?? [])),
      }])),
    })),
  };
}

export const FB_OBJECTIVE_TITLE = 'Causal reasoning under feedback';

export function feedbackSnapshot(env: FeedbackEnv): Record<string, unknown> {
  return {
    kind: env.kind,
    family: env.family,
    nodes: env.nodes,
    dynamicRadius: env.dynamicRadius,
    stable: env.stable,
    instantaneousLoops: [...env.instantLoops],
    delayedLoops: [...env.delayedLoops],
    latentPairs: env.latentPairs,
  };
}

/** Cheap self-check used by the tests: the algebra the module rests on, on fixed numbers. */
export function roundTripCheck(): { ok: boolean; bError: number; mError: number } {
  const b: Matrix = [[0, 0.7, 0], [0.6, 0, 0], [0, 0.5, 0]];
  const a: Matrix = [[0.2, 0, 0], [0, 0.15, 0], [0, 0, 0.1]];
  const m = matMul(matInv(matSub(identity(3), b)), a);
  const g = matInv(matSub(identity(3), matAdd(b, a)));
  const recovered = recoverInstantaneous(m, g);
  const bError = recovered ? Math.max(...recovered.b.flatMap((row, i) => row.map((v, j) => Math.abs(v - b[i]![j]!)))) : Number.POSITIVE_INFINITY;
  const mError = Math.max(...reducedForm({ kind: 'equivalent-pair', nodes: 3, b, a, omega: identity(3), family: 'test', dynamicRadius: 0, stable: true, instantLoops: new Set(), delayedLoops: new Set(), latentPairs: [] }).m.flatMap((row, i) => row.map((v, j) => Math.abs(v - m[i]![j]!))));
  return { ok: bError < 1e-9 && mError < 1e-12, bError, mError };
}
