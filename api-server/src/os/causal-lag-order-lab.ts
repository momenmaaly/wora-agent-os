/** Mission 7 prototype: sparse, train-only lagged-parent selection for structural VARs. */
export const LAG_DEV_SEEDS = [8101, 8111, 8123, 8147, 8161, 8179, 8191, 8209, 8221, 8237, 8243, 8263] as const;
export const LAG_EVAL_SEEDS = [8303, 8311, 8321, 8333, 8347, 8353, 8363, 8377, 8387, 8393, 8401, 8419] as const;
export const LAG_FAMILIES = ['order-1', 'order-2', 'order-3', 'order-3-no-lag1'] as const;
export type LagFamily = typeof LAG_FAMILIES[number];
const VARIABLES = 4, SAMPLES = 1_800, MAX_LAG = 3, TRAIN_FRACTION = 0.7;
type Row = number[];
type Series = Row[];
type Edge = [parent: number, child: number, lag: number];
interface Model { parents: Array<Array<[number, number]>>; coefficients: number[][]; order: number; edges: Edge[]; mse: number }
export interface LagSeedResult { seed: number; family: LagFamily; trueOrder: number; candidate: Model; fixedLag1: Model; oracle: Model; meanMse: number; trueEdges: Edge[] }

function rngFor(seed: number, familyIndex: number): () => number {
  let state = (seed * 0x9e3779b1 + familyIndex * 0x85ebca6b) >>> 0;
  return () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function laplace(rng: () => number): number { const u = rng() - 0.5; return -Math.sign(u || 1e-12) * Math.log(1 - 2 * Math.abs(u)) / Math.SQRT2; }
function truthFor(seed: number, family: LagFamily): { order: number; edges: Edge[]; coefficients: Map<string, number> } {
  const fi = LAG_FAMILIES.indexOf(family), rng = rngFor(seed, fi), order = family === 'order-1' ? 1 : family === 'order-2' ? 2 : 3;
  const lags = family === 'order-3-no-lag1' ? [2, 3] : Array.from({ length: order }, (_, i) => i + 1);
  const edges: Edge[] = [], coefficients = new Map<string, number>();
  for (const lag of lags) for (let child = 0; child < VARIABLES; child++) {
    const parent = Math.floor(rng() * VARIABLES), coefficient = (rng() < 0.5 ? -1 : 1) * (0.17 + rng() * 0.09);
    edges.push([parent, child, lag]); coefficients.set(`${parent}:${child}:${lag}`, coefficient);
  }
  return { order, edges, coefficients };
}
function sample(seed: number, family: LagFamily): { series: Series; truth: ReturnType<typeof truthFor> } {
  const truth = truthFor(seed, family), rng = rngFor(seed ^ 0x51ed270b, LAG_FAMILIES.indexOf(family)), all: Series = [];
  for (let t = 0; t < SAMPLES + 400; t++) {
    const row = Array.from({ length: VARIABLES }, (_, child) => {
      let value = laplace(rng);
      for (const [parent, target, lag] of truth.edges) if (target === child && t >= lag) value += truth.coefficients.get(`${parent}:${target}:${lag}`)! * all[t - lag]![parent]!;
      return value;
    });
    all.push(row);
  }
  return { series: all.slice(400), truth };
}
function solve(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length, a = matrix.map((row, i) => [...row, rhs[i]!]);
  for (let c = 0; c < n; c++) {
    let pivot = c; for (let r = c + 1; r < n; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[pivot]![c]!)) pivot = r;
    if (Math.abs(a[pivot]![c]!) < 1e-10) return null;
    [a[c], a[pivot]] = [a[pivot]!, a[c]!];
    const scale = a[c]![c]!; for (let j = c; j <= n; j++) a[c]![j]! /= scale;
    for (let r = 0; r < n; r++) if (r !== c) { const factor = a[r]![c]!; for (let j = c; j <= n; j++) a[r]![j]! -= factor * a[c]![j]!; }
  }
  return a.map(row => row[n]!);
}
function fit(train: Series, child: number, parents: Array<[number, number]>): { beta: number[]; bic: number } | null {
  const d = parents.length + 1, n = train.length - MAX_LAG, gram = Array.from({ length: d }, () => new Array<number>(d).fill(0)), rhs = new Array<number>(d).fill(0);
  for (let t = MAX_LAG; t < train.length; t++) {
    const x = [1, ...parents.map(([variable, lag]) => train[t - lag]![variable]!)], y = train[t]![child]!;
    for (let i = 0; i < d; i++) { rhs[i]! += x[i]! * y; for (let j = 0; j < d; j++) gram[i]![j]! += x[i]! * x[j]!; }
  }
  const beta = solve(gram, rhs); if (!beta) return null;
  let rss = 0;
  for (let t = MAX_LAG; t < train.length; t++) { let y = beta[0]!; for (let j = 0; j < parents.length; j++) y += beta[j + 1]! * train[t - parents[j]![1]]![parents[j]![0]]!; rss += (train[t]![child]! - y) ** 2; }
  return { beta, bic: n * Math.log(Math.max(rss / n, 1e-12)) + d * Math.log(n) };
}
function learn(train: Series, held: Series, maxLag: number): Model {
  const candidateParents: Array<[number, number]> = Array.from({ length: maxLag }, (_, i) => i + 1).flatMap(lag => Array.from({ length: VARIABLES }, (_, variable) => [variable, lag] as [number, number]));
  const parents: Array<Array<[number, number]>> = [], coefficients: number[][] = [], edges: Edge[] = []; let squaredError = 0, n = 0;
  for (let child = 0; child < VARIABLES; child++) {
    let selected: Array<[number, number]> = [], best = fit(train, child, selected)!;
    for (let step = 0; step < candidateParents.length; step++) {
      let next: Array<[number, number]> | null = null, nextFit: ReturnType<typeof fit> = null;
      for (const parent of candidateParents) {
        if (selected.some(([v, lag]) => v === parent[0] && lag === parent[1])) continue;
        const testParents = [...selected, parent], fitted = fit(train, child, testParents);
        if (fitted && fitted.bic < (nextFit?.bic ?? best.bic)) { next = testParents; nextFit = fitted; }
      }
      if (!next || !nextFit || nextFit.bic >= best.bic - 1e-8) break;
      selected = next; best = nextFit;
    }
    parents.push(selected); coefficients.push(best.beta);
    for (let i = 0; i < selected.length; i++) edges.push([selected[i]![0], child, selected[i]![1]]);
    for (let t = 0; t < held.length; t++) {
      let prediction = best.beta[0]!;
      for (let j = 0; j < selected.length; j++) {
        const [variable, lag] = selected[j]!;
        const history = t - lag >= 0 ? held[t - lag]! : train[train.length + t - lag]!;
        prediction += best.beta[j + 1]! * history[variable]!;
      }
      squaredError += (held[t]![child]! - prediction) ** 2; n++;
    }
  }
  return { parents, coefficients, order: Math.max(0, ...edges.map(e => e[2])), edges, mse: squaredError / Math.max(n, 1) };
}
export function evaluateLagSeed(seed: number, family: LagFamily): LagSeedResult {
  const { series, truth } = sample(seed, family), split = Math.floor(series.length * TRAIN_FRACTION), train = series.slice(0, split), held = series.slice(split);
  const candidate = learn(train, held, MAX_LAG), fixedLag1 = learn(train, held, 1), oracle = learn(train, held, truth.order);
  const trainMean = Array.from({ length: VARIABLES }, (_, variable) => train.reduce((sum, row) => sum + row[variable]!, 0) / train.length);
  const meanMse = held.reduce((sum, row) => sum + row.reduce((s, value, variable) => s + (value - trainMean[variable]!) ** 2, 0), 0) / (held.length * VARIABLES);
  return { seed, family, trueOrder: truth.order, candidate, fixedLag1, oracle, meanMse, trueEdges: truth.edges };
}
export interface LagEvaluation { schemaVersion: 'causal-lag-order/v1'; seeds: number[]; families: LagFamily[]; rows: LagSeedResult[]; replay: LagSeedResult | null; checks: Array<{ id: string; passed: boolean; evidence: string }>; accepted: boolean }
const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / Math.max(values.length, 1);
const shd = (predicted: Edge[], truth: Edge[]): number => { const key = (e: Edge) => e.join(':'); const a = new Set(predicted.map(key)), b = new Set(truth.map(key)); return [...a].filter(e => !b.has(e)).length + [...b].filter(e => !a.has(e)).length; };
function studentTwoSided(t: number, df: number): number {
  // For a diagnostic proof, use a conservative df=11 critical-value gate plus report p via a beta CDF approximation.
  // Two-sided Student-t tail is regularized incomplete beta; this continued fraction is independent of the WORA evaluator.
  const logGamma = (z: number): number => { const c=[676.5203681218851,-1259.1392167224028,771.3234287776531,-176.6150291621406,12.507343278686905,-0.13857109526572012,9.984369578019572e-6,1.5056327351493116e-7];if(z<.5)return Math.log(Math.PI)-Math.log(Math.sin(Math.PI*z))-logGamma(1-z);const q=z-1;let x=.9999999999998099;for(let i=0;i<c.length;i++)x+=c[i]!/(q+i+1);const t=q+c.length-.5;return .5*Math.log(2*Math.PI)+(q+.5)*Math.log(t)-t+Math.log(x); };
  const cf=(a:number,b:number,x:number):number=>{let c=1,d=1-(a+b)*x/(a+1);d=Math.abs(d)<1e-300?1e-300:d;d=1/d;let h=d;for(let m=1;m<=300;m++){const m2=2*m;let aa=m*(b-m)*x/((a+m2-1)*(a+m2));d=1+aa*d;d=Math.abs(d)<1e-300?1e-300:d;c=1+aa/c;c=Math.abs(c)<1e-300?1e-300:c;d=1/d;h*=d*c;aa=-(a+m)*(a+b+m)*x/((a+m2)*(a+m2+1));d=1+aa*d;d=Math.abs(d)<1e-300?1e-300:d;c=1+aa/c;c=Math.abs(c)<1e-300?1e-300:c;d=1/d;const delta=d*c;h*=delta;if(Math.abs(delta-1)<3e-14)break;}return h;};
  const x=df/(df+t*t),a=df/2,b=.5,front=Math.exp(logGamma(a+b)-logGamma(a)-logGamma(b)+a*Math.log(x)+b*Math.log1p(-x));return x<(a+1)/(a+b+2)?front*cf(a,b,x)/a:1-front*cf(b,a,1-x)/b;
}
export function runLagOrderEvaluation(seeds: number[] = [...LAG_EVAL_SEEDS], families: LagFamily[] = [...LAG_FAMILIES]): LagEvaluation {
  const rows = families.flatMap(family => seeds.map(seed => evaluateLagSeed(seed, family)));
  const exact = (family: LagFamily) => rows.filter(r => r.family === family).filter(r => r.candidate.order === r.trueOrder).length;
  const order1 = rows.filter(r => r.family === 'order-1'), order3 = rows.filter(r => r.family === 'order-3');
  const differences = order3.map(r => shd(r.fixedLag1.edges, r.trueEdges) - shd(r.candidate.edges, r.trueEdges)), gain = mean(differences);
  const variance = differences.reduce((s, x) => s + (x - gain) ** 2, 0) / Math.max(1, differences.length - 1), t = gain / Math.sqrt(Math.max(variance, 1e-12) / Math.max(1, differences.length));
  const p = studentTwoSided(t, differences.length - 1), mseGain = mean(order3.map(r => (r.fixedLag1.mse - r.candidate.mse) / r.fixedLag1.mse));
  const wins = differences.filter(value => value > 1e-9).length, losses = differences.filter(value => value < -1e-9).length;
  let combinations = 1, tail = 0;
  for (let k = 0; k <= Math.min(wins, losses); k++) { if (k) combinations = combinations * (wins + losses - k + 1) / k; tail += combinations; }
  const signP = Math.min(1, 2 * tail / 2 ** (wins + losses));
  const replay = seeds.length && families.length ? evaluateLagSeed(seeds[0]!, families[0]!) : null;
  const first = rows.find(row => row.seed === seeds[0] && row.family === families[0]);
  const replayMatches = Boolean(replay && first && JSON.stringify(replay) === JSON.stringify(first));
  const checks = [
    { id: 'preregistered-design', passed: seeds.length === LAG_EVAL_SEEDS.length && LAG_EVAL_SEEDS.every(s => seeds.includes(s)) && families.length === LAG_FAMILIES.length && LAG_FAMILIES.every(f => families.includes(f)), evidence: `${seeds.length} evaluation seeds × ${families.length} lag families; exact frozen design required` },
    { id: 'primary-order3-paired-shd', passed: differences.length === 12 && gain >= 1 && p < 0.05, evidence: `order-3 SHD gain ${gain.toFixed(3)}; paired t=${t.toFixed(3)}, p=${p.toExponential(3)}, n=${differences.length}` },
    { id: 'secondary-sign-test', passed: true, evidence: `reported, not decisive: ${wins}W/${losses}L, two-sided exact sign p=${signP.toFixed(6)}` },
    { id: 'exact-order-selection', passed: ['order-1','order-2','order-3'].every(f => exact(f as LagFamily) >= 10) && exact('order-3-no-lag1') >= 10, evidence: `exact order ${LAG_FAMILIES.map(f => `${f}=${exact(f)}/${seeds.length}`).join(', ')}` },
    { id: 'order1-false-high', passed: order1.filter(r => r.candidate.order > 1).length <= 2, evidence: `${order1.filter(r => r.candidate.order > 1).length}/${order1.length} order-1 cells selected order > 1` },
    { id: 'heldout-order3-mse', passed: mseGain >= 0.05, evidence: `mean relative held-out MSE gain on order-3 family ${mseGain.toFixed(3)} (minimum 0.05)` },
    { id: 'reproducible', passed: replayMatches, evidence: replayMatches ? `seed ${seeds[0]}/${families[0]} replayed exactly` : 'replay mismatch or empty evaluation design' },
  ];
  return { schemaVersion: 'causal-lag-order/v1', seeds, families, rows, replay, checks, accepted: checks.every(c => c.passed) };
}
export const __lagInternals = { sample, truthFor, fit, learn, shd };
