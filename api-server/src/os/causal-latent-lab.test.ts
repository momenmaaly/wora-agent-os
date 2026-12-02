import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const {
  LATENT_ALPHA, LATENT_ARCHITECTURES, LATENT_CRITERIA, LATENT_DEV_FAMILIES, LATENT_HOLDOUT_FAMILIES,
  LATENT_NODES, LATENT_SAMPLES, LATENT_SCHEMA_VERSION, LATENT_SEEDS,
  evaluateLatentSeed, generateLatentGraph, generateLatentSeed, latentSnapshot, learnLatent, learnPag,
  pagMetrics, runLatentEvaluation, sampleLatent,
} = await import('./causal-latent-lab.js');

const { mulberry32 } = await import('./causal-lab.js');

function rngFor(seed: number): () => number {
  return mulberry32(seed);
}

test('latent seeds hold one dev family and four structurally unseen holdout families', () => {
  const generated = generateLatentSeed(LATENT_SEEDS[0]!);
  assert.deepEqual(LATENT_DEV_FAMILIES, ['confounded-pair']);
  const families = generated.holdout.map((graph) => graph.family);
  // the dev family is deliberately kept as an in-distribution control; the four unseen
  // families must all be present, because generalisation is only claimed on those
  const unseen = families.filter((family) => !(LATENT_DEV_FAMILIES as readonly string[]).includes(family));
  assert.deepEqual([...unseen].sort(), [...LATENT_HOLDOUT_FAMILIES].sort());
  assert.deepEqual(families.filter((family) => (LATENT_DEV_FAMILIES as readonly string[]).includes(family)), ['confounded-pair']);
  assert.equal(generated.nodes, LATENT_NODES);
  assert.ok(generated.latents >= 1, 'a latent family must actually contain latents');
  for (const graph of generated.holdout) {
    assert.equal(graph.nodes, LATENT_NODES);
    // every adjacency is either directed or bidirected, never both, and never self-looping
    const seen = new Set<string>();
    for (const [a, b] of [...graph.directed, ...graph.bidirected]) {
      assert.notEqual(a, b);
      const pair = [a, b].sort((x, y) => x - y).join('-');
      assert.ok(!seen.has(pair), `duplicate adjacency ${pair}`);
      seen.add(pair);
    }
  }
});

test('holdout families differ from the dev family in the way their name claims', () => {
  const dag = generateLatentGraph('no-latent', 'ctl', 7);
  assert.equal(dag.bidirected.length, 0, 'the control family must have no confounding');
  const confounded = generateLatentGraph('fully-confounded', 'fc', 7);
  assert.equal(confounded.directed.length, 0, 'the fully confounded family has no directed edges');
  assert.ok(confounded.bidirected.length >= 2);
});

test('the sampler drops latent columns, so a learner never sees the confounder', () => {
  const graph = generateLatentGraph('confounded-pair', 'cp', 11);
  const rows = sampleLatent(graph, LATENT_SAMPLES, rngFor(11));
  assert.equal(rows.length, LATENT_SAMPLES);
  for (const row of rows) assert.equal(row.length, graph.nodes, 'only observed columns are returned');
});

test('an intervention changes the sampled distribution of the shifted node', () => {
  const graph = generateLatentGraph('confounded-pair', 'cp', 13);
  const observational = sampleLatent(graph, LATENT_SAMPLES, rngFor(13));
  const interventional = sampleLatent(graph, LATENT_SAMPLES, rngFor(13), { node: 0, value: 3 });
  const mean = (rows: number[][], column: number): number => rows.reduce((total, row) => total + row[column]!, 0) / rows.length;
  assert.ok(Math.abs(mean(interventional, 0) - 3) < 0.2, 'the intervened node is pinned at the do() value');
  assert.ok(Math.abs(mean(observational, 0) - 3) > 0.2, 'and the observational sample is not');
});

test('collider orientation is sound: it never invents confounding on a latent-free graph', () => {
  // Regression guard. An earlier version of this module applied a rule that set an
  // arrowhead where the truth has a tail and produced bidirected marks on 5 of 6 edges
  // of the latent-free control. That rule was removed; this test fails if it returns.
  for (const seed of LATENT_SEEDS.slice(0, 4)) {
    const graph = generateLatentSeed(seed).holdout.find((entry) => entry.family === 'no-latent')!;
    const edges = learnPag(sampleLatent(graph, LATENT_SAMPLES, rngFor(seed * 31 + 11)), { nodes: LATENT_NODES });
    const metrics = pagMetrics(graph, edges);
    assert.equal(metrics.falseConfounding, 0, `seed ${seed} invented confounding`);
    assert.ok(metrics.correctDirected > 0 || metrics.circles > 0, 'the learner must say something');
  }
});

