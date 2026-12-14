/**
 * A repair candidate is shown the file it repairs.
 *
 * Until this change the production repair was authored from a defect description and a
 * test name: the model never saw the code. It wrote a diff blind. The author bench showed
 * what that costs - 8 of 13 repaired with a diff, 12 of 13 with the file - and this is the
 * same change on the path that actually runs.
 *
 * Three properties, and each has a test: the candidate is shown the preimage and returns
 * the file, the diff is built from exactly those bytes, and a candidate with no file in
 * front of it is refused rather than quietly authored blind.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-repair-file-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });
// The drawer resolves the planner config before it draws; the model itself is the stub
// passed to createModelDrawer, so the endpoint is never reached.
process.env['WORA_PLANNER_PROVIDER'] = 'openai-compatible';
process.env['WORA_PLANNER_BASE_URL'] = 'http://127.0.0.1:9/v1';
process.env['WORA_PLANNER_MODEL'] = 'test-model';
process.env['WORA_PLANNER_API_KEY'] = 'test-key';

const { createModelDrawer, repairAuthorMode, runMissionCandidates } = await import('./repair-candidates.js');
const { resetOsDbForTests } = await import('./db.js');
const { workspacePath } = await import('./workspace.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

const SOURCE_PATH = 'src/parse.mjs';
const DEFECT = 'parseCount returns NaN for padded integers';
const PREIMAGE = [
  'export function parseCount(text) {',
  '  const value = Number.parseInt(text, 10);',
  '  return value;',
  '}',
  '',
].join('\n');
const CORRECTED = PREIMAGE.replace('Number.parseInt(text, 10)', 'Number.parseInt(text.trim(), 10)');

const ROOT = path.join(TMP, 'repo');
mkdirSync(path.join(ROOT, 'src'), { recursive: true });
writeFileSync(path.join(ROOT, SOURCE_PATH), PREIMAGE);

const baseInput = { repoPath: 'repo', defect: DEFECT, testPath: 'src/parse.test.mjs', patch: '--- a/old\n+++ b/old\n', sourcePath: SOURCE_PATH };

/** A drawer call with a stub model that records the prompt it was given. */
function drawerWith(reply: string, options: { mode?: 'file' | 'diff'; base?: Record<string, unknown> } = {}) {
  const seen: { system: string; user: string; options?: unknown }[] = [];
  const draw = createModelDrawer({
    root: ROOT,
    ...(options.mode ? { mode: options.mode } : {}),
    invoke: async (_cfg, system, user, invokeOptions) => {
      seen.push({ system, user, options: invokeOptions });
      return { text: reply };
    },
  });
  return { seen, draw };
}

function applyPatch(patch: string): string {
  const dir = mkdtempSync(path.join(TMP, 'apply-'));
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'src', 'parse.mjs'), PREIMAGE);
  const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git(['init', '-q']);
  git(['add', '.']);
  git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base']);
  writeFileSync(path.join(dir, 'change.patch'), patch);
  git(['apply', 'change.patch']);
  return readFileSync(path.join(dir, 'src', 'parse.mjs'), 'utf8');
}

test('the candidate is shown the file, returns it, and the built diff applies to exactly that file', async () => {
  const { seen, draw } = drawerWith(CORRECTED);
  const drawn = await draw({ objective: DEFECT, tool: 'code.repair', baseInput, index: 0, count: 3 });
  assert.equal(drawn.error, undefined, drawn.error);
  assert.equal(seen.length, 1);
  assert.match(seen[0]!.user, /The file as it is now/u, 'the preimage is in the prompt');
  assert.ok(seen[0]!.user.includes(PREIMAGE), 'the whole file is sent, not a summary');
  assert.match(seen[0]!.user, /Return src\/parse\.mjs corrected in full\./u);
  assert.doesNotMatch(seen[0]!.system, /unified diff/u, 'the model is not asked for a diff');
  assert.equal(seen[0]!.options && (seen[0]!.options as { responseMode?: string }).responseMode, 'text');
  const patch = String(drawn.input?.['patch'] ?? '');
  assert.equal(applyPatch(patch), CORRECTED);
  assert.equal(drawn.input?.['sourcePath'], SOURCE_PATH, 'the record can tell which file the candidate had');
});

