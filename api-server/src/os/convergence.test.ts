/**
 * WORA OS — convergence rules.
 *
 * A mission is verified only with a runnable artifact and a test that failed
 * before the change and passed after it. These tests attack that rule from the
 * evidence side: they insert the rows an execution would leave behind and then
 * ask whether the mission counts as converged.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-convergence-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { assessConvergence, convergenceFromRepair, applyConvergenceRequirement } = await import('./convergence.js');
const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');

const WS = 'convergence-ws';
let sequence = 0;

function mission(options: { artifactKind?: string | null; repair?: 'pass' | 'applied-only' | 'none'; codeTask?: boolean }): string {
  const db = getOsDb();
  const id = newId('msn');
  const ts = nowIso();
  db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, summary, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, WS, `convergence ${++sequence}`, 'completed', 'test', '', ts, ts);
  const artifactKind = options.artifactKind === undefined ? 'file' : options.artifactKind;
  if (artifactKind) {
    db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId('art'), id, WS, 'out.txt', artifactKind, 'content', ts);
  }
  if (options.codeTask || (options.repair && options.repair !== 'none')) {
    const taskId = newId('tsk');
    db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
      VALUES (?, ?, ?, 0, 'repair', 'repair', 'backend_engineer', 'completed', '[]', '[]', 'code.repair', '{}', '', ?, ?)`)
      .run(taskId, id, WS, ts, ts);
    if (options.repair && options.repair !== 'none') {
    const checks = options.repair === 'pass'
      ? [
        { id: 'defect-reproduced', status: 'passed', evidence: 'test failed before the patch' },
        { id: 'targeted-tests', status: 'passed', evidence: 'test passed after the patch' },
        { id: 'source-untouched', status: 'passed', evidence: 'source repository unchanged' },
      ]
      : [{ id: 'targeted-tests', status: 'passed', evidence: 'test passed, but the defect was never reproduced' }];
    const evidence = JSON.stringify([{ output: { ok: options.repair === 'pass', checks, sourceUnchanged: true }, artifactDigest: null }]);
    db.prepare("INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at, finished_at, summary, evidence) VALUES (?, ?, ?, ?, 'completed', ?, ?, '', ?)")
      .run(newId('run'), taskId, id, WS, ts, ts, evidence);
    }
  }
  return id;
}

before(() => { mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true }); });
after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

test('a mission whose only artifact is the generated report has not converged', () => {
  const id = mission({ artifactKind: 'report', repair: 'pass' });
  const assessment = assessConvergence(WS, id);
  assert.equal(assessment.converged, false);
  assert.equal(assessment.artifact, null);
  assert.ok(assessment.reasons.some((reason) => /no runnable artifact/u.test(reason)), assessment.reasons.join('; '));
});

test('a repair that reproduced the defect and then passed converges, and the proof records both halves', () => {
  const id = mission({ repair: 'pass' });
  const assessment = assessConvergence(WS, id);
  assert.equal(assessment.converged, true, assessment.reasons.join('; '));
  assert.deepEqual((assessment.proof as { checkIds?: string[] })?.checkIds, ['defect-reproduced', 'targeted-tests']);
  assert.equal((assessment.proof as { before?: string })?.before, 'failed');
  assert.equal((assessment.proof as { after?: string })?.after, 'passed');
  assert.equal((assessment.proof as { sourceUnchanged?: boolean })?.sourceUnchanged, true);
  assert.ok(assessment.artifact?.id);
});

test('a patch that applied and passed without reproducing the defect has not converged', () => {
  const id = mission({ repair: 'applied-only' });
  const assessment = assessConvergence(WS, id);
  assert.equal(assessment.converged, false);
  assert.ok(assessment.reasons.some((reason) => /defect-reproduced/u.test(reason)), assessment.reasons.join('; '));
});

test('a mission with no repair evidence at all has not converged', () => {
  const id = mission({ repair: 'none', codeTask: true });
  const assessment = assessConvergence(WS, id);
  assert.equal(assessment.converged, false);
  assert.ok(assessment.reasons.some((reason) => /no completed code.repair run/u.test(reason)), assessment.reasons.join('; '));
});

test('verified without convergence is downgraded, and the reasons are kept', () => {
  const id = mission({ artifactKind: 'report', repair: 'none', codeTask: true });
  const assessment = assessConvergence(WS, id);
  const outcome = { status: 'verified', reasons: [] as string[], checks: [] as unknown[] };
  const gated = applyConvergenceRequirement(outcome, assessment);
  assert.equal(gated.status, 'unverified');
  assert.ok(gated.reasons.length >= 2, gated.reasons.join('; '));
  assert.ok(gated.reasons.every((reason) => reason.startsWith('convergence:')), gated.reasons.join('; '));
  // Both halves of the missing proof are named, not just one.
  assert.ok(gated.reasons.some((reason) => /no runnable artifact/u.test(reason)), gated.reasons.join('; '));
  assert.ok(gated.reasons.some((reason) => /no completed code.repair run/u.test(reason)), gated.reasons.join('; '));
  assert.equal(assessment.standard, 'code-change');
});

test('convergence never upgrades, and converged work stays verified', () => {
  const notVerified = { status: 'partially_verified', reasons: ['some outcome evidence is not externally observable.'] };
  const converged = assessConvergence(WS, mission({ repair: 'pass' }));
  assert.equal(applyConvergenceRequirement(notVerified, converged).status, 'partially_verified');
  const verified = { status: 'verified', reasons: [] as string[] };
  assert.equal(applyConvergenceRequirement(verified, converged).status, 'verified');
});

test('a mission with no code-changing tool is still required to converge, so it reads unverified', () => {
  const db = getOsDb();
  const id = newId('msn');
  const ts = nowIso();
  db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, summary, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, WS, 'solver mission', 'completed', 'test', '', ts, ts);
  const taskId = newId('tsk');
  db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
    VALUES (?, ?, ?, 0, 'solve', 'solve', 'business_analyst', 'completed', '[]', '[]', 'or.solve_lp', '{}', '', ?, ?)`)
    .run(taskId, id, WS, ts, ts);
  const assessment = assessConvergence(WS, id);
  assert.equal(assessment.standard, 'general');
  assert.equal(assessment.converged, false);
  assert.ok(assessment.reasons.some((reason) => /no runnable artifact/u.test(reason)), assessment.reasons.join('; '));
  const verified = { status: 'verified', reasons: [] as string[] };
  const gated = applyConvergenceRequirement(verified, assessment);
  // The agreed rule is not conditional on the mission changing code: no runnable
  // artifact and no fail-before/pass-after proof means not verified.
  assert.equal(gated.status, 'unverified');
  assert.ok(gated.reasons.some((reason) => /no runnable artifact and no test that failed before the change/u.test(reason)), gated.reasons.join('; '));
  // The "not required" line must not leak into the record as the reason.
  assert.ok(gated.reasons.every((reason) => !/not required/u.test(reason)), gated.reasons.join('; '));
});

test('a repair that landed its proved diff in the repository converges, and the proof says so', () => {
  const mapped = convergenceFromRepair({
    ok: true,
    checks: [
      { id: 'defect-reproduced', status: 'passed', evidence: 'x' },
      { id: 'targeted-tests', status: 'passed', evidence: 'y' },
      { id: 'workspace-patched', status: 'passed', evidence: 'the proved diff was applied to the repository the mission runs against' },
    ],
    sourceUnchanged: false,
  });
  assert.notEqual(mapped.proof, null, mapped.reasons.join('; '));
  assert.equal(mapped.proof?.sourceUnchanged, false, 'the fix is in the tree, so the source did change');
});

test('the repair mapping refuses a result that never landed its diff anywhere', () => {
  const mapped = convergenceFromRepair({
    ok: true,
    checks: [
      { id: 'defect-reproduced', status: 'passed', evidence: 'x' },
      { id: 'targeted-tests', status: 'passed', evidence: 'y' },
    ],
    sourceUnchanged: false,
  });
  assert.equal(mapped.proof, null);
  assert.ok(mapped.reasons.some((reason) => /applied to the repository/u.test(reason)), mapped.reasons.join('; '));
});

/** Record a cloud.verify_artifact run on its own task, as the executor stores it. */
function verifyRun(missionId: string, proof: Record<string, unknown>): void {
  const db = getOsDb();
  const ts = nowIso();
  const taskId = newId('tsk');
  db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
    VALUES (?, ?, ?, 1, 'prove', 'prove', 'software_engineer', 'completed', '[]', '[]', 'cloud.verify_artifact', '{}', '', ?, ?)`)
    .run(taskId, missionId, WS, ts, ts);
  const evidence = JSON.stringify([{ output: { exitCode: 0, proof } }]);
  db.prepare("INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at, finished_at, summary, evidence) VALUES (?, ?, ?, ?, 'completed', ?, ?, '', ?)")
    .run(newId('run'), taskId, missionId, WS, ts, ts, evidence);
}

test('a mission converges on an artifact that failed without it and passed with it', () => {
  const id = mission({ artifactKind: 'file', repair: 'none' });
  verifyRun(id, { checkId: 'fail-then-pass', artifactPath: 'out.txt', command: 'cat out.txt', beforeExitCode: 1, afterExitCode: 0, beforeFailed: true, afterPassed: true });
  const assessment = assessConvergence(WS, id);
  assert.equal(assessment.converged, true, assessment.reasons.join('; '));
  assert.equal((assessment.proof as { checkId?: string })?.checkId, 'fail-then-pass');
  assert.equal((assessment.proof as { artifactPath?: string })?.artifactPath, 'out.txt');
});

test('a check that passes even without the artifact proves nothing', () => {
  const id = mission({ artifactKind: 'file', repair: 'none' });
  verifyRun(id, { checkId: 'fail-then-pass', artifactPath: 'out.txt', command: 'cat out.txt', beforeExitCode: 0, afterExitCode: 0, beforeFailed: false, afterPassed: true });
  const assessment = assessConvergence(WS, id);
  assert.equal(assessment.converged, false);
  assert.ok(assessment.reasons.some((reason) => /passed without the artifact/u.test(reason)), assessment.reasons.join('; '));
});

test('a command that never names the artifact proves nothing', () => {
  const id = mission({ artifactKind: 'file', repair: 'none' });
  verifyRun(id, { checkId: 'fail-then-pass', artifactPath: 'out.txt', command: 'true', beforeExitCode: 1, afterExitCode: 0, beforeFailed: true, afterPassed: true });
  const assessment = assessConvergence(WS, id);
  assert.equal(assessment.converged, false);
  assert.ok(assessment.reasons.some((reason) => /did not name the artifact/u.test(reason)), assessment.reasons.join('; '));
});
