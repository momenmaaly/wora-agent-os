/**
 * WORA Personal — Mission 6: causal representation discovery.
 *
 * Offline, CPU-only research evaluator for discovering an observable causal basis
 * and lag graph from multivariate time series. See docs/causal/12-representation-discovery-charter.md
 * for the frozen question, families, seeds and acceptance criteria. A passing
 * synthetic result is not a claim of general-purpose causal discovery.
 */
import { audit, getOsDb, newId, nowIso } from './db.js';
import { recordKnowledge } from './knowledge.js';
import { getActiveMasterMission, listMasterMissions, recordMasterEvent } from './mission-runtime.js';
import { gaussian, mulberry32 } from './causal-lab.js';

type Matrix = number[][];
type Edge = [number, number];

export const REP_SCHEMA_VERSION = '1.0';
export const REP_OBJECTIVE_TITLE = 'Causal representation discovery';
export const REP_MILESTONE_TITLE = 'Latent variables and lag structure recovered from mixed observations';
export const REP_SEEDS = [3001, 3011, 3019, 3023, 3037, 3041, 3049, 3059, 3061, 3067, 3079, 3083];
export const REP_DEV_SEEDS = [7001, 7019, 7027, 7043, 7057, 7069, 7079, 7103, 7121, 7151, 7177, 7193];
export const REP_LATENT = 5;
export const REP_SAMPLES = 1_500;
export const REP_MIN_UNSUPPORTED_SEEDS = 10;
export const REP_ABSTENTION_PENALTY = REP_LATENT * REP_LATENT;
export const REP_NONLINEAR_THRESHOLD = 0.12;
export const REP_NONLINEAR_VALIDATION_THRESHOLD = 0.11;
/** Development-calibrated upper tail guard against severe nonlinear innovation distortion. */
export const REP_EXTREME_KURTOSIS_THRESHOLD = 10;
export const REP_INDEPENDENCE_ALPHA = 0.01;
export const REP_OBSERVED_BASIS_ALPHA = 0.024;
export const REP_TRAIN_FRACTION = 0.4;
export type RepFamily = 'identity-control' | 'permuted-scaled' | 'orthogonal-mix' | 'triangular-mix' | 'tall-mix' | 'rank-deficient' | 'gaussian-mix' | 'nonlinear-mix';
export const REP_FAMILIES: RepFamily[] = ['identity-control', 'permuted-scaled', 'orthogonal-mix', 'triangular-mix', 'tall-mix', 'rank-deficient', 'gaussian-mix', 'nonlinear-mix'];
export const REP_SUPPORTED_FAMILIES: RepFamily[] = ['identity-control', 'permuted-scaled', 'orthogonal-mix', 'triangular-mix', 'tall-mix'];
export const REP_UNSUPPORTED_FAMILIES: RepFamily[] = ['rank-deficient', 'gaussian-mix', 'nonlinear-mix'];
export type GraphKind = 'chain' | 'fork' | 'collider' | 'diamond' | 'dense';
const GRAPH_KINDS: GraphKind[] = ['chain', 'fork', 'collider', 'diamond', 'dense'];

export const REP_CRITERIA = {
  minSeeds: 12,
  alpha: 0.05,
  primary: 'paired t-test per seed, SHD(recovered) vs SHD(observed-channels), alpha = 0.05',
  minMeanShdGainVsObserved: 1,
  maxGapToTrueVariables: 1.5,
  identityMaxAbsShdDiff: 0.25,
  identityMinExactCountSeeds: 10,
  minUnsupportedRefusedSeeds: REP_MIN_UNSUPPORTED_SEEDS,
  unsupportedWrongGraphsAllowed: 0,
  minExactCountSeedsPerFamily: 8,
  reproducible: 'same seeds and code path, no network or GPU',
} as const;

export interface RepGraph { kind: GraphKind; latent: number; a: Matrix; lagEdges: Edge[] }
export interface RepInstance {
  seed: number; family: RepFamily; graph: GraphKind; lag: RepGraph; latent: number; observed: number;
  mixing: Matrix; trueLatent: Matrix; observedSeries: Matrix;
  interventions: Array<{ latentTarget: number; latentRows: Matrix; observedRows: Matrix }>;
}
export interface RepRecovery {
  supported: boolean; reason: string; kind: 'observed' | 'ica' | 'none'; k: number;
  unmixing: Matrix | null; latentSeries: Matrix | null; independenceP: number; gaussianity: number; elapsedMs: number;
}
export interface RepArmResult {
  arm: 'observed' | 'pca' | 'true' | 'recovered'; shd: number | null; count: number; countError: number;
  lagError: number | null; supported: boolean; scored: boolean; refusalReason?: string;
  interventionTargets?: number[][];
}
export interface RepSeedResult {
  seed: number; family: RepFamily; graph: GraphKind; trueCount: number; recoveredCount: number | null;
  supported: boolean; refusalReason: string; recoveryKind: RepRecovery['kind']; arms: RepArmResult[]; elapsedMs: number;
}
export interface RepCheck { id: string; status: 'passed' | 'failed'; evidence: string }
export interface RepEvaluation {
  id: string; workspaceId: string; schemaVersion: string; commit: string; seeds: number[]; families: RepFamily[];
  criteria: typeof REP_CRITERIA; perSeed: RepSeedResult[];
  contrasts: Array<{ family: RepFamily; candidateShd: number; baselineShd: number; meanGain: number; wins: number; losses: number; ties: number; signTestP: number; pairedT: number; pairedP: number }>;
  perFamily: Array<{ family: RepFamily; recoveredShd: number | null; observedShd: number; pcaShd: number; trueShd: number; countExact: number; seeds: number; unsupportedRate: number }>;
  falsifier: { family: RepFamily; meanAbsDiff: number; exactCountSeeds: number; seeds: number; passed: boolean };
  refusal: Array<{ family: RepFamily; refused: number; seeds: number; wrongGraphs: number }>;
  recoveredCountError: number; lagError: number; gapToTrue: number; checks: RepCheck[]; accepted: boolean;
  native: boolean; externalModelRequired: boolean; recordedKnowledge: string[];
  masterLink: { linked: boolean; masterId: string | null; objectiveId: string | null; milestoneId: string | null; reason: string };
  createdAt: string; elapsedMs: number;
}

