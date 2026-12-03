import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const { selectAlgorithm } = await import('./algorithms.js');
const { selectScientificMethod } = await import('./science.js');
const { runCausalEvaluation, CAUSAL_OBJECTIVE_TITLE } = await import('./causal-lab.js');
const { seedCausalResearch, selfImprovementTick, drainSelfImprovementJobs, listSelfImprovementCandidates } = await import('./self-improvement.js');
const { registerMasterMission, listMasterObjectives, addBacklogItem } = await import('./mission-runtime.js');
const { getOsDb } = await import('./db.js');

test('a causal request without intervention data stays explicitly unsupported', () => {
  const selection = selectAlgorithm({ objective: 'estimate a causal effect', features: { problemType: 'causal_analysis' } });
  assert.equal(selection.status, 'unsupported');
  assert.equal(selection.primary, null);
  assert.match(selection.warnings.join(' '), /intervention/iu);
  const byRequirement = selectAlgorithm({ features: { requires: ['causal_analysis'] } });
  assert.equal(byRequirement.status, 'unsupported');
});

test('a causal request backed by intervention data selects the native engine with a scoped guarantee', () => {
  const selection = selectAlgorithm({
    objective: 'which lever moves retention',
    features: { problemType: 'causal_analysis', hasInterventionalData: true },
  });
  assert.equal(selection.status, 'selected');
  assert.equal(selection.primary?.algorithmId, 'causal-interventional-discovery');
  assert.equal(selection.primary?.toolId, 'causal.interventional');
  assert.equal(selection.problemKind, 'causal_analysis');
  const limitations = (selection.primary?.limitations ?? []).join(' ').toLowerCase();
  assert.match(limitations, /latent confounder/u);
  assert.match(limitations, /observational/u);
});

test('the scientific catalog reports causal discovery as partial, not implemented', () => {
  const selection = selectScientificMethod({ features: { problemType: 'causal_analysis', hasInterventionalData: true } });
  assert.equal(selection.status, 'selected');
  assert.equal(selection.method?.algorithmId, 'causal-interventional-discovery');
  assert.equal(selection.method?.status, 'partial');
  assert.equal(selection.domain, 'decision_causal');
  // observational-only causal inference must remain a declared gap
  assert.ok(selection.rejectedAlternatives.some((entry) => /observational/iu.test(entry.name)));
});

test('an evaluation links itself to the durable master mission and its objective', () => {
  const workspaceId = 'ws-causal-link';
  const master = registerMasterMission(workspaceId, {
    key: 'causal-linking-test',
    title: 'Causal mission',
    objective: 'Verify that a causal evaluation attaches its finding to the durable mission record.',
  }, 'test');
  addBacklogItem(workspaceId, master.id, {
    title: 'Causal discovery',
    objective: 'Learn intervention effects on unseen graph families.',
    kind: 'research',
  }, 'test');
  const result = runCausalEvaluation({ workspaceId, seeds: [11], budgets: [0] });
  assert.equal(result.masterLink.linked, true);
  assert.equal(result.masterLink.masterId, master.id);
  const objectives = listMasterObjectives(workspaceId, master.id);
  assert.ok(objectives.some((objective) => objective.title === CAUSAL_OBJECTIVE_TITLE));
  const row = getOsDb().prepare('SELECT COUNT(*) AS n FROM os_master_mission_milestones WHERE objective_id = ?').get(result.masterLink.objectiveId) as { n: number };
  assert.ok(row.n >= 1);
});

test('seeding registers one causal self-improvement candidate and the tick evaluates it', async () => {
  const workspaceId = 'ws-causal-self-improvement';
  const first = seedCausalResearch(workspaceId, 'test');
  assert.equal(first?.evaluator, 'causal-architecture');
  assert.equal(first?.key, 'causality.interventional-discovery');
  const again = seedCausalResearch(workspaceId, 'test');
  assert.equal(again?.id, first?.id, 'seeding is idempotent');
  const tick = await selfImprovementTick({ workspaceId, actor: 'test' });
  assert.equal(tick.acted, true);
  assert.equal(tick.candidateKey, 'causality.interventional-discovery');
  assert.ok(tick.jobId, 'the tick records a durable job instead of running the benchmark');
  assert.equal(tick.jobStatus, 'queued');
  const ran = await drainSelfImprovementJobs({ workspaceId, actor: 'test' });
  assert.equal(ran.completed, 1, 'the queued job runs to completion outside the tick');
  const candidate = listSelfImprovementCandidates(workspaceId).find((item) => item.key === 'causality.interventional-discovery')!;
  assert.ok(['accepted', 'rejected'].includes(candidate.status));
  assert.ok((candidate.result?.checks ?? []).length >= 10);
  const causalCheck = candidate.result?.checks.find((check) => check.id === 'falsification-control');
  assert.equal(causalCheck?.status, 'passed');
});

