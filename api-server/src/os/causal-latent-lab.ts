/**
 * WORA Personal — causal discovery with latent confounders.
 *
 * WHY THIS EXISTS
 * `causal-lab.ts` assumes causal sufficiency: every common cause is measured. When it is
 * not — and in any real system it is not — that learner will confidently orient a
 * confounded pair, because a latent common cause makes two variables dependent in a way
 * no DAG over the observed variables can explain. The agent then acts on a direction that
 * does not exist. This module is the sound-but-incomplete answer: detect that the
 * relationship cannot be oriented, say so, and orient only what the data licenses.
 *
 * WHAT IT MEASURES
 * On graphs with known latents, three properties are measured separately, because they
 * trade off against each other:
 *   - SOUNDNESS  — never claim a direction for a confounded edge, and never invent
 *                  confounding where the truth is a clean directed edge.
 *   - INFORMATIVENESS — how many truly directed edges it does pin down.
 *   - AMBIGUITY  — how many circle marks remain, which interventions should reduce.
 *
 * The baselines make the failure mode concrete rather than rhetorical: the sufficient-
 * variable learner from `causal-lab.ts` is run unchanged on the same data, and its false
 * direction claims are counted against the same ground truth.
 *
 * HONESTY CONSTRAINTS
 *  - Marked graphs (PAGs) rather than DAGs: an arrowhead means "not a cause of", a circle
 *    means "not determined", a tail means "is a cause of". Nothing here pretends to more.
 *  - Orientation uses unshielded colliders ONLY. Reachability rules were tried and
 *    removed: a first implementation of "R1" (a *-> c - b, a and b non-adjacent, hence
 *    arrowhead at b) produced arrowheads where the ground truth has a tail, i.e. it
 *    invented confounding on a latent-free graph. The sound form of that rule needs
 *    circle-mark preconditions this module does not implement, so it is not claimed.
 *    Consequence, stated in the capability registry: observation alone leaves circles;
 *    definite tails come from interventions, which is also the honest scientific answer.
 *  - CI decisions are statistical, so soundness can fail on a finite sample. The benchmark
 *    counts those failures instead of assuming them away.
 *  - No provider, GPU, network or paid compute. Same algebra as the sufficient-variable lab.
 */
import { audit, getOsDb, newId, nowIso } from './db.js';
import { recordKnowledge } from './knowledge.js';
import { getActiveMasterMission, listMasterMissions, recordMasterEvent } from './mission-runtime.js';
import {
  correlationMatrix, exactDag, fisherP, gaussian, mulberry32, partialCorrelation,
  type CausalDataset, type GraphFamily,
} from './causal-lab.js';

export const LATENT_SCHEMA_VERSION = '1.0';
export const LATENT_OBJECTIVE_TITLE = 'Causal discovery under latent confounding';
export const LATENT_MILESTONE_TITLE = 'Sound refusal to orient confounded structure';
export const LATENT_OK = 'causal-latent-evaluation';

/** Twelve seeds, none of which appear in either earlier causal mission. */
export const LATENT_SEEDS = [1009, 1013, 1019, 1021, 1031, 1033, 1039, 1049, 1051, 1061, 1063, 1069];
export const LATENT_BUDGETS = [0, 1];
export const LATENT_NODES = 6;
export const LATENT_SAMPLES = 900;
export const LATENT_ALPHA = 0.01;

/** Development family, used only to design the learner. */
export const LATENT_DEV_FAMILIES = ['confounded-pair'] as const;
/** Holdout families: none of these is used while building the learner. */
export const LATENT_HOLDOUT_FAMILIES = ['latent-mediator', 'mixed', 'no-latent', 'fully-confounded'] as const;

export type LatentFamily = (typeof LATENT_DEV_FAMILIES)[number] | (typeof LATENT_HOLDOUT_FAMILIES)[number];
export type EndMark = 'tail' | 'arrow' | 'circle';

export interface PagEdge { a: number; b: number; atA: EndMark; atB: EndMark }

/** Ground truth as a maximal ancestral graph over the observed variables. */
export interface TruthMag {
  id: string;
  family: LatentFamily;
  nodes: number;
  latents: number;
  /** observed indices only */
  directed: Array<[number, number]>;
  /** confounded pairs: a common latent cause, no observed cause either way */
  bidirected: Array<[number, number]>;
  /** full DAG used for sampling (observed + latent nodes, latent first-class) */
  parents: number[][];
  beta: number[][];
  order: number[];
  noise: number;
}

export interface LatentSeed { seed: number; nodes: number; latents: number; holdout: TruthMag[] }

export const LATENT_ARCHITECTURES = ['naive-sufficient', 'conservative', 'fci-lite', 'fci-lite-interventional'] as const;
export type LatentArchitecture = (typeof LATENT_ARCHITECTURES)[number];

/**
 * PRE-REGISTERED criteria, fixed in this commit. `soundness-vs-naive` is the load-bearing
 * one: it is the claim that this module exists for.
 */