const zeros = (r: number, c: number): Matrix => Array.from({ length: r }, () => new Array<number>(c).fill(0));
const identity = (n: number): Matrix => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => Number(i === j)));
const transpose = (a: Matrix): Matrix => a[0]!.map((_, j) => a.map((row) => row[j]!));
const matVec = (a: Matrix, x: number[]): number[] => a.map((row) => row.reduce((s, v, j) => s + v * x[j]!, 0));
const matMul = (a: Matrix, b: Matrix): Matrix => {
  const bt = transpose(b);
  return a.map((row) => bt.map((col) => row.reduce((s, v, j) => s + v * col[j]!, 0)));
};
const meanRows = (rows: Matrix): number[] => rows[0]!.map((_, j) => rows.reduce((s, row) => s + row[j]!, 0) / rows.length);
const center = (rows: Matrix, mean: number[]): Matrix => rows.map((row) => row.map((v, j) => v - mean[j]!));
const covariance = (rows: Matrix): Matrix => {
  const m = meanRows(rows), x = center(rows, m), n = rows.length;
  const out = zeros(m.length, m.length);
  for (const row of x) for (let i = 0; i < m.length; i++) for (let j = i; j < m.length; j++) out[i]![j]! += row[i]! * row[j]! / n;
  for (let i = 0; i < m.length; i++) for (let j = 0; j < i; j++) out[i]![j] = out[j]![i]!;
  return out;
};

function solveLinear(a: Matrix, b: number[]): number[] | null {
  const n = b.length, m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    if (Math.abs(m[pivot]![col]!) < 1e-13) return null;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    const d = m[col]![col]!;
    for (let j = col; j <= n; j++) m[col]![j]! /= d;
    for (let row = 0; row < n; row++) if (row !== col) {
      const f = m[row]![col]!;
      for (let j = col; j <= n; j++) m[row]![j]! -= f * m[col]![j]!;
    }
  }
  return m.map((row) => row[n]!);
}

function symEig(input: Matrix): { values: number[]; vectors: Matrix } {
  const n = input.length, a = input.map((row) => [...row]), v = identity(n);
  for (let iter = 0; iter < 80 * n * n; iter++) {
    let p = 0, q = 1, max = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.abs(a[i]![j]!) > max) { max = Math.abs(a[i]![j]!); p = i; q = j; }
    if (max < 1e-12) break;
    const phi = 0.5 * Math.atan2(2 * a[p]![q]!, a[q]![q]! - a[p]![p]!);
    const c = Math.cos(phi), s = Math.sin(phi);
    const app = c*c*a[p]![p]! - 2*s*c*a[p]![q]! + s*s*a[q]![q]!;
    const aqq = s*s*a[p]![p]! + 2*s*c*a[p]![q]! + c*c*a[q]![q]!;
    for (let k = 0; k < n; k++) if (k !== p && k !== q) {
      const akp = a[k]![p]!, akq = a[k]![q]!;
      a[k]![p] = a[p]![k] = c*akp-s*akq;
      a[k]![q] = a[q]![k] = s*akp+c*akq;
    }
    a[p]![p] = app; a[q]![q] = aqq; a[p]![q] = a[q]![p] = 0;
    for (let k = 0; k < n; k++) { const vip = v[k]![p]!, viq = v[k]![q]!; v[k]![p] = c*vip-s*viq; v[k]![q] = s*vip+c*viq; }
  }
  return { values: a.map((row, i) => row[i]!), vectors: v };
}

function invert(a: Matrix): Matrix | null {
  const n = a.length, out = zeros(n, n);
  for (let j = 0; j < n; j++) { const e = new Array<number>(n).fill(0); e[j] = 1; const x = solveLinear(a, e); if (!x) return null; for (let i = 0; i < n; i++) out[i]![j] = x[i]!; }
  return out;
}

interface VarFit { m: Matrix; intercept: number[]; residuals: Matrix }
function fitVar(rows: Matrix): VarFit | null {
  if (rows.length < 4) return null;
  const k = rows[0]!.length, n = rows.length - 1, x = rows.slice(0, n), y = rows.slice(1);
  const xm = meanRows(x), ym = meanRows(y), xc = center(x, xm), yc = center(y, ym);
  const gram = zeros(k, k), cross = zeros(k, k);
  for (let t = 0; t < n; t++) for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) gram[i]![j]! += xc[t]![i]! * xc[t]![j]!;
    for (let j = 0; j < k; j++) cross[i]![j]! += xc[t]![i]! * yc[t]![j]!;
  }
  const scale = Math.max(gram.reduce((s, row, i) => s + Math.abs(row[i]!), 0) / k, 1);
  for (let i = 0; i < k; i++) gram[i]![i]! += scale * 1e-9;
  const m = zeros(k, k);
  for (let child = 0; child < k; child++) {
    const beta = solveLinear(gram, cross.map((row) => row[child]!));
    if (!beta) return null;
    for (let parent = 0; parent < k; parent++) m[child]![parent] = beta[parent]!;
  }
  const intercept = ym.map((v, child) => v - m[child]!.reduce((s, b, parent) => s + b * xm[parent]!, 0));
  const residuals = y.map((row, t) => row.map((value, child) => value - intercept[child]! - matVec(m, x[t]!)[child]!));
  return { m, intercept, residuals };
}

function whiten(rows: Matrix, k: number): { w: Matrix; values: number[] } | null {
  const eig = symEig(covariance(rows));
  const order = eig.values.map((x, i) => [x, i] as const).sort((a, b) => b[0] - a[0]).slice(0, k);
  if (order.length !== k || order.some(([x]) => x <= 1e-12)) return null;
  return { w: order.map(([value, idx]) => eig.vectors.map((row) => row[idx]! / Math.sqrt(value))), values: order.map(([x]) => x) };
}

