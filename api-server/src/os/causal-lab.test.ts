import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const {
  CAUSAL_ARCHITECTURES, CAUSAL_CRITERIA, CAUSAL_NODES, CAUSAL_SAMPLES, CAUSAL_SEEDS,
  cpdagOf, evaluateCausalSeed, exactDag, generateCausalSeed, learnCausal, mecMembers,
  meanEffects, pcCpdag, runCausalEvaluation, sampleCausal, structuralMetrics,
  DEV_FAMILIES, HOLDOUT_FAMILIES, causalSnapshot,
} = await import('./causal-lab.js');

function rngFor(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
}

test('seeds carry one dev family and four structurally unseen holdout families', () => {
  const generated = generateCausalSeed(11);
  assert.deepEqual(DEV_FAMILIES, ['diamond']);
  assert.deepEqual(generated.holdout.map((graph) => graph.family), HOLDOUT_FAMILIES);
  assert.ok(HOLDOUT_FAMILIES.every((family) => !DEV_FAMILIES.includes(family)));
  for (const graph of [...generated.dev, ...generated.holdout]) {
    assert.equal(graph.nodes, CAUSAL_NODES);
    assert.equal(graph.order.length, graph.nodes);
    assert.equal(new Set(graph.order).size, graph.nodes);
    // acyclic: every edge runs forward in the topological order
    const position = new Map(graph.order.map((node, index) => [node, index]));
    for (const [parent, child] of graph.edges) assert.ok(position.get(parent)! < position.get(child)!);
  }
  assert.deepEqual(generateCausalSeed(11).holdout.map((graph) => graph.edges), generated.holdout.map((graph) => graph.edges));
});

test('node labels are permuted so that index order cannot leak the causal direction', () => {
  // If labels were canonical, "orient undirected edges by index order" would silently
  // recover the truth and every abstaining baseline would look clairvoyant.
  const generated = generateCausalSeed(29);
  const canonical = generated.holdout.every((graph) => graph.edges.every(([parent, child]) => parent < child));
  assert.equal(canonical, false);
  const ambiguity = generated.holdout.filter((graph) => cpdagOf(graph.parents).undirected.length > 0);
  assert.ok(ambiguity.length >= 3);
});

test('an intervention clamps its target exactly and propagates to descendants', () => {
  const graph = generateCausalSeed(11).holdout.find((candidate) => candidate.family === 'chain')!;
  const rng = rngFor(3);
  const observational = sampleCausal(graph, 400, rng);
  const meanOf = (rows: number[][], node: number): number => rows.reduce((total, row) => total + row[node]!, 0) / rows.length;
  const root = graph.order[0]!;
  assert.ok(Math.abs(meanOf(observational.rows, root)) < 0.15, 'observational root mean is ~0');
  const clamped = sampleCausal(graph, 400, rng, { node: root, value: 1 });
  assert.ok(clamped.rows.every((row) => row[root] === 1), 'target is pinned exactly');
  const child = graph.edges.find(([parent]) => parent === root)![1];
  const expected = graph.beta[child]![root]!;
  assert.ok(Math.abs(meanOf(clamped.rows, child) - expected) < 0.1, 'child mean follows the structural coefficient');
});

test('observational data alone cannot orient a chain: the equivalence class is wide', () => {
  const graph = generateCausalSeed(11).holdout.find((candidate) => candidate.family === 'chain')!;
  const rows = sampleCausal(graph, CAUSAL_SAMPLES, rngFor(7)).rows;
  const cpdag = pcCpdag(rows);
  assert.equal(cpdag.directed.length, 0, 'a chain has no v-structure to license any direction');
  assert.ok(cpdag.undirected.length >= CAUSAL_NODES - 2, 'nearly every edge stays unoriented');
  const truth = cpdagOf(graph.parents);
  assert.equal(truth.undirected.length, graph.edges.length);
  assert.ok(mecMembers(graph.parents).length > 1);
});

test('the collider family is fully oriented by observational data, so it is a null control', () => {
  for (const seed of CAUSAL_SEEDS) {
    const collider = generateCausalSeed(seed).holdout.find((graph) => graph.family === 'collider')!;
    assert.equal(cpdagOf(collider.parents).undirected.length, 0);
  }
});