test('the tool withholds orientation when the caller declares latent confounding', async () => {
  const { runTool } = await import('./tools.js');
  const { generateCausalSeed, sampleCausal, mulberry32 } = await import('./causal-lab.js');
  const graph = generateCausalSeed(11).holdout[0]!;
  const rows = sampleCausal(graph, 600, mulberry32(5)).rows;
  const variables = graph.order.map((_, position) => `x${position}`);
  const ctx = { workspaceId: 'ws-latent-tool', actor: 'test', permissions: new Set<string>() };

  const withheld = await runTool('causal.interventional', { variables, datasets: [{ rows, intervenedVariable: null }], possibleLatentConfounding: true }, ctx);
  assert.equal(withheld.ok, true);
  const output = withheld.output as Record<string, unknown>;
  assert.equal(output['identified'], false);
  assert.equal(output['orientationPolicy'], 'withheld-under-latent-confounding');
  assert.equal((output['directedEdges'] ?? null), null, 'no direction may be asserted under latent confounding');
  const edges = output['edges'] as Array<{ atA: string; atB: string }>;
  assert.ok(edges.length > 0, 'the adjacency structure is still reported');
  assert.ok(edges.every((edge) => edge.atA !== 'tail' || edge.atB !== 'arrow'), 'and carries no definite direction');
  const next = output['nextExperiment'] as { variable: string; ambiguousMarks: number } | null;
  assert.ok(next && next.ambiguousMarks > 0, 'the unresolved ambiguity is turned into a named experiment');
  assert.ok(variables.includes(next!.variable));
});

test('the same data without a declared latent problem selects a direction, so the refusal is conditional', async () => {
  const { runTool } = await import('./tools.js');
  const { generateCausalSeed, sampleCausal, mulberry32 } = await import('./causal-lab.js');
  const graph = generateCausalSeed(11).holdout[0]!;
  const observational = sampleCausal(graph, 600, mulberry32(5));
  const interventional = sampleCausal(graph, 600, mulberry32(9), { node: 0, value: 2 });
  const variables = graph.order.map((_, position) => `x${position}`);
  const ctx = { workspaceId: 'ws-latent-tool', actor: 'test', permissions: new Set<string>() };
  const result = await runTool('causal.interventional', {
    variables,
    datasets: [
      { rows: observational.rows, intervenedVariable: null },
      { rows: interventional.rows, intervenedVariable: 'x0', value: 2 },
    ],
  }, ctx);
  assert.equal(result.ok, true);
  const output = result.output as Record<string, unknown>;
  assert.equal(output['identified'], true);
  const learned = (output['directedEdges'] as Array<{ from: string; to: string }>)
    .map((edge) => `${edge.from}->${edge.to}`).sort();
  const truth = graph.edges.map(([from, to]) => `x${from}->x${to}`).sort();
  assert.deepEqual(learned, truth, 'with an intervention the exact graph is recovered');

  const refused = await runTool('causal.interventional', { variables, datasets: [{ rows: observational.rows, intervenedVariable: null }] }, ctx);
  assert.equal(refused.ok, true);
  assert.equal((refused.output as Record<string, unknown>)['refused'], true, 'an interventional claim without an intervention is refused');
});

