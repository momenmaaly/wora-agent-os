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
