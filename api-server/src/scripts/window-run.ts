/**
 * Run a window of real repair missions and report the honest split.
 *
 * A "window" is N missions against a fixture repository that has real defects and
 * real failing tests, executed through the same createMission / executeMission
 * path the product uses. The verdict for each mission comes from
 * verifyMissionOutcome and assessConvergence reading stored evidence, never from a
 * status field a task set for itself. A mission counts as passed only when it
 * reads `verified` and carries a fail-then-pass proof.
 *
 * Usage:
 *   WORA_PLANNER_PROVIDER=google GEMINI_API_KEY=... \
 *     npx tsx src/scripts/window-run.ts            # real window, model-backed plans
 *   npx tsx src/scripts/window-run.ts --self-test  # no model, injected plan, proves the path
 *
 * Environment:
 *   WORA_WINDOW_MISSIONS  how many missions to run (default 5, capped at the defects)
 *   WORA_WINDOW_DB        keep the database here instead of a temp dir
 *   WORA_WINDOW_KEEP=1    print the temp workspace path and leave it on disk
 *
 * The fixture lives in a temp directory unless WORA_WINDOW_DB points elsewhere, so
 * two runs never share state. It never touches a real repository.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const selfTest = process.argv.includes('--self-test');
const TMP = process.env['WORA_WINDOW_DB']
  ? path.dirname(process.env['WORA_WINDOW_DB'])
  : mkdtempSync(path.join(os.tmpdir(), 'wora-window-'));
const WS = path.join(TMP, 'ws');
const WORKSPACE_ID = 'window';
Object.assign(process.env, {
  NODE_ENV: 'test',
  WORA_OS_DB: process.env['WORA_WINDOW_DB'] ?? path.join(TMP, 'wora-os.db'),
  WORA_OS_ROLE: 'worker',
  WORA_OS_WORKSPACE_ID: WORKSPACE_ID,
  WORA_WORKSPACE: WS,
  WORA_RESOURCE_MIN_FREE_DISK_MB: '0',
  WORA_CLOUD_PROVIDER: 'process',
  WORA_CLOUD_ALLOW_PROCESS_PROVIDER: '1',
});

interface Defect {
  id: string;
  module: string;
  buggy: string;
  fixed: string;
  testName: string;
  testBody: string;
  /** Printed by the fixture's own test, so the reproduce step can assert on it. */
  marker: string;
  objective: string;
  defect: string;
}

const DEFECTS: Defect[] = [
  {
    id: 'add', module: 'add', marker: 'WINDOW-DEFECT-add',
    buggy: 'export function add(a, b) {\n  return a - b;\n}\n',
    fixed: 'export function add(a, b) {\n  return a + b;\n}\n',
    testName: 'adds two numbers',
    testBody: 'assert.equal(add(2, 3), 5);',
    objective: 'Repair the defect in fixture/src/add.mjs: add(2, 3) returns -1 because the function subtracts instead of adding. The failing test is test/add.test.mjs.',
    defect: 'add() subtracts instead of adding',
  },
  {
    id: 'clamp', module: 'clamp', marker: 'WINDOW-DEFECT-clamp',
    buggy: 'export function clamp(value, low, high) {\n  return Math.min(value, high);\n}\n',
    fixed: 'export function clamp(value, low, high) {\n  return Math.min(Math.max(value, low), high);\n}\n',
    testName: 'clamps below the low bound',
    testBody: 'assert.equal(clamp(-5, 0, 10), 0);',
    objective: 'Repair the defect in fixture/src/clamp.mjs: clamp(-5, 0, 10) returns -5 instead of 0 because the lower bound is never applied. The failing test is test/clamp.test.mjs.',
    defect: 'clamp() never applies the lower bound',
  },
  {
    id: 'slug', module: 'slug', marker: 'WINDOW-DEFECT-slug',
    buggy: "export function slug(text) {\n  return text.toLowerCase().replace(/ /g, '-');\n}\n",
    fixed: "export function slug(text) {\n  return text.toLowerCase().trim().replace(/\\s+/g, '-');\n}\n",
    testName: 'collapses repeated whitespace',
    testBody: "assert.equal(slug('Hello   World'), 'hello-world');",
    objective: 'Repair the defect in fixture/src/slug.mjs: slug("Hello   World") returns "hello---world" because each space becomes a dash. The failing test is test/slug.test.mjs.',
    defect: 'slug() turns every space into a dash instead of collapsing runs',
  },
  {
    id: 'unique', module: 'unique', marker: 'WINDOW-DEFECT-unique',
    buggy: 'export function unique(values) {\n  return values;\n}\n',
    fixed: 'export function unique(values) {\n  return [...new Set(values)];\n}\n',
    testName: 'removes duplicates',
    testBody: 'assert.deepEqual(unique([1, 1, 2]), [1, 2]);',
    objective: 'Repair the defect in fixture/src/unique.mjs: unique([1, 1, 2]) returns [1, 1, 2] because the function returns its input. The failing test is test/unique.test.mjs.',
    defect: 'unique() returns its input unchanged',
  },
  {
    id: 'parse', module: 'parse', marker: 'WINDOW-DEFECT-parse',
    buggy: 'export function parseCount(text) {\n  return Number(text);\n}\n',
    fixed: 'export function parseCount(text) {\n  const value = Number.parseInt(String(text).trim(), 10);\n  return Number.isNaN(value) ? 0 : value;\n}\n',
    testName: 'parses a padded integer and defaults garbage to zero',
    testBody: "assert.equal(parseCount(' 42 '), 42);\n  assert.equal(parseCount('abc'), 0);",
    objective: 'Repair the defect in fixture/src/parse.mjs: parseCount(" 42 ") returns NaN because Number() rejects the padding, and parseCount("abc") returns NaN instead of 0. The failing test is test/parse.test.mjs.',
    defect: 'parseCount() returns NaN for padded integers and for garbage',
  },
];
// The block runner asks the fixture which defects exist instead of keeping its
// own copy of the list: a copy drifts, and a drifted copy sends the block after
// a defect that is not there.
if (process.argv.includes('--list-defects')) {
  console.log(JSON.stringify(DEFECTS.map((defect) => defect.id)));
  process.exit(0);
}