function symmetricDecorrelate(w: Matrix): Matrix {
  const gram = matMul(w, transpose(w)), eig = symEig(gram), n = w.length;
  const invsqrt = zeros(n, n);
  for (let j = 0; j < n; j++) {
    const value = Math.max(eig.values[j]!, 1e-12), factor = 1 / Math.sqrt(value);
    for (let i = 0; i < n; i++) for (let r = 0; r < n; r++) invsqrt[i]![r]! += eig.vectors[i]![j]! * factor * eig.vectors[r]![j]!;
  }
  return matMul(invsqrt, w);
}
function fastIca(rows: Matrix, k: number, rng: () => number, iterations = 200): Matrix {
  let w = symmetricDecorrelate(Array.from({ length: k }, () => Array.from({ length: k }, () => gaussian(rng))));
  for (let iter = 0; iter < iterations; iter++) {
    const next = zeros(k, k), gp = new Array<number>(k).fill(0);
    for (const row of rows) {
      const z = matVec(w, row);
      for (let i = 0; i < k; i++) {
        const g = Math.tanh(z[i]!); gp[i]! += 1 - g*g;
        for (let j = 0; j < k; j++) next[i]![j]! += g * row[j]! / rows.length;
      }
    }
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) next[i]![j]! -= gp[i]! / rows.length * w[i]![j]!;
    const candidate = symmetricDecorrelate(next);
    let delta = 0;
    for (let i = 0; i < k; i++) delta = Math.max(delta, Math.abs(Math.abs(candidate[i]!.reduce((s, x, j) => s + x*w[i]![j]!, 0)) - 1));
    w = candidate;
    if (delta < 1e-7) break;
  }
  return w;
}
function dependenceStatistic(rows: Matrix): number {
  const n = rows.length, k = rows[0]!.length, means = meanRows(rows);
  let max = 0;
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
    let c = 0, cross = 0;
    for (let t = 0; t < n; t++) { const a = rows[t]![i]!-means[i]!, b = rows[t]![j]!-means[j]!; c += a*b; cross += a*a*b*b; }
    c /= n; cross = cross/n - 1 - 2*c*c; max = Math.max(max, Math.abs(c), Math.abs(cross));
  }
  return max;
}
function independenceGate(rows: Matrix, rng: () => number, permutations = 99, alpha = REP_INDEPENDENCE_ALPHA): { pValue: number; independent: boolean; statistic: number } {
  const observed = dependenceStatistic(rows), columns = rows[0]!.map((_, j) => rows.map((r) => r[j]!));
  let exceed = 0;
  for (let p = 0; p < permutations; p++) {
    const shuffled = columns.map((column) => { const c = [...column]; for (let i=c.length-1;i>0;i--) {const j=Math.floor(rng()*(i+1));[c[i],c[j]]=[c[j]!,c[i]!];} return c; });
    const sample = rows.map((_, t) => shuffled.map((c) => c[t]!));
    if (dependenceStatistic(sample) >= observed) exceed++;
  }
  const pValue = (exceed + 1) / (permutations + 1);
  return { pValue, independent: pValue > alpha, statistic: observed };
}
function maxKurtosis(rows: Matrix): number {
  const mean = meanRows(rows); let max = 0;
  for (let j=0;j<mean.length;j++) { let v=0,f=0; for(const row of rows){const d=row[j]!-mean[j]!;v+=d*d;f+=d**4;} v/=rows.length;f/=rows.length;max=Math.max(max,Math.abs(f/(v*v)-3)); }
  return max;
}
function corrAbs(a:number[],b:number[]):number {
  const ma=a.reduce((s,x)=>s+x,0)/a.length, mb=b.reduce((s,x)=>s+x,0)/b.length; let xy=0,aa=0,bb=0;
  for(let i=0;i<a.length;i++){const x=a[i]!-ma,y=b[i]!-mb;xy+=x*y;aa+=x*x;bb+=y*y;} return Math.abs(xy/Math.sqrt(aa*bb||1e-12));
}
function maxLevelResidualDependence(rows: Matrix): number {
  const fit=fitVar(rows); if(!fit)return 0; let max=0;
  for(let j=0;j<rows[0]!.length;j++){const a=rows.slice(0,fit.residuals.length).map(r=>r[j]!**2),b=fit.residuals.map(r=>r[j]!**2);max=Math.max(max,corrAbs(a,b));} return max;
}
function hasDuplicateChannels(rows: Matrix): boolean {
  for(let a=0;a<rows[0]!.length;a++)for(let b=a+1;b<rows[0]!.length;b++){let d=0,m=1;for(const r of rows){d=Math.max(d,Math.abs(r[a]!-r[b]!));m=Math.max(m,Math.abs(r[a]!),Math.abs(r[b]!));}if(d<=1e-12*m)return true;}return false;
}

export function recoverRepresentation(observed: Matrix, seed: number): RepRecovery {
  const started=Date.now(), fullFit=fitVar(observed);
  if(!fullFit)return {supported:false,reason:'VAR fit failed',kind:'none',k:0,unmixing:null,latentSeries:null,independenceP:0,gaussianity:0,elapsedMs:Date.now()-started};
  const eig=symEig(covariance(fullFit.residuals)).values.sort((a,b)=>b-a);
  const k=eig.filter((x)=>x>Math.max(eig[0]!,1e-12)*1e-8).length;
  if(hasDuplicateChannels(observed))return {supported:false,reason:'exact duplicate observed channels make the underlying latent dimension unidentifiable',kind:'none',k,unmixing:null,latentSeries:null,independenceP:0,gaussianity:0,elapsedMs:Date.now()-started};
  if(k<1)return {supported:false,reason:'the observed innovation covariance has zero numerical rank',kind:'none',k:0,unmixing:null,latentSeries:null,independenceP:0,gaussianity:0,elapsedMs:Date.now()-started};
  const split=Math.floor(observed.length*REP_TRAIN_FRACTION), nonlinear=maxLevelResidualDependence(observed), validationNonlinear=maxLevelResidualDependence(observed.slice(split));
  if(nonlinear>REP_NONLINEAR_THRESHOLD||validationNonlinear>REP_NONLINEAR_VALIDATION_THRESHOLD)return {supported:false,reason:`nonlinear level/residual dependence ${nonlinear.toFixed(3)}/${validationNonlinear.toFixed(3)} exceeds limits ${REP_NONLINEAR_THRESHOLD}/${REP_NONLINEAR_VALIDATION_THRESHOLD}`,kind:'none',k,unmixing:null,latentSeries:null,independenceP:0,gaussianity:0,elapsedMs:Date.now()-started};
  const training=observed.slice(0,split),validation=observed.slice(split),tf=fitVar(training),vf=fitVar(validation);
  if(!tf||!vf)return {supported:false,reason:'training/validation VAR fit failed',kind:'none',k,unmixing:null,latentSeries:null,independenceP:0,gaussianity:0,elapsedMs:Date.now()-started};
  const white=whiten(tf.residuals,k); if(!white)return {supported:false,reason:'innovation whitening failed',kind:'none',k,unmixing:null,latentSeries:null,independenceP:0,gaussianity:0,elapsedMs:Date.now()-started};
  const gaussianity=maxKurtosis(fullFit.residuals.map((r)=>matVec(white.w,r)));
  if(gaussianity<0.4)return {supported:false,reason:'Gaussian innovations: a linear basis is not identifiable',kind:'none',k,unmixing:null,latentSeries:null,independenceP:0,gaussianity,elapsedMs:Date.now()-started};
  if(gaussianity>REP_EXTREME_KURTOSIS_THRESHOLD)return {supported:false,reason:`innovation kurtosis ${gaussianity.toFixed(2)} exceeds the development-calibrated extreme-tail limit ${REP_EXTREME_KURTOSIS_THRESHOLD}; a linear innovation model is not trusted`,kind:'none',k,unmixing:null,latentSeries:null,independenceP:0,gaussianity,elapsedMs:Date.now()-started};
  if(observed[0]!.length===k){const gate=independenceGate(vf.residuals,mulberry32(seed*53+17),199,REP_OBSERVED_BASIS_ALPHA);if(gate.independent)return {supported:true,reason:'held-out observed-channel innovations are independent; preserve observed basis',kind:'observed',k,unmixing:identity(k),latentSeries:observed,independenceP:gate.pValue,gaussianity,elapsedMs:Date.now()-started};}
  const whiteTrain=tf.residuals.map((r)=>matVec(white.w,r)); let best:{w:Matrix;stat:number}|null=null;
  for(let start=0;start<5;start++){const rot=fastIca(whiteTrain,k,mulberry32(seed*17+3+start*101));const w=matMul(rot,white.w);const z=training.map((r)=>matVec(w,r));const f=fitVar(z);if(!f)continue;const stat=dependenceStatistic(f.residuals);if(!best||stat<best.stat)best={w,stat};}
  if(!best)return {supported:false,reason:'ICA produced no training candidate',kind:'none',k,unmixing:null,latentSeries:null,independenceP:0,gaussianity,elapsedMs:Date.now()-started};
  const vz=validation.map((r)=>matVec(best!.w,r)),vfz=fitVar(vz);const gate=vfz?independenceGate(vfz.residuals,mulberry32(seed*41+7),199):{pValue:0,independent:false,statistic:0};
  if(!gate.independent)return {supported:false,reason:'held-out ICA innovations failed the independent permutation gate',kind:'none',k,unmixing:null,latentSeries:null,independenceP:gate.pValue,gaussianity,elapsedMs:Date.now()-started};
  return {supported:true,reason:'held-out innovations pass independence after ICA up to permutation and scale',kind:'ica',k,unmixing:best.w,latentSeries:observed.map((r)=>matVec(best!.w,r)),independenceP:gate.pValue,gaussianity,elapsedMs:Date.now()-started};
}

