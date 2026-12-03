import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const { GENERALIZATION_OBJECTIVE_TITLE, GENERALIZATION_MILESTONE_TITLE, generateSeed, evaluateSeed, runGeneralizationEvaluation, generalizationSnapshot } = await import('./generalization-lab.js');
const { registerMasterMission, getMasterMission, missionRuntimeSnapshot, missionRuntimeTick } = await import('./mission-runtime.js');
const { seedGeneralizationResearch, selfImprovementTick, drainSelfImprovementJobs, selfImprovementSnapshot, listSelfImprovementCandidates } = await import('./self-improvement.js');

function researchMaster(workspaceId: string): string {
  const master = registerMasterMission(workspaceId, {
    key: 'wora-generalization-test', title: 'WORA generalization research', status: 'active',
    objective: 'Discover reusable representations and learning mechanisms that transfer across procedurally generated domains.',
    objectives: [{ title: GENERALIZATION_OBJECTIVE_TITLE, description: 'Procedural cross-domain generalization.', priority: 200 }],
  }, 'test');
  return master.id;
}

test('procedural generation keeps development and holdout instances disjoint', () => {
  const generated = generateSeed(11);
  assert.equal(generated.dev.length, 16);
  assert.equal(generated.holdout.length, 13);
  assert.ok(generated.holdout.filter((task) => task.deep).length >= 6);
  assert.equal(generated.holdout.filter((task) => task.expectedNull).length, 2);
  assert.ok(generated.holdout.some((task) => task.misleading));
  assert.ok(generated.holdout.some((task) => task.family === 'unsupported'));
  const devIds = new Set(generated.dev.map((task) => task.id));
  assert.ok(generated.holdout.every((task) => !devIds.has(task.id)));
  assert.ok(generated.holdout.every((task) => task.train.length >= 3));
});

test('the schema-library learner beats fixed search on procedural holdouts and links an active master mission', () => {
  const workspaceId = 'wora-generalization-evaluation';
  const masterId = researchMaster(workspaceId);
  const evaluation = runGeneralizationEvaluation({ workspaceId, actor: 'test', focus: 'generalization' });
  assert.equal(evaluation.native, true);
  assert.equal(evaluation.externalModelRequired, false);
  assert.equal(evaluation.accepted, true, JSON.stringify(evaluation.checks));
  assert.equal(evaluation.verification.status, 'passed');
  assert.ok(evaluation.candidate.hiddenSolved > evaluation.baselines.fixed.hiddenSolved);
  assert.ok(evaluation.candidate.deepSolved > evaluation.baselines.fixed.deepSolved);
  assert.ok(evaluation.candidate.crossDomainTransferSolved > 0);
  assert.equal(evaluation.candidate.retentionDrop, 0);
  assert.equal(evaluation.candidate.falseConfident, 0);
  assert.ok(evaluation.discovered.representations.length > 0);
  assert.ok(evaluation.discovered.representations.every((fragment) => fragment.support >= 2));
  assert.ok(evaluation.limitations.some((line) => /not AGI evidence/iu.test(line)));
  assert.equal(evaluation.masterLink.linked, true);
  assert.equal(getMasterMission(workspaceId, masterId)?.status, 'active');

  const runtime = missionRuntimeSnapshot(workspaceId, masterId);
  const objective = runtime.objectives.find((item) => item.title === GENERALIZATION_OBJECTIVE_TITLE);
  const milestone = runtime.milestones.find((item) => item.title === GENERALIZATION_MILESTONE_TITLE);
  assert.ok(objective);
  assert.equal(objective.status, 'active');
  assert.ok(milestone);
  assert.equal(milestone.status, 'completed');
  assert.ok(runtime.events.some((event) => event.event === 'generalization.evaluated'));

  const snapshot = generalizationSnapshot(workspaceId);
  assert.equal(snapshot['native'], true);
  assert.equal(snapshot['externalModelRequired'], false);
  assert.ok((snapshot['history'] as unknown[]).length >= 1);
  assert.ok(!JSON.stringify(snapshot).match(/Bearer\s|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}/u));
});

test('an active master objective keeps the master active when it has no executable backlog', async () => {
  const workspaceId = 'wora-generalization-master-active';
  const masterId = researchMaster(workspaceId);
  const tick = await missionRuntimeTick({ workspaceId, masterId, actor: 'test', execute: false });
  assert.equal(tick.action, 'none');
  assert.equal(getMasterMission(workspaceId, masterId)?.status, 'active');
});

test('the same seed reproduces the same predictions', () => {
  const first = evaluateSeed(11, 'schema-library');
  const second = evaluateSeed(11, 'schema-library');
  assert.deepEqual(first.predictions, second.predictions);
  assert.deepEqual(first.representations.map((fragment) => fragment.label), second.representations.map((fragment) => fragment.label));
});

test('the worker tick seeds from the master objective and continues automatically after cooldown', async () => {
  const workspaceId = 'wora-generalization-continuation';
  const masterId = researchMaster(workspaceId);
  const seeded = seedGeneralizationResearch(workspaceId, 'test');
  assert.ok(seeded);
  assert.equal(seeded?.key, 'generalization.phase2.v1');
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
  assert.equal(followUp?.evaluator, 'generalization-architecture');
  assert.ok(Date.parse(followUp!.availableAt) > now);
  assert.equal(selfImprovementSnapshot(workspaceId, now)['availablePending'], 0);
  assert.equal(selfImprovementSnapshot(workspaceId, now + 2 * 60 * 60_000)['availablePending'], 1);

  const tooEarly = await selfImprovementTick({ workspaceId, actor: 'test', now: now + 1_000 });
  assert.equal(tooEarly.acted, false, 'cooldown must be respected');

  const second = await selfImprovementTick({ workspaceId, actor: 'test', now: now + 2 * 60 * 60_000 });
  assert.equal(second.acted, true);
  assert.equal((await drainSelfImprovementJobs({ workspaceId, actor: 'test' })).completed, 1);
  const secondCandidate = listSelfImprovementCandidates(workspaceId).find((candidate) => candidate.key === second.candidateKey)!;
  assert.equal(secondCandidate.status, 'accepted');
  const afterSecond = listSelfImprovementCandidates(workspaceId);
  assert.equal(afterSecond.filter((candidate) => candidate.status === 'accepted').length, 2);
  assert.equal(getMasterMission(workspaceId, masterId)?.status, 'active');
  const runtime = missionRuntimeSnapshot(workspaceId, masterId);
  assert.ok(runtime.milestones.find((item) => item.title === GENERALIZATION_MILESTONE_TITLE)?.evidence['history'] || runtime.milestones.find((item) => item.title === GENERALIZATION_MILESTONE_TITLE)?.status === 'completed');
});
