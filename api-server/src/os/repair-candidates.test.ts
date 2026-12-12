/**
 * WORA OS — several candidate repairs for one defect, each verified on its own.
 *
 * The invariants held here are the ones that would let a failure read as a pass:
 * a candidate that fails its own verification is never a winner, a loser is
 * always recorded with the reason it lost, and candidates that share a writable
 * resource are serialised instead of racing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { peakConcurrency, runParallelCandidates } from './parallel-candidates.js';
import { workspacePath } from './workspace.js';
import { generateCandidates, type CandidateDrawer } from './candidate-generation.js';
import { runMissionCandidates, candidateCount, landingGap, carryBaseFields, createModelDrawer } from './repair-candidates.js';

const WS = 'wora-repair-candidates';

/** A real repository for the mission path to copy: the copy is the isolation. */
function fixtureRepo(): string {
  const repo = path.join(workspacePath(WS), 'fixture-repo');
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  writeFileSync(path.join(repo, 'src', 'add.js'), 'export const add = (a, b) => a - b;\n');
  return repo;
}

const FIX_DIFF = '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,1 +1,1 @@\n-export const add = (a, b) => a - b;\n+export const add = (a, b) => a + b;\n';

function spec(id: string, patch: string, repoPath = 'fixture-repo') {
  return { id, toolInput: { repoPath, patch, defect: 'add returns the difference', testPath: 'test/add.test.js' } };
}

test('the first candidate that verifies wins, and every loser keeps its reason', async () => {
  const result = await runParallelCandidates({
    candidates: [spec('cand1', 'wrong-one'), spec('cand2', 'right-one'), spec('cand3', 'wrong-three')],
    isolation: (candidate) => candidate.id,
    run: async (candidate) => candidate.toolInput['patch'] === 'right-one'
      ? { ok: true, reason: 'its own checks passed' }
      : { ok: false, reason: `patch ${String(candidate.toolInput['patch'])} did not fix the test` },
  });
  assert.equal(result.winner?.id, 'cand2');
  assert.equal(result.considered, 3);
  assert.deepEqual(result.outcomes.map((outcome) => outcome.id), ['cand1', 'cand2', 'cand3']);
  assert.deepEqual(result.outcomes.map((outcome) => outcome.ok), [false, true, false]);
  assert.match(result.outcomes[0]?.reason ?? '', /did not fix the test/u);
});

test('a lone candidate that fails is never promoted to a winner', async () => {
  const result = await runParallelCandidates({
    candidates: [spec('cand1', 'wrong-one')],
    isolation: (candidate) => candidate.id,
    run: async () => ({ ok: false, reason: 'targeted tests failed after the patch' }),
  });
  assert.equal(result.winner, null);
  assert.equal(result.outcomes.length, 1);
  assert.equal(result.outcomes[0]?.ok, false);
});

test('a candidate that throws is a recorded failure, not a crashed mission', async () => {
  const result = await runParallelCandidates({
    candidates: [spec('cand1', 'boom')],
    isolation: (candidate) => candidate.id,
    run: async () => { throw new Error('the tool exploded'); },
  });
  assert.equal(result.winner, null);
  assert.match(result.outcomes[0]?.reason ?? '', /threw: the tool exploded/u);
});

test('candidates that share a writable resource are serialised, distinct ones run at once', async () => {
  let active = 0;
  let peak = 0;
  const shared = await runParallelCandidates({
    candidates: [spec('a', 'p'), spec('b', 'p'), spec('c', 'p')],
    isolation: () => 'one-repository',
    run: async () => {
      active += 1; peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return { ok: true, reason: 'ok' };
    },
  });
  assert.equal(peak, 1, 'two writers of one repository must never overlap');
  assert.equal(shared.outcomes.length, 3);

  const peaks = new Map<string, number>();
  const running = new Map<string, number>();
  await runParallelCandidates({
    candidates: [spec('a', 'p'), spec('b', 'p'), spec('c', 'p')],
    isolation: (candidate) => candidate.id,
    concurrency: 3,
    run: async (candidate) => {
      const key = candidate.id;
      running.set(key, (running.get(key) ?? 0) + 1);
      peaks.set(key, Math.max(peaks.get(key) ?? 0, [...running.values()].reduce((sum, value) => sum + value, 0)));
      await new Promise((resolve) => setTimeout(resolve, 10));
      running.set(key, (running.get(key) ?? 1) - 1);
      return { ok: true, reason: 'ok' };
    },
  });
  assert.ok(Math.max(...peaks.values()) > 1, 'separate repository copies must be able to run at once');
});

