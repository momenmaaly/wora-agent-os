import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const { generateContinualSeed, evaluateContinualSeed, runContinualEvaluation, continualSnapshot, CONTINUAL_OBJECTIVE_TITLE, CONTINUAL_MILESTONE_TITLE } = await import('./continual-lab.js');
const { registerMasterMission, getMasterMission, missionRuntimeSnapshot } = await import('./mission-runtime.js');
const { seedContinualResearch, selfImprovementTick, drainSelfImprovementJobs, listSelfImprovementCandidates } = await import('./self-improvement.js');

test('sequential stages include sudden, gradual, reversal and unseen-family shifts with disjoint holdouts', () => {
  const stages = generateContinualSeed(11);
  assert.deepEqual(stages.map((stage) => stage.kind), ['stable', 'sudden', 'gradual', 'reversal', 'new-family']);
  assert.equal(stages.length, 5);
  assert.ok(stages.every((stage) => stage.dev.length >= 5 && stage.holdout.length >= 5));
  for (const stage of stages) {
    const dev = new Set(stage.dev.map((task) => task.id));
    assert.ok(stage.holdout.every((task) => !dev.has(task.id)));
  }
  assert.ok(stages[3]!.holdout.every((task) => task.id.startsWith('reversal-')));
  assert.ok(stages[3]!.holdout.every((task) => !task.family.startsWith('reversal:')));
  assert.ok(stages[4]!.holdout.some((task) => task.expectedNull));
});

test('the guarded hybrid beats fixed search and the schema library on one procedural seed without false confidence', () => {
  const hybrid = evaluateContinualSeed(11, 'hybrid');
  const schema = evaluateContinualSeed(11, 'schema-library');
  const fixed = evaluateContinualSeed(11, 'fixed-search');
  assert.ok(hybrid.postShiftSolved > fixed.postShiftSolved);
  assert.ok(hybrid.postShiftSolved > schema.postShiftSolved);
  assert.equal(hybrid.falseConfident, 0);
  assert.equal(hybrid.abstentionsCorrect, 2);
  assert.ok(hybrid.retentionDrop <= 1);
  assert.ok(hybrid.negativeTransfer <= 1);
  assert.ok(hybrid.revisions.some((revision) => revision.status === 'superseded'));
  assert.ok(hybrid.revisions.every((revision) => revision.version >= 1));
});

test('a multi-seed continual evaluation links an active master mission', () => {
  const workspaceId = 'wora-continual-evaluation';
  const master = registerMasterMission(workspaceId, {
    key: 'wora-continual-test', title: 'WORA continual research', status: 'active',
    objective: 'Continual adaptation and knowledge revision.',
    objectives: [{ title: CONTINUAL_OBJECTIVE_TITLE, description: 'test', priority: 200 }],
  }, 'test');
  const evaluation = runContinualEvaluation({ workspaceId, actor: 'test', seeds: [11, 29] });
  assert.equal(evaluation.native, true);
  assert.equal(evaluation.externalModelRequired, false);
  assert.equal(evaluation.seeds.length, 2);
  assert.ok(evaluation.candidate.postShiftSolved > evaluation.baselines['fixed-search'].postShiftSolved);
  assert.ok(evaluation.candidate.postShiftSolved > evaluation.strongestBaseline.solved);
  assert.ok(evaluation.candidate.retentionDrop <= 2);
  assert.ok(evaluation.candidate.negativeTransfer <= 2);
  assert.equal(evaluation.candidate.falseConfident, 0);
  assert.ok(evaluation.candidate.abstentionsCorrect >= 4);
  assert.ok(evaluation.candidate.superseded > 0);
  assert.equal(evaluation.verification.status, 'passed');
  assert.equal(evaluation.masterLink.linked, true);
  assert.equal(getMasterMission(workspaceId, master.id)?.status, 'active');
  const runtime = missionRuntimeSnapshot(workspaceId, master.id);
  assert.ok(runtime.objectives.find((item) => item.title === CONTINUAL_OBJECTIVE_TITLE));
  assert.equal(runtime.milestones.find((item) => item.title === CONTINUAL_MILESTONE_TITLE)?.status, 'completed');
  assert.ok(runtime.events.some((event) => event.event === 'continual.evaluated'));
  assert.ok(!JSON.stringify(continualSnapshot(workspaceId)).match(/Bearer\s|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}/u));
});

test('the worker tick seeds the persisted continual mission and continues after cooldown', async () => {
  const workspaceId = 'wora-continual-continuation';
  registerMasterMission(workspaceId, {
    key: 'wora-continual-cont', title: 'WORA continual continuation', status: 'active',
    objective: 'Continual adaptation and knowledge revision.',
    objectives: [{ title: CONTINUAL_OBJECTIVE_TITLE, description: 'test', priority: 200 }],
  }, 'test');
  const seeded = seedContinualResearch(workspaceId, 'test');
  assert.equal(seeded?.key, 'generalization.continual-adaptation');
  const now = Date.now();
  const first = await selfImprovementTick({ workspaceId, actor: 'test', now });
  assert.equal(first.acted, true);
  assert.ok(first.jobId, 'the tick enqueues a durable job rather than evaluating');
  assert.equal((await drainSelfImprovementJobs({ workspaceId, actor: 'test' })).completed, 1);
  const firstCandidate = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === first.candidateKey)!;
  assert.equal(firstCandidate.status, 'accepted', JSON.stringify(listSelfImprovementCandidates(workspaceId).map((candidate) => ({ key: candidate.key, status: candidate.status, checks: candidate.result?.checks }))));
  const afterFirst = listSelfImprovementCandidates(workspaceId);
  assert.equal(afterFirst.filter((candidate) => candidate.status === 'accepted').length, 1);
  const followUp = afterFirst.find((candidate) => candidate.status === 'pending');
  assert.ok(followUp);
  assert.ok(Date.parse(followUp!.availableAt) > now);
  const tooEarly = await selfImprovementTick({ workspaceId, actor: 'test', now: now + 1_000 });
  assert.equal(tooEarly.acted, false);
  const second = await selfImprovementTick({ workspaceId, actor: 'test', now: now + 2 * 60 * 60_000 });
  assert.equal(second.acted, true);
  assert.equal((await drainSelfImprovementJobs({ workspaceId, actor: 'test' })).completed, 1);
  const secondCandidate = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === second.candidateKey)!;
  assert.equal(secondCandidate.status, 'accepted');
  assert.equal(listSelfImprovementCandidates(workspaceId).filter((candidate) => candidate.status === 'accepted').length, 2);
});
