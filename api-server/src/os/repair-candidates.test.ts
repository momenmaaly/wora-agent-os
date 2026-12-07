/**
 * One repair, several candidates: the mission outcome is the winner's own
 * verification, and the losers are kept.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairCandidateRecord, runRepairWithCandidates } from './repair-candidates.js';

const baseInput = { repoPath: 'fixture-add', defect: 'add() subtracts', testPath: 'test/add.test.mjs' };
const drawFor = (patches: string[]) => async ({ index }: { index: number }) => ({
  input: { ...baseInput, patch: patches[index] ?? `wrong-${index}` },
  rationale: `candidate ${index}`,
  provider: 'test', model: 'test',
});

test('the winner is the candidate that verified, and the losers keep their reasons', async () => {
  const result = await runRepairWithCandidates({
    workspaceId: 'wora-repair-candidates',
    objective: 'Repair the defect in src/add.mjs',
    baseInput: {},
    count: 3,
    draw: drawFor(['bad-1', 'good', 'bad-2']),
    runCandidate: async (toolInput) => toolInput['patch'] === 'good'
      ? { ok: true, reason: 'targeted and regression tests passed', result: { applied: true } }
      : { ok: false, reason: 'Patch did not apply cleanly: cannot find file to patch', result: { applied: false } },
  });
  assert.equal(result.ok, true);
  assert.equal(result.winner?.input['patch'], 'good');
  assert.deepEqual(result.winner?.result, { applied: true });
  const record = repairCandidateRecord(result);
  assert.equal((record['candidates'] as unknown[]).length, 3);
  assert.match(JSON.stringify(record), /cannot find file to patch/u, 'the record keeps why the losers lost');
});

test('no candidate passing means no repair, even though every candidate ran', async () => {
  const result = await runRepairWithCandidates({
    workspaceId: 'wora-repair-candidates',
    objective: 'Repair the defect in src/add.mjs',
    baseInput: {},
    count: 2,
    draw: drawFor(['bad-1', 'bad-2']),
    runCandidate: async () => ({ ok: false, reason: 'targeted tests failed after the patch', result: null }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.winner, null);
  assert.equal(result.outcomes.length, 2);
  assert.equal(repairCandidateRecord(result)['winner'], null);
});

test('a candidate that fails a gate never runs, and the ones that do still compete', async () => {
  const ran: string[] = [];
  const result = await runRepairWithCandidates({
    workspaceId: 'wora-repair-candidates',
    objective: 'Repair the defect in src/add.mjs',
    baseInput: {},
    count: 2,
    draw: async ({ index }) => index === 0
      ? { input: { ...baseInput, patch: '--- a/test/add.test.mjs\n+++ b/test/add.test.mjs' } }
      : { input: { ...baseInput, patch: 'good' } },
    runCandidate: async (toolInput) => { ran.push(String(toolInput['patch'])); return { ok: true, reason: 'verified', result: { applied: true } }; },
  });
  assert.deepEqual(ran, ['good'], 'the test-writing candidate must not run at all');
  assert.equal(result.ok, true);
  assert.match(result.dropped.join(' '), /protected_write:test\/add\.test\.mjs/u);
});

test('candidates sharing a workspace never overlap', async () => {
  let active = 0;
  let maxActive = 0;
  await runRepairWithCandidates({
    workspaceId: 'wora-repair-candidates',
    objective: 'Repair the defect in src/add.mjs',
    baseInput: {},
    count: 3,
    draw: drawFor(['p1', 'p2', 'p3']),
    concurrency: 3,
    runCandidate: async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return { ok: false, reason: 'failed', result: null };
    },
  });
  assert.equal(maxActive, 1, 'one repoPath means one writer at a time');
});

test('the model drawer asks for a different attempt each time, and turns garbage into a dropped candidate', async () => {
  const { createModelDrawer } = await import('./repair-candidates.js');
  const prompts: string[] = [];
  const drawer = createModelDrawer({
    invoke: async (_cfg, _system, user) => {
      prompts.push(user);
      if (prompts.length === 2) return { text: 'not json at all' };
      return { text: JSON.stringify({ input: { ...baseInput, patch: `draw-${prompts.length}` }, rationale: 'a fix' }) };
    },
  });
  process.env['WORA_PLANNER_PROVIDER'] = 'google';
  process.env['WORA_PLANNER_MODEL'] = 'gemini-2.5-flash';
  process.env['GEMINI_API_KEY'] = 'test-key';
  const first = await drawer({ objective: 'Repair the defect in src/add.mjs', tool: 'code.repair', baseInput, index: 0, count: 3 });
  const second = await drawer({ objective: 'Repair the defect in src/add.mjs', tool: 'code.repair', baseInput, index: 1, count: 3 });
  assert.equal(first.input!['patch'], 'draw-1');
  assert.match(second.error ?? '', /provider_failed|no input object/u, 'unparseable output is a dropped candidate, not a crash');
  assert.match(prompts[0]!, /smallest change/u);
  assert.match(prompts[1]!, /Read the failing test first/u, 'the second candidate is asked a different question');
  delete process.env['WORA_PLANNER_PROVIDER'];
  delete process.env['WORA_PLANNER_MODEL'];
  delete process.env['GEMINI_API_KEY'];
});