test('a reply that ends before the file does is refused, with both line counts', async () => {
  const truncated = `${PREIMAGE.split('\n').slice(0, 3).join('\n')}\n`;
  const { draw } = drawerWith(truncated);
  const drawn = await draw({ objective: DEFECT, tool: 'code.repair', baseInput, index: 0, count: 3 });
  assert.equal(drawn.input, undefined);
  assert.match(String(drawn.error), /^truncated_file:src\/parse\.mjs:/u);
  assert.match(String(drawn.error), /4 of 5 lines/u);
  assert.match(String(drawn.error), /strict prefix/u);
});

test('a returned file identical to the preimage is a refusal, not an empty patch', async () => {
  const { draw } = drawerWith(PREIMAGE);
  const drawn = await draw({ objective: DEFECT, tool: 'code.repair', baseInput, index: 0, count: 3 });
  assert.equal(drawn.input, undefined);
  assert.match(String(drawn.error), /^no_change:/u);
});

test('no sourcePath is a refusal before a call is spent, never a blind fallback', async () => {
  const { seen, draw } = drawerWith(CORRECTED);
  const { sourcePath: _drop, ...withoutSource } = baseInput;
  const drawn = await draw({ objective: DEFECT, tool: 'code.repair', baseInput: withoutSource, index: 0, count: 3 });
  assert.equal(seen.length, 0, 'no provider call is made');
  assert.match(String(drawn.error), /^no_source_path:/u);
});

test('a sourcePath the repository does not have is refused by name', async () => {
  const { seen, draw } = drawerWith(CORRECTED);
  const drawn = await draw({ objective: DEFECT, tool: 'code.repair', baseInput: { ...baseInput, sourcePath: 'src/missing.mjs' }, index: 0, count: 3 });
  assert.equal(seen.length, 0);
  assert.match(String(drawn.error), /^source_path_missing:src\/missing\.mjs$/u);
});

test('a sourcePath that escapes the repository is refused', async () => {
  const { draw } = drawerWith(CORRECTED);
  const drawn = await draw({ objective: DEFECT, tool: 'code.repair', baseInput: { ...baseInput, sourcePath: '../outside.mjs' }, index: 0, count: 3 });
  assert.match(String(drawn.error), /^source_path_escapes_repository:/u);
});

test('the blind diff request stays available as the control, behind the mode', async () => {
  const diff = ['--- a/src/parse.mjs', '+++ b/src/parse.mjs', '@@ -1,4 +1,4 @@', ' export function parseCount(text) {', '-  const value = Number.parseInt(text, 10);', '+  const value = Number.parseInt(text.trim(), 10);', '   return value;', ' }'].join('\n');
  const { seen, draw } = drawerWith(JSON.stringify({ input: { patch: diff }, rationale: 'control' }), { mode: 'diff' });
  const drawn = await draw({ objective: DEFECT, tool: 'code.repair', baseInput, index: 0, count: 3 });
  assert.equal(drawn.error, undefined, drawn.error);
  assert.match(seen[0]!.system, /The patch is a unified diff/u, 'the control asks for a diff, as production did');
  assert.ok(!seen[0]!.user.includes(PREIMAGE), 'the control is not shown the code - that is the defect being measured');
  assert.equal(drawn.input?.['patch'], diff);
});

test('the mode is file unless the control is asked for', () => {
  assert.equal(repairAuthorMode({}), 'file');
  assert.equal(repairAuthorMode({ WORA_REPAIR_AUTHOR_MODE: 'diff' }), 'diff');
  assert.equal(repairAuthorMode({ WORA_REPAIR_AUTHOR_MODE: 'FILE' }), 'file');
});

test('a fan-out with no sourcePath is skipped by name and draws nothing', async () => {
  const { sourcePath: _drop, ...withoutSource } = baseInput;
  let ran = false;
  const outcome = await runMissionCandidates({
    workspaceId: 'repair-file', objective: DEFECT, tool: 'code.repair',
    baseInput: withoutSource, approvalRequired: false, count: 3,
    runTool: async () => { ran = true; return { ok: true, tool: 'code.repair', durationMs: 0 }; },
  });
  assert.equal(outcome.used, false);
  assert.equal(ran, false);
  assert.match(String((outcome.record as { skipped?: string } | null)?.skipped), /no sourcePath/u);
});

