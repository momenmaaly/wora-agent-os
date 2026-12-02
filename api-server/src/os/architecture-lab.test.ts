import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

test('the native program synthesizer fits real list transformations', async () => {
  const { synthesizeProgram } = await import('./architecture-lab.js');
  const reverse = synthesizeProgram([{ input: [1, 2, 3], output: [3, 2, 1] }, { input: [4, 5], output: [5, 4] }]);
  assert.deepEqual(reverse.program.map((step) => step.op), ['reverse']);
  const evenSquares = synthesizeProgram([{ input: [1, 2, 3, 4], output: [4, 16] }]);
  assert.deepEqual(evenSquares.program.map((step) => step.op), ['evens', 'square']);
  const cumulative = synthesizeProgram([{ input: [1, 2, 3], output: [1, 3, 6] }]);
  assert.deepEqual(cumulative.program.map((step) => step.op), ['cumsum']);
  assert.ok(reverse.candidates > 0);
});

test('the architecture lab evaluates a hidden holdout without an external model', async () => {
  const { runArchitectureEvaluation, architectureLabSnapshot } = await import('./architecture-lab.js');
  const result = runArchitectureEvaluation({ workspaceId: 'wora-architecture-lab', actor: 'test' });
  assert.equal(result.native, true);
  assert.equal(result.externalModelRequired, false);
  assert.equal(result.summary.devTasks, 6);
  assert.equal(result.summary.holdoutTasks, 5);
  assert.equal(result.summary.bestArchitecture, 'native-program-synthesis-v1');
  assert.ok(result.summary.bestHoldoutSolved >= 4, JSON.stringify(result.summary));
  assert.equal(result.verification.status, 'passed', JSON.stringify(result.verification));
  assert.ok(result.limitations.some((line) => /not AGI/iu.test(line)));
  const synthesis = result.candidates.find((candidate) => candidate.architecture === 'native-program-synthesis-v1');
  const identity = result.candidates.find((candidate) => candidate.architecture === 'identity-baseline');
  assert.ok(synthesis && identity);
  assert.ok(synthesis.holdoutSolved > identity.holdoutSolved);
  assert.ok(synthesis.predictions.every((prediction) => prediction.verified));
  const snapshot = architectureLabSnapshot('wora-architecture-lab');
  assert.equal(snapshot['native'], true);
  assert.equal(snapshot['externalModelRequired'], false);
  assert.ok(Array.isArray(snapshot['history']));
  assert.ok((snapshot['history'] as unknown[]).length >= 1);
});