function graphDefinition(kind:GraphKind,k:number):Edge[]{switch(kind){case'chain':return Array.from({length:k-1},(_,i)=>[i,i+1]);case'fork':return [[0,1],[0,2],[1,3],[2,4]];case'collider':return [[0,2],[1,2],[2,3],[3,4]];case'diamond':return [[0,1],[0,2],[1,3],[2,3],[3,4]];case'dense':return [[0,1],[0,2],[0,3],[1,2],[1,3],[2,3],[2,4],[3,4]];}}
function buildGraph(kind:GraphKind,k:number,rng:()=>number):RepGraph{
  const perm=[...Array(k).keys()];for(let i=k-1;i>0;i--){const j=Math.floor(rng()*(i+1));[perm[i],perm[j]]=[perm[j]!,perm[i]!];}
  const a=zeros(k,k);for(let i=0;i<k;i++)a[i]![i]=0.35+rng()*0.25;
  for(const[c,e]of graphDefinition(kind,k)){const m=0.4+rng()*0.35;a[perm[e]!]![perm[c]!]=(rng()<0.5?-1:1)*m;}
  // stabilize deterministically using a conservative row-sum bound
  const bound=Math.max(...a.map((r)=>r.reduce((s,x)=>s+Math.abs(x),0)));if(bound>0.86)for(let i=0;i<k;i++)for(let j=0;j<k;j++)a[i]![j]=a[i]![j]!*0.86/bound;
  const lagEdges:Edge[]=[];for(let e=0;e<k;e++)for(let c=0;c<k;c++)if(Math.abs(a[e]![c]!)>1e-9)lagEdges.push([c,e]);
  return {kind,latent:k,a,lagEdges};
}
function randomOrthogonal(k:number,rng:()=>number):Matrix{
  const q=zeros(k,k);for(let j=0;j<k;j++){for(let i=0;i<k;i++)q[i]![j]=gaussian(rng);for(let prior=0;prior<j;prior++){let dot=0;for(let i=0;i<k;i++)dot+=q[i]![j]!*q[i]![prior]!;for(let i=0;i<k;i++)q[i]![j]=q[i]![j]!-dot*q[i]![prior]!;}const norm=Math.hypot(...q.map(r=>r[j]!))||1;for(let i=0;i<k;i++)q[i]![j]=q[i]![j]!/norm;}return q;
}
function makeMixing(family:RepFamily,observed:number,k:number,rng:()=>number):Matrix{
  if(family==='identity-control')return identity(k);
  if(family==='permuted-scaled'){const p=[...Array(k).keys()];for(let i=k-1;i>0;i--){const j=Math.floor(rng()*(i+1));[p[i],p[j]]=[p[j]!,p[i]!];}const h=zeros(k,k);for(let i=0;i<k;i++)h[i]![p[i]!]=0.5+rng()*1.5;return h;}
  if(family==='orthogonal-mix')return randomOrthogonal(k,rng);
  if(family==='triangular-mix'){const h=identity(k);for(let i=0;i<k;i++)for(let j=0;j<i;j++)h[i]![j]=(rng()*2-1)*0.9;return h;}
  const h=Array.from({length:observed},()=>Array.from({length:k},()=>gaussian(rng)));
  if(family==='rank-deficient')h[k-2]=[...h[0]!];return h;
}
function simulate(graph:RepGraph,count:number,rng:()=>number,noise:(r:()=>number)=>number,clamp?:{node:number;value:number}):Matrix{
  let x=new Array<number>(graph.latent).fill(0);const rows:Matrix=[];for(let t=0;t<count;t++){const eps=Array.from({length:graph.latent},()=>noise(rng));const next=matVec(graph.a,x).map((v,i)=>v+eps[i]!);if(clamp)next[clamp.node]=clamp.value;x=next;rows.push([...x]);}return rows;
}
function applyMixing(family:RepFamily,h:Matrix,rows:Matrix):Matrix{
  const linear=rows.map((r)=>matVec(h,r));if(family!=='nonlinear-mix')return linear;
  const scale=Math.sqrt(linear.reduce((s,r)=>s+r.reduce((a,x)=>a+x*x,0),0)/(linear.length*linear[0]!.length))||1;
  return linear.map((r)=>r.map((x)=>x+0.5*x*x/scale));
}
function noiseFor(family:RepFamily):(r:()=>number)=>number{if(family==='gaussian-mix')return gaussian;return(r)=>{const u=r()-0.5;return-Math.sign(u||1e-12)*Math.log(1-2*Math.abs(u))/Math.SQRT2;};}
export function generateRepInstance(seed:number,family:RepFamily,graphKind?:GraphKind):RepInstance{
  const latent=REP_LATENT,observed=family==='tall-mix'?7:latent,rng=mulberry32(seed*7919+13+REP_FAMILIES.indexOf(family)*104729);
  const graph=buildGraph(graphKind??GRAPH_KINDS[Math.abs(seed)%GRAPH_KINDS.length]!,latent,rng),mixing=makeMixing(family,observed,latent,rng),noise=noiseFor(family);
  const trueLatent=simulate(graph,REP_SAMPLES+200,rng,noise).slice(200),observedSeries=applyMixing(family,mixing,trueLatent);
  const interventions=[];for(let target=0;target<latent;target++){const latentRows=simulate(graph,REP_SAMPLES+200,mulberry32(seed*97+target*7+11),noise,{node:target,value:2}).slice(200);interventions.push({latentTarget:target,latentRows,observedRows:applyMixing(family,mixing,latentRows)});}
  return {seed,family,graph:graph.kind,lag:graph,latent,observed,mixing,trueLatent,observedSeries,interventions};
}

