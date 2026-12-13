/**
 * WORA OS — the faulty source goes into the author's prompt.
 *
 * A path alone is not enough: the branch the author is pointed at may already carry the
 * fixed file, and an author that has to guess the preimage writes a diff against code
 * that is not there. These tests read what is actually sent, and prove an unusable
 * source is refused before a provider call is spent.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-author-source-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { authorPatch, buildUserMessage, checkSources, MAX_SOURCE_CHARS } = await import('./patch-author.js');
const { resetOsDbForTests } = await import('./db.js');

const WS = 'author-source-workspace';
const ENV = { WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: 'http://127.0.0.1:9/v1', WORA_PLANNER_MODEL: 'test-model' } as NodeJS.ProcessEnv;

/** The line that is wrong in the calibration case, and that the prompt must carry. */
const FAULTY = `    if (char !== '"') { inString = true; continue; }`;
const SOURCE = { path: 'api-server/src/os/structured-input.ts', content: `export function extract(text: string) {\n${FAULTY}\n}\n` };
const DEFECT = 'extractStructuredJsonBlocks drops a plain JSON object embedded in prose';

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

test('the prompt carries the source by value, under its repository path, and no failing-test line when none was given', () => {
  const user = buildUserMessage({ workspaceId: WS, repoPath: 'wora-agent-os', defect: DEFECT, sources: [SOURCE] });
  assert.ok(user.includes(SOURCE.path), 'the prompt must name the file the diff has to apply to');
  assert.ok(user.includes(FAULTY), 'the prompt must carry the faulty line itself');
  assert.ok(user.includes(DEFECT), 'the prompt must carry the defect');
  assert.ok(!user.includes('Failing test:'), 'no failing test was given, so none may be claimed');
});

test('an oversized source is refused as invalid_source, and no provider call is made', async () => {
  let called = false;
  const result = await authorPatch(
    { workspaceId: WS, repoPath: 'wora-agent-os', defect: DEFECT, sources: [{ path: SOURCE.path, content: 'x'.repeat(MAX_SOURCE_CHARS + 1) }] },
    { env: ENV, invoke: async () => { called = true; return { text: '', inputTokens: 0, outputTokens: 0 }; } },
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid_source');
  assert.ok(result.validation.issues.join(' ').includes('at most'), result.validation.issues.join('; '));
  assert.equal(called, false, 'a source that cannot be sent must not cost a call');
});

test('what the provider receives is the source verbatim, not a summary of it', async () => {
  let sent = '';
  await authorPatch(
    { workspaceId: WS, repoPath: 'wora-agent-os', defect: DEFECT, sources: [SOURCE] },
    { env: ENV, invoke: async (_cfg, _system, user) => { sent = user; return { text: 'not a diff', inputTokens: 1, outputTokens: 1 }; } },
  );
  assert.ok(sent.includes(FAULTY), 'the faulty line must reach the provider as it is on disk');
});

test('checkSources names the empty source it refused', () => {
  const issues = checkSources([{ path: 'a.ts', content: '   ' }]);
  assert.equal(issues.length, 1);
  assert.ok(issues[0]!.includes('a.ts'), issues[0]);
});
