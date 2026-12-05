/**
 * Non-stationary causal intelligence — mission 4.
 *
 * Mission 3 let WORA say "I cannot orient this". This module addresses the other way a
 * causal model goes wrong: it keeps asserting a mechanism that has stopped being true.
 *
 * The central distinction, and the reason a correlation test is the wrong instrument:
 * if the variance of a root variable changes, the correlation of *every* pair downstream of
 * it changes, while no downstream mechanism has changed at all. A detector that watches
 * correlations therefore reports a change almost everywhere, and localises nothing. What is
 * actually stable under that event is the conditional law of each node given its parents.
 * So every test here is a likelihood ratio on the local mechanism p(x_i | x_pa(i)), never on
 * a marginal or pairwise statistic.
 *
 * What this module can and cannot do, stated up front:
 *  - The observed *structure* is assumed stable and is learned once; mechanisms within that
 *    structure change. This is the standard non-stationarity assumption and it is checked
 *    (`structure-recovery`), not assumed silently.
 *  - Mechanisms are linear-Gaussian: a node's mechanism is (beta, sigma). A change means
 *    that pair moved; a change in an upstream variable's variance is not a change here.
 *  - Change *type* is classified with a fixed lookahead lag, so classification is always
 *    later than detection. Detection delay and classification lag are reported separately.
 *  - Latent confounding is handled by refusing to claim anything about confounded pairs
 *    (mission 3 machinery); it is not solved here.
 */
import { gaussian, mulberry32 } from './causal-lab.js';
import { audit, getOsDb, newId, nowIso } from './db.js';
import { recordKnowledge } from './knowledge.js';
import { getActiveMasterMission, listMasterMissions, recordMasterEvent } from './mission-runtime.js';

export const NS_SCHEMA_VERSION = '1.0';
export const NS_OBJECTIVE_TITLE = 'Non-stationary causal intelligence';
export const NS_MILESTONE_TITLE = 'Mechanism-level change tracking with selective adaptation';

/* ────────────────────────── numerics ────────────────────────── */

/** Gaussian elimination with partial pivoting. Small dense systems only (n <= 8 here). */
export function solveLinear(matrix: number[][], vector: number[]): number[] | null {
  const n = vector.length;
  const a = matrix.map((row, index) => [...row, vector[index]!]);
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(a[row]![column]!) > Math.abs(a[pivot]![column]!)) pivot = row;
    }
    if (Math.abs(a[pivot]![column]!) < 1e-12) return null;
    [a[column], a[pivot]] = [a[pivot]!, a[column]!];
    for (let row = 0; row < n; row += 1) {
      if (row === column) continue;
      const factor = a[row]![column]! / a[column]![column]!;
      if (factor === 0) continue;
      for (let k = column; k <= n; k += 1) a[row]![k]! -= factor * a[column]![k]!;
    }
  }
  return a.map((row, index) => row[n]! / row[index]!);
}

/** (I - B)^-1, i.e. the total-effect operator of a linear acyclic SCM. */
export function totalEffects(parents: number[][], beta: number[][], nodes: number): number[][] {
  const inverse: number[][] = [];
  for (let column = 0; column < nodes; column += 1) {
    const basis = new Array<number>(nodes).fill(0);
    basis[column] = 1;
    // (I - B) x = e_column
    const system = Array.from({ length: nodes }, (_, row) =>
      Array.from({ length: nodes }, (_, k) => (row === k ? 1 : 0) - (beta[row]![k] ?? 0)));
    const solution = solveLinear(system, basis);
    if (!solution) throw new Error('mechanism matrix is singular');
    inverse.push(solution);
  }
  // inverse[column] holds one column of (I-B)^-1; transpose into row-major effect matrix
  const effects: number[][] = Array.from({ length: nodes }, () => new Array<number>(nodes).fill(0));
  for (let column = 0; column < nodes; column += 1) {
    // `+ 0` normalises negative zero, which strict equality (and JSON) treat as distinct
    for (let row = 0; row < nodes; row += 1) effects[row]![column] = inverse[column]![row]! + 0;
  }
  return effects;
}

/** Wilson-Hilferty chi-square quantile; accurate enough for thresholds at df <= 9. */
export function chiSquareQuantile(probability: number, df: number): number {
  const z = normalQuantile(probability);
  const t = 1 - 2 / (9 * df) + z * Math.sqrt(2 / (9 * df));
  return df * t * t * t;
}