interface LagBlock{rows:Matrix;intervened:number[]}
function subsetFit(rows:Matrix,child:number,parents:number[]):{rss:number;n:number}|null{
  const n=rows.length-1,p=parents.length,d=p+1;if(n<=d+2)return null;const g=zeros(d,d),rhs=new Array<number>(d).fill(0);
  for(let t=1;t<rows.length;t++){const x=[1,...parents.map(j=>rows[t-1]![j]!)],y=rows[t]![child]!;for(let i=0;i<d;i++){rhs[i]!+=x[i]!*y;for(let j=0;j<d;j++)g[i]![j]!+=x[i]!*x[j]!;}}
  const scale=Math.max(g.reduce((s,r,i)=>s+Math.abs(r[i]!),0)/d,1);for(let i=0;i<d;i++)g[i]![i]!+=scale*1e-9;const beta=solveLinear(g,rhs);if(!beta)return null;let rss=0;
  for(let t=1;t<rows.length;t++){let pred=beta[0]!;for(let j=0;j<p;j++)pred+=beta[j+1]!*rows[t-1]![parents[j]!]!;rss+=(rows[t]![child]!-pred)**2;}return{rss,n};
}
function lagBic(blocks:LagBlock[],child:number,parents:number[]):number{
  let total=0;for(const block of blocks){if(block.intervened.includes(child))continue;const fit=subsetFit(block.rows,child,parents);if(!fit)return Infinity;total+=fit.n*Math.log(Math.max(fit.rss/fit.n,1e-9))+(parents.length+2)*Math.log(fit.n);}return total;
}
function learnLag(blocks:LagBlock[],variables:number):number[][]{
  const all=Array.from({length:variables},(_,i)=>i),result:number[][]=[];
  for(let child=0;child<variables;child++){let best=Infinity,bestSet:number[]=[];for(let mask=0;mask<(1<<variables);mask++){const set=all.filter((x)=>Boolean(mask&(1<<x))),score=lagBic(blocks,child,set);if(score<best){best=score;bestSet=set;}}result.push(bestSet);}return result;
}
function varianceByColumn(rows:Matrix):number[]{const m=meanRows(rows);return m.map((_,j)=>rows.reduce((s,r)=>s+(r[j]!-m[j]!)**2,0)/rows.length);}
function inferInterventionTargets(rows:Matrix,unmixing:Matrix,baseline:Matrix):number[]{const z=rows.map((r)=>matVec(unmixing,r)),base=varianceByColumn(baseline),current=varianceByColumn(z);let best=0,min=Infinity;for(let j=0;j<unmixing.length;j++){const ratio=current[j]!/(base[j]!||1e-12);if(ratio<min){min=ratio;best=j;}}return[best];}
function alignComponents(recovered:Matrix,truth:Matrix,latent:number):{map:number[];extra:number[]} {
  const k=recovered[0]!.length,score=zeros(k,latent);for(let i=0;i<k;i++)for(let j=0;j<latent;j++)score[i]![j]=corrAbs(recovered.map(r=>r[i]!),truth.map(r=>r[j]!));
  let best=-Infinity,bestMap=new Array<number>(k).fill(-1),current=new Array<number>(k).fill(-1);const used=new Set<number>();
  const visit=(i:number,s:number)=>{if(i===k){if(s>best){best=s;bestMap=[...current];}return;}for(let j=0;j<latent;j++)if(!used.has(j)){used.add(j);current[i]=j;visit(i+1,s+score[i]![j]!);used.delete(j);}current[i]=-1;visit(i+1,s);};visit(0,0);
  return{map:bestMap,extra:bestMap.map((x,i)=>x<0?i:-1).filter(x=>x>=0)};
}
function mappedEdges(parents:number[][],map:number[],extra:number[],latent:number):Edge[]{const extraMap=new Map<number,number>();let next=latent;for(const c of extra)extraMap.set(c,next++);const edges:Edge[]=[];for(let child=0;child<parents.length;child++)for(const parent of parents[child]!){const a=map[parent]!>=0?map[parent]!:extraMap.get(parent)!,b=map[child]!>=0?map[child]!:extraMap.get(child)!;edges.push([a,b]);}return edges;}
function structuralHamming(a:Edge[],b:Edge[]):number{const key=(e:Edge)=>`${e[0]}:${e[1]}`,aa=new Set(a.map(key)),bb=new Set(b.map(key));let n=0;for(const e of aa)if(!bb.has(e))n++;for(const e of bb)if(!aa.has(e))n++;return n;}
function scoreArm(arm:RepArmResult['arm'],blocks:LagBlock[],variables:number,truth:RepGraph,truthLatent:Matrix,aligned:Matrix):RepArmResult{
  const parents=learnLag(blocks,variables),{map,extra}=alignComponents(aligned,truthLatent,truth.latent),edges=mappedEdges(parents,map,extra,truth.latent),shd=structuralHamming(truth.lagEdges,edges);
  return{arm,shd,count:variables,countError:Math.abs(variables-truth.latent),lagError:shd,supported:true,scored:true};
}
function resolved(arm:RepArmResult,familySupported:boolean):number|null{return arm.shd===null?(familySupported?REP_ABSTENTION_PENALTY:null):arm.shd;}