test('the latent capability is registered as partial and the latent objective seeds once', async () => {
  const { selectScientificMethod } = await import('./science.js');
  const { seedCausalLatentResearch, listSelfImprovementCandidates } = await import('./self-improvement.js');
  const workspaceId = 'ws-latent-seed';

  const first = seedCausalLatentResearch(workspaceId, 'test');
  assert.equal(first?.key, 'causality.latent-confounder-discovery');
  assert.equal(first?.evaluator, 'causal-latent-architecture');
  const second = seedCausalLatentResearch(workspaceId, 'test');
  assert.equal(second?.id, first?.id, 'seeding is idempotent');
  const matches = listSelfImprovementCandidates(workspaceId).filter((candidate) => candidate.key.startsWith('causality.latent-confounder-discovery'));
  assert.equal(matches.length, 1);

  // a latent-declared causal request must reach the latent-aware entry, not the
  // sufficient-variable one whose own precondition excludes unobserved common causes
  const selection = selectScientificMethod({ features: { problemType: 'causal_analysis', hasLatentConfounders: true } });
  assert.equal(selection.status, 'selected');
  assert.equal(selection.method?.algorithmId, 'causal-latent-discovery');
  assert.equal(selection.method?.status, 'partial');
  assert.match(selection.method?.name ?? '', /latent/iu);
  assert.match(selection.algorithmSelection.warnings.join(' '), /withheld/iu);

  const algorithm = selectAlgorithm({ features: { problemType: 'causal_analysis', hasLatentConfounders: true } });
  assert.equal(algorithm.primary?.algorithmId, 'causal-latent-discovery');
  assert.equal(algorithm.primary?.toolId, 'causal.interventional');
  assert.deepEqual(algorithm.missingInformation, ['one row group per dataset over the same variables'], 'an intervention is optional when latents are declared');

  // and with no latents and no intervention the gap stays explicit
  const bare = selectAlgorithm({ features: { problemType: 'causal_analysis' } });
  assert.equal(bare.status, 'unsupported');
});

test('a windowed causal request reaches the regime-tracking entry, and a stable one does not', () => {
  const windowed = selectAlgorithm({ features: { problemType: 'causal_analysis', hasTemporalRegimes: true } });
  assert.equal(windowed.status, 'selected');
  assert.equal(windowed.primary?.algorithmId, 'causal-regime-tracking');
  assert.equal(windowed.primary?.toolId, 'causal.regime_track');
  assert.match(windowed.warnings.join(' '), /structure is treated as stable/iu);

  const stable = selectAlgorithm({ features: { problemType: 'causal_analysis', hasInterventionalData: true } });
  assert.equal(stable.primary?.algorithmId, 'causal-interventional-discovery', 'a stable world must not be routed to the change tracker');

  const scientific = selectScientificMethod({ features: { problemType: 'causal_analysis', hasTemporalRegimes: true } });
  assert.equal(scientific.method?.algorithmId, 'causal-regime-tracking');
  assert.equal(scientific.method?.status, 'partial');
});

test('the regime tracker names the changed mechanism and predicts under the new regime', async () => {
  const { runTool } = await import('./tools.js');
  const lab = await import('./causal-nonstationary-lab.js');
  const { mulberry32 } = await import('./causal-lab.js');
  const stream = lab.buildStream('permanent', 'chain', 'heavy-tail', 67);
  const windows = stream.regimes.map((regime, window) =>
    lab.sampleWindow(stream.env, regime, lab.NS_SAMPLES, mulberry32(window * 3 + 1)));
  const variables = [...Array(stream.env.nodes).keys()].map((node) => `x${node}`);
  const edges = stream.env.parents.flatMap((list, child) => list.map((parent) => ({ from: `x${parent}`, to: `x${child}` })));
  const ctx = { workspaceId: 'ws-ns-tool', actor: 'test', permissions: new Set<string>() };

  const result = await runTool('causal.regime_track', {
    variables, windows: windows.slice(0, 13).map((rows) => ({ rows })), structure: edges,
  }, ctx);
  assert.equal(result.ok, true);
  const output = result.output as Record<string, unknown>;
  assert.equal(output['refused'], false);
  const changed = output['changedMechanisms'] as string[];
  assert.deepEqual(changed, stream.truth.map((entry) => `x${entry.node}`), 'exactly the mechanism that moved is reported');
  assert.ok((output['detectionWindows'] as number[]).length >= 1);
  const structure = output['structure'] as { source: string; directionIdentified: boolean; edges: Array<{ from: string; to: string }> };
  assert.equal(structure.source, 'provided');
  assert.equal(structure.directionIdentified, true);
  // a supplied structure must be echoed exactly
  assert.deepEqual(
    structure.edges.map((edge) => `${edge.from}>${edge.to}`).sort(),
    edges.map((edge) => `${edge.from}>${edge.to}`).sort(),
  );
});