test('identical candidates are collapsed before anything is paid for twice', async () => {
  const patch = '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,1 +1,1 @@\n-  return a - b;\n+  return a + b;';
  const drawer: CandidateDrawer = async ({ index }) => ({
    input: { repoPath: 'fixture-repo', patch, defect: 'add returns the difference', testPath: 'test/add.test.js' },
    rationale: `draw ${index}`,
  });
  const generated = await generateCandidates({
    workspaceId: WS, objective: 'fix add', tool: 'code.repair',
    baseInput: { repoPath: 'fixture-repo', patch: 'the plan patch', defect: 'add returns the difference', testPath: 'test/add.test.js' },
    count: 3, draw: drawer,
  });
  assert.equal(generated.candidates.length, 1);
  assert.equal(generated.dropped.length, 2);
  assert.match(generated.dropped[0] ?? '', /identical to an earlier candidate/u);
});

test('a candidate that writes a test is dropped before it runs', async () => {
  const drawer: CandidateDrawer = async ({ index }) => ({
    input: index === 0
      ? { repoPath: 'fixture-repo', patch: '--- a/test/add.test.js\n+++ b/test/add.test.js\n@@ -1,1 +1,1 @@\n-assert.equal(add(2, 3), 5);\n+assert.equal(add(2, 3), -1);', defect: 'd', testPath: 'test/add.test.js' }
      : { repoPath: 'fixture-repo', patch: `--- a/src/add.js\n+++ b/src/add.js\n@@ -1,1 +1,1 @@\n-  return a - b;\n+  return a + b; // ${index}`, defect: 'd', testPath: 'test/add.test.js' },
  });
  const generated = await generateCandidates({
    workspaceId: WS, objective: 'fix add', tool: 'code.repair',
    baseInput: { repoPath: 'fixture-repo', patch: 'plan', defect: 'd', testPath: 'test/add.test.js' },
    count: 2, draw: drawer,
  });
  assert.equal(generated.candidates.length, 1);
  assert.match(generated.dropped[0] ?? '', /test|protected/iu);
});

test('the mission fan-out refuses to draw candidates under an approval', async () => {
  let draws = 0;
  const outcome = await runMissionCandidates({
    workspaceId: WS, objective: 'fix add', tool: 'code.repair',
    baseInput: { repoPath: 'fixture-repo', patch: 'plan', defect: 'd', testPath: 'test/add.test.js' },
    approvalRequired: true,
    draw: async () => { draws += 1; return { input: {} }; },
    runTool: async () => ({ ok: true, tool: 'code.repair', output: { ok: true }, durationMs: 1 }),
  });
  assert.equal(outcome.used, false);
  assert.equal(draws, 0, 'an approval is bound to one payload, so a second patch is never drawn under it');
  assert.match(String((outcome.record ?? {})['skipped']), /approval/u);
});

test('the mission fan-out stays out of the way when it does not apply', async () => {
  const base = {
    workspaceId: WS, objective: 'fix add', approvalRequired: false,
    baseInput: { repoPath: 'fixture-repo', patch: 'plan', defect: 'd', testPath: 'test/add.test.js' },
    runTool: async () => ({ ok: true, tool: 'code.repair', output: { ok: true }, durationMs: 1 }),
  };
  assert.equal((await runMissionCandidates({ ...base, tool: 'cloud.write_file' })).used, false);
  assert.equal((await runMissionCandidates({ ...base, tool: 'code.repair', count: 1 })).used, false);
  const noProvider = await runMissionCandidates({ ...base, tool: 'code.repair', count: 3, draw: async () => ({ error: 'no_provider' }) });
  assert.equal(noProvider.used, false, 'no provider means the planned repair runs exactly as before');
  assert.match(JSON.stringify(noProvider.record), /no_provider/u);
});

