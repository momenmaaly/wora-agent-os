import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const {
  NS_ALPHA, NS_ARCHITECTURES, NS_CRITERIA, NS_DEV, NS_HOLDOUT, NS_NODES, NS_SAMPLES, NS_SCHEMA_VERSION,
  NS_SEEDS, NS_STREAM_TYPES, NS_TRANSFER_STRATEGIES,
  buildStream, chiSquareQuantile, estimateRegime, generateEnvironment, makeTracker, nonStationarySnapshot,
  regimeOf, runTransfer, runTransferAsymmetric, sampleWindow, solveLinear, structureError, testCorrelation,
  testMechanism, totalEffects, trueEffects, learnStructure,
} = await import('./causal-nonstationary-lab.js');

const { mulberry32 } = await import('./causal-lab.js');

function windowsFor(stream: ReturnType<typeof buildStream>, seed = 3): number[][][] {
  return stream.regimes.map((regime, window) => sampleWindow(stream.env, regime, NS_SAMPLES, mulberry32(seed * 1000 + window)));
}

test('linear algebra: total effects of a chain are the product of its coefficients', () => {
  // 0 -> 1 -> 2 with coefficients 2 and 3
  const parents = [[], [0], [1]];
  const beta = [[0, 0, 0], [2, 0, 0], [0, 3, 0]];
  const effects = totalEffects(parents, beta, 3);
  assert.equal(effects[1]![0], 2);
  assert.equal(effects[2]![1], 3);
  assert.equal(effects[2]![0], 6, 'a two-hop effect is the product of the path');
  assert.equal(effects[0]![2], 0, 'effects never run backwards');
  assert.deepEqual(solveLinear([[2, 0], [0, 4]], [2, 8]), [1, 2]);
  assert.equal(solveLinear([[1, 1], [1, 1]], [1, 1]), null, 'a singular system is reported, not fudged');
});

test('chi-square quantiles match the textbook values used as thresholds', () => {
  assert.ok(Math.abs(chiSquareQuantile(0.99, 1) - 6.635) < 0.05);
  assert.ok(Math.abs(chiSquareQuantile(0.99, 2) - 9.210) < 0.05);
  assert.ok(Math.abs(chiSquareQuantile(0.95, 3) - 7.815) < 0.1);
});

test('a held-out environment is structurally different from the development one', () => {
  assert.ok(NS_HOLDOUT.every((entry) => entry.structure !== NS_DEV.structure || entry.coefficients !== NS_DEV.coefficients));
  const shapes = new Set<string>();
  for (const entry of NS_HOLDOUT) {
    const env = generateEnvironment(entry.structure, entry.coefficients, NS_SEEDS[0]!);
    assert.equal(env.nodes, NS_NODES);
    // acyclic by construction: every edge runs forward in the topological order
    const position = new Map(env.order.map((node, index) => [node, index]));
    for (let child = 0; child < env.nodes; child += 1) {
      for (const parent of env.parents[child]!) assert.ok(position.get(parent)! < position.get(child)!);
    }
    shapes.add(JSON.stringify(env.parents));
  }
  assert.equal(shapes.size, NS_HOLDOUT.length, 'each held-out family has its own topology');
});

test('each change type changes the mechanisms it claims to, and nothing else', () => {
  for (const type of NS_STREAM_TYPES) {
    const stream = buildStream(type, 'chain', 'standard', 41);
    const before = stream.regimes[stream.onset - 1]!;
    const during = stream.regimes[stream.onset]!;
    const changedNodes = [...Array(stream.env.nodes).keys()].filter((node) =>
      before.sigma[node] !== during.sigma[node]
      || stream.env.parents[node]!.some((parent) => before.beta[node]![parent] !== during.beta[node]![parent]));
    assert.deepEqual(changedNodes.sort((a, b) => a - b), stream.truth.map((entry) => entry.node).sort((a, b) => a - b), `${type} truth must match the regime difference`);
    if (type === 'invariant') assert.equal(stream.truth.length, 0);
    if (type === 'temporary') {
      const after = stream.regimes[Math.min(stream.onset + 4, stream.regimes.length - 1)]!;
      assert.deepEqual(after.beta, before.beta, 'a temporary change returns to the original mechanism');
    }
  }
});

