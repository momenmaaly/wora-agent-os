/**
 * One real defect, repaired end to end, proved from stored evidence.
 *
 * This is the Phase 3 proof the tests alone cannot give: a defect that was not
 * used to develop the loop fix, a plan from the real planner, a patch applied to
 * the tree the tests then ran on, and the produced diff re-applied to a clean
 * copy so the fix is shown to live in the diff rather than in a working tree that
 * was never checked.
 *
 * Usage:
 *   WORA_PLANNER_PROVIDER=google GEMINI_API_KEY=... npx tsx src/scripts/repair-proof.ts
 *   npx tsx src/scripts/repair-proof.ts --dry    # build the fixture, run its tests, no model
 *
 * Exit code is 0 only when every proof condition holds.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, cpSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dry = process.argv.includes('--dry');
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-mri-hunt-'));
const WS = path.join(TMP, 'ws');
const WORKSPACE_ID = 'mri-hunt';
Object.assign(process.env, {
  NODE_ENV: 'test',
  WORA_OS_DB: path.join(TMP, 'wora-os.db'),
  WORA_OS_ROLE: 'worker',
  WORA_OS_WORKSPACE_ID: WORKSPACE_ID,
  WORA_WORKSPACE: WS,
  WORA_RESOURCE_MIN_FREE_DISK_MB: '0',
  WORA_CLOUD_PROVIDER: 'process',
  WORA_CLOUD_ALLOW_PROCESS_PROVIDER: '1',
});

const REPO = 'mri';
const UPSTREAM = '/tmp/hunt/up';

function writeFixture(): string {
  const repo = path.join(WS, WORKSPACE_ID, REPO);
  mkdirSync(path.dirname(repo), { recursive: true });
  cpSync(UPSTREAM, repo, { recursive: true });
  return repo;
}

function runTests(cwd: string, files: string[]): { code: number; output: string } {
  try {
    const output = execFileSync('npm', ['test'], { cwd, encoding: 'utf8', stdio: 'pipe' });
    return { code: 0, output };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failure.status ?? 1, output: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
}

/** The command the planner is most likely to reach for, run exactly as it would. */
function runNpmTest(cwd: string): { code: number; output: string } {
  try {
    const output = execFileSync('npm', ['test'], { cwd, encoding: 'utf8', stdio: 'pipe' });
    return { code: 0, output };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failure.status ?? 1, output: `${failure.stdout ?? ''}${failure.stderr ?? ''}` };
  }
}

