import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

test('the lab discovers a parameterized macro by anti-unifying solved programs', async () => {
  const { discoverMacros, formatOp } = await import('./open-ended-lab.js');
  const macros = discoverMacros([
    { taskId: 'a', program: [{ kind: 'base', name: 'drop', n: 2 }, { kind: 'base', name: 'sortAsc' }] },
    { taskId: 'b', program: [{ kind: 'base', name: 'drop', n: 3 }, { kind: 'base', name: 'sortAsc' }] },
  ]);
  assert.equal(macros.length, 1);
  const macro = macros[0]!;
  assert.equal(macro.label, 'drop(k) > sortAsc');
  assert.deepEqual(macro.discoveredFrom, ['a', 'b']);
  assert.equal(macro.steps[0]?.n, null);
  assert.equal(macro.steps[1]?.n, undefined);
  assert.equal(formatOp({ kind: 'macro', macroId: macro.id, k: 1 }), `${macro.id}[k=1]`);
});

test('the lab learns affine coefficients from examples without an external model', async () => {
  const { synthesize, applyProgram } = await import('./open-ended-lab.js');
  const fit = synthesize({
    train: [{ input: [1, 2], output: [5, 8] }, { input: [0, 1], output: [2, 5] }],
    allowAffine: true,
  });
  assert.equal(fit.abstained, false);
  const affine = fit.program.find((op) => op.kind === 'affine');
  assert.ok(affine && affine.kind === 'affine');
  assert.equal(affine.a, 3);
  assert.equal(affine.b, 2);
  assert.deepEqual(applyProgram([4, 5], fit.program, []), [14, 17]);
});

test('the combined open-ended evaluation beats fixed primitives on hidden tasks and links the master mission', async () => {
  const { runOpenEndedEvaluation, openEndedSnapshot } = await import('./open-ended-lab.js');
  const { seedDefaultMasterMission, setMasterStatus, missionRuntimeSnapshot } = await import('./mission-runtime.js');
  const workspaceId = 'wora-open-ended-combined';
  const master = seedDefaultMasterMission(workspaceId, 'test');
  setMasterStatus(workspaceId, master.id, 'paused', 'test', 'isolate the research evaluation');
  const evaluation = runOpenEndedEvaluation({ workspaceId, actor: 'test', focus: 'combined' });

  assert.equal(evaluation.native, true);
  assert.equal(evaluation.externalModelRequired, false);
  assert.equal(evaluation.accepted, true, JSON.stringify(evaluation.checks));
  assert.equal(evaluation.verification.status, 'passed', JSON.stringify(evaluation.verification));
  assert.equal(evaluation.candidate.devSolved, 11);
  assert.equal(evaluation.candidate.holdoutSolved, 6);
  assert.equal(evaluation.baseline.devSolved, 9);
  assert.ok(evaluation.candidate.holdoutSolved > evaluation.baseline.holdoutSolved);
  assert.ok(evaluation.candidate.transferSolved >= 4);
  assert.equal(evaluation.candidate.retentionSolved, evaluation.candidate.devSolved);
  assert.equal(evaluation.failedTasks.length, 0);
  assert.ok(evaluation.candidate.macroReuseCount >= 1);
  assert.ok(evaluation.discovered.macros.some((macro) => macro.label === 'drop(k) > sortAsc'));
  assert.deepEqual(evaluation.discovered.affineOperations.map((op) => [op.a, op.b]), [[3, 2], [4, -1]]);
  assert.ok(evaluation.limitations.some((line) => /not AGI evidence/iu.test(line)));
  assert.equal(evaluation.masterLink.linked, true);
  assert.ok(evaluation.masterLink.objectiveId);
  assert.ok(evaluation.masterLink.milestoneId);

  const runtime = missionRuntimeSnapshot(workspaceId, master.id);
  const objective = runtime.objectives.find((item) => item.title === 'Open-ended intelligence architecture research');
  const milestone = runtime.milestones.find((item) => item.title === 'Learned abstraction evaluated on hidden holdout');
  assert.ok(objective);
  assert.equal(objective.status, 'active');
  assert.ok(milestone);
  assert.equal(milestone.status, 'completed');
  assert.equal(milestone.evidence['candidateHoldout'], 6);
  assert.equal(milestone.evidence['baselineHoldout'], 4);
  assert.ok(runtime.events.some((event) => event.event === 'architecture.evaluated'));

  const snapshot = openEndedSnapshot(workspaceId);
  assert.equal(snapshot['native'], true);
  assert.equal(snapshot['externalModelRequired'], false);
  assert.ok(Array.isArray(snapshot['history']));
  assert.ok((snapshot['history'] as unknown[]).length >= 1);
  assert.ok(!JSON.stringify(snapshot).match(/Bearer\s|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}/u));
});

test('the macro-transfer focus reuses the learned macro on deeper unseen compositions', async () => {
  const { runOpenEndedEvaluation } = await import('./open-ended-lab.js');
  const evaluation = runOpenEndedEvaluation({ workspaceId: 'wora-open-ended-transfer', actor: 'test', focus: 'macro-transfer' });
  assert.equal(evaluation.focus, 'macro-transfer');
  assert.equal(evaluation.accepted, true, JSON.stringify(evaluation.checks));
  assert.equal(evaluation.candidate.holdoutSolved, 4);
  assert.equal(evaluation.baseline.holdoutSolved, 2);
  assert.ok(evaluation.candidate.macroReuseCount >= 1);
  assert.equal(evaluation.verification.status, 'passed');
  assert.ok(evaluation.candidate.predictions.filter((prediction) => prediction.taskId.startsWith('xfer')).every((prediction) => prediction.correct));
});
