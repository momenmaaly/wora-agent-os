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
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-repair-proof-'));
const WS = path.join(TMP, 'ws');
const WORKSPACE_ID = 'repair-proof';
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

/**
 * The defect. Chosen because it is not one of the five fixtures the loop fix was
 * developed against: an even-length median that takes the lower middle value and
 * never averages the two middles. `mean` is correct and must stay correct.
 */
const MODULE = 'median';
const BUGGY = `export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted[middle];
}

export function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
`;
const FIXED = `export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

export function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
`;
const MARKER = 'PROOF-DEFECT-median';
const REPO = `fixture-${MODULE}`;

function writeFixture(): string {
  const repo = path.join(WS, WORKSPACE_ID, REPO);
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  mkdirSync(path.join(repo, 'test'), { recursive: true });
  // A real repository answers `npm test`; without the script the planner's obvious
  // reproduce command fails on npm rather than on the defect, which proves nothing.
  // A real repository answers `npm test`, and this Node build does not accept a
  // bare directory argument to --test, so the script names the test files by glob.
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: REPO, type: 'module', private: true, scripts: { test: 'node --test test/*.test.mjs' } }, null, 2));
  writeFileSync(path.join(repo, 'src', `${MODULE}.mjs`), BUGGY);
  writeFileSync(path.join(repo, 'test', `${MODULE}.test.mjs`),
    `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { median } from '../src/${MODULE}.mjs';\ntest('an even-length median averages the two middle values', () => {\n  console.log('${MARKER}');\n  assert.equal(median([1, 2, 3, 4]), 2.5);\n  assert.equal(median([1, 2, 3, 4, 5]), 3);\n});\n`);
  // The regression path runs the whole test directory, so a correct function the
  // patch must not break lives here.
  writeFileSync(path.join(repo, 'test', 'mean.test.mjs'),
    `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { mean } from '../src/${MODULE}.mjs';\ntest('mean still averages', () => {\n  assert.equal(mean([1, 2, 3, 4]), 2.5);\n});\n`);
  execFileSync('git', ['init', '-q', '-b', 'fix/proof'], { cwd: repo });
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.email=proof@wora', '-c', 'user.name=proof', 'commit', '-qm', 'fixture with the median defect'], { cwd: repo });
  return repo;
}

function runTests(cwd: string, files: string[]): { code: number; output: string } {
  try {
    const output = execFileSync(process.execPath, ['--test', ...files], { cwd, encoding: 'utf8', stdio: 'pipe' });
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
  const objective = `The median() function in ${REPO} returns the wrong value for an even-length list: median([1, 2, 3, 4]) returns 2 instead of 2.5, because it takes the lower middle value and never averages the two middle values. The repository root is ${REPO}/ inside the mission workspace: pass cwd "${REPO}" to cloud.exec and repoPath "${REPO}" to code.repair, exactly those values. Reproducing the defect exits non-zero, so declare it with expect. code.repair proves the change itself, so do not add a cloud.verify_artifact task. The failing test prints the line ${MARKER} before it fails: a reproduce step that declares expect.outputIncludes must name that line, not the test reporter's wording. The code.repair patch is applied with patch -p1 inside the repository copy, so it must be a unified diff whose paths are relative to the repository root and carry the a/ and b/ prefixes (--- a/src/${MODULE}.mjs, +++ b/src/${MODULE}.mjs).`;

  const before = runTests(repo, [`test/${MODULE}.test.mjs`]);
  const regressionBefore = runNpmTest(repo);
  const fixture = {
    repo: REPO,
    defect_test_fails_before: before.code !== 0,
    defect_test_prints_marker: before.output.includes(MARKER),
    regression_before: regressionBefore.code !== 0 ? 'fails (npm test is red because of the defect)' : 'passes',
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
    cpSync(repo, copy, { recursive: true });
    const patchFile = path.join(TMP, 'proof.diff');
    writeFileSync(patchFile, diff);
    let applied = 0;
    try {
      execFileSync('patch', ['-p1', '--batch', '--forward', '-i', patchFile], { cwd: copy, stdio: 'pipe' });
    } catch (error) {
      applied = (error as { status?: number }).status ?? 1;
    }
    const testAfter = runTests(copy, [`test/${MODULE}.test.mjs`]);
    reapply = { code: applied, testAfter: testAfter.code, testOutput: testAfter.output.slice(0, 400) };
    rmSync(copy, { recursive: true, force: true });
  }

  const conditions = {
    plan_came_from_the_model: planFromModel,
    defect_test_fails_before: fixture.defect_test_fails_before,
    patch_applied: apply?.code === 0,
    tests_ran_on_the_patched_tree: after?.code === 0,
    regression_passed: regression?.code === 0,
    diff_produced: Boolean(diff.trim()) && diff.includes('a/src/median.mjs'),
    diff_alone_fixes_the_defect: reapply?.code === 0 && reapply?.testAfter === 0,
    mission_verified_with_proof: outcome.status === 'verified' && Boolean(assessment.proof),
  };
  const failed = Object.entries(conditions).filter(([, ok]) => !ok).map(([name]) => name);
  const report = { missionId, plan_source: planner.source, provider: planner.provider, model: planner.model, conditions, failed, fixture, repair: { apply, after, regression, patchBytes: evidence['patchBytes'] }, reapply, outcome: outcome.status, proof: Boolean(assessment.proof), reasons: outcome.reasons.slice(0, 3) };
  console.log(JSON.stringify(report, null, 2));
  if (failed.length) process.exitCode = 1;
}

await main();
