/**
 * WORA OS — model-backed patch author.
 *
 * The author only ever produces text, so every test here is about what it
 * accepts and what it refuses. The last one proves the accepted text actually
 * repairs the defect through code.repair, which is the only thing that applies it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-author-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { authorPatch } = await import('./patch-author.js');
const { repairRepository } = await import('./code-repair.js');
const { workspacePath } = await import('./workspace.js');
const { resetOsDbForTests } = await import('./db.js');

const WS = 'author-workspace';
const BUG = `export function add(a, b) { return a - b; }\n`;
const TEST_FILE = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../calc.js';\ntest('adds', () => assert.equal(add(2, 3), 5));\n`;
const PATCH = `--- a/calc.js\n+++ b/calc.js\n@@ -1 +1 @@\n-export function add(a, b) { return a - b; }\n+export function add(a, b) { return a + b; }\n`;

/** A provider configured by env only, so the real resolvePlannerConfig path is exercised. */
const ENV = { WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: 'http://127.0.0.1:9/v1', WORA_PLANNER_MODEL: 'test-model' } as NodeJS.ProcessEnv;
const fake = (text: string) => async () => ({ text, inputTokens: 10, outputTokens: 20 });

function repo(name: string): string {
  const root = path.join(workspacePath(WS), name);
  mkdirSync(path.join(root, 'test'), { recursive: true });
  writeFileSync(path.join(root, 'calc.js'), BUG);
  writeFileSync(path.join(root, 'test', 'calc.test.mjs'), TEST_FILE);
  return root;
}

// These tests exercise the diff path, which stays available behind the flag: the default
// is now to ask for the whole corrected file.
const input = { workspaceId: WS, repoPath: 'buggy', defect: 'add() subtracts instead of adding', testPath: 'test/calc.test.mjs', output: 'diff' as const };

before(() => { mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true }); });
after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

test('a valid diff from the provider is accepted and returned verbatim', async () => {
  const result = await authorPatch(input, { env: ENV, invoke: fake(PATCH) });
  assert.equal(result.ok, true, result.validation.issues.join('; '));
  assert.equal(result.patch, PATCH);
  assert.equal(result.validation.ok, true);
  assert.equal(result.provider, 'openai-compatible');
  assert.equal(result.promptHash.length, 16);
  assert.ok(result.usage.outputTokens > 0);
});

test('a diff touching a protected path is refused with the validator reasons and no patch', async () => {
  const secret = `--- a/.env\n+++ b/.env\n@@ -1 +1 @@\n-KEY=old\n+KEY=new\n`;
  const result = await authorPatch(input, { env: ENV, invoke: fake(secret) });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid_patch');
  assert.equal(result.patch, '');
  assert.ok(result.validation.issues.some((issue) => /protected path/u.test(issue)), result.validation.issues.join('; '));

  const escape = `--- a/../outside.js\n+++ b/../outside.js\n@@ -1 +1 @@\n-a\n+b\n`;
  const escaped = await authorPatch(input, { env: ENV, invoke: fake(escape) });
  assert.equal(escaped.ok, false);
  assert.ok(escaped.validation.issues.some((issue) => /unsafe patch path/u.test(issue)), escaped.validation.issues.join('; '));
});

test('prose instead of a diff is refused as invalid model output', async () => {
  const result = await authorPatch(input, { env: ENV, invoke: fake('I could not find the bug, sorry.') });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid_model_output');
  assert.equal(result.patch, '');
});

test('no provider configured is an error, not a guess', async () => {
  const result = await authorPatch(input, { env: {} as NodeJS.ProcessEnv });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'provider_not_configured');
  assert.equal(result.patch, '');
  assert.match(result.validation.issues[0] ?? '', /WORA_PLANNER_PROVIDER/u);
});

test('the authored diff repairs the defect through code.repair and lands in the repository', async () => {
  const root = repo('buggy');
  const authored = await authorPatch(input, { env: ENV, invoke: fake(PATCH) });
  assert.equal(authored.ok, true, authored.validation.issues.join('; '));
  const repair = await repairRepository({
    workspaceId: WS, repoPath: 'buggy', defect: input.defect, patch: authored.patch,
    testPath: 'test/calc.test.mjs', regressionPath: 'test', actor: 'patch-author-test',
  });
  assert.equal(repair.ok, true, repair.error);
  assert.equal(repair.stage, 'complete');
  assert.equal(repair.sourceUnchanged, false, 'a completed repair lands its diff in the repository');
  assert.notEqual(readFileSync(path.join(root, 'calc.js'), 'utf8'), BUG, 'the fix is in the tree, which is what a verifier can see');
});

test('a reply that is not a diff is captured, not just refused', async () => {
  // A refusal has to be readable: declined, wrong shape and empty all looked the same
  // before this, and they lead to different next steps.
  const prose = 'I am sorry, but I cannot produce a diff for this change without more context.';
  const result = await authorPatch(input, { env: ENV, invoke: async () => ({ text: prose, inputTokens: 1234, outputTokens: 56 }) });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid_model_output');
  assert.equal(result.rawReply?.chars, prose.length);
  assert.equal(result.rawReply?.empty, false);
  assert.match(result.rawReply?.text ?? '', /cannot produce a diff/u);
  assert.deepEqual(result.replyUsage, { inputTokens: 1234, outputTokens: 56 });
  assert.equal(result.usage.inputTokens, 1234, 'the refusal carries the provider counts, not zeros');
});