test('the regime tracker abstains rather than answering from a contradicted model', async () => {
  const { runTool } = await import('./tools.js');
  const lab = await import('./causal-nonstationary-lab.js');
  const { mulberry32 } = await import('./causal-lab.js');
  const stream = lab.buildStream('permanent', 'chain', 'heavy-tail', 67);
  const windows = stream.regimes.map((regime, window) =>
    lab.sampleWindow(stream.env, regime, lab.NS_SAMPLES, mulberry32(window * 3 + 1)));
  const variables = [...Array(stream.env.nodes).keys()].map((node) => `x${node}`);
  const edges = stream.env.parents.flatMap((list, child) => list.map((parent) => ({ from: `x${parent}`, to: `x${child}` })));
  const ctx = { workspaceId: 'ws-ns-tool', actor: 'test', permissions: new Set<string>() };
  const target = `x${stream.env.parents[stream.truth[0]!.node]![0]!}`;
  const ask = async (cut: number, materiality: number) => {
    const result = await runTool('causal.regime_track', {
      variables, windows: windows.slice(0, cut).map((rows) => ({ rows })), structure: edges,
      materiality, predict: { variable: target, value: 1 },
    }, ctx);
    return (result.output as Record<string, unknown>)['prediction'] as Record<string, unknown>;
  };

  // the window in which the data contradict the model but confirmation has not arrived yet
  const contradicted = await ask(stream.onset + 1, 0);
  assert.equal(contradicted['abstained'], true, 'a contradicted model must not answer');
  assert.match(String(contradicted['reason']), /contradicts/iu);

  // the same request one window later, after the mechanism has been re-estimated
  const settled = await ask(stream.onset + 3, 0);
  assert.equal(settled['abstained'], undefined, 'once the regime is re-established the tool answers');
  const effects = settled['effects'] as Record<string, number>;
  assert.equal(Object.keys(effects).length, variables.length);
  assert.ok(Math.abs(effects[target]!) > 0.5, 'an intervention moves its own variable');
});

test('the non-stationary objective seeds exactly once and is reachable from the worker tick surface', async () => {
  const { seedCausalNonStationaryResearch, listSelfImprovementCandidates } = await import('./self-improvement.js');
  const workspaceId = 'ws-ns-seed';
  const first = seedCausalNonStationaryResearch(workspaceId, 'test');
  assert.equal(first?.key, 'causality.nonstationary-tracking');
  assert.equal(first?.evaluator, 'causal-nonstationary-architecture');
  assert.equal(seedCausalNonStationaryResearch(workspaceId, 'test')?.id, first?.id);
  const matches = listSelfImprovementCandidates(workspaceId).filter((candidate) => candidate.key.startsWith('causality.nonstationary-tracking'));
  assert.equal(matches.length, 1);
});

test('a feedback system is routed to the feedback entry and outranks the other causal entries', () => {
  const selected = selectAlgorithm({ features: { problemType: 'causal_analysis', hasFeedbackLoops: true } });
  assert.equal(selected.status, 'selected');
  assert.equal(selected.primary?.algorithmId, 'causal-feedback-effects');
  assert.equal(selected.primary?.toolId, 'causal.feedback_effect');
  assert.match(selected.warnings.join(' '), /no equilibrium exists/iu);

  // a caller who declares both a loop and a regime must get the loop entry: a cycle invalidates
  // the acyclic formula the other entries rest on
  const both = selectAlgorithm({ features: { problemType: 'causal_analysis', hasFeedbackLoops: true, hasTemporalRegimes: true } });
  assert.equal(both.primary?.algorithmId, 'causal-feedback-effects');

  const scientific = selectScientificMethod({ features: { problemType: 'causal_analysis', hasFeedbackLoops: true } });
  assert.equal(scientific.method?.algorithmId, 'causal-feedback-effects');
  assert.equal(scientific.method?.status, 'partial');
});