/* ─── the same path with the real repair engine ────────────────────────────── */

const REPAIR_WS = 'repair-file-real';
const REPAIR_REPO = 'add-repo';
const BUGGY = 'export function add(a, b) {\n  return a - b;\n}\n';
const FIXED = 'export function add(a, b) {\n  return a + b;\n}\n';

/** A repository with one failing test, on a branch code.repair will repair. */
function makeRepairRepo(): string {
  const dir = path.join(workspacePath(REPAIR_WS), REPAIR_REPO);
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  mkdirSync(path.join(dir, 'test'), { recursive: true });
  writeFileSync(path.join(dir, 'src', 'add.js'), BUGGY);
  writeFileSync(path.join(dir, 'test', 'add.test.js'), [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { add } from '../src/add.js';",
    '',
    "test('add returns the sum', () => {",
    '  assert.equal(add(2, 3), 5);',
    '});',
    '',
  ].join('\n'));
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'add-repo', type: 'module' }, null, 2));
  const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git(['init', '-q', '-b', 'main']);
  git(['add', '.']);
  git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base']);
  git(['checkout', '-q', '-b', 'fix/add']);
  return dir;
}

test('a mission fan-out repairs from a returned file, through the real code.repair', { timeout: 120_000 }, async () => {
  const { getTool } = await import('./tools.js');
  const repo = makeRepairRepo();
  const repair = getTool('code.repair', REPAIR_WS);
  assert.ok(repair, 'code.repair must be registered');
  let prompts = 0;
  const draw = createModelDrawer({
    root: repo,
    mode: 'file',
    invoke: async (_cfg, system, user) => {
      prompts += 1;
      assert.ok(user.includes(BUGGY), 'the candidate is shown the file it repairs');
      assert.match(system, /returning the corrected file/u);
      return { text: FIXED };
    },
  });
  const outcome = await runMissionCandidates({
    workspaceId: REPAIR_WS, objective: 'add returns the difference, not the sum', tool: 'code.repair',
    baseInput: {
      repoPath: REPAIR_REPO, defect: 'add returns the difference, not the sum',
      testPath: 'test/add.test.js', sourcePath: 'src/add.js',
      // The plan's own repair is still a blind diff; the candidates are not.
      patch: '--- a/src/add.js\n+++ b/src/add.js\n@@ -1,3 +1,3 @@\n export function add(a, b) {\n-  return a - b;\n+  return b - a;\n }\n',
    },
    approvalRequired: false, count: 2, draw,
    runTool: async (input) => {
      const started = Date.now();
      try {
        const output = await repair!.execute(input as never, { workspaceId: REPAIR_WS, actor: 'test' } as never);
        return { ok: true, tool: 'code.repair', output, durationMs: Date.now() - started };
      } catch (error) {
        return { ok: false, tool: 'code.repair', error: error instanceof Error ? error.message : String(error), durationMs: Date.now() - started };
      }
    },
  });
  assert.ok(prompts > 0, 'the model was asked for a candidate');
  assert.equal(outcome.used, true, JSON.stringify(outcome.record).slice(0, 600));
  assert.equal(outcome.verified, true, `no candidate verified: ${JSON.stringify(outcome.record).slice(0, 800)}`);
  const record = outcome.record as { author?: { mode?: string; sourcePath?: string }; candidates?: Array<{ id: string; sourcePath?: string | null; ok?: boolean }> };
  assert.equal(record.author?.mode, 'file');
  assert.equal(record.author?.sourcePath, 'src/add.js');
  const drawn = (record.candidates ?? []).filter((candidate) => candidate.id !== 'planned');
  assert.ok(drawn.length > 0, 'the fan-out ran drawn candidates');
  for (const candidate of drawn) assert.equal(candidate.sourcePath, 'src/add.js', 'every repair candidate records the file it was shown');
  assert.equal(readFileSync(path.join(repo, 'src', 'add.js'), 'utf8'), FIXED, 'the winning repair landed in the mission repository');
});