test('exact structure search recovers the skeleton of an unseen graph', () => {
  const graph = generateCausalSeed(47).holdout.find((candidate) => candidate.family === 'confounder')!;
  const rows = sampleCausal(graph, CAUSAL_SAMPLES, rngFor(13)).rows;
  const learned = exactDag([{ rows, intervention: null, value: 0 }], graph.nodes);
  const metrics = structuralMetrics(graph, {
    parents: learned,
    directed: learned.map((list, child) => list.map((parent) => [parent, child] as [number, number])).flat(),
    undirected: [], interventions: [], revisions: 0, effectMae: 0, targetDisagreement: 0,
  });
  assert.ok(metrics.missing <= 1 && metrics.extra <= 1, `skeleton error ${metrics.missing}/${metrics.extra}`);
  // orientation is still a coin flip without interventions
  assert.ok(metrics.reversed >= 1);
});

test('interventional mean effects match an exact path expansion', () => {
  const parents = [[], [0], [1], [2]];
  const beta = [[0, 0, 0, 0], [1.5, 0, 0, 0], [0, -0.5, 0, 0], [0, 0, 2, 0]];
  const effects = meanEffects(parents, beta, 0, 1);
  assert.deepEqual(effects.map((value) => Number(value.toFixed(6))), [1, 1.5, -0.75, -1.5]);
  const clamped = meanEffects(parents, beta, 2, 1);
  assert.equal(clamped[0], 0, 'ancestors are untouched by do()');
  assert.equal(clamped[1], 0);
  assert.equal(clamped[3], 2);
});

test('the paired design gives every architecture the identical observational sample', () => {
  // Regression test: an architecture- or budget-dependent RNG seed made every
  // comparison an unpaired one against a different draw of the data.
  const graph = generateCausalSeed(71).holdout[0]!;
  const observational = learnCausal(graph, 'observational-ges', 0, 71);
  const viaRandom = learnCausal(graph, 'random-intervention', 0, 71);
  const viaActive = learnCausal(graph, 'active-intervention', 0, 71);
  assert.deepEqual(observational.parents, viaRandom.parents);
  assert.deepEqual(observational.parents, viaActive.parents);
  assert.equal(observational.effectMae, viaActive.effectMae);
});

test('evaluation is deterministic for a seed and architecture', () => {
  const first = evaluateCausalSeed(101, 'active-intervention', 1);
  const second = evaluateCausalSeed(101, 'active-intervention', 1);
  const { elapsedMs: _first, ...rest } = first;
  const { elapsedMs: _second, ...again } = second;
  assert.deepEqual(rest, again);
  assert.equal(first.graphs, HOLDOUT_FAMILIES.length);
});

test('interventions reduce structural error at a tight budget while the blind ablation does not', () => {
  const graph = generateCausalSeed(11).holdout.find((candidate) => candidate.family === 'chain')!;
  const baseline = structuralMetrics(graph, learnCausal(graph, 'observational-ges', 0, 11)).shd;
  const treated = structuralMetrics(graph, learnCausal(graph, 'active-intervention', 1, 11)).shd;
  const blind = structuralMetrics(graph, learnCausal(graph, 'active-blind', 1, 11)).shd;
  assert.ok(treated < baseline, `intervention ${treated} should beat observational ${baseline}`);
  assert.equal(blind, baseline, 'targeting without using the evidence must change nothing');
});

test('the harness refuses to certify a thin run and records why', () => {
  const result = runCausalEvaluation({ workspaceId: 'ws-causal-thin', seeds: [11, 29], budgets: [0, 1] });
  assert.equal(result.accepted, false);
  const seedsCheck = result.checks.find((check) => check.id === 'seeds')!;
  assert.equal(seedsCheck.status, 'failed');
  assert.ok(seedsCheck.evidence.includes(`minimum ${CAUSAL_CRITERIA.minSeeds}`));
  const control = result.checks.find((check) => check.id === 'falsification-control')!;
  assert.equal(control.status, 'passed', 'a family with no ambiguity must show no gain');
  const mechanism = result.checks.find((check) => check.id === 'targeting-mechanism')!;
  assert.equal(mechanism.status, 'passed');
  assert.ok(result.contrasts.length >= 3);
  assert.ok(result.recordedKnowledge.length >= 1, 'a negative result is still recorded as knowledge');
  assert.equal(result.native, true);
  assert.equal(result.externalModelRequired, false);
});

test('snapshot exposes the pre-registered criteria without running the benchmark', () => {
  const snapshot = causalSnapshot('ws-causal') as Record<string, unknown>;
  assert.equal(snapshot['objective'], 'Interventional causal discovery');
  assert.deepEqual(snapshot['criteria'], CAUSAL_CRITERIA);
  assert.deepEqual(snapshot['seeds'], CAUSAL_SEEDS);
  assert.ok(CAUSAL_ARCHITECTURES.includes('active-intervention'));
});