test('the feedback tool refuses an instantaneous effect from observation alone', async () => {
  const { runTool } = await import('./tools.js');
  const lab = await import('./causal-feedback-lab.js');
  const { mulberry32 } = await import('./causal-lab.js');
  const env = lab.generateFeedbackEnv('stable-positive', 41);
  const windows = lab.simulate(env, 3, 1500, mulberry32(1));
  const names = [...Array(env.nodes).keys()].map((node) => `v${node}`);
  const ctx = { workspaceId: 'ws-fb-tool', actor: 'test', permissions: new Set<string>() };

  const result = await runTool('causal.feedback_effect', {
    variables: names,
    windows: windows.map((rows) => ({ rows })),
  }, ctx);
  assert.equal(result.ok, true);
  const output = result.output as Record<string, unknown>;
  assert.equal(output['abstained'], true, 'no intervention means no instantaneous claim');
  assert.equal(output['totalEffects'], null);
  assert.equal((output['mechanisms'] as { identified: boolean }).identified, false);
  assert.equal(output['delayedCyclesAre'], 'associations');
  assert.match(String(output['reason']), /not identified|acyclic twin/iu);
  assert.equal((output['stability'] as { stable: boolean }).stable, true);
});

test('the feedback tool identifies the cycle and the effect when every variable is intervened on', async () => {
  const { runTool } = await import('./tools.js');
  const lab = await import('./causal-feedback-lab.js');
  const { mulberry32 } = await import('./causal-lab.js');
  const env = lab.generateFeedbackEnv('stable-positive', 41);
  const windows = lab.simulate(env, 3, 1500, mulberry32(1));
  const names = [...Array(env.nodes).keys()].map((node) => `v${node}`);
  const interventions = Array.from({ length: env.nodes }, (_, node) => ({
    target: `v${node}`,
    shift: 1,
    windows: lab.simulate(env, 2, 1500, mulberry32(50 + node), { intervention: { node, shift: 1 } }).map((rows) => ({ rows })),
  }));
  const ctx = { workspaceId: 'ws-fb-tool', actor: 'test', permissions: new Set<string>() };

  const result = await runTool('causal.feedback_effect', {
    variables: names, windows: windows.map((rows) => ({ rows })), interventions,
    query: { from: 'v0', to: 'v1' },
  }, ctx);
  assert.equal(result.ok, true);
  const output = result.output as Record<string, unknown>;
  assert.equal(output['abstained'], false);
  const mechanisms = output['mechanisms'] as { identified: boolean; cycles: string[] };
  assert.equal(mechanisms.identified, true);
  assert.deepEqual([...mechanisms.cycles].sort(), [...env.instantLoops].sort(), 'exactly the loop edges are reported as mechanisms');
  const query = output['query'] as { total: number; direct: number; feedback: number };
  assert.ok(query.feedback > 0, 'the loop amplifies the effect beyond the direct edge');
  assert.ok(Math.abs(query.direct - env.b[1]![0]!) < 0.2, `direct effect ${query.direct} vs coefficient ${env.b[1]![0]}`);
  assert.ok(query.total > query.direct);
});

test('the feedback tool reports an unstable system instead of analysing it', async () => {
  const { runTool } = await import('./tools.js');
  const lab = await import('./causal-feedback-lab.js');
  const { mulberry32 } = await import('./causal-lab.js');
  const env = lab.generateFeedbackEnv('unstable', 41);
  const windows = lab.simulate(env, 2, 600, mulberry32(3));
  const names = [...Array(env.nodes).keys()].map((node) => `v${node}`);
  const ctx = { workspaceId: 'ws-fb-tool', actor: 'test', permissions: new Set<string>() };
  const result = await runTool('causal.feedback_effect', { variables: names, windows: windows.map((rows) => ({ rows })) }, ctx);
  assert.equal(result.ok, true);
  const stability = (result.output as Record<string, unknown>)['stability'] as { stable: boolean; radius: number };
  assert.equal(stability.stable, false, `radius ${stability.radius}`);
  assert.ok(stability.radius > 1);
});

test('the feedback objective seeds exactly once and is reachable from the worker tick surface', async () => {
  const { seedCausalFeedbackResearch, listSelfImprovementCandidates } = await import('./self-improvement.js');
  const workspaceId = 'ws-fb-seed';
  const first = seedCausalFeedbackResearch(workspaceId, 'test');
  assert.equal(first?.key, 'causality.feedback-effects');
  assert.equal(first?.evaluator, 'causal-feedback-architecture');
  assert.equal(seedCausalFeedbackResearch(workspaceId, 'test')?.id, first?.id);
  assert.equal(listSelfImprovementCandidates(workspaceId).filter((candidate) => candidate.key.startsWith('causality.feedback-effects')).length, 1);
});