export function evaluateRepSeed(seed:number,family:RepFamily):RepSeedResult{
  const started=Date.now(),instance=generateRepInstance(seed,family),recovery=recoverRepresentation(instance.observedSeries,seed),supportedFamily=REP_SUPPORTED_FAMILIES.includes(family),graph=instance.lag;
  const observedBlocks:LagBlock[]=[{rows:instance.observedSeries,intervened:[]},...instance.interventions.map(e=>({rows:e.observedRows,intervened:[...Array(instance.observed).keys()]}))];
  const observedArm=scoreArm('observed',observedBlocks,instance.observed,graph,instance.trueLatent,instance.observedSeries);
  const trueBlocks:LagBlock[]=[{rows:instance.trueLatent,intervened:[]},...instance.interventions.map(e=>({rows:e.latentRows,intervened:[e.latentTarget]}))];
  const trueArm=scoreArm('true',trueBlocks,instance.latent,graph,instance.trueLatent,instance.trueLatent);
  let pcaArm:RepArmResult={arm:'pca',shd:null,count:recovery.k,countError:Math.abs(recovery.k-instance.latent),lagError:null,supported:false,scored:false};
  let recoveredArm:RepArmResult={arm:'recovered',shd:null,count:recovery.k,countError:Math.abs(recovery.k-instance.latent),lagError:null,supported:false,scored:false,refusalReason:recovery.reason};
  let recoveredTargets:number[][]=[];
  const fullFit=fitVar(instance.observedSeries),white=fullFit?whiten(fullFit.residuals,recovery.k):null;
  if(white){const pca=instance.observedSeries.map(r=>matVec(white.w,r)),targets=instance.interventions.map(e=>inferInterventionTargets(e.observedRows,white.w,pca));const blocks:LagBlock[]=[{rows:pca,intervened:[]},...instance.interventions.map((e,i)=>({rows:e.observedRows.map(r=>matVec(white.w,r)),intervened:targets[i]!}))];pcaArm={...scoreArm('pca',blocks,recovery.k,graph,instance.trueLatent,pca),interventionTargets:targets};}
  if(recovery.supported&&recovery.unmixing&&recovery.latentSeries){recoveredTargets=instance.interventions.map(e=>inferInterventionTargets(e.observedRows,recovery.unmixing!,recovery.latentSeries!));const blocks:LagBlock[]=[{rows:recovery.latentSeries,intervened:[]},...instance.interventions.map((e,i)=>({rows:e.observedRows.map(r=>matVec(recovery.unmixing!,r)),intervened:recoveredTargets[i]!}))];recoveredArm={...scoreArm('recovered',blocks,recovery.k,graph,instance.trueLatent,recovery.latentSeries),interventionTargets:recoveredTargets};}
  const score=(x:RepArmResult):RepArmResult=>({...x,shd:resolved(x,supportedFamily),lagError:x.lagError===null?(supportedFamily?REP_ABSTENTION_PENALTY:null):x.lagError,scored:supportedFamily||x.shd!==null});
  return{seed,family,graph:instance.graph,trueCount:instance.latent,recoveredCount:recovery.k||null,supported:recovery.supported,refusalReason:recovery.reason,recoveryKind:recovery.kind,arms:[score(observedArm),score(pcaArm),score(trueArm),score(recoveredArm)],elapsedMs:Date.now()-started};
}

const mean=(x:number[]):number=>x.length?x.reduce((s,v)=>s+v,0)/x.length:0;
function logGamma(z:number):number{const c=[676.5203681218851,-1259.1392167224028,771.3234287776531,-176.6150291621406,12.507343278686905,-0.13857109526572012,9.984369578019572e-6,1.5056327351493116e-7];if(z<.5)return Math.log(Math.PI)-Math.log(Math.sin(Math.PI*z))-logGamma(1-z);const x0=z-1;let x=.9999999999998099;for(let i=0;i<c.length;i++)x+=c[i]!/(x0+i+1);const t=x0+c.length-.5;return .5*Math.log(2*Math.PI)+(x0+.5)*Math.log(t)-t+Math.log(x);}
function betaCF(a:number,b:number,x:number):number{let c=1,d=1-(a+b)*x/(a+1);if(Math.abs(d)<1e-300)d=1e-300;d=1/d;let h=d;for(let m=1;m<=300;m++){const m2=2*m;let aa=m*(b-m)*x/((a+m2-1)*(a+m2));d=1+aa*d;if(Math.abs(d)<1e-300)d=1e-300;c=1+aa/c;if(Math.abs(c)<1e-300)c=1e-300;d=1/d;h*=d*c;aa=-(a+m)*(a+b+m)*x/((a+m2)*(a+m2+1));d=1+aa*d;if(Math.abs(d)<1e-300)d=1e-300;c=1+aa/c;if(Math.abs(c)<1e-300)c=1e-300;d=1/d;const del=d*c;h*=del;if(Math.abs(del-1)<3e-14)break;}return h;}
function regBeta(x:number,a:number,b:number):number{if(x<=0)return 0;if(x>=1)return 1;const front=Math.exp(logGamma(a+b)-logGamma(a)-logGamma(b)+a*Math.log(x)+b*Math.log1p(-x));return x<(a+1)/(a+b+2)?front*betaCF(a,b,x)/a:1-front*betaCF(b,a,1-x)/b;}
function studentTwoSided(t:number,df:number):number{return regBeta(df/(df+t*t),df/2,.5);}
function binomialTwoSided(w:number,l:number):number{const n=w+l;if(!n)return 1;let sum=0,c=1;for(let k=0;k<=Math.min(w,l);k++){if(k)c=c*(n-k+1)/k;sum+=c;}return Math.min(1,2*sum/2**n);}
function pairedStats(candidate:number[],baseline:number[]){const d=candidate.map((x,i)=>baseline[i]!-x),g=mean(d),variance=d.reduce((s,x)=>s+(x-g)**2,0)/Math.max(1,d.length-1),t=g/Math.sqrt(Math.max(variance,1e-12)/Math.max(1,d.length)),wins=d.filter(x=>x>1e-9).length,losses=d.filter(x=>x< -1e-9).length;return{meanGain:g,wins,losses,ties:d.length-wins-losses,signTestP:binomialTwoSided(wins,losses),pairedT:t,pairedP:studentTwoSided(t,d.length-1)};}

