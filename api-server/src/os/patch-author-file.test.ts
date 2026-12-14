/**
 * The author returns the whole corrected file, and the loop builds the diff from it.
 *
 * The held-out bench measured this: 12 repaired and 0 rejected on patch form with files,
 * against 8 repaired and 4 rejected with diffs, and 11 of 11 against 7 of 11 on the cases
 * whose answer is derivable from the file and the reproduction. These tests hold the three
 * things that make the file path safe: the candidate is used exactly as returned, a reply
 * that ends before the file does is refused, and the diff that comes out actually applies.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-author-file-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { authorPatch, buildUserMessage } = await import('./patch-author.js');
const { resetOsDbForTests } = await import('./db.js');

const WS = 'author-file-workspace';
const ENV = { WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: 'http://127.0.0.1:9/v1', WORA_PLANNER_MODEL: 'test-model' } as NodeJS.ProcessEnv;
const DEFECT = 'parseCount returns NaN for padded integers';

const PREIMAGE = [
  'export function parseCount(text) {',
  '  const value = Number.parseInt(text, 10);',
  '  return value;',
  '}',
  '',
  'export function label(count) {',
  '  return `count: ${count}`;',
  '}',
  '',
].join('\n');

/** The same file with the defect fixed, as a model would return it. */
const CORRECTED = PREIMAGE.replace('Number.parseInt(text, 10)', 'Number.parseInt(text.trim(), 10)');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

/** Apply the patch to the preimage in a scratch repository and return the result. */
function applyPatch(patch: string, base: string = PREIMAGE): string {
  const dir = mkdtempSync(path.join(TMP, 'repo-'));
  mkdirSync(path.join(dir, 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'src', 'parse.mjs'), base);
  const git = (args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git(['init', '-q']);
  git(['add', '.']);
  git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base']);
  writeFileSync(path.join(dir, 'change.patch'), patch);
  git(['apply', 'change.patch']);
  return readFileSync(path.join(dir, 'src', 'parse.mjs'), 'utf8');
}

const source = { path: 'src/parse.mjs', content: PREIMAGE };
const base = { workspaceId: WS, repoPath: 'buggy', defect: DEFECT, sources: [source] };

test('the default is the whole corrected file, and the built diff applies to exactly that file', async () => {
  const result = await authorPatch(base, { env: ENV, invoke: async () => ({ text: CORRECTED, inputTokens: 900, outputTokens: 120 }) });
  assert.equal(result.ok, true, result.validation.issues.join('; '));
  assert.equal(result.candidate, CORRECTED, 'the candidate is kept exactly as returned');
  assert.match(result.patch, /^--- a\/src\/parse\.mjs$/mu);
  assert.equal(applyPatch(result.patch), CORRECTED, 'applying the built diff must reproduce the returned file exactly');
  assert.equal(buildUserMessage(base).includes('return this file corrected in full'), true, 'the prompt asks for the file, not a diff');
});

test('a reply that ends before the file does is refused as truncated, not patched', async () => {
  const truncated = `${PREIMAGE.split('\n').slice(0, 4).join('\n')}\n`;
  const result = await authorPatch(base, { env: ENV, invoke: async () => ({ text: truncated, inputTokens: 900, outputTokens: 40 }) });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'truncated_file');
  assert.match(result.validation.issues[0] ?? '', /strict prefix/u);
  assert.equal(result.patch, '');
});

test('an incidental edit the model made is carried into the patch, not tidied away', async () => {
  // A model that re-indents a line it was not asked to touch has made a change. The diff
  // must say so: a pipeline that quietly repairs it would hide a measurable failure.
  const withIndent = CORRECTED.replace('  return value;', '    return value;');
  const result = await authorPatch(base, { env: ENV, invoke: async () => ({ text: withIndent, inputTokens: 900, outputTokens: 120 }) });
  assert.equal(result.ok, true, result.validation.issues.join('; '));
  assert.match(result.patch, /^-\s{2}return value;$/mu, 'the original line is removed');
  assert.match(result.patch, /^\+\s{4}return value;$/mu, 'the re-indented line is added as it came back');
  assert.equal(applyPatch(result.patch), withIndent);
});

test('a file identical to the preimage is a refusal, not a silent no-op patch', async () => {
  const result = await authorPatch(base, { env: ENV, invoke: async () => ({ text: PREIMAGE, inputTokens: 900, outputTokens: 120 }) });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'no_change');
});

test('a preimage at the source cap still comes back whole and yields an appliable diff', async () => {
  // MAX_SOURCE_CHARS is what keeps a returned file inside the 8000-token reply ceiling,
  // so the largest preimage the pipeline accepts must still round-trip.
  const filler = Array.from({ length: 600 }, (_, i) => `const pad${i} = ${i};`).join('\n');
  const content = `${PREIMAGE}\n${filler}\n`;
  assert.ok(content.length <= 24_000, `fixture is ${content.length} chars`);
  const corrected = content.replace('Number.parseInt(text, 10)', 'Number.parseInt(text.trim(), 10)');
  const result = await authorPatch(
    { workspaceId: WS, repoPath: 'buggy', defect: DEFECT, sources: [{ path: 'src/parse.mjs', content }] },
    { env: ENV, invoke: async () => ({ text: corrected, inputTokens: 7_000, outputTokens: 6_100 }) },
  );
  assert.equal(result.ok, true, result.validation.issues.join('; '));
  assert.equal(applyPatch(result.patch, content), corrected);
});

test('file mode needs exactly one preimage, and says so before spending a call', async () => {
  let called = false;
  const result = await authorPatch(
    { workspaceId: WS, repoPath: 'buggy', defect: DEFECT, sources: [] },
    { env: ENV, invoke: async () => { called = true; return { text: '', inputTokens: 0, outputTokens: 0 }; } },
  );
  assert.equal(result.reason, 'invalid_source');
  assert.match(result.validation.issues[0] ?? '', /exactly one source file/u);
  assert.equal(called, false);
});