test('an upstream scale change moves correlations but not downstream mechanisms', () => {
  // This is the property the whole module is built on, so it is asserted directly.
  const stream = buildStream('upstream-shift', 'chain', 'standard', 41);
  const root = stream.truth[0]!.node;
  const downstream = [...Array(stream.env.nodes).keys()].filter((node) => node !== root && stream.env.parents[node]!.length > 0);
  const before = windowsFor(stream, 41)[stream.onset - 1]!;
  const after = windowsFor(stream, 41)[stream.onset + 1]!;
  const regime = estimateRegime(stream.env, windowsFor(stream, 41).slice(0, 2));

  let mechanismFlags = 0;
  let correlationFlags = 0;
  for (const node of downstream) {
    const parents = stream.env.parents[node]!;
    if (testMechanism(after, node, parents, regime, NS_ALPHA).changed) mechanismFlags += 1;
    if (testCorrelation(after, before, node, parents, NS_ALPHA)) correlationFlags += 1;
  }
  assert.ok(correlationFlags >= 1, 'a correlation test should be fooled by the upstream shift');
  assert.ok(mechanismFlags <= 1, `the mechanism test must stay quiet downstream (fired ${mechanismFlags} times)`);
});

test('the mechanism test fires on the mechanism that actually changed', () => {
  const stream = buildStream('permanent', 'chain', 'standard', 41);
  const node = stream.truth[0]!.node;
  const parents = stream.env.parents[node]!;
  const windows = windowsFor(stream, 41);
  const regime = estimateRegime(stream.env, windows.slice(0, 2));
  const test = testMechanism(windows[stream.onset + 1]!, node, parents, regime, NS_ALPHA);
  assert.equal(test.changed, true, 'the changed mechanism must reject the old regime');
  assert.ok(test.lr > test.threshold);
});

test('the tracker attributes a permanent change to exactly the changed mechanism', () => {
  const stream = buildStream('permanent', 'dense', 'alternating', 67);
  const windows = windowsFor(stream, 67);
  const tracker = makeTracker('mechanism-tracker', stream.env, estimateRegime(stream.env, windows.slice(0, 3)));
  let detectedAt: number | null = null;
  for (let window = 3; window < windows.length; window += 1) {
    const observation = tracker.observe(windows[window]!, window);
    if (detectedAt === null) detectedAt = observation.detectedAt;
  }
  assert.deepEqual(tracker.attributed().sort((a, b) => a - b), stream.truth.map((entry) => entry.node));
  assert.ok(detectedAt !== null && detectedAt - stream.onset <= 4, `detected at ${detectedAt} for onset ${stream.onset}`);
});

test('an invariant stream does not fire', () => {
  const stream = buildStream('invariant', 'grid', 'near-cancellation', 41);
  const windows = windowsFor(stream, 41);
  const tracker = makeTracker('mechanism-tracker', stream.env, estimateRegime(stream.env, windows.slice(0, 3)));
  let fired = false;
  for (let window = 3; window < windows.length; window += 1) if (tracker.observe(windows[window]!, window).detectedAt !== null) fired = true;
  assert.equal(fired, false);
  assert.deepEqual(tracker.attributed(), []);
});

test('the four change types are told apart', () => {
  const results: Array<{ type: string; kind: string | null }> = [];
  for (const type of ['permanent', 'gradual', 'temporary', 'recurring'] as const) {
    const stream = buildStream(type, 'chain', 'standard', 67);
    const windows = windowsFor(stream, 67);
    const tracker = makeTracker('mechanism-tracker', stream.env, estimateRegime(stream.env, windows.slice(0, 3)));
    const changed = stream.truth[0]!.node;
    let kind: string | null = null;
    for (let window = 3; window < windows.length; window += 1) {
      for (const event of tracker.observe(windows[window]!, window).classifications) if (event.node === changed) kind = event.kind;
    }
    results.push({ type, kind });
  }
  const correct = results.filter((entry) => entry.kind === entry.type).length;
  assert.ok(correct >= 2, `expected at least two of four types on this stream set, got ${JSON.stringify(results)}`);
});

test('abstention is conditional on materiality, not on any contradiction', () => {
  // materiality 0: withhold on every unconfirmed contradiction
  // materiality high: answer unless the answer itself would change
  const stream = buildStream('permanent', 'chain', 'standard', 41);
  const windows = windowsFor(stream, 41);
  const target = stream.env.parents[stream.truth[0]!.node]![0]!;
  const count = (materiality: number): number => {
    const tracker = makeTracker('mechanism-tracker', stream.env, estimateRegime(stream.env, windows.slice(0, 3)), { materiality });
    let abstentions = 0;
    for (let window = 3; window < windows.length; window += 1) {
      tracker.observe(windows[window]!, window);
      if (tracker.predict(target, 1) === null) abstentions += 1;
    }
    return abstentions;
  };
  const strict = count(0);
  const material = count(0.25);
  assert.ok(strict >= 1, 'a strict tracker withholds while contradicted');
  assert.ok(material <= strict, 'materiality can only reduce withholding');
});