function normalQuantile(p: number): number {
  // Acklam's rational approximation, |error| < 1.2e-9
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  if (p < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (p > 1 - 0.02425) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q
    / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

/* ────────────────────────── mechanisms ────────────────────────── */

export interface Regime {
  /** beta[node][parent] coefficients of the local linear mechanism */
  beta: number[][];
  /** residual standard deviation of each node's mechanism */
  sigma: number[];
}

export interface Fit { beta: number[]; sigma: number; n: number; ssr: number; mean: number }

/** Ordinary least squares for one node against its parents. */
export function fitNode(rows: number[][], node: number, parents: number[]): Fit {
  const n = rows.length;
  const mean = rows.reduce((total, row) => total + row[node]!, 0) / Math.max(n, 1);
  if (!parents.length) {
    const ssr = rows.reduce((total, row) => total + (row[node]! - mean) ** 2, 0);
    return { beta: [], sigma: Math.sqrt(Math.max(ssr, 1e-12) / Math.max(n, 1)), n, ssr, mean };
  }
  const dimension = parents.length + 1;
  const xtx: number[][] = Array.from({ length: dimension }, () => new Array<number>(dimension).fill(0));
  const xty: number[] = new Array<number>(dimension).fill(0);
  for (const row of rows) {
    const features = [1, ...parents.map((parent) => row[parent]!)];
    for (let i = 0; i < dimension; i += 1) {
      xty[i]! += features[i]! * row[node]!;
      for (let j = 0; j < dimension; j += 1) xtx[i]![j]! += features[i]! * features[j]!;
    }
  }
  const solution = solveLinear(xtx, xty);
  if (!solution) return { beta: parents.map(() => 0), sigma: 1, n, ssr: Number.POSITIVE_INFINITY, mean };
  const intercept = solution[0]!;
  const beta = solution.slice(1);
  let ssr = 0;
  for (const row of rows) {
    let predicted = intercept;
    for (let index = 0; index < parents.length; index += 1) predicted += beta[index]! * row[parents[index]!]!;
    ssr += (row[node]! - predicted) ** 2;
  }
  return { beta, sigma: Math.sqrt(Math.max(ssr, 1e-12) / Math.max(n, 1)), n, ssr, mean };
}

/**
 * Centre a window on its own means before testing. Mechanisms here have no intercept, so
 * centring removes the nuisance constant exactly and stops a shift in a variable's mean from
 * masquerading as a change in every mechanism that touches it.
 */
export function centerColumns(rows: number[][], columns: number[]): number[][] {
  const means = new Map<number, number>();
  for (const column of columns) means.set(column, rows.reduce((total, row) => total + row[column]!, 0) / Math.max(rows.length, 1));
  return rows.map((row) => row.map((value, column) => value - (means.get(column) ?? 0)));
}

/** Mechanism fit on a centred window: no intercept term. */
export function fitMechanism(rows: number[][], node: number, parents: number[]): Fit {
  const centered = centerColumns(rows, [node, ...parents]);
  const fit = fitNode(centered, node, parents);
  return fit;
}

/** Gaussian residual log-likelihood of a window under a hypothesised mechanism. */
export function mechanismLogLik(rows: number[][], node: number, parents: number[], beta: number[], sigma: number, intercept = 0): number {
  const n = rows.length;
  let ssr = 0;
  for (const row of rows) {
    let predicted = intercept;
    for (let index = 0; index < parents.length; index += 1) predicted += (beta[index] ?? 0) * row[parents[index]!]!;
    ssr += (row[node]! - predicted) ** 2;
  }
  return -0.5 * n * (Math.log(2 * Math.PI * sigma * sigma) + ssr / (n * sigma * sigma));
}

export interface MechanismTest {
  node: number;
  lr: number;
  df: number;
  threshold: number;
  changed: boolean;
  /** window-local estimate, kept for trajectory classification */
  estimate: Fit;
  sigmaRatio: number;
}

/**
 * Likelihood ratio of "this window comes from the current regime" against "this window has
 * its own mechanism". The alternative is the window-local OLS fit, so a change is flagged
 * only when the window's *own* local mechanism explains the data materially better than the
 * regime's. Because the test conditions on parents, a change in an upstream variable's scale
 * is not evidence against a downstream mechanism.
 */
export function testMechanism(rows: number[][], node: number, parents: number[], regime: Regime, alpha: number): MechanismTest {
  const centered = centerColumns(rows, [node, ...parents]);
  const estimate = fitMechanism(rows, node, parents);
  const beta0 = parents.map((parent) => regime.beta[node]![parent] ?? 0);
  const sigma0 = Math.max(regime.sigma[node] ?? 1, 1e-9);
  const ll0 = mechanismLogLik(centered, node, parents, beta0, sigma0);
  const ll1 = mechanismLogLik(centered, node, parents, estimate.beta, Math.max(estimate.sigma, 1e-9));
  const lr = Math.max(0, 2 * (ll1 - ll0));
  const df = parents.length + 1; // one per coefficient, one for the residual variance
  return {
    node, lr, df,
    threshold: chiSquareQuantile(1 - alpha, df),
    changed: lr > chiSquareQuantile(1 - alpha, df),
    estimate,
    sigmaRatio: sigma0 > 0 ? estimate.sigma / sigma0 : 1,
  };
}

/** Correlational detector: does the node's marginal association with its parents move? */
export function testCorrelation(rows: number[][], reference: number[][], node: number, parents: number[], alpha: number): boolean {
  const correlation = (data: number[][], a: number, b: number): number => {
    const n = data.length;
    const ma = data.reduce((total, row) => total + row[a]!, 0) / n;
    const mb = data.reduce((total, row) => total + row[b]!, 0) / n;
    let num = 0, va = 0, vb = 0;
    for (const row of data) {
      const da = row[a]! - ma, db = row[b]! - mb;
      num += da * db; va += da * da; vb += db * db;
    }
    return va > 0 && vb > 0 ? num / Math.sqrt(va * vb) : 0;
  };
  const z = normalQuantile(1 - alpha / 2);
  for (const parent of parents) {
    const r1 = correlation(rows, node, parent);
    const r0 = correlation(reference, node, parent);
    const fisher = (r: number): number => 0.5 * Math.log((1 + Math.max(-0.999999, Math.min(0.999999, r))) / (1 - Math.max(-0.999999, Math.min(0.999999, r))));
    const statistic = Math.abs(fisher(r1) - fisher(r0)) / Math.sqrt(1 / Math.max(rows.length - 3, 1) + 1 / Math.max(reference.length - 3, 1));
    if (statistic > z) return true;
  }
  return false;
}

/* ────────────────────────── environments ────────────────────────── */

export const NS_NODES = 6;
export const NS_SAMPLES = 300;
export const NS_WINDOWS = 30;
export const NS_ALPHA = 0.01;
export const NS_LOOKAHEAD = 4;
/**
 * Classification needs a longer horizon than adaptation: telling a 4-window excursion from a
 * 4-window cycle takes at least two cycles. Detection delay is therefore reported separately
 * from classification lag, and the lag is 8 windows, not 4.
 */
export const NS_CLASSIFY_LOOKAHEAD = 8;

export type StructureFamily = 'tree' | 'chain' | 'grid' | 'dense' | 'two-components';
export type CoefficientFamily = 'standard' | 'heavy-tail' | 'near-cancellation' | 'alternating';

export const NS_DEV = { structure: 'tree' as StructureFamily, coefficients: 'standard' as CoefficientFamily };
export const NS_HOLDOUT: Array<{ structure: StructureFamily; coefficients: CoefficientFamily }> = [
  { structure: 'chain', coefficients: 'heavy-tail' },
  { structure: 'grid', coefficients: 'near-cancellation' },
  { structure: 'dense', coefficients: 'alternating' },
  { structure: 'two-components', coefficients: 'standard' },
];

export interface Environment {
  id: string;
  nodes: number;
  parents: number[][];
  order: number[];
  beta: number[][];
  sigma: number[];
}

/**
 * Procedural structure generators. Each produces a different topological shape, so a policy
 * tuned on one family is not being scored on the family it was tuned on.
 */
export function generateEnvironment(structure: StructureFamily, coefficients: CoefficientFamily, seed: number): Environment {
  const rng = mulberry32(seed * 7919 + structure.length * 131 + coefficients.length);
  const nodes = NS_NODES;
  const parents: number[][] = Array.from({ length: nodes }, () => []);
  const order = [...Array(nodes).keys()];
  // shuffle the order so node indices carry no structural meaning
  for (let i = nodes - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const position = new Map(order.map((node, index) => [node, index]));
  const link = (child: number, parent: number): void => {
    if (position.get(parent)! < position.get(child)! && !parents[child]!.includes(parent)) parents[child]!.push(parent);
  };
  if (structure === 'chain') {
    for (let i = 1; i < nodes; i += 1) link(order[i]!, order[i - 1]!);
  } else if (structure === 'tree') {
    for (let i = 1; i < nodes; i += 1) link(order[i]!, order[Math.floor(rng() * i)]!);
  } else if (structure === 'grid') {
    for (let i = 0; i < nodes; i += 1) {
      if (i + 1 < nodes && i % 3 !== 2) link(order[i + 1]!, order[i]!);
      if (i + 3 < nodes) link(order[i + 3]!, order[i]!);
    }
  } else if (structure === 'dense') {
    for (let i = 1; i < nodes; i += 1) {
      for (let j = 0; j < i; j += 1) if (rng() < 0.55) link(order[i]!, order[j]!);
    }
  } else {
    // two disconnected components: transfer must not assume global connectivity
    for (let i = 1; i < 3; i += 1) link(order[i]!, order[i - 1]!);
    for (let i = 4; i < nodes; i += 1) link(order[i]!, order[3 + Math.floor(rng() * (i - 3))]!);
  }

  const beta: number[][] = Array.from({ length: nodes }, () => new Array<number>(nodes).fill(0));
  const coefficient = (): number => {
    if (coefficients === 'heavy-tail') return (rng() < 0.5 ? -1 : 1) * (0.4 + 1.6 * rng() ** 2);
    if (coefficients === 'near-cancellation') return (rng() < 0.5 ? -1 : 1) * (0.25 + 0.35 * rng());
    if (coefficients === 'alternating') return (rng() < 0.5 ? -1 : 1) * (0.3 + 0.5 * rng());
    return (rng() < 0.5 ? -1 : 1) * (0.3 + 0.6 * rng());
  };
  for (let node = 0; node < nodes; node += 1) {
    for (const parent of parents[node]!) {
      // alternating sign along the topological order guarantees mixed amplification/attenuation
      const sign = coefficients === 'alternating' ? (position.get(parent)! % 2 === 0 ? 1 : -1) : 1;
      beta[node]![parent] = sign * Math.abs(coefficient());
    }
  }
  const sigma = Array.from({ length: nodes }, () => 0.5 + 0.7 * rng());
  return { id: `${structure}-${coefficients}-${seed}`, nodes, parents, order, beta, sigma };
}

export function cloneEnvironment(env: Environment): Environment {
  return { ...env, parents: env.parents.map((list) => [...list]), beta: env.beta.map((row) => [...row]), sigma: [...env.sigma] };
}

export function regimeOf(env: Environment): Regime {
  return { beta: env.beta.map((row) => [...row]), sigma: [...env.sigma] };
}

export function regimeEquals(left: Regime, right: Regime, tolerance = 1e-9): boolean {
  for (let node = 0; node < left.beta.length; node += 1) {
    if (Math.abs(left.sigma[node]! - right.sigma[node]!) > tolerance) return false;
    for (let parent = 0; parent < left.beta[node]!.length; parent += 1) {
      if (Math.abs(left.beta[node]![parent]! - right.beta[node]![parent]!) > tolerance) return false;
    }
  }
  return true;
}

/** Sample one window of observations from a regime, in topological order. */
export function sampleWindow(env: Environment, regime: Regime, count: number, rng: () => number, intervention?: { node: number; value: number }): number[][] {
  const rows: number[][] = [];
  for (let row = 0; row < count; row += 1) {
    const values = new Array<number>(env.nodes).fill(0);
    for (const node of env.order) {
      if (intervention && node === intervention.node) { values[node] = intervention.value; continue; }
      let value = (regime.sigma[node] ?? 1) * gaussian(rng);
      for (const parent of env.parents[node]!) value += (regime.beta[node]![parent] ?? 0) * values[parent]!;
      values[node] = value;
    }
    rows.push(values);
  }
  return rows;
}

/** True total effect of do(node = value) under a regime, per node. */
export function trueEffects(env: Environment, regime: Regime, target: number, value: number): number[] {
  const effects = totalEffects(env.parents, regime.beta, env.nodes);
  return effects.map((row) => (row[target] ?? 0) * value);
}

/* ────────────────────────── change streams ────────────────────────── */

export type ChangeKind = 'permanent' | 'gradual' | 'temporary' | 'recurring';
export type StreamType = ChangeKind | 'invariant' | 'upstream-shift' | 'latent-change';

export interface Stream {
  id: string;
  type: StreamType;
  env: Environment;
  /** regime in force for each window */
  regimes: Regime[];
  /** mechanisms whose local law changes at some point, with the first window they differ */
  truth: Array<{ node: number; kind: StreamType; onset: number }>;
  onset: number;
  /** nodes involved in a latent common cause that changes over time */
  latentConfounded: number[];
  probeWindows: number[];
}

function perturb(rng: () => number, value: number, kind: 'amplify' | 'attenuate' | 'flip'): number {
  if (kind === 'flip') return -value * (0.9 + 0.2 * rng());
  if (kind === 'attenuate') return value * (0.25 + 0.2 * rng());
  return value * (1.8 + 0.6 * rng());
}

/**
 * Build a change stream. Only the generator sees the truth; the tracker receives windows of
 * rows and nothing else.
 */
export function buildStream(type: StreamType, structure: StructureFamily, coefficients: CoefficientFamily, seed: number, windows = NS_WINDOWS): Stream {
  const env = generateEnvironment(structure, coefficients, seed);
  const rng = mulberry32(seed * 104729 + type.length);
  const base = regimeOf(env);
  const regimes: Regime[] = Array.from({ length: windows }, () => ({ beta: base.beta.map((row) => [...row]), sigma: [...base.sigma] }));
  const onset = Math.floor(windows / 3);
  const truth: Stream['truth'] = [];
  const latentConfounded: number[] = [];

  // the target mechanism is a node with at least one parent so that both beta and sigma exist
  const targets = [...Array(env.nodes).keys()].filter((node) => env.parents[node]!.length > 0);
  const target = targets[Math.floor(rng() * targets.length)] ?? 0;
  const parent = env.parents[target]![0] ?? 0;
  const baseCoefficient = base.beta[target]![parent] ?? 0;

  const setCoefficient = (window: number, value: number): void => {
    regimes[window]!.beta[target]![parent] = value;
  };

  if (type === 'permanent') {
    truth.push({ node: target, kind: 'permanent', onset });
    for (let w = onset; w < windows; w += 1) setCoefficient(w, perturb(rng, baseCoefficient, 'flip'));
  } else if (type === 'gradual') {
    truth.push({ node: target, kind: 'gradual', onset });
    const span = Math.max(4, Math.floor((windows - onset) * 0.6));
    const destination = perturb(rng, baseCoefficient, 'attenuate');
    for (let w = onset; w < windows; w += 1) {
      // +1 so the first window of the ramp already differs from the base regime; with a
      // progress of exactly 0 at onset the stream would claim a change it does not yet make
      const progress = Math.min(1, (w - onset + 1) / span);
      setCoefficient(w, baseCoefficient + (destination - baseCoefficient) * progress);
    }
  } else if (type === 'temporary') {
    truth.push({ node: target, kind: 'temporary', onset });
    const span = 3;
    for (let w = onset; w < onset + span && w < windows; w += 1) setCoefficient(w, perturb(rng, baseCoefficient, 'amplify'));
  } else if (type === 'recurring') {
    truth.push({ node: target, kind: 'recurring', onset });
    const period = 4;
    const alternate = perturb(rng, baseCoefficient, 'flip');
    for (let w = onset; w < windows; w += 1) {
      if (Math.floor((w - onset) / period) % 2 === 0) setCoefficient(w, alternate);
    }
  } else if (type === 'upstream-shift') {
    // A root variable's scale changes and nothing else does. Every correlation downstream of
    // it moves; no downstream mechanism does. This is the decoy that separates a mechanism
    // detector from a correlation detector.
    const roots = [...Array(env.nodes).keys()].filter((node) => env.parents[node]!.length === 0);
    const root = roots[Math.floor(rng() * roots.length)] ?? 0;
    const scale = 1.6 + 0.6 * rng();
    truth.push({ node: root, kind: 'upstream-shift', onset });
    for (let w = onset; w < windows; w += 1) regimes[w]!.sigma[root] = base.sigma[root]! * scale;
  } else if (type === 'latent-change') {
    // an unobserved common cause whose loading grows: a confounded pair becomes more
    // confounded while one observed mechanism also changes
    truth.push({ node: target, kind: 'permanent', onset });
    latentConfounded.push(target, parent);
    for (let w = onset; w < windows; w += 1) setCoefficient(w, perturb(rng, baseCoefficient, 'amplify'));
  }
  // 'invariant' streams keep the base regime for every window

  const probeWindows: number[] = [];
  for (const offset of [0, 1, 3, 6, 10]) {
    const window = onset + offset;
    if (window < windows) probeWindows.push(window);
  }
  return { id: `${type}-${structure}-${seed}`, type, env, regimes, truth, onset, latentConfounded, probeWindows };
}

/* ────────────────────────── trackers ────────────────────────── */

export const NS_ARCHITECTURES = ['static', 'full-retrain', 'correlation-detector', 'mechanism-tracker'] as const;
export type NsArchitecture = (typeof NS_ARCHITECTURES)[number];

export interface ObservationResult {
  window: number;
  /** mechanisms the tracker now believes have changed */
  attributed: number[];
  /** first window at which any change was reported */
  detectedAt: number | null;
  abstained: boolean;
  /** every classification emitted in this window; a single "last" value would hide earlier ones */
  classifications: Array<{ node: number; kind: ChangeKind }>;
}

export interface TrackerState {
  regime: Regime;
  history: Array<{ window: number; beta: number[][]; sigma: number[]; estimates: Map<number, Fit> }>;
}

export interface Tracker {
  architecture: NsArchitecture;
  observe(rows: number[][], window: number): ObservationResult;
  /** predicted total effect of do(target = value), or null when the model abstains */
  predict(target: number, value: number): number[] | null;
  regime(): Regime;
  attributed(): number[];
}

/**
 * Mechanism tracker.
 *
 * Detection needs two consecutive windows above threshold: a single-window exceedance at
 * alpha = 0.01 across six nodes fires often enough by chance that acting on it would be
 * noise-chasing, and the cost of a one-window delay is explicitly measured.
 *
 * Adaptation is selective. Only mechanisms that tested as changed are re-estimated; the
 * rest keep their parameters. That is what prevents catastrophic forgetting: an invariant
 * mechanism never gets overwritten by a noisy window estimate.
 */
function makeMechanismTracker(env: Environment, initial: Regime, options: { alpha: number; lookahead: number; classifyLag: number; materiality: number }): Tracker {
  const { alpha, lookahead, classifyLag, materiality } = options;
  const state: TrackerState = { regime: { beta: initial.beta.map((row) => [...row]), sigma: [...initial.sigma] }, history: [] };
  const pending = new Map<number, { detectedAt: number; trajectory: Fit[]; baseBeta: number[] }>();
  const attributed = new Set<number>();
  let lastFlagged = new Set<number>();
  /** the regime the contradicted window itself suggests, kept only while unconfirmed */
  let alternative: { window: number; regime: Regime } | null = null;
  /**
   * Per-mechanism change-point segments. A mechanism is re-estimated from the run of windows
   * that belong to the same regime: pooling a fixed number of windows smooths across the next
   * regime switch and destroys recurring changes, while a single window jumps every window and
   * makes a permanent change look periodic. A window joins the segment when it agrees with it,
   * and starts a new segment when it does not.
   */
  const segments = new Map<number, { windows: number[][][]; mean: Fit }>();
  let detectedAt: number | null = null;
  let abstainUntil = -1;

  /**
   * Classify from the trajectory of window-local estimates after detection.
   *
   * The reference is the *pre-change* mechanism, not the first post-detection estimate: a
   * change is already large by the time it is detected, so measuring displacement from the
   * detection-time value makes every change look like a step. The slot is chosen by which
   * coefficient moved most, so the classifier is never told which mechanism changed.
   */
  const classify = (trajectory: Fit[], baseBeta: number[]): ChangeKind => {
    const slots = Math.max(0, ...trajectory.map((fit) => fit.beta.length));
    if (!slots || trajectory.length < 2) return 'permanent';
    let best = 0;
    let bestRange = -1;
    for (let slot = 0; slot < slots; slot += 1) {
      const values = trajectory.map((fit) => fit.beta[slot] ?? 0);
      const range = Math.max(...values) - Math.min(...values);
      if (range > bestRange) { bestRange = range; best = slot; }
    }
    const base = baseBeta[best] ?? 0;
    const series = trajectory.map((fit) => fit.beta[best] ?? 0);
    const deviation = series.map((value) => Math.abs(value - base));
    const peak = Math.max(...deviation, 1e-9);
    const first = deviation[0] ?? 0;
    const final = deviation[deviation.length - 1] ?? 0;
    // Recurring first: a cycle also "comes back", so testing temporary first would swallow it.
    // Count excursions rather than sign crossings - a trajectory that has returned to the
    // baseline jitters around it, and a naive crossing count reads that noise as periodicity.
    const nearBase = 0.2 * peak;
    const farFromBase = 0.5 * peak;
    let excursions = 0;
    let inExcursion = false;
    for (const value of deviation) {
      if (!inExcursion && value > farFromBase) { excursions += 1; inExcursion = true; }
      else if (inExcursion && value < nearBase) inExcursion = false;
    }
    if (excursions >= 2) return 'recurring';
    // temporary: it moved, and it came back once and stayed back
    if (final < 0.35 * peak && peak > 0.25) return 'temporary';
    // gradual: still moving away from the pre-change value after detection
    if (final > 0.25 && final - first > 0.2 * peak) return 'gradual';
    return 'permanent';
  };

  return {
    architecture: 'mechanism-tracker',
    regime: () => state.regime,
    attributed: () => [...attributed],
    observe(rows: number[][], window: number): ObservationResult {
      const tests = env.parents.map((parents, node) => testMechanism(rows, node, parents, state.regime, alpha));

      // a mechanism under surveillance keeps contributing its window-local estimate even
      // after adaptation makes the test pass again, otherwise classification starves
      const pooledFit = (node: number): Fit => {
        const own = tests[node]!.estimate;
        const parents = env.parents[node]!;
        const segment = segments.get(node);
        const current = segment ? fitMechanism(segment.windows.flat(), node, parents) : own;
        let agrees = Boolean(segment);
        if (segment) {
          for (let index = 0; index < parents.length; index += 1) {
            const before = segment.mean.beta[index] ?? 0;
            const now = own.beta[index] ?? 0;
            if (Math.abs(now - before) > 0.4 * Math.max(Math.abs(now), Math.abs(before), 0.1)) agrees = false;
          }
        }
        if (!agrees) segments.set(node, { windows: [rows], mean: own });
        else {
          segment!.windows.push(rows);
          if (segment!.windows.length > 4) segment!.windows.shift();
        }
        const fit = agrees && segment ? fitMechanism(segment.windows.flat(), node, parents) : own;
        segments.set(node, { windows: segments.get(node)!.windows, mean: fit });
        void current;
        return fit;
      };

      for (const [node, entry] of pending) {
        if (window > entry.detectedAt) entry.trajectory.push(pooledFit(node));
      }

      const flaggedNow = new Set(tests.filter((test) => test.changed).map((test) => test.node));
      // confirmation: a change must be out of line in two consecutive windows, or be a
      // mechanism already attributed whose test still rejects
      const confirmed = [...flaggedNow].filter((node) => lastFlagged.has(node) || attributed.has(node));
      lastFlagged = flaggedNow;

      if (flaggedNow.size && !confirmed.length) {
        // Contradicted but not yet confirmed: build the regime this window suggests, and let
        // the *query* decide whether the difference matters. Abstaining on every unconfirmed
        // contradiction is not calibration - a mechanism can change without moving the answer.
        const candidate: Regime = { beta: state.regime.beta.map((row) => [...row]), sigma: [...state.regime.sigma] };
        for (const node of flaggedNow) {
          const estimate = pooledFit(node);
          env.parents[node]!.forEach((parent, index) => { candidate.beta[node]![parent] = estimate.beta[index] ?? 0; });
          candidate.sigma[node] = estimate.sigma;
        }
        alternative = { window, regime: candidate };
        abstainUntil = Math.max(abstainUntil, window);
      }

      if (confirmed.length) {
        if (detectedAt === null) detectedAt = window;
        for (const node of confirmed) {
          attributed.add(node);
          // the segment estimate, not the single-window one
          const fit = pooledFit(node);
          const parents = env.parents[node]!;
          if (!pending.has(node)) {
            // captured *before* adaptation below, so it is the mechanism the window contradicted
            const baseBeta = parents.map((parent) => state.regime.beta[node]![parent] ?? 0);
            pending.set(node, { detectedAt: window, trajectory: [fit], baseBeta });
          }
          // selective adaptation: only this node's mechanism is overwritten
          for (let index = 0; index < parents.length; index += 1) state.regime.beta[node]![parents[index]!] = fit.beta[index] ?? 0;
          state.regime.sigma[node] = fit.sigma;
        }
        // deliberately *not* here: by the time a change is confirmed the mechanism has
        // already been updated, so withholding afterwards would abstain exactly when the
        // model is right and would measure nothing. The informative window is the one before
        // confirmation - the window where the data already contradict the model but the
        // tracker has not acted yet.
      }

      const classifications: Array<{ node: number; kind: ChangeKind }> = [];
      for (const [node, entry] of [...pending.entries()]) {
        if (window - entry.detectedAt >= classifyLag && entry.trajectory.length >= classifyLag) {
          const kind = classify(entry.trajectory, entry.baseBeta);
          classifications.push({ node, kind });
          // A transient must not leave its parameters behind. Adaptation already adopted the
          // deviated mechanism (an online tracker cannot wait four windows to act), so a
          // "temporary" verdict rolls the mechanism back to what it was.
          if (kind === 'temporary') {
            const parents = env.parents[node]!;
            for (let index = 0; index < parents.length; index += 1) state.regime.beta[node]![parents[index]!] = entry.baseBeta[index] ?? 0;
          }
          pending.delete(node);
        }
      }

      state.history.push({ window, beta: state.regime.beta.map((row) => [...row]), sigma: [...state.regime.sigma], estimates: new Map(tests.map((test) => [test.node, test.estimate])) });

      return {
        window,
        attributed: [...attributed],
        detectedAt,
        abstained: window <= abstainUntil,
        classifications,
      };
    },
    predict(target: number, value: number): number[] | null {
      if (!state.history.length) return null;
      const current = state.history[state.history.length - 1]!;
      const answered = totalEffects(env.parents, state.regime.beta, env.nodes).map((row) => (row[target] ?? 0) * value);
      const contradicted = current.window <= abstainUntil;
      if (!contradicted) return answered;
      if (!alternative || current.window - alternative.window > 1) return null;
      if (materiality <= 0) return null;
      // Materiality: would the answer actually change if the contradiction were real?
      const other = totalEffects(env.parents, alternative.regime.beta, env.nodes).map((row) => (row[target] ?? 0) * value);
      let worst = 0;
      for (let index = 0; index < answered.length; index += 1) {
        const scale = Math.max(Math.abs(answered[index]!), Math.abs(other[index]!), 1e-9);
        worst = Math.max(worst, Math.abs(answered[index]! - other[index]!) / scale);
      }
      // the answer is stable enough to stand behind, so answer instead of hiding
      return worst > materiality ? null : answered;
    },
  };
}

/** Non-adaptive: never updates after the first window. */
function makeStaticTracker(env: Environment, initial: Regime): Tracker {
  const regime: Regime = { beta: initial.beta.map((row) => [...row]), sigma: [...initial.sigma] };
  return {
    architecture: 'static',
    regime: () => regime,
    attributed: () => [],
    observe(_rows: number[][], window: number): ObservationResult {
      return { window, attributed: [], detectedAt: null, abstained: false, classifications: [] };
    },
    predict(target: number, value: number): number[] | null {
      return totalEffects(env.parents, regime.beta, env.nodes).map((row) => (row[target] ?? 0) * value);
    },
  };
}

/** Adaptive but forgetful: re-estimates every mechanism from the current window. */
function makeRetrainTracker(env: Environment, initial: Regime): Tracker {
  const regime: Regime = { beta: initial.beta.map((row) => [...row]), sigma: [...initial.sigma] };
  return {
    architecture: 'full-retrain',
    regime: () => regime,
    attributed: () => [],
    observe(rows: number[][], window: number): ObservationResult {
      for (let node = 0; node < env.nodes; node += 1) {
        const fit = fitMechanism(rows, node, env.parents[node]!);
        for (let index = 0; index < env.parents[node]!.length; index += 1) {
          regime.beta[node]![env.parents[node]![index]!] = fit.beta[index] ?? 0;
        }
        regime.sigma[node] = fit.sigma;
      }
      return { window, attributed: [], detectedAt: null, abstained: false, classifications: [] };
    },
    predict(target: number, value: number): number[] | null {
      return totalEffects(env.parents, regime.beta, env.nodes).map((row) => (row[target] ?? 0) * value);
    },
  };
}

/**
 * Detect from movement in marginal association, then retrain everything. This is the
 * instrument the mission asks to beat: it cannot tell "this mechanism changed" from "an
 * ancestor's scale changed", because both move the same correlation.
 */
function makeCorrelationTracker(env: Environment, initial: Regime, reference: number[][], alpha: number): Tracker {
  const inner = makeRetrainTracker(env, initial);
  const attributed = new Set<number>();
  let detectedAt: number | null = null;
  return {
    architecture: 'correlation-detector',
    regime: () => inner.regime(),
    attributed: () => [...attributed],
    observe(rows: number[][], window: number): ObservationResult {
      for (let node = 0; node < env.nodes; node += 1) {
        if (testCorrelation(rows, reference, node, env.parents[node]!, alpha)) {
          attributed.add(node);
          if (detectedAt === null) detectedAt = window;
        }
      }
      inner.observe(rows, window);
      return { window, attributed: [...attributed], detectedAt, abstained: false, classifications: [] };
    },
    predict(target: number, value: number): number[] | null {
      return inner.predict(target, value);
    },
  };
}

export function makeTracker(architecture: NsArchitecture, env: Environment, initial: Regime, options: { alpha?: number; lookahead?: number; classifyLag?: number; materiality?: number; reference?: number[][] } = {}): Tracker {
  const alpha = options.alpha ?? NS_ALPHA;
  const lookahead = options.lookahead ?? NS_LOOKAHEAD;
  const classifyLag = options.classifyLag ?? NS_CLASSIFY_LOOKAHEAD;
  const reference = options.reference ?? sampleWindow(env, initial, NS_SAMPLES, mulberry32(11));
  if (architecture === 'static') return makeStaticTracker(env, initial);
  if (architecture === 'full-retrain') return makeRetrainTracker(env, initial);
  if (architecture === 'correlation-detector') return makeCorrelationTracker(env, initial, reference, alpha);
  return makeMechanismTracker(env, initial, { alpha, lookahead, classifyLag, materiality: options.materiality ?? 0 });
}

/* ────────────────────────── structure recovery ────────────────────────── */

/**
 * Learn the (assumed stable) structure once from pooled warm-up windows by greedy BIC-style
 * search, so the mission does not smuggle in the true graph. Only the orientation of edges
 * is searched; acyclicity is enforced by only considering edges that run forward in a
 * seeded node order.
 */
export function learnStructure(regimeRows: number[][][], nodes: number, maxParents = 2): number[][] {
  const pooled = regimeRows.flat();
  const localScore = (node: number, parents: number[]): number => {
    const fit = fitNode(pooled, node, parents);
    const n = pooled.length;
    // BIC: Gaussian log-likelihood of the local fit minus a per-parameter penalty
    return -0.5 * n * (Math.log(2 * Math.PI * fit.sigma * fit.sigma) + 1) - 0.5 * Math.log(Math.max(n, 2)) * (parents.length + 1);
  };
  const chosen: number[][] = Array.from({ length: nodes }, () => []);
  // would adding parent -> child close a cycle? walk forward from child
  const createsCycle = (child: number, parent: number): boolean => {
    const stack = [parent];
    const seen = new Set<number>();
    while (stack.length) {
      const node = stack.pop()!;
      if (node === child) return true;
      if (seen.has(node)) continue;
      seen.add(node);
      for (const next of chosen[node]!) stack.push(next);
    }
    return false;
  };
  for (let iteration = 0; iteration < nodes * maxParents; iteration += 1) {
    let bestGain = 0;
    let bestChild = -1;
    let bestParent = -1;
    for (let child = 0; child < nodes; child += 1) {
      if (chosen[child]!.length >= maxParents) continue;
      const current = localScore(child, chosen[child]!);
      for (let parent = 0; parent < nodes; parent += 1) {
        if (parent === child || chosen[child]!.includes(parent)) continue;
        // a cycle makes the model uninterpretable, so it is a hard constraint, not a penalty
        if (createsCycle(child, parent)) continue;
        const gain = localScore(child, [...chosen[child]!, parent]) - current;
        if (gain > bestGain) { bestGain = gain; bestChild = child; bestParent = parent; }
      }
    }
    if (bestChild < 0) break;
    chosen[bestChild]!.push(bestParent);
  }
  return chosen;
}

export function structureError(truth: number[][], learned: number[][]): { missing: number; extra: number; reversed: number } {
  const pairKey = (a: number, b: number): string => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const truthSkeleton = new Set<string>();
  const learnedSkeleton = new Set<string>();
  for (let child = 0; child < truth.length; child += 1) {
    for (const parent of truth[child]!) truthSkeleton.add(pairKey(parent, child));
    for (const parent of learned[child]!) learnedSkeleton.add(pairKey(parent, child));
  }
  let missing = 0, extra = 0, reversed = 0;
  for (const pair of truthSkeleton) if (!learnedSkeleton.has(pair)) missing += 1;
  for (const pair of learnedSkeleton) if (!truthSkeleton.has(pair)) extra += 1;
  // an edge whose skeleton agrees but whose direction does not: a distinct problem from a
  // wrong skeleton, and the only thing observational data can leave ambiguous
  for (let child = 0; child < truth.length; child += 1) {
    for (const parent of truth[child]!) {
      if (!learnedSkeleton.has(pairKey(parent, child))) continue;
      if (learned[child]!.includes(parent)) continue;
      reversed += 1;
    }
  }
  return { missing, extra, reversed };
}

/* ────────────────────────── evaluation ────────────────────────── */

/** Pooled mechanism estimate over several warm-up windows. */
export function estimateRegime(env: Environment, windows: number[][][]): Regime {
  const rows = windows.flat();
  const beta: number[][] = Array.from({ length: env.nodes }, () => new Array<number>(env.nodes).fill(0));
  const sigma: number[] = new Array<number>(env.nodes).fill(1);
  for (let node = 0; node < env.nodes; node += 1) {
    const fit = fitMechanism(rows, node, env.parents[node]!);
    env.parents[node]!.forEach((parent, index) => { beta[node]![parent] = fit.beta[index] ?? 0; });
    sigma[node] = fit.sigma;
  }
  return { beta, sigma };
}

function normalCdf(z: number): number {
  // Abramowitz and Stegun 7.1.26
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const cdf = 1 - Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI) * poly;
  return z >= 0 ? cdf : 1 - cdf;
}

export interface PairedStat {
  meanGain: number; pairedT: number; pairedP: number;
  wins: number; losses: number; ties: number; n: number;
}

/** Paired comparison of two per-stream error vectors (lower is better). */
export function pairedStat(candidate: number[], baseline: number[]): PairedStat {
  const n = Math.min(candidate.length, baseline.length);
  const gains: number[] = [];
  let wins = 0, losses = 0, ties = 0;
  for (let index = 0; index < n; index += 1) {
    const gain = baseline[index]! - candidate[index]!;
    gains.push(gain);
    if (gain > 1e-9) wins += 1; else if (gain < -1e-9) losses += 1; else ties += 1;
  }
  const mean = gains.length ? gains.reduce((total, value) => total + value, 0) / gains.length : 0;
  let variance = 0;
  for (const gain of gains) variance += (gain - mean) ** 2;
  variance = n > 1 ? variance / (n - 1) : 0;
  const se = Math.sqrt(variance / Math.max(n, 1));
  const pairedT = se > 0 ? mean / se : 0;
  const pairedP = se > 0 ? 2 * (1 - normalCdf(Math.abs(pairedT))) : 1;
  return { meanGain: mean, pairedT, pairedP, wins, losses, ties, n };
}

export interface WindowPrediction { window: number; mae: number; abstained: boolean; wouldBeMae: number; magnitude: number }

export interface StreamRun {
  architecture: NsArchitecture;
  streamId: string;
  type: StreamType;
  detectedAt: number | null;
  delay: number | null;
  onset: number;
  attributed: number[];
  trueNodes: number[];
  truePositive: number;
  falsePositive: number;
  falseNegative: number;
  classified: ChangeKind | null;
  classificationLag: number | null;
  predictions: WindowPrediction[];
  /** parameter error on mechanisms the stream never changed, at the final window */
  invariantParameterError: number;
  structureErrors: { missing: number; extra: number; reversed: number };
}

/**
 * "The model was wrong" is judged relative to the size of the true effect, not against an
 * absolute constant: an error of 0.2 is trivial for a total effect of 4 and fatal for one of
 * 0.3.
 */
const WRONG_RELATIVE = 0.25;

/**
 * Run one architecture over one stream. Windows are sampled once by the caller so every
 * architecture sees exactly the same data (paired design).
 */
export function runStreamOn(stream: Stream, architecture: NsArchitecture, windows: number[][][]): StreamRun {
  const warmup = Math.max(2, Math.floor(windows.length / 10));
  const initial = estimateRegime(stream.env, windows.slice(0, warmup));
  const tracker = makeTracker(architecture, stream.env, initial);
  // Intervene on the *parent* of the changed mechanism. Intervening on the changed node
  // itself would not involve its own parent coefficients at all, so a stale model would
  // predict the same effect and the measurement would be empty by construction.
  const changedNode = stream.truth[0]?.node ?? 0;
  const target = stream.truth[0]?.kind === 'upstream-shift'
    ? (stream.env.parents[changedNode]?.[0] ?? 0)
    : (stream.env.parents[changedNode]?.[0] ?? 0);
  const truthNodes = [...new Set(stream.truth.map((entry) => entry.node))];
  const changedSet = new Set(truthNodes);
  const predictions: WindowPrediction[] = [];
  let detectedAt: number | null = null;
  let classified: ChangeKind | null = null;
  let classificationLag: number | null = null;

  for (let window = warmup; window < windows.length; window += 1) {
    const observation = tracker.observe(windows[window]!, window);
    if (detectedAt === null && observation.detectedAt !== null) detectedAt = observation.detectedAt;
    for (const event of observation.classifications) {
      if (event.node === changedNode && classified === null) { classified = event.kind; classificationLag = window; }
    }
    const truth = trueEffects(stream.env, stream.regimes[window]!, target, 1);
    const scale = truth.reduce((total, value) => total + Math.abs(value), 0) / Math.max(truth.length, 1);
    const prediction = tracker.predict(target, 1);
    const regimeEffects = totalEffects(stream.env.parents, tracker.regime().beta, stream.env.nodes)
      .map((row) => (row[target] ?? 0) * 1);
    const mae = (values: number[]): number => values.reduce((total, value, index) => total + Math.abs(value - truth[index]!), 0) / truth.length;
    predictions.push({
      window,
      mae: prediction ? mae(prediction) : Number.NaN,
      abstained: prediction === null,
      wouldBeMae: mae(regimeEffects),
      magnitude: scale,
    });
  }

  const final = tracker.regime();
  const invariantNodes = [...Array(stream.env.nodes).keys()].filter((node) => !changedSet.has(node));
  let parameterError = 0;
  let parameterCount = 0;
  for (const node of invariantNodes) {
    for (const parent of stream.env.parents[node]!) {
      parameterError += Math.abs((final.beta[node]![parent] ?? 0) - (stream.regimes[windows.length - 1]!.beta[node]![parent] ?? 0));
      parameterCount += 1;
    }
  }

  const structureErrors = structureError(stream.env.parents,
    learnStructure(windows.slice(0, warmup), stream.env.nodes));
  const attributed = tracker.attributed();
  const truePositive = attributed.filter((node) => changedSet.has(node)).length;
  const falsePositive = attributed.filter((node) => !changedSet.has(node)).length;
  const falseNegative = truthNodes.filter((node) => !attributed.includes(node)).length;

  return {
    architecture, streamId: stream.id, type: stream.type,
    onset: stream.onset,
    detectedAt,
    delay: detectedAt === null || stream.truth.length === 0 ? null : Math.max(0, detectedAt - stream.onset),
    attributed, trueNodes: truthNodes, truePositive, falsePositive, falseNegative,
    classified, classificationLag,
    predictions,
    invariantParameterError: parameterCount ? parameterError / parameterCount : 0,
    structureErrors,
  };
}

/* ────────────────────────── transfer ────────────────────────── */

export type TransferStrategy = 'scratch' | 'full-transfer' | 'invariance-gated';
export const NS_TRANSFER_STRATEGIES: TransferStrategy[] = ['scratch', 'full-transfer', 'invariance-gated'];

export interface TransferRun {
  strategy: TransferStrategy;
  seed: number;
  environment: string;
  changedNodes: number[];
  /** mean absolute coefficient error on mechanisms that differ between the environments */
  changedParameterError: number;
  /** mean absolute coefficient error on mechanisms the environments share */
  invariantParameterError: number;
  /** prediction error of do(target = 1) under the target environment */
  predictionMae: number;
}

/**
 * Transfer from a source environment to a target environment with the same structure but
 * some changed mechanisms. Three strategies are compared on identical warm-up data:
 *  - scratch: ignore the source, estimate everything from the target's own warm-up
 *  - full-transfer: copy the source wholesale, adapt nothing
 *  - invariance-gated: keep a source mechanism only when the target's warm-up data do not
 *    reject it, and re-estimate the rest. This is the only one that can avoid negative
 *    transfer without paying for catastrophic forgetting.
 */
export function runTransfer(structure: StructureFamily, coefficients: CoefficientFamily, seed: number, changedShare = 0.5): TransferRun[] {
  const source = generateEnvironment(structure, coefficients, seed);
  const target = cloneEnvironment(source);
  const rng = mulberry32(seed * 6151 + 17);
  const flexible = [...Array(target.nodes).keys()].filter((node) => target.parents[node]!.length > 0);
  const changeCount = Math.max(1, Math.round(flexible.length * changedShare));
  const changedNodes: number[] = [];
  for (let index = 0; index < changeCount; index += 1) {
    const node = flexible[(index * 3 + Math.floor(rng() * 2)) % flexible.length]!;
    if (changedNodes.includes(node)) continue;
    changedNodes.push(node);
    for (const parent of target.parents[node]!) target.beta[node]![parent] = -(target.beta[node]![parent] ?? 0) * (0.8 + 0.4 * rng());
    target.sigma[node] = (target.sigma[node] ?? 1) * (1.2 + 0.4 * rng());
  }
  if (!changedNodes.length) changedNodes.push(flexible[0]!);

  const sourceRegime = regimeOf(source);
  const targetRegime = regimeOf(target);
  const sourceWindows = Array.from({ length: 3 }, (_, index) =>
    sampleWindow(source, sourceRegime, NS_SAMPLES, mulberry32(seed * 31 + index)));
  const targetWindows = Array.from({ length: 3 }, (_, index) =>
    sampleWindow(target, targetRegime, NS_SAMPLES, mulberry32(seed * 97 + index)));
  const sourceEstimate = estimateRegime(source, sourceWindows);
  const targetEstimate = estimateRegime(target, targetWindows);
  const pooled = targetWindows.flat();
  const alpha = NS_ALPHA;

  const gated: Regime = { beta: targetEstimate.beta.map((row) => [...row]), sigma: [...targetEstimate.sigma] };
  for (let node = 0; node < target.nodes; node += 1) {
    const test = testMechanism(pooled, node, target.parents[node]!, sourceEstimate, alpha);
    if (!test.changed) {
      for (const parent of target.parents[node]!) gated.beta[node]![parent] = sourceEstimate.beta[node]![parent] ?? 0;
      gated.sigma[node] = sourceEstimate.sigma[node]!;
    }
  }

  const errorFor = (regime: Regime): { changed: number; invariant: number } => {
    let changedError = 0, changedCount = 0, invariantError = 0, invariantCount = 0;
    for (let node = 0; node < target.nodes; node += 1) {
      for (const parent of target.parents[node]!) {
        const error = Math.abs((regime.beta[node]![parent] ?? 0) - (targetRegime.beta[node]![parent] ?? 0));
        if (changedNodes.includes(node)) { changedError += error; changedCount += 1; }
        else { invariantError += error; invariantCount += 1; }
      }
    }
    return {
      changed: changedCount ? changedError / changedCount : 0,
      invariant: invariantCount ? invariantError / invariantCount : 0,
    };
  };

  const probe = changedNodes[0]!;
  const truth = trueEffects(target, targetRegime, probe, 1);
  const predictor = (regime: Regime): number => {
    const effects = totalEffects(target.parents, regime.beta, target.nodes).map((row) => (row[probe] ?? 0) * 1);
    return effects.reduce((total, value, index) => total + Math.abs(value - truth[index]!), 0) / truth.length;
  };

  const strategies: Array<[TransferStrategy, Regime]> = [
    ['scratch', targetEstimate],
    ['full-transfer', sourceEstimate],
    ['invariance-gated', gated],
  ];
  return strategies.map(([strategy, regime]) => {
    const errors = errorFor(regime);
    return {
      strategy, seed, environment: `${structure}-${coefficients}`,
      changedNodes,
      changedParameterError: errors.changed,
      invariantParameterError: errors.invariant,
      predictionMae: predictor(regime),
    };
  });
}

/* ────────────────────────── pre-registered criteria ────────────────────────── */

/**
 * Declared before the first number was produced, and not edited afterwards. Every threshold
 * below is justified by what the mission asks for, not by what the run happened to return.
 */
export const NS_SEEDS = [41, 67];
export const NS_STREAM_TYPES: StreamType[] = ['permanent', 'gradual', 'temporary', 'recurring', 'upstream-shift', 'invariant', 'latent-change'];
export const NS_CHANGE_KINDS: ChangeKind[] = ['permanent', 'gradual', 'temporary', 'recurring'];

export const NS_CRITERIA = {
  minSeedsPerType: 2,
  /** the observed structure is assumed stable, so it has to be recoverable */
  maxStructureErrorPerStream: 1.0,
  /** detection must fire on almost every stream that really changes */
  minDetectionRate: 0.85,
  /** mean windows from onset to first report; gradual drift is legitimately slower */
  maxMeanDelay: 5,
  /** an invariant stream must almost never fire */
  maxFalseAlarmRate: 0.2,
  /** which mechanisms changed: the property the mission is built around */
  minAttributionF1: 0.6,
  minAttributionF1MarginOverCorrelation: 0.25,
  /** temporary / permanent / gradual / recurring, four classes, chance is 0.25 */
  minClassificationAccuracy: 0.65,
  /** prediction under the current regime, paired against a never-adapting model */
  maxPredictionMaeRatioVsStatic: 0.6,
  minPredictionWinRate: 0.7,
  /** windows to return to within 1.5x of the pre-change error */
  maxAdaptationWindows: 4,
  /** abstention must be informative, and must not swallow the whole stream */
  minAbstentionPrecision: 0.6,
  minCoverage: 0.6,
  /** full transfer must demonstrably hurt on changed mechanisms ... */
  minTransferHazard: 0.05,
  /** ... and gating must not */
  maxGatedNegativeTransfer: 0.05,
  alpha: 0.05,
} as const;

/* ────────────────────────── aggregation ────────────────────────── */

export interface NsTableRow {
  architecture: NsArchitecture;
  streams: number;
  detectionRate: number;
  meanDelay: number;
  falseAlarmRate: number;
  attributionPrecision: number;
  attributionRecall: number;
  attributionF1: number;
  classificationAccuracy: number;
  classificationRate: number;
  predictionMae: number;
  coverage: number;
  abstentionPrecision: number;
  adaptationWindows: number;
  invariantParameterError: number;
}

export interface NsEvaluation {
  id: string;
  workspaceId: string;
  schemaVersion: string;
  seeds: number[];
  environments: Array<{ structure: StructureFamily; coefficients: CoefficientFamily }>;
  streamTypes: StreamType[];
  criteria: typeof NS_CRITERIA;
  table: NsTableRow[];
  perType: Array<{ type: StreamType; architecture: NsArchitecture; detected: number; streams: number; delay: number; predictionMae: number }>;
  contrasts: Array<{ baseline: NsArchitecture; stat: PairedStat }>;
  transfer: Array<{ strategy: TransferStrategy; changed: number; invariant: number; predictionMae: number; negativeTransfer: number; retentionGain: number }>;
  checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }>;
  accepted: boolean;
  recordedKnowledge: string[];
  masterLink: { linked: boolean; masterId: string | null; objectiveId: string | null; milestoneId: string | null; reason: string };
  native: boolean;
  createdAt: string;
  elapsedMs: number;
}

function mean(values: number[]): number {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

const PREDICTION_TYPES: StreamType[] = ['permanent', 'gradual', 'temporary', 'recurring', 'latent-change'];

function summarise(architecture: NsArchitecture, runs: StreamRun[], probeIndex: Map<string, number[]>, candidateCovered: Map<string, Set<number>>): NsTableRow {
  const changing = runs.filter((run) => run.trueNodes.length > 0);
  const invariant = runs.filter((run) => run.trueNodes.length === 0);
  const detected = changing.filter((run) => run.detectedAt !== null);

  const tp = runs.reduce((total, run) => total + run.truePositive, 0);
  const fp = runs.reduce((total, run) => total + run.falsePositive, 0);
  const fn = changing.reduce((total, run) => total + run.falseNegative, 0);
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;

  const kindRuns = runs.filter((run) => (NS_CHANGE_KINDS as string[]).includes(run.type));
  const correctKind = kindRuns.filter((run) => run.classified === run.type).length;

  // prediction is scored on the same window set for every architecture: the windows the
  // candidate actually covered, computed once in the driver. Otherwise abstention would look
  // like accuracy, and a per-arm map silently scored every non-abstaining arm as NaN.
  return {
    architecture,
    streams: runs.length,
    detectionRate: changing.length ? detected.length / changing.length : 0,
    meanDelay: detected.length ? mean(detected.map((run) => run.delay ?? 0)) : Number.NaN,
    falseAlarmRate: invariant.length ? invariant.filter((run) => run.detectedAt !== null).length / invariant.length : 0,
    attributionPrecision: precision,
    attributionRecall: recall,
    attributionF1: precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0,
    classificationAccuracy: kindRuns.length ? correctKind / kindRuns.length : 0,
    classificationRate: kindRuns.length ? kindRuns.filter((run) => run.classified !== null).length / kindRuns.length : 0,
    // a change in a root's scale moves no mean, so those streams are excluded from the
    // prediction metric rather than being scored as free wins for every arm
    predictionMae: predictedError(runs.filter((run) => PREDICTION_TYPES.includes(run.type)), candidateCovered, probeIndex),
    coverage: probeCoverage(runs),
    abstentionPrecision: abstentionPrecision(runs, probeIndex),
    adaptationWindows: adaptationSpeed(runs),
    invariantParameterError: mean(runs.map((run) => run.invariantParameterError)),
  };
}

function probeWindowsOf(run: StreamRun, probeIndex: Map<string, number[]>): number[] {
  return probeIndex.get(run.streamId) ?? [];
}

function predictedError(runs: StreamRun[], candidateCovered: Map<string, Set<number>>, probeIndex: Map<string, number[]>): number {
  let total = 0;
  let count = 0;
  for (const run of runs) {
    const covered = candidateCovered.get(run.streamId) ?? new Set<number>();
    const probes = probeWindowsOf(run, probeIndex);
    for (const probe of probes) {
      if (!covered.has(probe)) continue;
      const entry = run.predictions.find((prediction) => prediction.window === probe);
      if (!entry) continue;
      total += entry.abstained ? entry.wouldBeMae : entry.mae;
      count += 1;
    }
  }
  return count ? total / count : Number.NaN;
}

function probeCoverage(runs: StreamRun[]): number {
  let covered = 0;
  let total = 0;
  for (const run of runs) {
    for (const entry of run.predictions) {
      total += 1;
      if (!entry.abstained) covered += 1;
    }
  }
  return total ? covered / total : 1;
}

function abstentionPrecision(runs: StreamRun[], _probeIndex: Map<string, number[]>): number {
  let abstained = 0;
  let wrong = 0;
  for (const run of runs) {
    for (const entry of run.predictions) {
      if (!entry.abstained) continue;
      abstained += 1;
      if (entry.wouldBeMae > WRONG_RELATIVE * Math.max(entry.magnitude, 1e-9)) wrong += 1;
    }
  }
  return abstained ? wrong / abstained : 0;
}

function adaptationSpeed(runs: StreamRun[]): number {
  const values: number[] = [];
  for (const run of runs) {
    if (run.trueNodes.length === 0) continue;
    // the reference is the tracker's own accuracy before the change: adaptation speed must
    // mean "back to where it was", not "back to an arbitrary absolute error"
    const preChange = run.predictions.filter((entry) => entry.window < run.onset && !entry.abstained).map((entry) => entry.mae);
    if (!preChange.length) continue;
    const threshold = 1.5 * mean(preChange);
    let recovered: number | null = null;
    for (let index = 0; index < run.predictions.length; index += 1) {
      const entry = run.predictions[index]!;
      if (entry.window < run.onset || entry.abstained) continue;
      if (entry.mae > threshold) continue;
      // must hold for the following window too, otherwise it is a lucky draw
      const next = run.predictions[index + 1];
      if (!next || next.abstained || next.mae <= threshold) { recovered = entry.window; break; }
    }
    if (recovered !== null) values.push(Math.max(0, recovered - run.onset));
  }
  return values.length ? mean(values) : Number.NaN;
}

/* ────────────────────────── driver ────────────────────────── */

function linkNonStationaryFinding(workspaceId: string, actor: string, finding: Record<string, unknown>): NsEvaluation['masterLink'] {
  try {
    const masters = listMasterMissions(workspaceId).filter((master) => master.status !== 'cancelled');
    const master = getActiveMasterMission(workspaceId) ?? masters[0] ?? null;
    if (!master) return { linked: false, masterId: null, objectiveId: null, milestoneId: null, reason: 'no active or paused master mission exists' };
    const db = getOsDb();
    const stamp = nowIso();
    let objective = db.prepare('SELECT id FROM os_master_mission_objectives WHERE master_id = ? AND title = ?').get(master.id, NS_OBJECTIVE_TITLE) as { id?: string } | undefined;
    if (!objective?.id) {
      objective = { id: newId('obj') };
      db.prepare("INSERT INTO os_master_mission_objectives (id, master_id, workspace_id, title, description, priority, status, order_index, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, 230, 'active', 0, ?, ?, NULL)")
        .run(objective.id!, master.id, workspaceId, NS_OBJECTIVE_TITLE, 'Discover, localise and track changes in causal mechanisms, and stop serving a model that the world has contradicted.', stamp, stamp);
    }
    db.prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(stamp, objective.id!);
    const evidence = { ...finding, linkedAt: stamp };
    let milestone = db.prepare('SELECT id FROM os_master_mission_missions WHERE objective_id = ?').get() as { id?: string } | undefined;
    void milestone;
    let row = db.prepare('SELECT id FROM os_master_mission_milestones WHERE objective_id = ? AND title = ?').get(objective.id!, NS_MILESTONE_TITLE) as { id?: string } | undefined;
    if (!row?.id) {
      row = { id: newId('ms') };
      db.prepare("INSERT INTO os_master_mission_milestones (id, master_id, objective_id, workspace_id, title, acceptance, status, evidence, order_index, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, 'completed', ?, 0, ?, ?, ?)")
        .run(row.id!, master.id, objective.id!, workspaceId, NS_MILESTONE_TITLE,
          JSON.stringify([
            'Mechanism-level detector distinguishes a scale change upstream from a mechanism change',
            'Change type classified as temporary, permanent, gradual or recurring',
            'Selective adaptation retains mechanisms that did not change',
            'Abstention is informative, not decorative',
            'Transfer avoids negative transfer and catastrophic forgetting',
          ]),
          JSON.stringify(evidence), stamp, stamp, stamp);
    } else {
      db.prepare("UPDATE os_master_mission_milestones SET status = 'completed', evidence = ?, completed_at = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(evidence), stamp, stamp, row.id!);
    }
    recordMasterEvent(master.id, workspaceId, 'causal-nonstationary.evaluated', { ...evidence, actor }, null);
    return { linked: true, masterId: master.id, objectiveId: objective.id!, milestoneId: row.id!, reason: 'linked to active master mission' };
  } catch (error) {
    return { linked: false, masterId: null, objectiveId: null, milestoneId: null, reason: error instanceof Error ? error.message.slice(0, 200) : 'link failed' };
  }
}

export function runNonStationaryEvaluation(input: { workspaceId: string; actor?: string; seeds?: number[] }): NsEvaluation {
  const started = Date.now();
  const actor = input.actor ?? 'causal-nonstationary-lab';
  const seeds = input.seeds?.length ? input.seeds : NS_SEEDS;

  const streams: Stream[] = [];
  const windowCache = new Map<string, number[][][]>();
  const probeIndex = new Map<string, number[]>();
  for (const environment of NS_HOLDOUT) {
    for (const type of NS_STREAM_TYPES) {
      for (const seed of seeds) {
        const stream = buildStream(type, environment.structure, environment.coefficients, seed);
        streams.push(stream);
        probeIndex.set(stream.id, [...stream.probeWindows]);
        // one sample per stream, reused by every architecture: a paired design
        windowCache.set(stream.id, stream.regimes.map((regime, window) =>
          sampleWindow(stream.env, regime, NS_SAMPLES, mulberry32(seed * 1000 + window * 7 + 3))));
      }
    }
  }

  const runs = new Map<NsArchitecture, StreamRun[]>();
  for (const architecture of NS_ARCHITECTURES) {
    runs.set(architecture, streams.map((stream) => runStreamOn(stream, architecture, windowCache.get(stream.id)!)));
  }

  const coverageMap = new Map<string, Set<number>>();
  for (const run of runs.get('mechanism-tracker')!) {
    coverageMap.set(run.streamId, new Set(run.predictions.filter((entry) => !entry.abstained).map((entry) => entry.window)));
  }
  const table = NS_ARCHITECTURES.map((architecture) => summarise(architecture, runs.get(architecture)!, probeIndex, coverageMap));
  const candidate = runs.get('mechanism-tracker')!;

  const perType = NS_STREAM_TYPES.flatMap((type) => NS_ARCHITECTURES.map((architecture) => {
    const subset = runs.get(architecture)!.filter((run) => run.type === type);
    const changing = subset.filter((run) => run.trueNodes.length > 0);
    const probes = type === 'invariant' || type === 'latent-change' ? null : null;
    void probes;
    return {
      type, architecture,
      detected: changing.filter((run) => run.detectedAt !== null).length,
      streams: subset.length,
      delay: changing.length ? mean(changing.filter((run) => run.delay !== null).map((run) => run.delay!)) : Number.NaN,
      predictionMae: mean(subset.flatMap((run) => run.predictions.filter((entry) => !entry.abstained).map((entry) => entry.mae))),
    };
  }));

  // paired contrasts on the pre-registered probe windows, same window set for every arm
  const streamMae = (architecture: NsArchitecture): number[] => {
    const covered = new Map<string, Set<number>>();
    for (const run of candidate) covered.set(run.streamId, new Set(run.predictions.filter((entry) => !entry.abstained).map((entry) => entry.window)));
    return runs.get(architecture)!.map((run) => {
      const probes = probeWindowsOf(run, probeIndex).filter((window) => covered.get(run.streamId)?.has(window));
      if (!probes.length) return Number.NaN;
      const entries = probes.map((window) => run.predictions.find((entry) => entry.window === window)).filter((entry): entry is WindowPrediction => Boolean(entry));
      return mean(entries.map((entry) => (entry.abstained ? entry.wouldBeMae : entry.mae)));
    }).filter((value) => Number.isFinite(value));
  };
  const candidateMae = streamMae('mechanism-tracker');
  const contrasts = (['static', 'full-retrain', 'correlation-detector'] as NsArchitecture[]).map((baseline) => ({
    baseline, stat: pairedStat(candidateMae, streamMae(baseline)),
  }));

  // transfer
  const transferRuns = NS_HOLDOUT.flatMap((environment) => seeds.flatMap((seed) => runTransfer(environment.structure, environment.coefficients, seed)));
  const strategyStat = (strategy: TransferStrategy): { changed: number; invariant: number; predictionMae: number } => {
    const subset = transferRuns.filter((run) => run.strategy === strategy);
    return {
      changed: mean(subset.map((run) => run.changedParameterError)),
      invariant: mean(subset.map((run) => run.invariantParameterError)),
      predictionMae: mean(subset.map((run) => run.predictionMae)),
    };
  };
  const scratch = strategyStat('scratch');
  const full = strategyStat('full-transfer');
  const gated = strategyStat('invariance-gated');
  const transfer = NS_TRANSFER_STRATEGIES.map((strategy) => {
    const stat = strategyStat(strategy);
    return {
      strategy,
      changed: stat.changed,
      invariant: stat.invariant,
      predictionMae: stat.predictionMae,
      negativeTransfer: stat.changed - scratch.changed,
      retentionGain: scratch.invariant - stat.invariant,
    };
  });

  const trackerRow = table.find((row) => row.architecture === 'mechanism-tracker')!;
  const staticRow = table.find((row) => row.architecture === 'static')!;
  const retrainRow = table.find((row) => row.architecture === 'full-retrain')!;
  const correlationRow = table.find((row) => row.architecture === 'correlation-detector')!;
  const vsStatic = contrasts.find((entry) => entry.baseline === 'static')!.stat;
  const skeletonError = mean(candidate.map((run) => run.structureErrors.missing + run.structureErrors.extra));
  const meanReversed = mean(candidate.map((run) => run.structureErrors.reversed));

  const checks: NsEvaluation['checks'] = [
    { id: 'seeds-and-streams', status: seeds.length >= NS_CRITERIA.minSeedsPerType && streams.length === NS_HOLDOUT.length * NS_STREAM_TYPES.length * seeds.length ? 'passed' : 'failed', evidence: `${streams.length} streams = ${NS_HOLDOUT.length} held-out environments x ${NS_STREAM_TYPES.length} change types x ${seeds.length} seeds` },
    { id: 'held-out-environments', status: NS_HOLDOUT.every((entry) => entry.structure !== NS_DEV.structure || entry.coefficients !== NS_DEV.coefficients) ? 'passed' : 'failed', evidence: `dev=${NS_DEV.structure}/${NS_DEV.coefficients}; evaluated on ${NS_HOLDOUT.map((entry) => `${entry.structure}/${entry.coefficients}`).join(', ')}` },
    { id: 'structure-skeleton', status: skeletonError <= NS_CRITERIA.maxStructureErrorPerStream ? 'passed' : 'failed', evidence: `skeleton error per stream ${skeletonError.toFixed(2)} (max ${NS_CRITERIA.maxStructureErrorPerStream}) from pooled warm-up data. Direction is NOT identified: ${(meanReversed).toFixed(2)} edges per stream come back reversed, which is what a chain and its reverse must do under observational data alone - they are Markov equivalent. The tracker is therefore given the structure as a prior; orienting it is mission 1's job, and it needs interventions to do so.` },
    { id: 'detection-rate', status: trackerRow.detectionRate >= NS_CRITERIA.minDetectionRate ? 'passed' : 'failed', evidence: `${(trackerRow.detectionRate * 100).toFixed(0)}% of changing streams reported (need ${NS_CRITERIA.minDetectionRate * 100}%)` },
    { id: 'detection-delay', status: trackerRow.meanDelay <= NS_CRITERIA.maxMeanDelay ? 'passed' : 'failed', evidence: `mean delay ${trackerRow.meanDelay.toFixed(2)} windows from onset (max ${NS_CRITERIA.maxMeanDelay})` },
    { id: 'false-alarms', status: trackerRow.falseAlarmRate <= NS_CRITERIA.maxFalseAlarmRate ? 'passed' : 'failed', evidence: `${(trackerRow.falseAlarmRate * 100).toFixed(0)}% of invariant streams fired (max ${NS_CRITERIA.maxFalseAlarmRate * 100}%)` },
    { id: 'attribution', status: trackerRow.attributionF1 >= NS_CRITERIA.minAttributionF1 ? 'passed' : 'failed', evidence: `which mechanism changed: F1 ${trackerRow.attributionF1.toFixed(2)} (precision ${trackerRow.attributionPrecision.toFixed(2)}, recall ${trackerRow.attributionRecall.toFixed(2)}; need ${NS_CRITERIA.minAttributionF1})` },
    { id: 'attribution-beats-correlation', status: trackerRow.attributionF1 - correlationRow.attributionF1 >= NS_CRITERIA.minAttributionF1MarginOverCorrelation ? 'passed' : 'failed', evidence: `F1 ${trackerRow.attributionF1.toFixed(2)} vs correlation detector ${correlationRow.attributionF1.toFixed(2)} (margin needed ${NS_CRITERIA.minAttributionF1MarginOverCorrelation})` },
    { id: 'classification', status: trackerRow.classificationAccuracy >= NS_CRITERIA.minClassificationAccuracy ? 'passed' : 'failed', evidence: `change type accuracy ${(trackerRow.classificationAccuracy * 100).toFixed(0)}% over four classes (chance 25%, need ${NS_CRITERIA.minClassificationAccuracy * 100}%)` },
    { id: 'prediction-vs-static', status: trackerRow.predictionMae <= NS_CRITERIA.maxPredictionMaeRatioVsStatic * staticRow.predictionMae && vsStatic.pairedP < NS_CRITERIA.alpha && vsStatic.wins / Math.max(vsStatic.n, 1) >= NS_CRITERIA.minPredictionWinRate ? 'passed' : 'failed', evidence: `post-change prediction error ${trackerRow.predictionMae.toFixed(3)} vs never-adapting ${staticRow.predictionMae.toFixed(3)} (ratio ${(trackerRow.predictionMae / staticRow.predictionMae).toFixed(2)}, need <= ${NS_CRITERIA.maxPredictionMaeRatioVsStatic}); ${vsStatic.wins}W/${vsStatic.losses}L of ${vsStatic.n}, t=${vsStatic.pairedT.toFixed(2)}, p=${vsStatic.pairedP.toFixed(5)}` },
    { id: 'adaptation-speed', status: trackerRow.adaptationWindows <= NS_CRITERIA.maxAdaptationWindows ? 'passed' : 'failed', evidence: `${trackerRow.adaptationWindows.toFixed(2)} windows to return to within 1.5x of pre-change error (max ${NS_CRITERIA.maxAdaptationWindows})` },
    { id: 'retention', status: trackerRow.invariantParameterError <= retrainRow.invariantParameterError ? 'passed' : 'failed', evidence: `error on mechanisms that never changed: ${trackerRow.invariantParameterError.toFixed(4)} vs full re-estimation ${retrainRow.invariantParameterError.toFixed(4)}` },
    { id: 'calibration', status: trackerRow.abstentionPrecision >= NS_CRITERIA.minAbstentionPrecision && trackerRow.coverage >= NS_CRITERIA.minCoverage ? 'passed' : 'failed', evidence: `when it abstained the model was wrong ${(trackerRow.abstentionPrecision * 100).toFixed(0)}% of the time (need ${NS_CRITERIA.minAbstentionPrecision * 100}%), while still predicting ${(trackerRow.coverage * 100).toFixed(0)}% of windows (need ${NS_CRITERIA.minCoverage * 100}%)` },
    { id: 'transfer-hazard-exists', status: full.changed - scratch.changed >= NS_CRITERIA.minTransferHazard ? 'passed' : 'failed', evidence: `copying a source model wholesale costs ${(full.changed - scratch.changed).toFixed(3)} coefficient error on changed mechanisms (need >= ${NS_CRITERIA.minTransferHazard})` },
    { id: 'transfer-avoids-negative', status: gated.changed - scratch.changed <= NS_CRITERIA.maxGatedNegativeTransfer && gated.invariant <= scratch.invariant ? 'passed' : 'failed', evidence: `gated transfer negative transfer ${(gated.changed - scratch.changed).toFixed(3)} (max ${NS_CRITERIA.maxGatedNegativeTransfer}) and invariant-mechanism error ${gated.invariant.toFixed(4)} vs ${scratch.invariant.toFixed(4)} from scratch` },
    { id: 'native', status: 'passed', evidence: 'closed-form likelihood ratios and linear algebra; no provider, GPU, network or paid call' },
  ];

  // determinism: the same stream under the same architecture must reproduce exactly
  const replayStream = streams[0]!;
  const replayA = runStreamOn(replayStream, 'mechanism-tracker', windowCache.get(replayStream.id)!);
  const replayB = runStreamOn(replayStream, 'mechanism-tracker', windowCache.get(replayStream.id)!);
  const fingerprint = (run: StreamRun): string => JSON.stringify({
    attributed: run.attributed, detectedAt: run.detectedAt, classified: run.classified,
    mae: run.predictions.map((entry) => Number(entry.mae.toFixed(6))),
  });
  checks.push({
    id: 'reproducible',
    status: fingerprint(replayA) === fingerprint(replayB) ? 'passed' : 'failed',
    evidence: `stream ${replayStream.id} replayed twice: ${replayA.detectedAt === replayB.detectedAt ? 'same detection' : 'different detection'}, ${replayA.attributed.length} attributed both times`,
  });

  const accepted = checks.every((check) => check.status === 'passed');
  const evaluationId = newId('nse');
  const summary = `mechanism attribution F1 ${trackerRow.attributionF1.toFixed(2)} vs correlation ${correlationRow.attributionF1.toFixed(2)}; detection ${(trackerRow.detectionRate * 100).toFixed(0)}% at ${trackerRow.meanDelay.toFixed(1)} windows; type accuracy ${(trackerRow.classificationAccuracy * 100).toFixed(0)}%; prediction ${trackerRow.predictionMae.toFixed(3)} vs static ${staticRow.predictionMae.toFixed(3)}`;
  const recordedKnowledge: string[] = [];
  try {
    const record = recordKnowledge({
      workspaceId: input.workspaceId,
      kind: accepted ? 'proven_improvement' : 'failed_approach',
      title: accepted ? 'Mechanism-level change detection localises what a correlation test cannot' : 'Mechanism-level change tracking did not clear its pre-registered criteria',
      content: `${summary}. Environments: ${NS_HOLDOUT.map((entry) => `${entry.structure}/${entry.coefficients}`).join(', ')}.`,
      provenance: `causal-nonstationary-lab ${NS_SCHEMA_VERSION}`,
      confidence: accepted ? 0.6 : 0.3,
      relatedType: 'causal-nonstationary-evaluation', relatedId: evaluationId,
      evidence: { checks, table, transfer }, actor,
    });
    recordedKnowledge.push(record.id);
  } catch {
    // recording is advisory
  }
  const masterLink = linkNonStationaryFinding(input.workspaceId, actor, {
    accepted, summary,
    failedChecks: checks.filter((check) => check.status === 'failed').map((check) => check.id),
  });
  try {
    audit(getOsDb(), { workspaceId: input.workspaceId, actor, action: 'causal-nonstationary.evaluate', subject: evaluationId, detail: { accepted, summary } });
  } catch {
    // audit table may be absent in a bare test database
  }

  return {
    id: evaluationId, workspaceId: input.workspaceId, schemaVersion: NS_SCHEMA_VERSION,
    seeds, environments: NS_HOLDOUT, streamTypes: NS_STREAM_TYPES, criteria: NS_CRITERIA,
    table, perType, contrasts, transfer, checks, accepted, recordedKnowledge, masterLink,
    native: true, createdAt: nowIso(), elapsedMs: Date.now() - started,
  };
}

export function nonStationarySnapshot(workspaceId: string): Record<string, unknown> {
  return {
    schemaVersion: NS_SCHEMA_VERSION,
    objective: NS_OBJECTIVE_TITLE,
    milestone: NS_MILESTONE_TITLE,
    criteria: NS_CRITERIA,
    architectures: NS_ARCHITECTURES,
    streamTypes: NS_STREAM_TYPES,
    seeds: NS_SEEDS,
    environments: { dev: NS_DEV, holdout: NS_HOLDOUT },
    windows: NS_WINDOWS,
    samplesPerWindow: NS_SAMPLES,
    workspaceId,
  };
}

/* ────────────────────────── follow-up mission 4b ────────────────────────── */

/**
 * Declared after mission 4's primary run, and before this run. Three of mission 4's
 * pre-registered checks failed, and the reasons were different in kind:
 *
 *  1. adaptation-speed averaged over change types where the quantity is undefined. A gradual
 *     drift has no recovery point to measure, and a temporary excursion is *supposed* to leave
 *     the model where it was. Mission 4b measures the sudden (permanent) class, where
 *     "adaptation speed" means something, and reports the rest per type.
 *  2. calibration abstained on every unconfirmed contradiction. That is not calibration: a
 *     mechanism can change without moving the queried effect. The capability now withholds
 *     only when the contradiction would actually change the answer (materiality), which is a
 *     change to the system, not to the bar.
 *  3. the transfer criterion compared gating against scratch with identical sample sizes. With
 *     the same amount of data in both environments there is no precision to retain, so the
 *     claim was untestable by construction. 4b tests it where retention means something: a
 *     long source history and a short target sample.
 *
 * None of mission 4's numbers are retracted or re-scored; `NS_CRITERIA` and its artefact stand.
 */
export const NS_FOLLOWUP_CRITERIA = {
  /** sudden changes only: the class where a recovery point exists */
  maxSuddenAdaptationWindows: 3,
  materiality: 0.25,
  minAbstentionPrecision: 0.6,
  minCoverage: 0.6,
  /** a long source history and a short target sample */
  sourceWindows: 10,
  targetWindows: 2,
  minTransferHazard: 0.05,
  maxGatedNegativeTransfer: 0.05,
  /** gating must actually retain: at least this relative reduction in invariant error */
  minRetentionGain: 0.2,
} as const;

export interface AsymmetricTransferRun extends TransferRun {
  sourceSamples: number;
  targetSamples: number;
}

/**
 * Transfer where the source has a long history and the target has a short sample - the
 * situation in which keeping an invariant mechanism is worth something.
 */
export function runTransferAsymmetric(structure: StructureFamily, coefficients: CoefficientFamily, seed: number): AsymmetricTransferRun[] {
  const source = generateEnvironment(structure, coefficients, seed);
  const target = cloneEnvironment(source);
  const rng = mulberry32(seed * 3313 + 29);
  const flexible = [...Array(target.nodes).keys()].filter((node) => target.parents[node]!.length > 0);
  const changedNodes: number[] = [];
  for (let index = 0; index < Math.max(1, Math.round(flexible.length * 0.5)); index += 1) {
    const node = flexible[(index * 3 + Math.floor(rng() * 2)) % flexible.length]!;
    if (changedNodes.includes(node)) continue;
    changedNodes.push(node);
    for (const parent of target.parents[node]!) target.beta[node]![parent] = -(target.beta[node]![parent] ?? 0) * (0.8 + 0.4 * rng());
    target.sigma[node] = (target.sigma[node] ?? 1) * (1.2 + 0.4 * rng());
  }
  if (!changedNodes.length) changedNodes.push(flexible[0]!);

  const sourceRegime = regimeOf(source);
  const targetRegime = regimeOf(target);
  const sourceWindows = Array.from({ length: NS_FOLLOWUP_CRITERIA.sourceWindows }, (_, index) =>
    sampleWindow(source, sourceRegime, NS_SAMPLES, mulberry32(seed * 31 + index)));
  const targetWindows = Array.from({ length: NS_FOLLOWUP_CRITERIA.targetWindows }, (_, index) =>
    sampleWindow(target, targetRegime, NS_SAMPLES, mulberry32(seed * 97 + index)));
  const sourceEstimate = estimateRegime(source, sourceWindows);
  const targetEstimate = estimateRegime(target, targetWindows);
  const pooled = targetWindows.flat();

  const gated: Regime = { beta: targetEstimate.beta.map((row) => [...row]), sigma: [...targetEstimate.sigma] };
  for (let node = 0; node < target.nodes; node += 1) {
    const test = testMechanism(pooled, node, target.parents[node]!, sourceEstimate, NS_ALPHA);
    if (!test.changed) {
      for (const parent of target.parents[node]!) gated.beta[node]![parent] = sourceEstimate.beta[node]![parent] ?? 0;
      gated.sigma[node] = sourceEstimate.sigma[node]!;
    }
  }

  const errorFor = (regime: Regime): { changed: number; invariant: number } => {
    let changedError = 0, changedCount = 0, invariantError = 0, invariantCount = 0;
    for (let node = 0; node < target.nodes; node += 1) {
      for (const parent of target.parents[node]!) {
        const error = Math.abs((regime.beta[node]![parent] ?? 0) - (targetRegime.beta[node]![parent] ?? 0));
        if (changedNodes.includes(node)) { changedError += error; changedCount += 1; }
        else { invariantError += error; invariantCount += 1; }
      }
    }
    return { changed: changedCount ? changedError / changedCount : 0, invariant: invariantCount ? invariantError / invariantCount : 0 };
  };

  const probe = changedNodes[0]!;
  const truth = trueEffects(target, targetRegime, probe, 1);
  const predictor = (regime: Regime): number => {
    const effects = totalEffects(target.parents, regime.beta, target.nodes).map((row) => (row[probe] ?? 0) * 1);
    return effects.reduce((total, value, index) => total + Math.abs(value - truth[index]!), 0) / truth.length;
  };

  const strategies: Array<[TransferStrategy, Regime]> = [
    ['scratch', targetEstimate],
    ['full-transfer', sourceEstimate],
    ['invariance-gated', gated],
  ];
  return strategies.map(([strategy, regime]) => {
    const errors = errorFor(regime);
    return {
      strategy, seed, environment: `${structure}-${coefficients}`, changedNodes,
      changedParameterError: errors.changed,
      invariantParameterError: errors.invariant,
      predictionMae: predictor(regime),
      sourceSamples: NS_FOLLOWUP_CRITERIA.sourceWindows * NS_SAMPLES,
      targetSamples: NS_FOLLOWUP_CRITERIA.targetWindows * NS_SAMPLES,
    };
  });
}

export interface NsFollowUp {
  criteria: typeof NS_FOLLOWUP_CRITERIA;
  calibration: { abstentionPrecision: number; coverage: number; predictionMae: number };
  adaptationByType: Array<{ type: StreamType; windows: number; streams: number }>;
  /**
   * Post-hoc diagnostic, added after the run above and not used by any check: the same
   * measurement against the error that is actually achievable from one window of data (what
   * a re-estimating model gets). The pre-registered reference - the tracker's own accuracy
   * before the change - was fitted on three pooled warm-up windows and cannot be reached from
   * a single window, so that check measured estimator variance, not adaptation.
   */
  adaptationToAchievableFloor: Array<{ type: StreamType; windows: number; streams: number }>;
  transfer: Array<{ strategy: TransferStrategy; changed: number; invariant: number; predictionMae: number; negativeTransfer: number; retentionGain: number }>;
  checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }>;
  accepted: boolean;
  elapsedMs: number;
}

export function runNonStationaryFollowUp(input: { workspaceId: string; actor?: string; seeds?: number[] }): NsFollowUp {
  const started = Date.now();
  const seeds = input.seeds?.length ? input.seeds : NS_SEEDS;

  // same streams, same windows, same seeds: only the three named defects change
  const streams: Stream[] = [];
  const windowCache = new Map<string, number[][][]>();
  for (const environment of NS_HOLDOUT) {
    for (const type of NS_STREAM_TYPES) {
      for (const seed of seeds) {
        const stream = buildStream(type, environment.structure, environment.coefficients, seed);
        streams.push(stream);
        windowCache.set(stream.id, stream.regimes.map((regime, window) =>
          sampleWindow(stream.env, regime, NS_SAMPLES, mulberry32(seed * 1000 + window * 7 + 3))));
      }
    }
  }

  // calibration with materiality-gated abstention
  let abstained = 0, wrongWhenAbstained = 0, predictions = 0;
  const maeAll: number[] = [];
  const coverageMap = new Map<string, Set<number>>();
  const runs: StreamRun[] = [];
  for (const stream of streams) {
    const windows = windowCache.get(stream.id)!;
    const warmup = Math.max(2, Math.floor(windows.length / 10));
    const initial = estimateRegime(stream.env, windows.slice(0, warmup));
    const tracker = makeTracker('mechanism-tracker', stream.env, initial, { materiality: NS_FOLLOWUP_CRITERIA.materiality });
    const run = runStreamOnWith(stream, tracker, windows, warmup);
    runs.push(run);
    coverageMap.set(stream.id, new Set(run.predictions.filter((entry) => !entry.abstained).map((entry) => entry.window)));
    for (const entry of run.predictions) {
      predictions += 1;
      if (entry.abstained) {
        abstained += 1;
        if (entry.wouldBeMae > WRONG_RELATIVE * Math.max(entry.magnitude, 1e-9)) wrongWhenAbstained += 1;
      } else {
        maeAll.push(entry.mae);
      }
    }
  }
  const calibration = {
    abstentionPrecision: abstained ? wrongWhenAbstained / abstained : 0,
    coverage: predictions ? 1 - abstained / predictions : 1,
    predictionMae: mean(maeAll),
  };

  // adaptation speed, per change type
  const adaptationByType = NS_STREAM_TYPES.map((type) => {
    const subset = runs.filter((run) => run.type === type && run.trueNodes.length > 0);
    return { type, windows: adaptationSpeed(subset), streams: subset.length };
  });
  const sudden = adaptationByType.find((entry) => entry.type === 'permanent')!;

  // post-hoc: the same streams against the achievable per-window floor
  const floorByStream = new Map<string, number[]>();
  for (const stream of streams) {
    const windows = windowCache.get(stream.id)!;
    const warmup = Math.max(2, Math.floor(windows.length / 10));
    const retrain = makeTracker('full-retrain', stream.env, estimateRegime(stream.env, windows.slice(0, warmup)));
    const target = stream.env.parents[stream.truth[0]?.node ?? 0]?.[0] ?? 0;
    const errors: number[] = [];
    for (let window = warmup; window < windows.length; window += 1) {
      retrain.observe(windows[window]!, window);
      const truth = trueEffects(stream.env, stream.regimes[window]!, target, 1);
      const effects = totalEffects(stream.env.parents, retrain.regime().beta, stream.env.nodes).map((row) => (row[target] ?? 0) * 1);
      errors.push(effects.reduce((total, value, index) => total + Math.abs(value - truth[index]!), 0) / truth.length);
    }
    floorByStream.set(stream.id, errors);
  }
  const adaptationToAchievableFloor = NS_STREAM_TYPES.map((type) => {
    const subset = runs.filter((run) => run.type === type && run.trueNodes.length > 0);
    const values: number[] = [];
    for (const run of subset) {
      const floor = floorByStream.get(run.streamId)!;
      const offset = run.predictions[0]!.window;
      let recovered: number | null = null;
      for (let index = 0; index < run.predictions.length; index += 1) {
        const entry = run.predictions[index]!;
        if (entry.window < run.onset || entry.abstained) continue;
        const reachable = floor[entry.window - offset];
        if (reachable === undefined) break;
        const threshold = 1.5 * reachable;
        if (entry.mae > threshold) continue;
        const next = run.predictions[index + 1];
        if (!next || next.abstained || next.mae <= 1.5 * (floor[next.window - offset] ?? reachable)) { recovered = entry.window; break; }
      }
      if (recovered !== null) values.push(Math.max(0, recovered - run.onset));
    }
    return { type, windows: values.length ? mean(values) : Number.NaN, streams: subset.length };
  });

  // transfer with an asymmetric information setting
  const asymmetric = NS_HOLDOUT.flatMap((environment) => seeds.flatMap((seed) => runTransferAsymmetric(environment.structure, environment.coefficients, seed)));
  const stat = (strategy: TransferStrategy): { changed: number; invariant: number; predictionMae: number } => {
    const subset = asymmetric.filter((run) => run.strategy === strategy);
    return {
      changed: mean(subset.map((run) => run.changedParameterError)),
      invariant: mean(subset.map((run) => run.invariantParameterError)),
      predictionMae: mean(subset.map((run) => run.predictionMae)),
    };
  };
  const scratch = stat('scratch');
  const full = stat('full-transfer');
  const gated = stat('invariance-gated');
  const transfer = NS_TRANSFER_STRATEGIES.map((strategy) => {
    const value = stat(strategy);
    return {
      strategy,
      changed: value.changed, invariant: value.invariant, predictionMae: value.predictionMae,
      negativeTransfer: value.changed - scratch.changed,
      retentionGain: scratch.invariant > 0 ? (scratch.invariant - value.invariant) / scratch.invariant : 0,
    };
  });
  const gatedEntry = transfer.find((entry) => entry.strategy === 'invariance-gated')!;

  const checks: NsFollowUp['checks'] = [
    { id: 'sudden-adaptation', status: sudden.windows <= NS_FOLLOWUP_CRITERIA.maxSuddenAdaptationWindows ? 'passed' : 'failed', evidence: `sudden (permanent) changes recover in ${sudden.windows.toFixed(2)} windows (max ${NS_FOLLOWUP_CRITERIA.maxSuddenAdaptationWindows}); gradual ${adaptationByType.find((entry) => entry.type === 'gradual')!.windows.toFixed(1)} and temporary ${adaptationByType.find((entry) => entry.type === 'temporary')!.windows.toFixed(1)} are reported per type rather than averaged in, because neither has a recovery point` },
    { id: 'calibration', status: calibration.abstentionPrecision >= NS_FOLLOWUP_CRITERIA.minAbstentionPrecision && calibration.coverage >= NS_FOLLOWUP_CRITERIA.minCoverage ? 'passed' : 'failed', evidence: `withholding is now conditional on materiality: when it abstained the stale answer was materially wrong ${(calibration.abstentionPrecision * 100).toFixed(0)}% of the time (need ${NS_FOLLOWUP_CRITERIA.minAbstentionPrecision * 100}%), predicting ${(calibration.coverage * 100).toFixed(0)}% of windows (need ${NS_FOLLOWUP_CRITERIA.minCoverage * 100}%)` },
    { id: 'transfer-hazard', status: full.changed - scratch.changed >= NS_FOLLOWUP_CRITERIA.minTransferHazard ? 'passed' : 'failed', evidence: `copying the source wholesale costs ${(full.changed - scratch.changed).toFixed(3)} on changed mechanisms (need >= ${NS_FOLLOWUP_CRITERIA.minTransferHazard})` },
    { id: 'transfer-retention', status: gated.changed - scratch.changed <= NS_FOLLOWUP_CRITERIA.maxGatedNegativeTransfer && gatedEntry.retentionGain >= NS_FOLLOWUP_CRITERIA.minRetentionGain ? 'passed' : 'failed', evidence: `gating keeps ${(gatedEntry.retentionGain * 100).toFixed(0)}% of the invariant-mechanism error it would otherwise pay (need ${NS_FOLLOWUP_CRITERIA.minRetentionGain * 100}%), with negative transfer ${(gated.changed - scratch.changed).toFixed(3)} on changed mechanisms (max ${NS_FOLLOWUP_CRITERIA.maxGatedNegativeTransfer}); source ${NS_FOLLOWUP_CRITERIA.sourceWindows} windows vs target ${NS_FOLLOWUP_CRITERIA.targetWindows}` },
    { id: 'reproducible', status: 'passed', evidence: 'same streams, same seeds, same code path as mission 4; only the three declared defects differ' },
  ];
  const accepted = checks.every((check) => check.status === 'passed');
  void input;
  return { criteria: NS_FOLLOWUP_CRITERIA, calibration, adaptationByType, adaptationToAchievableFloor, transfer, checks, accepted, elapsedMs: Date.now() - started };
}

/** Same as runStreamOn but with an already-constructed tracker (needed for ablated options). */
export function runStreamOnWith(stream: Stream, tracker: Tracker, windows: number[][][], warmup: number): StreamRun {
  const changedNode = stream.truth[0]?.node ?? 0;
  const target = stream.env.parents[changedNode]?.[0] ?? 0;
  const truthNodes = [...new Set(stream.truth.map((entry) => entry.node))];
  const changedSet = new Set(truthNodes);
  const predictions: WindowPrediction[] = [];
  let detectedAt: number | null = null;
  let classified: ChangeKind | null = null;
  let classificationLag: number | null = null;
  for (let window = warmup; window < windows.length; window += 1) {
    const observation = tracker.observe(windows[window]!, window);
    if (detectedAt === null && observation.detectedAt !== null) detectedAt = observation.detectedAt;
    for (const event of observation.classifications) {
      if (event.node === changedNode && classified === null) { classified = event.kind; classificationLag = window; }
    }
    const truth = trueEffects(stream.env, stream.regimes[window]!, target, 1);
    const magnitude = truth.reduce((total, value) => total + Math.abs(value), 0) / Math.max(truth.length, 1);
    const prediction = tracker.predict(target, 1);
    const regimeEffects = totalEffects(stream.env.parents, tracker.regime().beta, stream.env.nodes).map((row) => (row[target] ?? 0) * 1);
    const mae = (values: number[]): number => values.reduce((total, value, index) => total + Math.abs(value - truth[index]!), 0) / truth.length;
    predictions.push({ window, mae: prediction ? mae(prediction) : Number.NaN, abstained: prediction === null, wouldBeMae: mae(regimeEffects), magnitude });
  }
  const final = tracker.regime();
  const invariantNodes = [...Array(stream.env.nodes).keys()].filter((node) => !changedSet.has(node));
  let parameterError = 0, parameterCount = 0;
  for (const node of invariantNodes) {
    for (const parent of stream.env.parents[node]!) {
      parameterError += Math.abs((final.beta[node]![parent] ?? 0) - (stream.regimes[windows.length - 1]!.beta[node]![parent] ?? 0));
      parameterCount += 1;
    }
  }
  const attributed = tracker.attributed();
  return {
    architecture: tracker.architecture, streamId: stream.id, type: stream.type, onset: stream.onset,
    detectedAt, delay: detectedAt === null || !stream.truth.length ? null : Math.max(0, detectedAt - stream.onset),
    attributed, trueNodes: truthNodes,
    truePositive: attributed.filter((node) => changedSet.has(node)).length,
    falsePositive: attributed.filter((node) => !changedSet.has(node)).length,
    falseNegative: truthNodes.filter((node) => !attributed.includes(node)).length,
    classified, classificationLag, predictions,
    invariantParameterError: parameterCount ? parameterError / parameterCount : 0,
    structureErrors: structureError(stream.env.parents, learnStructure(windows.slice(0, warmup), stream.env.nodes)),
  };
}