test('when nothing verifies the mission keeps the attempt that got furthest, still as a failure', async () => {
  fixtureRepo();
  const stages = ['apply', 'reproduce', 'test'];
  let index = 0;
  const outcome = await runMissionCandidates({
    workspaceId: WS, objective: 'fix add', tool: 'code.repair', approvalRequired: false, count: 3,
    baseInput: { repoPath: 'fixture-repo', patch: 'plan', defect: 'd', testPath: 'test/add.test.js' },
    draw: async ({ index: drawIndex }) => ({
      input: { repoPath: 'fixture-repo', patch: `patch-${drawIndex}`, defect: 'd', testPath: 'test/add.test.js' },
      rationale: `draw ${drawIndex}`,
    }),
    runTool: async (input) => {
      const stage = stages[index] ?? 'reproduce';
      index += 1;
      return { ok: true, tool: 'code.repair', output: { ok: false, stage, error: `stopped at ${stage}` }, durationMs: 1 };
    },
  });
  assert.equal(outcome.used, true);
  assert.equal(outcome.verified, false);
  assert.equal(outcome.result?.ok, true, 'the tool ran; the mission review is what turns it into a failure');
  assert.equal((outcome.result?.output as { stage?: string } | undefined)?.stage, 'test', 'the furthest attempt is the one kept');
  // Three drawn candidates and the plan's own repair, which now competes as the first.
  assert.equal((outcome.record?.['candidates'] as unknown[]).length, 4);
  assert.equal(outcome.record?.['winner'], null);
  assert.match(String(outcome.record?.['winnerWhy']), /no candidate verified, the plan's own repair included/u);
});

test('once a candidate proves itself the rest are recorded as not run, not as failures of their own', async () => {
  const result = await runParallelCandidates({
    candidates: [spec('cand1', 'wrong-one'), spec('cand2', 'right-one'), spec('cand3', 'never-tried')],
    isolation: () => 'one-repository',
    stopAfterWinner: true,
    run: async (candidate) => candidate.toolInput['patch'] === 'right-one'
      ? { ok: true, reason: 'its own checks passed' }
      : { ok: false, reason: 'targeted tests failed after the patch' },
  });
  assert.equal(result.winner?.id, 'cand2');
  const third = result.outcomes.find((outcome) => outcome.id === 'cand3');
  assert.match(third?.reason ?? '', /not run: an earlier candidate already proved itself/u);
  assert.equal(third?.rejectedBeforeRun, 'an earlier candidate already proved itself');
});

test('the candidate count is bounded and readable from the environment', () => {
  assert.equal(candidateCount({}), 3);
  assert.equal(candidateCount({ WORA_REPAIR_CANDIDATES: '1' }), 1);
  assert.equal(candidateCount({ WORA_REPAIR_CANDIDATES: '99' }), 5);
  assert.equal(candidateCount({ WORA_REPAIR_CANDIDATES: 'nonsense' }), 3);
});

test('the mission path runs candidates at once, each in its own copy of the repository', async () => {
  const repo = fixtureRepo();
  const seen = new Set<string>();
  let arrived = 0;
  let release: () => void = () => {};
  const together = new Promise<void>((resolve) => { release = resolve; });

  const outcome = await runMissionCandidates({
    workspaceId: WS, objective: 'fix add', tool: 'code.repair', approvalRequired: false, count: 3,
    baseInput: { repoPath: 'fixture-repo', patch: 'plan', defect: 'd', testPath: 'test/add.test.js' },
    draw: async ({ index }) => ({
      input: { repoPath: 'fixture-repo', patch: `patch-${index}`, defect: 'd', testPath: 'test/add.test.js' },
      rationale: `draw ${index}`,
    }),
    runTool: async (input) => {
      seen.add(String(input['repoPath']));
      arrived += 1;
      if (arrived === 3) release();
      // Every candidate waits until all three are inside the tool. A run that
      // serialises never gets here together, and says so instead of hanging.
      const concurrent = await Promise.race([
        together.then(() => true),
        new Promise<boolean>((resolve) => { setTimeout(() => resolve(false), 5_000); }),
      ]);
      // Real work takes time. An instant fake tool finishes inside one millisecond,
      // which is too fine to tell "ran together" from "ran one after another", so
      // each candidate holds its slot long enough for the overlap to be real.
      if (concurrent) await new Promise<void>((resolve) => { setTimeout(resolve, 25); });
      return {
        ok: concurrent, tool: 'code.repair',
        output: { ok: concurrent, stage: 'complete', diff: FIX_DIFF },
        error: concurrent ? undefined : 'not run concurrently',
        durationMs: 1,
      };
    },
  });

  assert.equal(outcome.used, true);
  assert.equal(seen.size, 3, 'each candidate was pointed at its own copy of the repository');
  assert.ok(!seen.has('fixture-repo'), 'no candidate was pointed at the mission repository itself');
  assert.equal(outcome.record?.['maxConcurrency'], 3, `measured concurrency: ${String(outcome.record?.['maxConcurrency'])}`);
  assert.equal(outcome.verified, true, 'the winner proved itself and its diff landed in the mission repository');
  assert.match(readFileSync(path.join(repo, 'src', 'add.js'), 'utf8'), /a \+ b/u);
});

test('a winner whose diff never reached the mission tree is a failure, not a verified mission', () => {
  const forced = {
    used: true,
    verified: false,
    record: {
      winner: { id: 'cand2' },
      landing: { applied: false, stderr: 'error: patch failed: src/add.js:1\nerror: src/add.js: patch does not apply' },
    },
  };
  const gap = landingGap(forced);
  assert.ok(gap, 'the gap is reported');
  assert.match(gap ?? '', /did not land in the mission repository/u);
  assert.match(gap ?? '', /patch does not apply/u);
  assert.equal(landingGap({ used: false, verified: false, record: null }), null);
  assert.equal(landingGap({ used: true, verified: false, record: { winner: null, landing: { applied: false } } }), null);
  assert.equal(landingGap({ used: true, verified: true, record: { winner: { id: 'cand1' }, landing: { applied: true } } }), null);
});

test('the recorded peak follows the concurrency the run was given, not a constant', async () => {
  fixtureRepo();
  let inFlight = 0;
  let peak = 0;
  const outcome = await runMissionCandidates({
    workspaceId: WS, objective: 'fix add', tool: 'code.repair', approvalRequired: false, count: 3,
    concurrency: 2,
    baseInput: { repoPath: 'fixture-repo', patch: 'plan', defect: 'd', testPath: 'test/add.test.js' },
    draw: async ({ index }) => ({
      input: { repoPath: 'fixture-repo', patch: `patch-${index}`, defect: 'd', testPath: 'test/add.test.js' },
      rationale: `draw ${index}`,
    }),
    runTool: async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise<void>((resolve) => { setTimeout(resolve, 20); });
      inFlight -= 1;
      return { ok: true, tool: 'code.repair', output: { ok: true, stage: 'complete', diff: FIX_DIFF }, durationMs: 1 };
    },
  });
  assert.equal(peak, 2, 'two candidates were inside the tool at once');
  assert.equal(Number(outcome.record?.['maxConcurrency']), 2, `recorded peak: ${String(outcome.record?.['maxConcurrency'])}`);
});