test('a temporal change is rolled back instead of being adopted', () => {
  const stream = buildStream('temporary', 'chain', 'standard', 41);
  const windows = windowsFor(stream, 41);
  const node = stream.truth[0]!.node;
  const parent = stream.env.parents[node]![0]!;
  const original = regimeOf(stream.env).beta[node]![parent]!;
  const tracker = makeTracker('mechanism-tracker', stream.env, estimateRegime(stream.env, windows.slice(0, 3)));
  for (let window = 3; window < windows.length; window += 1) tracker.observe(windows[window]!, window);
  const final = tracker.regime().beta[node]![parent]!;
  assert.ok(Math.abs(final - original) < Math.abs(original) * 0.5, `the original coefficient ${original.toFixed(2)} should be restored, got ${final.toFixed(2)}`);
});

test('transfer: copying a source wholesale hurts, and gating does not', () => {
  for (const entry of NS_HOLDOUT) {
    const runs = runTransfer(entry.structure, entry.coefficients, NS_SEEDS[0]!);
    const byStrategy = new Map(runs.map((run) => [run.strategy, run]));
    assert.equal(runs.length, NS_TRANSFER_STRATEGIES.length);
    const scratch = byStrategy.get('scratch')!;
    const full = byStrategy.get('full-transfer')!;
    const gated = byStrategy.get('invariance-gated')!;
    assert.ok(full.changedParameterError > scratch.changedParameterError, 'negative transfer is the hazard this guards against');
    assert.ok(gated.changedParameterError <= full.changedParameterError, 'gating must re-estimate what changed');
  }
});

test('asymmetric transfer: gating retains what it does not need to relearn', () => {
  const runs = runTransferAsymmetric('chain', 'heavy-tail', NS_SEEDS[0]!);
  const byStrategy = new Map(runs.map((run) => [run.strategy, run]));
  const scratch = byStrategy.get('scratch')!;
  const gated = byStrategy.get('invariance-gated')!;
  assert.ok(runs.every((run) => run.sourceSamples > run.targetSamples), 'the source history must be the longer one');
  assert.ok(gated.invariantParameterError < scratch.invariantParameterError, 'a long source history should beat a short target sample on invariant mechanisms');
  assert.ok(gated.changedParameterError <= scratch.changedParameterError * 1.5, 'and must not wreck the changed ones');
});

test('structure errors separate a wrong skeleton from a reversed edge', () => {
  const truth = [[], [0], [1]];
  assert.deepEqual(structureError(truth, [[], [0], [1]]), { missing: 0, extra: 0, reversed: 0 });
  // the same skeleton, reversed: what observational data cannot resolve
  assert.deepEqual(structureError(truth, [[1], [2], []]), { missing: 0, extra: 0, reversed: 2 });
  assert.deepEqual(structureError(truth, [[], [], []]), { missing: 2, extra: 0, reversed: 0 });
  const learned = learnStructure([windowsFor(buildStream('invariant', 'chain', 'heavy-tail', 41))[0]!], 6);
  assert.equal(learned.length, 6);
});

test('everything is deterministic for a given seed', () => {
  const a = buildStream('recurring', 'grid', 'near-cancellation', 67);
  const b = buildStream('recurring', 'grid', 'near-cancellation', 67);
  assert.deepEqual(a.regimes.map((regime) => regime.beta), b.regimes.map((regime) => regime.beta));
  const windows = windowsFor(a, 67);
  const run = (): number[] => {
    const tracker = makeTracker('mechanism-tracker', a.env, estimateRegime(a.env, windows.slice(0, 3)));
    const out: number[] = [];
    for (let window = 3; window < windows.length; window += 1) out.push(tracker.observe(windows[window]!, window).attributed.length);
    return out;
  };
  assert.deepEqual(run(), run());
});

test('the intervention sampler actually intervenes', () => {
  const env = generateEnvironment('chain', 'standard', 41);
  const regime = regimeOf(env);
  const root = env.order[0]!;
  const child = env.parents.findIndex((parents) => parents.includes(root));
  const rows = sampleWindow(env, regime, 400, mulberry32(5), { node: root, value: 2.5 });
  assert.ok(rows.every((row) => row[root] === 2.5));
  assert.notEqual(trueEffects(env, regime, root, 1)[child], 0, 'intervening on a root moves its child');
  assert.equal(trueEffects(env, regime, child, 1)[root], 0, 'and never moves its own parent');
});

test('criteria are declared and the snapshot exposes them without running the benchmark', () => {
  assert.ok(NS_CRITERIA.minDetectionRate > 0 && NS_CRITERIA.minDetectionRate <= 1);
  assert.equal(NS_ARCHITECTURES.length, 4);
  assert.ok(NS_STREAM_TYPES.includes('upstream-shift'));
  assert.ok(NS_SEEDS.every((seed) => seed > 0));
  const snapshot = nonStationarySnapshot('ws-ns') as Record<string, unknown>;
  assert.equal(snapshot['objective'], 'Non-stationary causal intelligence');
  assert.deepEqual(snapshot['criteria'], NS_CRITERIA);
  assert.equal(NS_SCHEMA_VERSION, '1.0');
});