/** The commit the numbers came from, so a window can never be reported without its tree. */
function headCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: path.resolve(import.meta.dirname, '../../..') }).toString().trim();
  } catch {
    return 'unknown';
  }
}

/**
 * Each defect gets its own repository. code.repair runs the repository's tests as
 * its regression step, so five defects in one repo would mean every mission fails
 * regression on the other four; a mission has to face its own defect only.
 */
function writeFixture(defect: Defect): string {
  const repoName = `fixture-${defect.id}`;
  const repo = path.join(WS, WORKSPACE_ID, repoName);
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  mkdirSync(path.join(repo, 'test'), { recursive: true });
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: repoName, type: 'module', private: true }, null, 2));
  writeFileSync(path.join(repo, 'src', `${defect.module}.mjs`), defect.buggy);
  writeFileSync(path.join(repo, 'test', `${defect.module}.test.mjs`),
    // The marker is what the reproduce step asserts on. Asserting on the
    // reporter's own wording ("not ok") tied the window to whichever node test
    // reporter the runner happened to pick, and node 24 on a runner does not
    // print what node 22 here prints.
    `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { ${defect.module} } from '../src/${defect.module}.mjs';\ntest('${defect.testName}', () => {\n  console.log('${defect.marker}');\n  ${defect.testBody}\n});\n`);
  execFileSync('git', ['init', '-q', '-b', 'fix/window'], { cwd: repo });
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.email=window@wora', '-c', 'user.name=window', 'commit', '-qm', `fixture with the ${defect.id} defect`], { cwd: repo });
  return repoName;
}

/** A real unified diff, produced by git rather than assembled by hand. */
function diffFor(defect: Defect): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-diff-'));
  const before = path.join(dir, 'before.mjs');
  const after = path.join(dir, 'after.mjs');
  writeFileSync(before, defect.buggy);
  writeFileSync(after, defect.fixed);
  let raw = '';
  try {
    raw = execFileSync('git', ['diff', '--no-index', '--unified=3', before, after]).toString();
  } catch (error) {
    raw = String((error as { stdout?: unknown }).stdout ?? '');
  }
  return raw
    .split('\n')
    .map((line) => line.startsWith('--- ') ? `--- a/src/${defect.module}.mjs`
      : line.startsWith('+++ ') ? `+++ b/src/${defect.module}.mjs`
        : line)
    .join('\n');
}