test('a candidate that starts and finishes inside one millisecond still counts as in flight', () => {
  assert.equal(peakConcurrency([{ startedAt: 100, finishedAt: 100 }]), 1, 'one candidate occupies the millisecond it ran in');
  assert.equal(peakConcurrency([{ startedAt: 100, finishedAt: 100 }, { startedAt: 100, finishedAt: 100 }]), 2, 'two did, so two were in flight');
  // One finishing exactly as another starts is one in flight, not two.
  assert.equal(peakConcurrency([{ startedAt: 100, finishedAt: 200 }, { startedAt: 200, finishedAt: 300 }]), 1);
});

test('a candidate carries the fields the model left out, takes back the ones it does not own, and the gate is unchanged', async () => {
  const base = { repoPath: 'fixture-repo', patch: 'plan', defect: 'add returns the difference', testPath: 'test/add.test.js' };
  // The model returned only its patch: in production this was refused as missing_required:defect.
  assert.deepEqual(carryBaseFields(base, { patch: 'mine' }), { ...base, patch: 'mine' });
  // A model that points at another test or another repository does not get to.
  assert.deepEqual(carryBaseFields(base, { patch: 'mine', testPath: 'test/other.test.js', repoPath: 'elsewhere', defect: 'something else' }), { ...base, patch: 'mine' });
  // Unknown fields are kept so the gate can still refuse them.
  assert.equal('surprise' in carryBaseFields(base, { patch: 'mine', surprise: 1 }), true);

  const refused = await generateCandidates({
    workspaceId: WS, objective: 'fix add', tool: 'code.repair', baseInput: base, count: 3,
    draw: async ({ index }) => ({ input: carryBaseFields(base, index === 0 ? { patch: 'p0', surprise: 1 } : index === 1 ? { patch: 'plan' } : { patch: 'p2' }) }),
  });
  assert.deepEqual(refused.candidates.map((c) => c.id), ['cand3'], 'only the well-formed, different candidate survives');
  assert.match(refused.dropped.join('\n'), /candidate 1: unknown_fields:surprise/u, 'the gate still refuses an unknown field');
  assert.match(refused.dropped.join('\n'), /candidate 2: identical_input/u, 'the gate still refuses a candidate that is the plan again');
});