async function main(): Promise<void> {
  const repo = writeFixture();
  const objective = `In ${REPO} (an argument parser), a default value's type is not applied when the option is given by its alias. Reproduction: parsing ['--arg', '01'] with opts { default: { arg: '' }, alias: { a: 'arg' } } gives arg '01' as a string, but parsing ['-a', '01'] gives the alias a as the number 1 instead of the string '01', because the default's type is only registered for the main option name and not for its aliases. The test "flag default string w/ alias" in test/index.js currently fails. Fix the source in lib/index.js so the default's type also applies to the option's aliases, without breaking the other tests.`;

  const before = runTests(repo, []);
  const regressionBefore = before;
  const fixture = {
    repo: REPO,
    defect_test_fails_before: before.code !== 0,
    before_tail: before.output.slice(-300),
    
  };
  if (dry) {
    console.log(JSON.stringify({ dry: true, fixture, objective }, null, 2));
    return;
  }

  const { createPlannedMission, executeMission } = await import('../os/orchestrator.js');
  const { assessConvergence, applyConvergenceRequirement } = await import('../os/convergence.js');
  const { verifyMissionOutcome } = await import('../os/outcome-verification.js');
  const { getOsDb } = await import('../os/db.js');

  const { missionId, planner } = await createPlannedMission({ workspaceId: WORKSPACE_ID, objective, actor: WORKSPACE_ID });
  // A mission planned by the deterministic fallback proves nothing about the loop:
  // the provider was down, so no model ever saw the defect. Say so and stop, rather
  // than run a plan the model did not write and read its silence as a verdict.
  const planFromModel = planner.source === 'model' && planner.modelPlanAccepted;
  if (!planFromModel) {
    console.log(JSON.stringify({
      missionId, fixture, outcome: 'provider_unavailable', proof: false,
      plan_source: planner.source, provider: planner.provider, model: planner.model,
      fallback_reason: planner.fallbackReason,
      note: 'The planner fell back, so no model wrote this plan; nothing here is evidence about the repair loop. Re-run when the provider answers.',
    }, null, 2));
    process.exitCode = 2;
    return;
  }

  await executeMission(missionId, WORKSPACE_ID);
  const outcome = applyConvergenceRequirement(verifyMissionOutcome(WORKSPACE_ID, missionId), assessConvergence(WORKSPACE_ID, missionId));
  const assessment = assessConvergence(WORKSPACE_ID, missionId);

  // The repair's own evidence, read from the stored run rather than from a status
  // field: the patch applied, the tests ran on that tree, and a diff came out.
  const db = getOsDb();
  const runRows = db.prepare("SELECT evidence FROM os_runs WHERE mission_id = ? ORDER BY started_at").all(missionId) as Array<{ evidence: string }>;
  let repair: Record<string, unknown> | null = null;
  let storedDiff = '';
  for (const row of runRows) {
    try {
      const parsed = JSON.parse(row.evidence) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        // The tool is recorded on the run item; older rows also carried it on the
        // output. Read both, because a proof harness that misses its own evidence
        // reports a green repair as a failure.
        const record = item as { tool?: string; ok?: boolean; output?: { tool?: string; evidence?: Record<string, unknown>; ok?: boolean } };
        const tool = record.tool ?? record.output?.tool;
        const evidenceOf = record.output?.evidence;
        if (tool === 'code.repair' && evidenceOf) repair = { ok: record.ok ?? record.output?.ok, ...evidenceOf };
        const outputDiff = (record.output as { diff?: unknown } | undefined)?.diff;
        if (tool === 'code.repair' && typeof outputDiff === 'string' && outputDiff.trim()) storedDiff = outputDiff;
      }
    } catch { /* a run row that is not JSON says nothing about the repair */ }
  }
  const evidence = (repair ?? {}) as Record<string, unknown>;
  const apply = evidence['apply'] as { code?: number } | undefined;
  const after = evidence['after'] as { code?: number } | undefined;
  const regression = evidence['regression'] as { code?: number } | undefined;
  // The repair's diff is on the run output (`output.diff`), not inside the
  // evidence object. Read it from there when the evidence does not carry it.
  const diff = String(evidence['diff'] ?? storedDiff ?? '');

  // The diff alone, applied to a clean copy, must fix the defect. This is the
  // check that the fix lives in the diff and not in a tree nobody inspected.
  let reapply: { code: number; testAfter: number; testOutput: string } | null = null;
  if (diff.trim()) {
    const copy = path.join(TMP, 'reapply');
    // From the pristine fixture, not from the workspace: a completed repair now
    // lands its diff in the workspace, so the workspace is no longer a clean tree
    // and re-applying the diff there would test the wrong thing.
    cpSync(UPSTREAM, copy, { recursive: true });
    const patchFile = path.join(TMP, 'proof.diff');
    writeFileSync(patchFile, diff);
    let applied = 0;
    try {
      execFileSync('patch', ['-p1', '--batch', '--forward', '-i', patchFile], { cwd: copy, stdio: 'pipe' });
    } catch (error) {
      applied = (error as { status?: number }).status ?? 1;
    }
    const testAfter = runTests(copy, []);
    reapply = { code: applied, testAfter: testAfter.code, testOutput: testAfter.output.slice(0, 400) };
    rmSync(copy, { recursive: true, force: true });
  }

  const plannedTools = db.prepare("SELECT order_index, tool, status FROM os_tasks WHERE mission_id = ? ORDER BY order_index").all(missionId);
  const verifyRows = db.prepare("SELECT r.status, r.evidence FROM os_runs r JOIN os_tasks t ON t.id = r.task_id WHERE r.mission_id = ? AND t.tool = 'cloud.verify_artifact'").all(missionId) as Array<{ status: string; evidence: string }>;
  const verifyArtifact = verifyRows.map((row) => ({ status: row.status, evidence: row.evidence.slice(0, 600) }));
  const conditions = {
    plan_came_from_the_model: planFromModel,
    defect_test_fails_before: fixture.defect_test_fails_before,
    patch_applied: apply?.code === 0,
    tests_ran_on_the_patched_tree: after?.code === 0,
    regression_passed: regression?.code === 0,
    diff_produced: Boolean(diff.trim()) && diff.includes('a/lib/index.js'),
    diff_alone_fixes_the_defect: reapply?.code === 0 && reapply?.testAfter === 0,
    mission_verified_with_proof: outcome.status === 'verified' && Boolean(assessment.proof),
  };
  const failed = Object.entries(conditions).filter(([, ok]) => !ok).map(([name]) => name);
  const report = { plannedTools, verifyArtifact, missionId, plan_source: planner.source, provider: planner.provider, model: planner.model, conditions, failed, fixture, repair: { apply, after, regression, patchBytes: evidence['patchBytes'] }, reapply, outcome: outcome.status, proof: Boolean(assessment.proof), reasons: outcome.reasons.slice(0, 3) };
  console.log(JSON.stringify(report, null, 2));
  if (failed.length) process.exitCode = 1;
}

await main();