async function main(): Promise<void> {
  const { createMission, createPlannedMission, executeMission } = await import('../os/orchestrator.js');
  const { assessConvergence, applyConvergenceRequirement } = await import('../os/convergence.js');
  const { verifyMissionOutcome } = await import('../os/outcome-verification.js');
  const { classifyWindowRow, readPlannerFallback } = await import('../os/window-classification.js');
  const { getOsDb } = await import('../os/db.js');
  const { parseJson } = await import('../os/db.js');
  const { formatMissionTaskTrace, readMissionTaskTrace } = await import('../os/mission-plan-trace.js');

  const wanted = Math.max(1, Math.min(Number(process.env['WORA_WINDOW_MISSIONS'] ?? '5') || 5, DEFECTS.length));
  // A block picks one defect by id: the block state decides which defect has not
  // run yet, so the window cannot always start at the first fixture.
  const wantedDefect = (process.env['WORA_WINDOW_DEFECT'] ?? '').trim();
  const pool = wantedDefect ? DEFECTS.filter((defect) => defect.id === wantedDefect) : DEFECTS;
  if (wantedDefect && pool.length === 0) throw new Error(`WORA_WINDOW_DEFECT "${wantedDefect}" is not a fixture defect (${DEFECTS.map((defect) => defect.id).join(', ')})`);
  const chosen = selfTest ? pool.slice(0, 1) : pool.slice(0, wanted);
  const results: Array<{ id: string; missionId: string; defect: string; status: string; outcome: string; proof: boolean; verdict: string; reason: string }> = [];

  for (const defect of chosen) {
    const repoName = writeFixture(defect);
    // The planner used to guess the working directory and ran the test from the
    // workspace root, where the fixture is one level down. The objective now
    // names the directory, so the guess is not needed.
    const objective = `${defect.objective.replaceAll('fixture/', `${repoName}/`)} The repository root is ${repoName}/ inside the mission workspace: pass cwd "${repoName}" to cloud.exec and repoPath "${repoName}" to code.repair, exactly those values. Reproducing the defect exits non-zero, so declare it with expect. code.repair proves the change itself, so do not add a cloud.verify_artifact task. The failing test prints the line ${defect.marker} before it fails: a reproduce step that declares expect.outputIncludes must name that line, not the test reporter's wording. The code.repair patch is applied with patch -p1 inside the repository copy, so it must be a unified diff whose paths are relative to the repository root and carry the a/ and b/ prefixes (--- a/src/${defect.module}.mjs, +++ b/src/${defect.module}.mjs).`;
    let missionId: string;
    if (selfTest) {
      missionId = createMission({
        workspaceId: WORKSPACE_ID,
        objective,
        actor: WORKSPACE_ID,
        plan: [{
          // Reproduce first: the same command the repair is judged by, run
          // against the defect, with the failure declared as expected. This is
          // the step every repair mission needs and the step that used to be
          // impossible to pass.
          title: `Reproduce the ${defect.module}() defect`, objective: `Run test/${defect.module}.test.mjs and record the failure it produces.`,
          specialization: 'software_engineer',
          tool: 'cloud.exec',
          toolInput: { command: `node --test test/${defect.module}.test.mjs`, cwd: repoName, expect: { exitCode: 1, outputIncludes: defect.marker } },
          dependsOn: [], acceptance: [`test/${defect.module}.test.mjs fails before the patch`], detail: 'Expected failure: the defect reproduces.',
        }, {
          title: `Repair ${defect.module}()`, objective, specialization: 'software_engineer',
          tool: 'code.repair',
          toolInput: { repoPath: repoName, defect: defect.defect, patch: diffFor(defect), testPath: `test/${defect.module}.test.mjs` },
          dependsOn: [0], acceptance: [`test/${defect.module}.test.mjs passes after the patch`], detail: 'Bounded diff from the window fixture.',
        }] as never,
        planProvenance: { source: 'model', provider: 'self-test', model: 'self-test' } as never,
      });
    } else {
      ({ missionId } = await createPlannedMission({ workspaceId: WORKSPACE_ID, objective, actor: WORKSPACE_ID }));
    }
    await executeMission(missionId, WORKSPACE_ID);
    // The verdict is the gated one: verifyMissionOutcome alone can say verified for
    // a mission that left no runnable artifact, and that is exactly the reading the
    // convergence rule exists to stop.
    const outcome = applyConvergenceRequirement(verifyMissionOutcome(WORKSPACE_ID, missionId), assessConvergence(WORKSPACE_ID, missionId));
    const assessment = assessConvergence(WORKSPACE_ID, missionId);
    const reason = (outcome.reasons[0] ?? assessment.reasons[0] ?? 'no reason recorded').slice(0, 200);
    // A mission whose plan came from the deterministic fallback because the
    // model provider failed says nothing about Wora. It is counted, and named,
    // as degraded rather than left to read as a mission that got stuck.
    const plannerRow = getOsDb()
      .prepare('SELECT planner FROM os_plan_versions WHERE mission_id = ? ORDER BY version DESC LIMIT 1')
      .get(missionId) as { planner?: string } | undefined;
    const plannerFallback = readPlannerFallback(parseJson<Record<string, unknown> | null>(plannerRow?.planner ?? 'null', null));
    const verdict = classifyWindowRow({ status: outcome.status, proof: Boolean(assessment.proof), plannerFallback }, reason);
    // What the plan was, and what each task did, before the block exits. A
    // degraded mission is otherwise a count and nothing else: block 8 of
    // 2026-12-10 recorded 0/2 and no reader could say which task failed.
    for (const line of formatMissionTaskTrace(missionId, readMissionTaskTrace(missionId, WORKSPACE_ID))) console.log(line);
    results.push({ id: missionId, missionId, defect: defect.id, status: outcome.status, outcome: outcome.status, proof: Boolean(assessment.proof), verdict: verdict.verdict, reason: verdict.reason });
  }

  const passed = results.filter((row) => row.verdict === 'passed');
  const stalled = results.filter((row) => row.verdict === 'stalled');
  const degraded = results.filter((row) => row.verdict === 'degraded');
  const summary = {
    tree: headCommit(),
    selfTest,
    missions: results.length,
    passed: passed.length,
    stalled: stalled.length,
    degraded: degraded.length,
    rows: results,
  };
  const text = JSON.stringify(summary, null, 2);
  console.log(text);
  // A CI job needs the summary as a file it can upload, not only on stdout where
  // warnings and progress lines sit next to it.
  if (process.env['WORA_WINDOW_SUMMARY']) {
    writeFileSync(process.env['WORA_WINDOW_SUMMARY'], `${text}\n`);
  }
  if (process.env['WORA_WINDOW_KEEP'] === '1') console.log(`workspace ${WS}`);
}

await main();
