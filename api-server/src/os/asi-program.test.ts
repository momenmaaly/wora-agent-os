import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';

const { getOsDb } = await import('./db.js');
const {
  ASI_PROGRAM_TITLE, ASI_PROGRAM_SUCCESS_CRITERIA, ASI_COST_PLAN,
  bootstrapAsiProgram, getAsiProgram, generateAsiReport, latestAsiReport,
  asiRoadmap, refreshAsiRoadmap, asiHypotheses, asiExperimentPortfolio,
} = await import('./asi-program.js');
const { runAllAsiExperiments } = await import('./asi-experiments.js');
const { listKnowledge } = await import('./knowledge.js');

const WS = 'wora-asi-program-tests';

beforeEach(() => {
  const db = getOsDb();
  db.exec('DELETE FROM os_asi_experiment_runs; DELETE FROM os_asi_program_state; DELETE FROM os_artifacts; DELETE FROM os_knowledge; DELETE FROM os_audit; DELETE FROM os_missions;');
});

test('bootstrap creates a persistent 13-workstream ASI program with milestones and criteria', () => {
  const program = bootstrapAsiProgram({ workspaceId: WS, actor: 'test' });
  assert.equal(program.title, ASI_PROGRAM_TITLE);
  assert.equal(program.status, 'active');
  assert.equal(program.workstreams.length, 13);
  assert.deepEqual(program.successCriteria, ASI_PROGRAM_SUCCESS_CRITERIA);
  for (const workstream of program.workstreams) {
    assert.ok(workstream.milestones.length >= 1, `${workstream.title} has no milestone`);
    assert.ok(workstream.acceptanceCriteria.length >= 1, `${workstream.title} has no acceptance criterion`);
    assert.ok(workstream.evidenceRequired.length >= 1, `${workstream.title} has no evidence requirement`);
    assert.ok(['free-local', 'existing-cloud', 'paid-compute'].includes(workstream.costTier));
    assert.ok(workstream.priority >= 0 && workstream.priority <= 1);
    assert.ok(workstream.expectedInformationGain >= 0 && workstream.expectedInformationGain <= 1);
  }
  assert.equal(getAsiProgram(WS)?.id, program.id);
  const state = getOsDb().prepare('SELECT program_id FROM os_asi_program_state WHERE workspace_id = ?').get(WS) as { program_id: string };
  assert.equal(state.program_id, program.id);
});

test('bootstrap is idempotent and seeds four unverified hypotheses with prior art', () => {
  const first = bootstrapAsiProgram({ workspaceId: WS, actor: 'test' });
  const second = bootstrapAsiProgram({ workspaceId: WS, actor: 'test' });
  assert.equal(second.id, first.id);
  assert.equal(second.version, first.version);
  const programRows = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_artifacts WHERE workspace_id = ? AND kind = 'research-program'").get(WS) as { n: number };
  assert.equal(Number(programRows.n), first.version);
  const hypotheses = asiHypotheses();
  assert.equal(hypotheses.length, 4);
  assert.ok(hypotheses.every((hypothesis) => hypothesis.status === 'unverified_hypothesis'));
  assert.ok(hypotheses.every((hypothesis) => hypothesis.priorArt.length >= 3));
  assert.ok(hypotheses.every((hypothesis) => hypothesis.falsificationCriteria.length >= 1));
  const seeded = listKnowledge(WS, { kind: 'hypothesis', limit: 50 }).filter((record) => record.relatedType === 'asi-hypothesis');
  assert.equal(seeded.length, 4);
  assert.ok(seeded.every((record) => record.status === 'candidate'));
  const artifact = getOsDb().prepare("SELECT content FROM os_artifacts WHERE workspace_id = ? AND kind = 'asi-hypotheses'").get(WS) as { content: string };
  assert.ok(artifact.content.includes('Contextual Orchestration Ladder'));
  assert.ok(artifact.content.includes('https://arxiv.org/abs/'));
});