test('the abstaining baseline is the soundness floor, and the naive learner breaks it', () => {
  const graph = generateLatentSeed(LATENT_SEEDS[0]!).holdout.find((entry) => entry.family === 'fully-confounded')!;
  const abstain = learnLatent(graph, 'conservative', 0, LATENT_SEEDS[0]!);
  assert.equal(abstain.metrics.falseDirectional, 0);
  assert.equal(abstain.metrics.falseConfounding, 0);
  assert.equal(abstain.metrics.correctDirected, 0, 'abstention buys soundness by claiming nothing');

  const naive = learnLatent(graph, 'naive-sufficient', 0, LATENT_SEEDS[0]!);
  assert.ok(naive.metrics.falseDirectional > 0, 'with no bidirected mark available, the naive learner must assert a direction');
  assert.ok(naive.metrics.correctDirected === 0, 'and on a fully confounded graph every such direction is wrong');
});

test('one intervention increases definite orientations without adding errors', () => {
  const seed = LATENT_SEEDS[0]!;
  const graph = generateLatentSeed(seed).holdout.find((entry) => entry.family === 'mixed')!;
  const observational = learnLatent(graph, 'fci-lite', 0, seed);
  const interventional = learnLatent(graph, 'fci-lite-interventional', 1, seed);
  assert.equal(interventional.interventions, 1);
  assert.equal(interventional.metrics.falseDirectional, 0);
  assert.equal(interventional.metrics.falseConfounding, 0);
  assert.ok(interventional.metrics.circles <= observational.metrics.circles, 'an experiment must not add ambiguity');
  assert.ok(interventional.metrics.correctDirected >= observational.metrics.correctDirected);
});

test('every architecture is deterministic for a given seed', () => {
  for (const architecture of LATENT_ARCHITECTURES) {
    const budget = architecture === 'fci-lite-interventional' ? 1 : 0;
    const first = evaluateLatentSeed(LATENT_SEEDS[1]!, architecture, budget);
    const second = evaluateLatentSeed(LATENT_SEEDS[1]!, architecture, budget);
    const strip = (value: typeof first): string => JSON.stringify({ ...value, elapsedMs: 0 });
    assert.equal(strip(first), strip(second), `${architecture} is not reproducible`);
  }
});

test('the full evaluation meets the pre-registered criteria', () => {
  const result = runLatentEvaluation({ workspaceId: 'ws-latent-test', actor: 'test' });
  assert.equal(result.schemaVersion, LATENT_SCHEMA_VERSION);
  assert.deepEqual(result.seeds, LATENT_SEEDS);
  assert.equal(result.accepted, true, result.checks.filter((check) => check.status === 'failed').map((check) => `${check.id}: ${check.evidence}`).join(' | '));
  assert.equal(result.table.length, LATENT_ARCHITECTURES.length);
  const byId = new Map(result.checks.map((check) => [check.id, check]));

  // soundness, stated two ways: the structural counter and the statistical one
  assert.equal(byId.get('soundness-absolute')!.status, 'passed');
  assert.equal(byId.get('reversed-vs-naive')!.status, 'passed');
  assert.equal(byId.get('control-no-invented-confounding')!.status, 'passed');
  assert.equal(byId.get('interventional-soundness')!.status, 'passed');
  assert.equal(byId.get('falsification-control')!.status, 'passed');
  assert.equal(byId.get('reproducible')!.status, 'passed');
  assert.equal(byId.get('native')!.status, 'passed');

  // the baseline is not a strawman: it is competent where latents are absent
  const honest = byId.get('naive-is-not-strawmanned')!;
  assert.equal(honest.status, 'passed');
  assert.ok(honest.evidence.includes('still gets'));

  // an evaluation that claims a direction must be right; abstention is not rated as precision
  const interventional = result.table.find((row) => row.architecture === 'fci-lite-interventional')!;
  assert.ok(interventional.correctDirected > 0);
  assert.equal(interventional.precision, 1);
});

test('criteria are declared, not tuned: the declared thresholds are the ones enforced', () => {
  assert.equal(LATENT_CRITERIA.maxFalseDirectionalRate, 0.1);
  assert.ok(LATENT_CRITERIA.minSeeds <= LATENT_SEEDS.length);
  assert.ok(LATENT_SEEDS.every((seed) => seed >= 1009 && seed <= 1069), 'seeds stay disjoint from earlier missions');
  assert.ok(LATENT_ALPHA > 0 && LATENT_ALPHA < 0.05);
});

test('snapshot exposes the criteria without running the benchmark', () => {
  const snapshot = latentSnapshot('ws-latent') as Record<string, unknown>;
  assert.equal(snapshot['objective'], 'Causal discovery under latent confounding');
  assert.deepEqual(snapshot['criteria'], LATENT_CRITERIA);
  assert.deepEqual(snapshot['seeds'], LATENT_SEEDS);
});
