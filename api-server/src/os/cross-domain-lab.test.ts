import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

const { generateCrossDomainSeed, evaluateCrossDomainSeed, runCrossDomainEvaluation, crossDomainSnapshot, CROSS_DOMAIN_OBJECTIVE_TITLE, CROSS_DOMAIN_MILESTONE_TITLE, SEEN_DOMAINS, UNSEEN_DOMAINS, ALL_DOMAINS } = await import('./cross-domain-lab.js');
const { registerMasterMission, getMasterMission, missionRuntimeSnapshot } = await import('./mission-runtime.js');
const { seedCrossDomainResearch, selfImprovementTick, drainSelfImprovementJobs, listSelfImprovementCandidates } = await import('./self-improvement.js');

test('six structurally different domains have disjoint development and holdout ids', () => {
  const bundle = generateCrossDomainSeed(11);
  assert.deepEqual(ALL_DOMAINS, ['graph', 'sequence', 'grid', 'logic', 'planning', 'math']);
  assert.equal(SEEN_DOMAINS.length, 3);
  assert.equal(UNSEEN_DOMAINS.length, 3);
  const domains = new Set(bundle.train.map((instance) => instance.domain));
  assert.deepEqual([...domains].sort(), [...SEEN_DOMAINS].sort());
  assert.ok(bundle.unseenDev.every((instance) => UNSEEN_DOMAINS.includes(instance.domain)));
  assert.ok(bundle.unseenHoldout.every((instance) => UNSEEN_DOMAINS.includes(instance.domain)));
  assert.ok(bundle.novelHoldout.every((instance) => instance.novel));
  assert.ok(bundle.novelHoldout.some((instance) => instance.label === null));
  const trainIds = new Set(bundle.train.map((instance) => instance.id));
  for (const rows of [bundle.seenHoldout, bundle.unseenDev, bundle.unseenHoldout, bundle.novelHoldout]) assert.ok(rows.every((instance) => !trainIds.has(instance.id)));
  const payloadTypes = new Set(bundle.train.map((instance) => Array.isArray(instance.payload) ? (Array.isArray(instance.payload[0]) ? 'matrix' : 'sequence') : typeof instance.payload));
  assert.ok(payloadTypes.size >= 2);
});

test('relational transfer beats episodic retrieval and fixed baselines on two seeds', () => {
  const seeds = [11, 47];
  const candidate = seeds.map((seed) => evaluateCrossDomainSeed(seed, 'relational-transfer'));
  const episodic = seeds.map((seed) => evaluateCrossDomainSeed(seed, 'episodic'));
  const majority = seeds.map((seed) => evaluateCrossDomainSeed(seed, 'majority'));
  const candidateAdapted = candidate.reduce((total, result) => total + result.adaptedUnseen.solved, 0);
  const episodicAdapted = episodic.reduce((total, result) => total + result.adaptedUnseen.solved, 0);
  const majorityAdapted = majority.reduce((total, result) => total + result.adaptedUnseen.solved, 0);
  assert.ok(candidateAdapted > episodicAdapted);
  assert.ok(candidateAdapted > majorityAdapted);
  assert.ok(candidate.every((result) => result.retentionDrop <= 0));
  assert.ok(candidate.reduce((total, result) => total + result.negativeTransfer, 0) <= 1);
  assert.ok(candidate.every((result) => result.zeroUnseen.total === 30));
  assert.ok(candidate.every((result) => result.nullOpportunities === 12));
});

test('a multi-seed cross-domain evaluation links an active master mission and records ablations', () => {
  const workspaceId = 'wora-cross-domain-evaluation';
  const master = registerMasterMission(workspaceId, {
    key: 'wora-cross-domain-test', title: 'WORA cross-domain research', status: 'active',
    objective: 'Cross-domain structural transfer.',
    objectives: [{ title: CROSS_DOMAIN_OBJECTIVE_TITLE, description: 'test', priority: 200 }],
  }, 'test');
  const evaluation = runCrossDomainEvaluation({ workspaceId, actor: 'test', seeds: [11, 29] });
  assert.equal(evaluation.native, true);
  assert.equal(evaluation.externalModelRequired, false);
  assert.equal(evaluation.seeds.length, 2);
  assert.ok(evaluation.candidate.metrics.adaptedUnseen > evaluation.strongestBaseline.adaptedUnseen);
  assert.ok(evaluation.candidate.metrics.zeroUnseen > evaluation.baselines['per-domain'].zeroUnseen);
  assert.ok(evaluation.candidate.metrics.negativeTransfer <= 1);
  assert.ok(evaluation.candidate.metrics.retentionDrop <= 1);
  assert.equal(evaluation.verification.status, 'passed');
  assert.equal(evaluation.masterLink.linked, true);
  assert.equal(getMasterMission(workspaceId, master.id)?.status, 'active');
  assert.ok(evaluation.ablations.predicates.some((item) => item.drop > 0));
  assert.ok(evaluation.ablations.components.some((item) => item.architecture === 'relational-context'));
  const runtime = missionRuntimeSnapshot(workspaceId, master.id);
  assert.ok(runtime.objectives.find((item) => item.title === CROSS_DOMAIN_OBJECTIVE_TITLE));
  assert.equal(runtime.milestones.find((item) => item.title === CROSS_DOMAIN_MILESTONE_TITLE)?.status, 'completed');
  assert.ok(runtime.events.some((event) => event.event === 'cross-domain.evaluated'));
  assert.ok(!JSON.stringify(crossDomainSnapshot(workspaceId)).match(/Bearer\s|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}/u));
});

test('the worker seeds and continues the persisted cross-domain mission', async () => {
  const workspaceId = 'wora-cross-domain-continuation';
  registerMasterMission(workspaceId, {
    key: 'wora-cross-domain-cont', title: 'WORA cross-domain continuation', status: 'active',
    objective: 'Cross-domain structural transfer.',
    objectives: [{ title: CROSS_DOMAIN_OBJECTIVE_TITLE, description: 'test', priority: 200 }],
  }, 'test');
  const seeded = seedCrossDomainResearch(workspaceId, 'test');
  assert.equal(seeded?.key, 'generalization.cross-domain-representations');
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
