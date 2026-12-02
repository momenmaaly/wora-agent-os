import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const { selectAlgorithm } = await import('./algorithms.js');
const { selectScientificMethod } = await import('./science.js');
const { runCausalEvaluation, CAUSAL_OBJECTIVE_TITLE } = await import('./causal-lab.js');
const { seedCausalResearch, selfImprovementTick, listSelfImprovementCandidates } = await import('./self-improvement.js');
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