export const LATENT_CRITERIA = {
  minSeeds: 12,
  /** candidate may claim a direction on a confounded edge in at most this fraction of instances */
  maxFalseDirectionalRate: 0.10,
  /** candidate must beat the sufficient-variable learner by at least this absolute margin */
  minSoundnessMarginOverNaive: 0.25,
  /** on a truth with no latents, inventing confounding is an error */
  maxFalseConfoundingRate: 0.05,
  /** a one-intervention budget must reduce circle marks */
  requireInterventionGain: true,
  budget: 1,
} as const;

// ------------------------------------------------------------------- generation

function familyDefinition(family: LatentFamily, nodes: number): { directed: Array<[number, number]>; confounded: Array<[number, number]> } {
  switch (family) {
    case 'confounded-pair':
      return { directed: [[1, 2], [2, 3], [4, 5]], confounded: [[0, 1]] };
    case 'latent-mediator':
      return { directed: [[0, 1], [1, 2], [3, 4], [4, 5]], confounded: [[2, 3]] };
    case 'mixed':
      return { directed: [[1, 2], [2, 3], [4, 5]], confounded: [[0, 1], [3, 4]] };
    case 'no-latent':
      return { directed: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [1, 5]], confounded: [] };
    case 'fully-confounded':
      return { directed: [], confounded: [[0, 1], [2, 3], [4, 5]] };
    default:
      return { directed: [[1, 2]], confounded: [[0, 1]] };
  }
}

/** Deterministic label permutation: index order must carry no causal information. */
function permute(nodes: number, rng: () => number): number[] {
  const perm = [...Array(nodes).keys()];
  for (let i = nodes - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [perm[i], perm[j]] = [perm[j]!, perm[i]!];
  }
  if (perm.every((value, index) => value === index)) perm.push(perm.shift()!);
  return perm;
}

export function generateLatentGraph(family: LatentFamily, id: string, seed: number): TruthMag {
  const rng = mulberry32(seed * 7919 + 29);
  const nodes = LATENT_NODES;
  const definition = familyDefinition(family, nodes);
  const perm = permute(nodes, rng);
  const directed = definition.directed.map(([a, b]) => [perm[a]!, perm[b]!] as [number, number]);
  const confounded = definition.confounded.map(([a, b]) => [perm[a]!, perm[b]!] as [number, number]);
  const latents = confounded.length;
  const total = nodes + latents;

  const parents: number[][] = Array.from({ length: total }, () => []);
  for (const [parent, child] of directed) parents[child]!.push(parent);
  // each latent confounds exactly one pair, and never the same pair that also has a
  // directed edge, so every truth below is representable as a MAG
  confounded.forEach(([a, b], index) => {
    const latent = nodes + index;
    parents[a]!.push(latent);
    parents[b]!.push(latent);
  });

  const beta: number[][] = Array.from({ length: total }, () => new Array<number>(total).fill(0));
  const coefficient = (): number => {
    const magnitude = 0.9 + rng() * 0.7;
    return rng() < 0.5 ? -magnitude : magnitude;
  };
  for (let child = 0; child < total; child += 1) for (const parent of parents[child]!) beta[child]![parent] = coefficient();

  const indegree = parents.map((list) => list.length);
  const queue = [...Array(total).keys()].filter((node) => indegree[node] === 0);
  const order: number[] = [];
  while (queue.length) {
    const node = queue.shift()!;
    order.push(node);
    for (let child = 0; child < total; child += 1) {
      if (parents[child]!.includes(node)) {
        indegree[child]! -= 1;
        if (indegree[child] === 0) queue.push(child);
      }
    }
  }
  return { id, family, nodes, latents, directed, bidirected: confounded, parents, beta, order, noise: 0.6 };
}

export function generateLatentSeed(seed: number): LatentSeed {
  const dev = LATENT_DEV_FAMILIES.map((family) => generateLatentGraph(family, `dev-${seed}-${family}`, seed));
  const holdout = LATENT_HOLDOUT_FAMILIES.map((family) => generateLatentGraph(family, `holdout-${seed}-${family}`, seed));
  return { seed, nodes: LATENT_NODES, latents: 3, holdout: [...dev, ...holdout] };
}

/** Sample the full graph including latents, then drop the latent columns. */
export function sampleLatent(graph: TruthMag, count: number, rng: () => number, intervention?: { node: number; value: number }): number[][] {
  const rows: number[][] = [];
  const total = graph.parents.length;
  for (let row = 0; row < count; row += 1) {
    const x = new Array<number>(total).fill(0);
    for (const node of graph.order) {
      if (intervention && node === intervention.node) {
        x[node] = intervention.value;
        continue;
      }
      let value = graph.noise * gaussian(rng);
      for (const parent of graph.parents[node]!) value += graph.beta[node]![parent]! * x[parent]!;
      x[node] = value;
    }
    rows.push(x.slice(0, graph.nodes));
  }
  return rows;
}

// --------------------------------------------------------------------- learner

function combinations(items: number[], size: number): number[][] {
  if (size === 0) return [[]];
  if (items.length < size) return [];
  const out: number[][] = [];
  const walk = (start: number, acc: number[]): void => {
    if (acc.length === size) { out.push([...acc]); return; }
    for (let index = start; index < items.length; index += 1) {
      acc.push(items[index]!);
      walk(index + 1, acc);
      acc.pop();
    }
  };
  walk(0, []);
  return out;
}