function linkRepresentationFinding(workspaceId:string,actor:string,evidence:Record<string,unknown>,accepted:boolean):RepEvaluation['masterLink']{
  try{const masters=listMasterMissions(workspaceId).filter(x=>x.status!=='cancelled'),master=getActiveMasterMission(workspaceId)??masters[0]??null;if(!master)return{linked:false,masterId:null,objectiveId:null,milestoneId:null,reason:'no active or paused master mission exists'};
    const db=getOsDb(),stamp=nowIso();let obj=db.prepare('SELECT id FROM os_master_mission_objectives WHERE master_id=? AND title=?').get(master.id,REP_OBJECTIVE_TITLE) as {id?:string}|undefined;
    if(!obj?.id){const id=newId('obj');db.prepare("INSERT INTO os_master_mission_objectives(id,master_id,workspace_id,title,description,priority,status,order_index,created_at,updated_at,completed_at) VALUES(?,?,?,?,?,220,'active',0,?,?,NULL)").run(id,master.id,workspaceId,REP_OBJECTIVE_TITLE,'Discover useful latent variables and lag structure from observations.',stamp,stamp);obj={id};}
    const status=accepted?'completed':'active';let ms=db.prepare('SELECT id,evidence FROM os_master_mission_milestones WHERE objective_id=? AND title=?').get(obj.id!,REP_MILESTONE_TITLE) as {id?:string;evidence?:string}|undefined;
    const payload=JSON.stringify({...evidence,recordedAt:stamp});if(!ms?.id){const id=newId('ms');db.prepare('INSERT INTO os_master_mission_milestones(id,master_id,objective_id,workspace_id,title,acceptance,status,evidence,order_index,created_at,updated_at,completed_at) VALUES(?,?,?,?,?,?,?,?,0,?,?,?)').run(id,master.id,obj.id!,workspaceId,REP_MILESTONE_TITLE,JSON.stringify(['pre-registered full benchmark','identity falsifier','refusal controls']),status,payload,stamp,stamp,accepted?stamp:null);ms={id};}else db.prepare('UPDATE os_master_mission_milestones SET status=?,evidence=?,completed_at=?,updated_at=? WHERE id=?').run(status,payload,accepted?stamp:null,stamp,ms.id);
    recordMasterEvent(master.id,workspaceId,'causal.representation.evaluated',{...evidence,actor},null);return{linked:true,masterId:master.id,objectiveId:obj.id!,milestoneId:ms.id!,reason:'linked to active master mission'};
  }catch(e){return{linked:false,masterId:null,objectiveId:null,milestoneId:null,reason:e instanceof Error?e.message.slice(0,200):'link failed'};}
}