test('experiment portfolio declares baselines, ablations, holdouts and falsification criteria', () => {
  const portfolio = asiExperimentPortfolio();
  assert.equal(portfolio.length, 3);
  for (const spec of portfolio) {
    assert.ok(spec.baseline.length > 0);
    assert.ok(spec.treatment.length > 0);
    assert.ok(spec.ablation.length > 0);
    assert.ok(spec.holdout.length > 0);
    assert.ok(spec.falsificationCriteria.length > 0);
    assert.equal(spec.costTier, 'free-local');
  }
});

test('roadmap status is derived from stored experiment runs, not asserted manually', async () => {
  bootstrapAsiProgram({ workspaceId: WS, actor: 'test' });
  const before = asiRoadmap(WS);
  assert.equal(before.stages.find((stage) => stage.id === 'verification-substrate')?.status, 'hypothesis');
  const runs = await runAllAsiExperiments({ workspaceId: WS, actor: 'test' });
  assert.equal(runs.length, 3);
  const after = asiRoadmap(WS);
  const verification = after.stages.find((stage) => stage.id === 'verification-substrate');
  assert.equal(verification?.status, 'evidence-backed');
  assert.ok(verification?.evidence.some((entry) => entry.startsWith('verification_discrimination=')));
  assert.ok((after.counts['evidence-backed'] ?? 0) >= 1);
  assert.equal(after.stages.find((stage) => stage.id === 'continual-learning')?.status, 'blocked');
  const versioned = refreshAsiRoadmap(WS, 'test');
  assert.equal(versioned.version, 1);
  const again = refreshAsiRoadmap(WS, 'test');
  assert.equal(again.version, 2);
  assert.equal(asiRoadmap(WS).version, 2);
});

test('latest roadmap is deterministic when two versions share a timestamp', () => {
  bootstrapAsiProgram({ workspaceId: WS, actor: 'test' });
  assert.equal(refreshAsiRoadmap(WS, 'test').version, 1);
  assert.equal(refreshAsiRoadmap(WS, 'test').version, 2);
  getOsDb().prepare("UPDATE os_artifacts SET created_at = '2026-01-01T00:00:00.000Z' WHERE workspace_id = ? AND kind = 'asi-roadmap'").run(WS);
  assert.equal(asiRoadmap(WS).version, 2);
  const count = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_artifacts WHERE workspace_id = ? AND kind = 'asi-roadmap'").get(WS) as { n: number };
  assert.equal(Number(count.n), 2);
});

test('report is built from persisted records and never claims spend or ASI', async () => {
  bootstrapAsiProgram({ workspaceId: WS, actor: 'test' });
  await runAllAsiExperiments({ workspaceId: WS, actor: 'test' });
  const report = generateAsiReport({ workspaceId: WS, period: 'daily', actor: 'test' });
  assert.equal(report.programId, getAsiProgram(WS)?.id);
  assert.equal(report.experiments.length, 3);
  assert.equal(report.costs.spentUsd, 0);
  assert.equal(report.costs.committedUsd, 0);
  assert.ok(report.hypotheses.length === 4);
  assert.ok(report.limitations.some((entry) => entry.includes('No ASI or AGI')));
  assert.equal(latestAsiReport(WS)?.id, report.id);
  const stored = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_artifacts WHERE workspace_id = ? AND kind = 'asi-report'").get(WS) as { n: number };
  assert.equal(Number(stored.n), 1);
});

test('cost plan separates free/local, existing-cloud and paid options behind approval', () => {
  assert.ok(ASI_COST_PLAN.freeLocal.length >= 2);
  assert.ok(ASI_COST_PLAN.existingCloud.length >= 1);
  assert.ok(ASI_COST_PLAN.paidOptions.length >= 1);
  assert.ok(ASI_COST_PLAN.paidOptions.every((option) => option.approvalRequired === true));
  assert.ok(ASI_COST_PLAN.stagedGates.length >= 3);
  assert.match(ASI_COST_PLAN.status, /no-purchase-authorized/u);
  assert.equal(JSON.stringify(ASI_COST_PLAN).includes('sk-'), false);
});