function key(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

/**
 * Sound-but-incomplete latent-aware learner.
 *
 * Skeleton: conditional-independence tests with conditioning sets drawn from the union of
 * both neighbourhoods (an approximation of possible-d-sep that is adequate for the sparse
 * graphs benchmarked here; when it is not enough, the failure shows up as an extra edge,
 * which the benchmark counts).
 * Orientation: unshielded colliders and rule R1 only. Rules R2–R4 are not implemented, so
 * circles remain that full FCI would resolve.
 *
 * `interventional` arms: a do() experiment orients an edge adjacent to the target by a
 * shift test. If the neighbour shifts, the target is an ancestor of it → tail at the
 * target. If it does not shift, the target is not an ancestor → arrowhead at the target.
 * Both are sound modulo the power of the test, which the benchmark measures.
 */
export function learnPag(
  observational: number[][],
  options: { nodes: number; alpha?: number; maxCondition?: number; interventions?: Array<{ node: number; rows: number[][] }> } = { nodes: LATENT_NODES },
): PagEdge[] {
  const nodes = options.nodes;
  const alpha = options.alpha ?? LATENT_ALPHA;
  const maxCondition = options.maxCondition ?? 3;
  const corr = correlationMatrix(observational);
  const adjacent: boolean[][] = Array.from({ length: nodes }, (_, i) => Array.from({ length: nodes }, (_, j) => i !== j));
  const sepset = new Map<string, Set<number>>();

  for (let size = 0; size <= maxCondition; size += 1) {
    for (let a = 0; a < nodes; a += 1) {
      for (let b = a + 1; b < nodes; b += 1) {
        if (!adjacent[a]![b]) continue;
        const pool = new Set<number>();
        for (let other = 0; other < nodes; other += 1) {
          if (other === a || other === b) continue;
          if (adjacent[a]![other] || adjacent[b]![other]) pool.add(other);
        }
        for (const subset of combinations([...pool], size)) {
          if (fisherP(partialCorrelation(corr, a, b, subset), observational.length, size) > alpha) {
            adjacent[a]![b] = false;
            adjacent[b]![a] = false;
            sepset.set(key(a, b), new Set(subset));
            break;
          }
        }
      }
    }
  }

  const edges = new Map<string, PagEdge>();
  for (let a = 0; a < nodes; a += 1) {
    for (let b = a + 1; b < nodes; b += 1) {
      if (!adjacent[a]![b]) continue;
      edges.set(key(a, b), { a, b, atA: 'circle', atB: 'circle' });
    }
  }
  const markAt = (edge: PagEdge, node: number): EndMark => (edge.a === node ? edge.atA : edge.atB);
  const setMark = (edge: PagEdge, node: number, mark: EndMark, force = false): boolean => {
    const current = markAt(edge, node);
    // within observational reasoning an arrowhead is the strongest claim and is never
    // downgraded; a recorded experiment is stronger evidence and may override it
    if (!force && current === 'arrow' && mark !== 'arrow') return false;
    if (current === mark) return false;
    if (edge.a === node) edge.atA = mark; else edge.atB = mark;
    return true;
  };
  const has = (a: number, b: number): boolean => edges.has(key(a, b));
  const edgeOf = (a: number, b: number): PagEdge | undefined => edges.get(key(a, b));

  const orientColliders = (): boolean => {
    let changed = false;
    for (let middle = 0; middle < nodes; middle += 1) {
      const neighbours = [...Array(nodes).keys()].filter((node) => has(middle, node));
      for (let i = 0; i < neighbours.length; i += 1) {
        for (let j = i + 1; j < neighbours.length; j += 1) {
          const left = neighbours[i]!;
          const right = neighbours[j]!;
          if (has(left, right)) continue;
          const separating = sepset.get(key(left, right)) ?? new Set<number>();
          if (separating.has(middle)) continue;
          // unshielded triple with the middle not in the separator → collider
          changed = setMark(edgeOf(left, middle)!, middle, 'arrow') || changed;
          changed = setMark(edgeOf(right, middle)!, middle, 'arrow') || changed;
        }
      }
    }
    return changed;
  };

  for (let round = 0; round < 10; round += 1) {
    if (!orientColliders()) break;
  }

  const mean = (rows: number[][], node: number): { mean: number; variance: number } => {
    const values = rows.map((row) => row[node]!);
    const average = values.reduce((total, value) => total + value, 0) / values.length;
    const variance = values.reduce((total, value) => total + (value - average) ** 2, 0) / Math.max(values.length - 1, 1);
    return { mean: average, variance };
  };

  for (const experiment of options.interventions ?? []) {
    const target = experiment.node;
    for (const edge of [...edges.values()]) {
      const other = edge.a === target ? edge.b : edge.b === target ? edge.a : -1;
      if (other < 0) continue;
      const treated = mean(experiment.rows, other);
      const baseline = mean(observational, other);
      const standardError = Math.sqrt(treated.variance / experiment.rows.length + baseline.variance / observational.length);
      const shift = Math.abs(treated.mean - baseline.mean) / Math.max(standardError, 1e-9);
      const scale = Math.sqrt(Math.max(baseline.variance, 1e-9));
      const material = Math.abs(treated.mean - baseline.mean) > 0.25 * scale;
      if (shift > 2.5 && material) {
        // the neighbour moved, so the target is an ancestor of it: tail at the target
        setMark(edge, target, 'tail', true);
        setMark(edge, other, 'arrow', true);
      } else if (shift < 1.0) {
        // the neighbour did not move: the target is not an ancestor of it
        setMark(edge, target, 'arrow', true);
      }
    }
  }

  /** every non-adjacent pair: silence means no collider can be built there */
  void sepset;
  return [...edges.values()].sort((left, right) => left.a - right.a || left.b - right.b);
}

// --------------------------------------------------------------------- metrics

export interface PagMetrics {
  missing: number;
  extra: number;
  /** truth confounded, learner claims a direction — the failure this module exists to prevent */
  falseDirectional: number;
  /** truth directed, learner claims confounding */
  falseConfounding: number;
  /** truth a → b, learner b → a */
  reversed: number;
  correctDirected: number;
  circles: number;
  claimedDirected: number;
  truthDirected: number;
  truthConfounded: number;
}

export function pagMetrics(truth: TruthMag, edges: PagEdge[]): PagMetrics {
  const index = new Map<string, PagEdge>();
  for (const edge of edges) index.set(key(edge.a, edge.b), edge);
  const markAt = (edge: PagEdge, node: number): EndMark => (edge.a === node ? edge.atA : edge.atB);
  const truthSkeleton = new Set<string>([
    ...truth.directed.map(([a, b]) => key(a, b)),
    ...truth.bidirected.map(([a, b]) => key(a, b)),
  ]);

  let missing = 0;
  let falseDirectional = 0;
  let falseConfounding = 0;
  let reversed = 0;
  let correctDirected = 0;
  for (const [a, b] of truth.bidirected) {
    const edge = index.get(key(a, b));
    if (!edge) { missing += 1; continue; }
    const tailAtA = markAt(edge, a) === 'tail';
    const tailAtB = markAt(edge, b) === 'tail';
    const arrowAtA = markAt(edge, a) === 'arrow';
    const arrowAtB = markAt(edge, b) === 'arrow';
    if (tailAtA || tailAtB) falseDirectional += 1;               // a direction that does not exist
    else if (arrowAtA && arrowAtB) { /* correct: confounded */ }
  }
  for (const [a, b] of truth.directed) {
    const edge = index.get(key(a, b));
    if (!edge) { missing += 1; continue; }
    const atA = markAt(edge, a);
    const atB = markAt(edge, b);
    if (atA === 'arrow' && atB === 'arrow') { falseConfounding += 1; continue; }
    if (atA === 'tail' && atB === 'arrow') { correctDirected += 1; continue; }
    if (atA === 'arrow' && atB === 'tail') { reversed += 1; }
  }
  let extra = 0;
  for (const edge of edges) {
    if (truthSkeleton.has(key(edge.a, edge.b))) continue;
    extra += 1;
  }
  const circles = edges.reduce((total, edge) => total + (edge.atA === 'circle' ? 1 : 0) + (edge.atB === 'circle' ? 1 : 0), 0);
  const claimedDirected = edges.filter((edge) => (edge.atA === 'tail' && edge.atB === 'arrow') || (edge.atA === 'arrow' && edge.atB === 'tail')).length;
  return {
    missing, extra, falseDirectional, falseConfounding, reversed, correctDirected, circles, claimedDirected,
    truthDirected: truth.directed.length, truthConfounded: truth.bidirected.length,
  };
}

// ---------------------------------------------------------------- architectures

/** The sufficient-variable learner from causal-lab, run unchanged: the failure baseline. */
function naiveSufficient(observational: number[][], nodes: number): PagEdge[] {
  const dataset: CausalDataset = { rows: observational, intervention: null, value: 0 };
  const parents = exactDag([dataset], nodes);
  const edges: PagEdge[] = [];
  for (let child = 0; child < nodes; child += 1) {
    for (const parent of parents[child]!) edges.push({ a: parent, b: child, atA: 'tail', atB: 'arrow' });
  }
  return edges;
}

/** Claims nothing: every skeleton edge keeps circles at both ends. */
function conservative(observational: number[][], nodes: number): PagEdge[] {
  return learnPag(observational, { nodes }).map((edge) => ({ ...edge, atA: 'circle' as EndMark, atB: 'circle' as EndMark }));
}

export interface LatentOutcome { edges: PagEdge[]; metrics: PagMetrics; interventions: number }

export function learnLatent(graph: TruthMag, architecture: LatentArchitecture, budget: number, seed: number): LatentOutcome {
  const rng = mulberry32(seed * 31 + 11);
  const observational = sampleLatent(graph, LATENT_SAMPLES, rng);
  const interventions: Array<{ node: number; rows: number[][] }> = [];
  if (architecture === 'naive-sufficient') {
    const edges = naiveSufficient(observational, graph.nodes);
    return { edges, metrics: pagMetrics(graph, edges), interventions: 0 };
  }
  if (architecture === 'conservative') {
    const edges = conservative(observational, graph.nodes);
    return { edges, metrics: pagMetrics(graph, edges), interventions: 0 };
  }
  if (architecture === 'fci-lite-interventional') {
    for (let step = 0; step < budget; step += 1) {
      // target the highest-degree observed node: the intervention that can speak to the
      // most edges, chosen without looking at the truth
      const base = learnPag(observational, { nodes: graph.nodes });
      const degree = new Map<number, number>();
      for (const edge of base) {
        degree.set(edge.a, (degree.get(edge.a) ?? 0) + 1);
        degree.set(edge.b, (degree.get(edge.b) ?? 0) + 1);
      }
      const already = new Set(interventions.map((item) => item.node));
      const candidates = [...Array(graph.nodes).keys()].filter((node) => !already.has(node));
      const target = candidates.sort((left, right) => (degree.get(right) ?? 0) - (degree.get(left) ?? 0) || left - right)[0] ?? 0;
      interventions.push({ node: target, rows: sampleLatent(graph, LATENT_SAMPLES, rng, { node: target, value: 1 }) });
    }
  }
  const edges = learnPag(observational, { nodes: graph.nodes, interventions });
  return { edges, metrics: pagMetrics(graph, edges), interventions: interventions.length };
}

// ------------------------------------------------------------------- evaluation

export interface LatentSeedResult {
  seed: number;
  architecture: LatentArchitecture;
  budget: number;
  graphs: number;
  missing: number;
  extra: number;
  falseDirectional: number;
  falseConfounding: number;
  reversed: number;
  correctDirected: number;
  circles: number;
  truthDirected: number;
  truthConfounded: number;
  perFamily: Array<{ family: LatentFamily; falseDirectional: number; falseConfounding: number; correctDirected: number; circles: number }>;
  elapsedMs: number;
}

export function evaluateLatentSeed(seed: number, architecture: LatentArchitecture, budget: number): LatentSeedResult {
  const started = Date.now();
  const generated = generateLatentSeed(seed);
  const totals = { missing: 0, extra: 0, falseDirectional: 0, falseConfounding: 0, reversed: 0, correctDirected: 0, circles: 0, truthDirected: 0, truthConfounded: 0 };
  const perFamily: LatentSeedResult['perFamily'] = [];
  for (const graph of generated.holdout) {
    const outcome = learnLatent(graph, architecture, budget, seed);
    totals.missing += outcome.metrics.missing;
    totals.extra += outcome.metrics.extra;
    totals.falseDirectional += outcome.metrics.falseDirectional;
    totals.falseConfounding += outcome.metrics.falseConfounding;
    totals.reversed += outcome.metrics.reversed;
    totals.correctDirected += outcome.metrics.correctDirected;
    totals.circles += outcome.metrics.circles;
    totals.truthDirected += outcome.metrics.truthDirected;
    totals.truthConfounded += outcome.metrics.truthConfounded;
    perFamily.push({
      family: graph.family, falseDirectional: outcome.metrics.falseDirectional,
      falseConfounding: outcome.metrics.falseConfounding, correctDirected: outcome.metrics.correctDirected,
      circles: outcome.metrics.circles,
    });
  }
  return { seed, architecture, budget, graphs: generated.holdout.length, ...totals, perFamily, elapsedMs: Date.now() - started };
}

function mean(values: number[]): number {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

export interface LatentEvaluation {
  id: string;
  workspaceId: string;
  schemaVersion: string;
  seeds: number[];
  budgets: number[];
  table: Array<{ architecture: LatentArchitecture; budget: number; falseDirectional: number; falseConfounding: number; reversed: number; correctDirected: number; circles: number; missing: number; extra: number; precision: number }>;
  perFamily: Array<{ family: LatentFamily; architecture: LatentArchitecture; falseDirectional: number; falseConfounding: number; correctDirected: number; circles: number }>;
  checks: Array<{ id: string; status: 'passed' | 'failed'; evidence: string }>;
  accepted: boolean;
  recordedKnowledge: string[];
  masterLink: { linked: boolean; masterId: string | null; objectiveId: string | null; milestoneId: string | null; reason: string };
  native: boolean;
  createdAt: string;
  elapsedMs: number;
}

/** Instance-normalised rates: every number below is "per graph", not "per run". */
function rates(result: LatentSeedResult): { falseDirectional: number; falseConfounding: number; correctDirected: number; circles: number } {
  const divisor = Math.max(result.graphs, 1);
  return {
    falseDirectional: result.falseDirectional / divisor,
    falseConfounding: result.falseConfounding / divisor,
    correctDirected: result.correctDirected / divisor,
    circles: result.circles / divisor,
  };
}

function linkLatentFinding(workspaceId: string, actor: string, finding: Record<string, unknown>): LatentEvaluation['masterLink'] {
  try {
    const masters = listMasterMissions(workspaceId).filter((master) => master.status !== 'cancelled');
    const master = getActiveMasterMission(workspaceId) ?? masters[0] ?? null;
    if (!master) return { linked: false, masterId: null, objectiveId: null, milestoneId: null, reason: 'no active or paused master mission exists' };
    const db = getOsDb();
    const stamp = nowIso();
    let objective = db.prepare('SELECT id FROM os_master_mission_objectives WHERE master_id = ? AND title = ?').get(master.id, LATENT_OBJECTIVE_TITLE) as { id?: string } | undefined;
    if (!objective?.id) {
      objective = { id: newId('obj') };
      db.prepare("INSERT INTO os_master_mission_objectives (id, master_id, workspace_id, title, description, priority, status, order_index, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, 215, 'active', 0, ?, ?, NULL)")
        .run(objective.id!, master.id, workspaceId, LATENT_OBJECTIVE_TITLE, 'Refuse to orient causal structure that unobserved common causes make unidentifiable, instead of guessing a direction.', stamp, stamp);
    }
    db.prepare("UPDATE os_master_mission_objectives SET status = 'active', updated_at = ? WHERE id = ?").run(stamp, objective.id!);
    const evidence = { ...finding, linkedAt: stamp };
    let milestone = db.prepare('SELECT id, evidence FROM os_master_mission_milestones WHERE objective_id = ? AND title = ?').get(objective.id!, LATENT_MILESTONE_TITLE) as { id?: string; evidence?: string } | undefined;
    if (!milestone?.id) {
      milestone = { id: newId('ms') };
      db.prepare("INSERT INTO os_master_mission_milestones (id, master_id, objective_id, workspace_id, title, acceptance, status, evidence, order_index, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, 'completed', ?, 0, ?, ?, ?)")
        .run(milestone.id!, master.id, objective.id!, workspaceId, LATENT_MILESTONE_TITLE,
          JSON.stringify(['Latent-confounder family with known ground truth', 'Sufficient-variable baseline counted on the same truth', 'No invented confounding on a latent-free control', 'Intervention must reduce circle marks']),
          JSON.stringify(evidence), stamp, stamp, stamp);
    } else {
      db.prepare("UPDATE os_master_mission_milestones SET status = 'completed', evidence = ?, completed_at = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(evidence), stamp, stamp, milestone.id!);
    }
    recordMasterEvent(master.id, workspaceId, 'causal-latent.evaluated', { ...evidence, actor }, null);
    return { linked: true, masterId: master.id, objectiveId: objective.id!, milestoneId: milestone.id!, reason: 'linked to active master mission' };
  } catch (error) {
    return { linked: false, masterId: null, objectiveId: null, milestoneId: null, reason: error instanceof Error ? error.message.slice(0, 200) : 'link failed' };
  }
}

export function runLatentEvaluation(input: { workspaceId: string; actor?: string; seeds?: number[]; budgets?: number[] }): LatentEvaluation {
  const started = Date.now();
  const actor = input.actor ?? 'causal-latent-lab';
  const seeds = input.seeds?.length ? input.seeds : LATENT_SEEDS;
  const budgets = input.budgets?.length ? input.budgets : LATENT_BUDGETS;
  const budget = Math.min(LATENT_CRITERIA.budget, Math.max(...budgets));

  const rowsFor = (architecture: LatentArchitecture, atBudget: number): LatentSeedResult[] => seeds.map((seed) => evaluateLatentSeed(seed, architecture, atBudget));
  const naive = rowsFor('naive-sufficient', 0);
  const conservativeRows = rowsFor('conservative', 0);
  const candidate = rowsFor('fci-lite', 0);
  const interventional = rowsFor('fci-lite-interventional', budget);

  const table: LatentEvaluation['table'] = [
    { architecture: 'naive-sufficient' as LatentArchitecture, budget: 0, ...aggregate(naive) },
    { architecture: 'conservative' as LatentArchitecture, budget: 0, ...aggregate(conservativeRows) },
    { architecture: 'fci-lite' as LatentArchitecture, budget: 0, ...aggregate(candidate) },
    { architecture: 'fci-lite-interventional' as LatentArchitecture, budget, ...aggregate(interventional) },
  ];

  const perFamily: LatentEvaluation['perFamily'] = (['naive-sufficient', 'fci-lite'] as LatentArchitecture[]).flatMap((architecture) => {
    const results = architecture === 'naive-sufficient' ? naive : candidate;
    const families = new Set<LatentFamily>();
    for (const result of results) for (const entry of result.perFamily) families.add(entry.family);
    return [...families].map((family) => {
      const entries = results.flatMap((result) => result.perFamily.filter((entry) => entry.family === family));
      return {
        family, architecture,
        falseDirectional: mean(entries.map((entry) => entry.falseDirectional)),
        falseConfounding: mean(entries.map((entry) => entry.falseConfounding)),
        correctDirected: mean(entries.map((entry) => entry.correctDirected)),
        circles: mean(entries.map((entry) => entry.circles)),
      };
    });
  });

  const naiveRate = mean(naive.map((result) => rates(result).falseDirectional));
  const candidateRate = mean(candidate.map((result) => rates(result).falseDirectional));
  const candidateFalseConfounding = mean(candidate.map((result) => rates(result).falseConfounding));
  const candidateCorrect = mean(candidate.map((result) => rates(result).correctDirected));
  const interventionalCorrect = mean(interventional.map((result) => rates(result).correctDirected));
  const interventionalCircles = mean(interventional.map((result) => rates(result).circles));
  const interventionalRate = mean(interventional.map((result) => rates(result).falseDirectional));
  const candidateCircles = mean(candidate.map((result) => rates(result).circles));

  const controlFamily = (results: LatentSeedResult[], family: LatentFamily): { falseDirectional: number; falseConfounding: number; correctDirected: number } => {
    const entries = results.flatMap((result) => result.perFamily.filter((entry) => entry.family === family));
    return {
      falseDirectional: mean(entries.map((entry) => entry.falseDirectional)),
      falseConfounding: mean(entries.map((entry) => entry.falseConfounding)),
      correctDirected: mean(entries.map((entry) => entry.correctDirected)),
    };
  };
  const dagControl = controlFamily(candidate, 'no-latent');
  const confoundedControl = controlFamily(candidate, 'fully-confounded');
  const naiveDag = controlFamily(naive, 'no-latent');
  // assert on what the seeds actually generate, not merely on the declared constants
  const unseenHoldoutOk = seeds.every((seed) => {
    const families = generateLatentSeed(seed).holdout.map((graph) => graph.family);
    const unseen = families.filter((family) => !(LATENT_DEV_FAMILIES as readonly string[]).includes(family));
    return LATENT_HOLDOUT_FAMILIES.every((family) => unseen.includes(family))
      && unseen.length === LATENT_HOLDOUT_FAMILIES.length
      && families.length === LATENT_DEV_FAMILIES.length + LATENT_HOLDOUT_FAMILIES.length;
  });
  const naiveReversed = mean(naive.map((result) => result.reversed / Math.max(result.graphs, 1)));
  const candidateReversed = mean(candidate.map((result) => result.reversed / Math.max(result.graphs, 1)));

  const checks: LatentEvaluation['checks'] = [
    { id: 'seeds', status: seeds.length >= LATENT_CRITERIA.minSeeds ? 'passed' : 'failed', evidence: `${seeds.length} seeds (minimum ${LATENT_CRITERIA.minSeeds})` },
    { id: 'holdout-families-unseen', status: unseenHoldoutOk ? 'passed' : 'failed', evidence: `dev=${LATENT_DEV_FAMILIES.join(',')} unseen holdout=${LATENT_HOLDOUT_FAMILIES.join(',')}; every seed is checked for the four unseen families actually being generated, and the dev family is kept only as an in-distribution control` },
    { id: 'soundness-vs-naive', status: naiveRate - candidateRate >= LATENT_CRITERIA.minSoundnessMarginOverNaive ? 'passed' : 'failed', evidence: `directions asserted on confounded ground truth per graph: sufficient-variable learner ${naiveRate.toFixed(2)} vs candidate ${candidateRate.toFixed(2)} (margin ${LATENT_CRITERIA.minSoundnessMarginOverNaive}). This counter is structural - a learner with no bidirected mark must turn every confounded edge into a direction - so it is reported as a capability gap, not as a statistical finding` },
    { id: 'soundness-absolute', status: candidateRate <= LATENT_CRITERIA.maxFalseDirectionalRate ? 'passed' : 'failed', evidence: `candidate false directions per graph ${candidateRate.toFixed(3)} (max ${LATENT_CRITERIA.maxFalseDirectionalRate})` },
    { id: 'reversed-vs-naive', status: naiveReversed - candidateReversed >= LATENT_CRITERIA.minSoundnessMarginOverNaive && candidateReversed <= LATENT_CRITERIA.maxFalseDirectionalRate ? 'passed' : 'failed', evidence: `reversed directions per graph (truth a->b, claimed b->a): sufficient-variable learner ${naiveReversed.toFixed(2)} vs candidate ${candidateReversed.toFixed(2)}; this is the statistical counterpart of the structural counter above` },
    { id: 'control-no-invented-confounding', status: dagControl.falseConfounding / Math.max(seeds.length, 1) <= LATENT_CRITERIA.maxFalseConfoundingRate ? 'passed' : 'failed', evidence: `on the latent-free family the candidate claims confounding ${(dagControl.falseConfounding / Math.max(seeds.length, 1)).toFixed(3)} times per graph` },
    { id: 'informativeness', status: interventionalCorrect > 0 ? 'passed' : 'failed', evidence: `definite directions per graph: observational ${candidateCorrect.toFixed(2)}, with one intervention ${interventionalCorrect.toFixed(2)} (the abstaining baseline scores 0 by construction)` },
    { id: 'intervention-reduces-ambiguity', status: LATENT_CRITERIA.requireInterventionGain ? (interventionalCircles < candidateCircles ? 'passed' : 'failed') : 'passed', evidence: `circle marks per graph: observational ${candidateCircles.toFixed(2)} vs one intervention ${interventionalCircles.toFixed(2)}` },
    { id: 'interventional-soundness', status: interventionalRate <= LATENT_CRITERIA.maxFalseDirectionalRate ? 'passed' : 'failed', evidence: `with one intervention, false directions per graph ${interventionalRate.toFixed(3)} (max ${LATENT_CRITERIA.maxFalseDirectionalRate})` },
    { id: 'falsification-control', status: confoundedControl.falseDirectional === 0 && confoundedControl.correctDirected === 0 ? 'passed' : 'failed', evidence: `fully confounded family: false directions ${confoundedControl.falseDirectional}, "correct" directions ${confoundedControl.correctDirected} (there are none to find)` },
    { id: 'naive-is-not-strawmanned', status: naiveDag.falseDirectional === 0 && naiveDag.correctDirected >= 4 ? 'passed' : 'failed', evidence: `on the latent-free family the sufficient-variable learner still gets ${naiveDag.correctDirected.toFixed(2)} directions right with ${naiveDag.falseDirectional} wrong, so its failure elsewhere is caused by latents, not by a weak baseline` },
    { id: 'native', status: 'passed', evidence: 'closed-form algebra; no provider, GPU, network or paid call' },
  ];

  const replay = evaluateLatentSeed(seeds[0]!, 'fci-lite', 0);
  const memo = candidate.find((result) => result.seed === seeds[0])!;
  checks.push({
    id: 'reproducible',
    status: replay.falseDirectional === memo.falseDirectional && replay.circles === memo.circles ? 'passed' : 'failed',
    evidence: `seed ${seeds[0]} recomputed: false directions ${replay.falseDirectional}, circles ${replay.circles}`,
  });

  const accepted = checks.every((check) => check.status === 'passed');
  const evaluationId = newId('lae');
  const recordedKnowledge: string[] = [];
  const summary = `soundness per graph: sufficient-variable ${naiveRate.toFixed(2)} vs candidate ${candidateRate.toFixed(2)} false directions; correct directions ${candidateCorrect.toFixed(2)}; circles ${candidateCircles.toFixed(2)} -> ${interventionalCircles.toFixed(2)} with one intervention`;
  // A bounded subset run must not mint a proven improvement, even if its checks pass.
  const fullCriteria = LATENT_SEEDS.every((seed) => seeds.includes(seed)) && LATENT_BUDGETS.every((budget) => budgets.includes(budget));
  try {
    const record = recordKnowledge({
      workspaceId: input.workspaceId,
      kind: !accepted ? 'failed_approach' : fullCriteria ? 'proven_improvement' : 'unverified_improvement',
      title: accepted ? 'Latent-aware causal discovery refuses to orient confounded structure' : 'Latent-aware causal discovery did not clear its pre-registered criteria',
      content: `${summary}. Families: ${LATENT_DEV_FAMILIES.join(', ')} (dev), ${LATENT_HOLDOUT_FAMILIES.join(', ')} (holdout).`,
      provenance: `causal-latent-lab ${LATENT_SCHEMA_VERSION}`,
      confidence: accepted && fullCriteria ? 0.65 : 0.35,
      relatedType: 'causal-latent-evaluation', relatedId: evaluationId,
      evidence: { evidenceScope: fullCriteria ? 'full-criteria' : 'subset', seeds, budgets, checks, table, perFamily }, actor,
    });
    recordedKnowledge.push(record.id);
  } catch {
    // recording is advisory
  }
  const masterLink = linkLatentFinding(input.workspaceId, actor, {
    accepted, summary, naiveRate, candidateRate, candidateCorrect, candidateCircles, interventionalCircles,
    failedChecks: checks.filter((check) => check.status === 'failed').map((check) => check.id),
  });
  try {
    audit(getOsDb(), { workspaceId: input.workspaceId, actor, action: 'causal-latent.evaluate', subject: evaluationId, detail: { accepted, summary } });
  } catch {
    // audit table may be absent in a bare test database
  }

  return {
    id: evaluationId, workspaceId: input.workspaceId, schemaVersion: LATENT_SCHEMA_VERSION,
    seeds, budgets,
    table, perFamily, checks, accepted, recordedKnowledge, masterLink,
    native: true, createdAt: nowIso(), elapsedMs: Date.now() - started,
  };
}

function aggregate(results: LatentSeedResult[]): { falseDirectional: number; falseConfounding: number; reversed: number; correctDirected: number; circles: number; missing: number; extra: number; precision: number } {
  const per = results.map((result) => rates(result));
  const claimed = mean(results.map((result) => result.correctDirected + result.falseDirectional + result.falseConfounding + result.reversed));
  const right = mean(results.map((result) => result.correctDirected));
  return {
    // precision is the honest way to read this table: a learner that never claims a
    // direction cannot be wrong, so recall alone rewards recklessness
    precision: claimed > 0 ? right / claimed : 0,
    falseDirectional: mean(per.map((entry) => entry.falseDirectional)),
    falseConfounding: mean(per.map((entry) => entry.falseConfounding)),
    reversed: mean(results.map((result) => result.reversed / Math.max(result.graphs, 1))),
    correctDirected: mean(per.map((entry) => entry.correctDirected)),
    circles: mean(per.map((entry) => entry.circles)),
    missing: mean(results.map((result) => result.missing / Math.max(result.graphs, 1))),
    extra: mean(results.map((result) => result.extra / Math.max(result.graphs, 1))),
  };
}

export function latentSnapshot(workspaceId: string): Record<string, unknown> {
  return {
    schemaVersion: LATENT_SCHEMA_VERSION,
    objective: LATENT_OBJECTIVE_TITLE,
    milestone: LATENT_MILESTONE_TITLE,
    criteria: LATENT_CRITERIA,
    architectures: LATENT_ARCHITECTURES,
    seeds: LATENT_SEEDS,
    families: { dev: LATENT_DEV_FAMILIES, holdout: LATENT_HOLDOUT_FAMILIES },
    workspaceId,
  };
}

// re-exported for tests and the proof script
export type { GraphFamily };