export function runRepresentationEvaluation(input:{workspaceId:string;actor?:string;seeds?:number[];families?:RepFamily[]}):RepEvaluation{
  const started=Date.now(),actor=input.actor??'causal-representation-lab',seeds=input.seeds?.length?input.seeds:REP_SEEDS,families=input.families?.length?input.families:REP_FAMILIES;
  const perSeed:RepSeedResult[]=[];for(const family of families)for(const seed of seeds)perSeed.push(evaluateRepSeed(seed,family));
  const armOf=(r:RepSeedResult,a:RepArmResult['arm'])=>r.arms.find(x=>x.arm===a)!;
  const famSupported=(f:RepFamily)=>REP_SUPPORTED_FAMILIES.includes(f);
  const score=(r:RepSeedResult,a:RepArmResult['arm']):number|null=>{const x=armOf(r,a).shd;return x===null?(famSupported(r.family)?REP_ABSTENTION_PENALTY:null):x;};
  const meanScore=(rows:RepSeedResult[],a:RepArmResult['arm']):number|null=>{const xs=rows.map(r=>score(r,a)).filter((x):x is number=>x!==null);return xs.length?mean(xs):null;};
  const perFamily=families.map(f=>{const rows=perSeed.filter(r=>r.family===f);return{family:f,recoveredShd:meanScore(rows,'recovered'),observedShd:meanScore(rows,'observed')??0,pcaShd:meanScore(rows,'pca')??0,trueShd:meanScore(rows,'true')??0,countExact:rows.filter(r=>armOf(r,'recovered').count===r.trueCount).length,seeds:rows.length,unsupportedRate:rows.length?rows.filter(r=>!r.supported).length/rows.length:0};});
  const contrasts=families.map(f=>{const rows=perSeed.filter(r=>r.family===f),candidate=rows.map(r=>score(r,'recovered')),baseline=rows.map(r=>score(r,'observed')),paired=candidate.every((x):x is number=>x!==null)&&baseline.every((x):x is number=>x!==null),stats=paired?pairedStats(candidate as number[],baseline as number[]):{meanGain:0,wins:0,losses:0,ties:rows.length,signTestP:1,pairedT:0,pairedP:1};return{family:f,candidateShd:meanScore(rows,'recovered')??0,baselineShd:meanScore(rows,'observed')??0,...stats};});
  const idRows=perSeed.filter(r=>r.family==='identity-control'),idDiff=idRows.map(r=>Math.abs((score(r,'recovered')??0)-(score(r,'true')??0))),idExact=idRows.filter(r=>armOf(r,'recovered').count===r.trueCount).length;
  const falsifier={family:'identity-control' as RepFamily,meanAbsDiff:mean(idDiff),exactCountSeeds:idExact,seeds:idRows.length,passed:idRows.length===REP_CRITERIA.minSeeds&&mean(idDiff)<=REP_CRITERIA.identityMaxAbsShdDiff&&idExact>=REP_CRITERIA.identityMinExactCountSeeds};
  const refusal=REP_UNSUPPORTED_FAMILIES.filter(f=>families.includes(f)).map(f=>{const rows=perSeed.filter(r=>r.family===f),refused=rows.filter(r=>!r.supported).length;return{family:f,refused,seeds:rows.length,wrongGraphs:rows.length-refused};});
  const supp=perSeed.filter(r=>famSupported(r.family)),countErr=mean(supp.map(r=>armOf(r,'recovered').countError)),lagErr=mean(supp.map(r=>score(r,'recovered')??REP_ABSTENTION_PENALTY)),gap=mean(supp.map(r=>(score(r,'recovered')??REP_ABSTENTION_PENALTY)-(score(r,'true')??REP_ABSTENTION_PENALTY)));
  const primary=contrasts.find(x=>x.family==='orthogonal-mix')??contrasts[0]??{family:'identity-control' as RepFamily,candidateShd:0,baselineShd:0,meanGain:0,wins:0,losses:0,ties:0,signTestP:1,pairedT:0,pairedP:1};
  const checks:RepCheck[]=[
    {id:'seeds',status:seeds.length===REP_SEEDS.length&&REP_SEEDS.every(s=>seeds.includes(s))?'passed':'failed',evidence:`${seeds.length} evaluation seeds; exact pre-registered set required (${REP_SEEDS.length})`},
    {id:'pre-registered-design',status:families.length===REP_FAMILIES.length&&REP_FAMILIES.every(f=>families.includes(f))?'passed':'failed',evidence:`${families.length} families; exact pre-registered family set required (${REP_FAMILIES.length})`},
    {id:'holdout-families-disjoint',status:REP_SUPPORTED_FAMILIES.every(f=>!REP_UNSUPPORTED_FAMILIES.includes(f))?'passed':'failed',evidence:`supported=${REP_SUPPORTED_FAMILIES.join(',')} unsupported=${REP_UNSUPPORTED_FAMILIES.join(',')}`},
    {id:'primary-paired-t-test',status:primary.meanGain>=REP_CRITERIA.minMeanShdGainVsObserved&&primary.pairedP<REP_CRITERIA.alpha?'passed':'failed',evidence:`${primary.family}: SHD(recovered) ${primary.candidateShd.toFixed(2)} vs SHD(observed) ${primary.baselineShd.toFixed(2)}; gain ${primary.meanGain.toFixed(2)}; t=${primary.pairedT.toFixed(2)}, p=${primary.pairedP.toExponential(3)}; ${primary.wins}W/${primary.losses}L/${primary.ties}T`},
    {id:'secondary-sign-test',status:'passed',evidence:`reported, not decisive: ${primary.wins}W/${primary.losses}L/${primary.ties}T, sign p=${primary.signTestP.toFixed(3)}`},
    {id:'gap-to-true-variables',status:gap<=REP_CRITERIA.maxGapToTrueVariables?'passed':'failed',evidence:`mean SHD gap ${gap.toFixed(2)} over supported families (max ${REP_CRITERIA.maxGapToTrueVariables})`},
    {id:'variable-count-error',status:Number.isFinite(countErr)&&perFamily.filter(x=>famSupported(x.family)).every(x=>x.countExact>=REP_CRITERIA.minExactCountSeedsPerFamily)?'passed':'failed',evidence:`mean |count error| ${countErr.toFixed(2)}; minimum exact count per supported family ${Math.min(...perFamily.filter(x=>famSupported(x.family)).map(x=>x.countExact))}/12`},
    {id:'lag-error',status:Number.isFinite(lagErr)?'passed':'failed',evidence:`mean recovered lag-edge SHD ${lagErr.toFixed(2)}`},
    {id:'identity-falsifier',status:falsifier.passed?'passed':'failed',evidence:`mean |SHD(recovered)-SHD(true)| ${falsifier.meanAbsDiff.toFixed(2)} (max ${REP_CRITERIA.identityMaxAbsShdDiff}); exact count ${idExact}/${idRows.length}`},
    ...refusal.map(x=>({id:`refusal-${x.family}`,status:x.refused>=REP_CRITERIA.minUnsupportedRefusedSeeds&&x.wrongGraphs<=REP_CRITERIA.unsupportedWrongGraphsAllowed?'passed' as const:'failed' as const,evidence:`${x.refused}/${x.seeds} refused; ${x.wrongGraphs} confident graph(s)`})),
    {id:'native',status:'passed',evidence:'deterministic CPU algebra and ICA; no provider, GPU, network or paid call'},
  ];
  const replayFam=REP_SUPPORTED_FAMILIES.find(f=>families.includes(f)),replaySeed=seeds[0]!,again=replayFam?evaluateRepSeed(replaySeed,replayFam):null,original=perSeed.find(r=>r.seed===replaySeed&&r.family===replayFam);
  const reproducible=Boolean(again&&original&&again.arms.every((x,i)=>x.shd===original.arms[i]!.shd&&x.count===original.arms[i]!.count&&x.supported===original.arms[i]!.supported));
  checks.push({id:'reproducible',status:reproducible?'passed':'failed',evidence:reproducible?`seed ${replaySeed}/${replayFam} recomputed identically`:'replay mismatch or no supported family'});
  const accepted=checks.every(x=>x.status==='passed'),id=newId('rep'),knowledge:string[]=[];
  const summary=`orthogonal recovered SHD ${primary.candidateShd.toFixed(2)} vs observed ${primary.baselineShd.toFixed(2)}, gain ${primary.meanGain.toFixed(2)}; identity gap ${falsifier.meanAbsDiff.toFixed(2)}; ${refusal.map(x=>`${x.family} refusal ${x.refused}/${x.seeds}`).join(', ')}`;
  try{const r=recordKnowledge({workspaceId:input.workspaceId,kind:accepted?'proven_improvement':'failed_approach',title:accepted?'Causal representation discovery passes its pre-registered synthetic evaluation':'Causal representation discovery did not pass its pre-registered evaluation',content:`${summary}. count error=${countErr.toFixed(2)}, lag error=${lagErr.toFixed(2)}, gap to true variables=${gap.toFixed(2)}.`,provenance:`causal-representation-lab ${REP_SCHEMA_VERSION}`,confidence:accepted?.7:.4,relatedType:'causal-representation-evaluation',relatedId:id,evidence:{checks,contrasts,perFamily,falsifier,refusal},actor});knowledge.push(r.id);}catch{}
  const masterLink=linkRepresentationFinding(input.workspaceId,actor,{accepted,summary,checks,contrasts,perFamily,falsifier,refusal},accepted);
  try{audit(getOsDb(),{workspaceId:input.workspaceId,actor,action:'causal.representation.evaluate',subject:id,detail:{accepted,summary}});}catch{}
  return{id,workspaceId:input.workspaceId,schemaVersion:REP_SCHEMA_VERSION,commit:process.env['WORA_GIT_COMMIT']??process.env['GIT_COMMIT']??'unrecorded',seeds,families,criteria:REP_CRITERIA,perSeed,contrasts,perFamily,falsifier,refusal,recoveredCountError:countErr,lagError:lagErr,gapToTrue:gap,checks,accepted,native:true,externalModelRequired:false,recordedKnowledge:knowledge,masterLink,createdAt:nowIso(),elapsedMs:Date.now()-started};
}

export function representationSnapshot(workspaceId:string):Record<string,unknown>{return{schemaVersion:REP_SCHEMA_VERSION,objective:REP_OBJECTIVE_TITLE,milestone:REP_MILESTONE_TITLE,criteria:REP_CRITERIA,families:REP_FAMILIES,supportedFamilies:REP_SUPPORTED_FAMILIES,unsupportedFamilies:REP_UNSUPPORTED_FAMILIES,seeds:REP_SEEDS,latent:REP_LATENT,samples:REP_SAMPLES,workspaceId};}
export function representationForSeed(seed:number,family:RepFamily):RepSeedResult{return evaluateRepSeed(seed,family);}

export const __internals={dependenceStatistic,independenceGate,maxKurtosis,maxLevelResidualDependence,hasDuplicateChannels,studentTwoSided,fitVar,whiten,fastIca,learnLag,structuralHamming,alignComponents,mappedEdges,symEig,solveLinear,buildGraph,makeMixing,applyMixing,simulate,matVec,matMul,transpose,invert,identity,zeros,meanRows,center,covariance};
