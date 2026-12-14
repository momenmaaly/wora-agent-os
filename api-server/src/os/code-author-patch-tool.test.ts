/**
 * The code.author_patch tool: a named source is what puts the author in file mode.
 *
 * The author's default changed to returning the whole corrected file, which needs a
 * preimage. Without this wiring the tool would have kept asking for a diff, and every
 * mission that called it would have measured the older, weaker path. The other half is
 * the contract with callers that existed before: no sourcePath means a diff, exactly as
 * before, so nothing that worked gets a new refusal.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-author-tool-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getTool } = await import('./tools.js');
const { workspacePath } = await import('./workspace.js');
const { resetOsDbForTests } = await import('./db.js');

const WS = 'author-tool';
const DEFECT = 'parseCount returns NaN for padded integers';
const PREIMAGE = [
  'export function parseCount(text) {',
  '  const value = Number.parseInt(text, 10);',
  '  return value;',
  '}',
  '',
].join('\n');
const CORRECTED = PREIMAGE.replace('Number.parseInt(text, 10)', 'Number.parseInt(text.trim(), 10)');

let server: Server | null = null;
let base = '';
let lastPrompt = '';

test.before(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      lastPrompt = body;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: CORRECTED } }], usage: { prompt_tokens: 900, completion_tokens: 120 } }));
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/v1`;
  process.env['WORA_PLANNER_PROVIDER'] = 'openai-compatible';
  process.env['WORA_PLANNER_BASE_URL'] = base;
  process.env['WORA_PLANNER_MODEL'] = 'test-model';
  process.env['WORA_PLANNER_API_KEY'] = 'test-key';
  const dir = path.join(workspacePath(WS), 'buggy', 'src');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'parse.mjs'), PREIMAGE);
});

after(async () => {
  resetOsDbForTests();
  server?.closeAllConnections();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  rmSync(TMP, { recursive: true, force: true });
});

function tool() {
  const found = getTool('code.author_patch', WS);
  assert.ok(found, 'code.author_patch must be registered');
  return found;
}

function apply(patch: string): string {
  const dir = mkdtempSync(path.join(TMP, 'repo-'));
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

test('a named sourcePath puts the tool in file mode and its patch applies', async () => {
  const result = await tool().execute(
    { repoPath: 'buggy', defect: DEFECT, testPath: 'src/parse.test.mjs', sourcePath: 'src/parse.mjs' },
    { workspaceId: WS, actor: 'test' } as never,
  ) as { ok: boolean; patch: string; candidate?: string; reason?: string };
  assert.equal(result.ok, true, result.reason ?? '');
  assert.equal(result.candidate, CORRECTED, 'the reply is used exactly as returned');
  assert.match(lastPrompt, /return this file corrected in full/u, 'the prompt asked for the file, not a diff');
  assert.equal(apply(result.patch), CORRECTED);
});

test('no sourcePath keeps the diff request every earlier caller got', async () => {
  const diff = ['--- a/src/parse.mjs', '+++ b/src/parse.mjs', '@@ -1,4 +1,4 @@', ' export function parseCount(text) {', '-  const value = Number.parseInt(text, 10);', '+  const value = Number.parseInt(text.trim(), 10);', '   return value;', ' }'].join('\n');
  server!.removeAllListeners('request');
  server!.on('request', (req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      lastPrompt = body;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: diff } }], usage: { prompt_tokens: 900, completion_tokens: 40 } }));
    });
  });
  const result = await tool().execute(
    { repoPath: 'buggy', defect: DEFECT, testPath: 'src/parse.test.mjs' },
    { workspaceId: WS, actor: 'test' } as never,
  ) as { ok: boolean; patch: string; candidate?: string; reason?: string };
  assert.equal(result.ok, true, result.reason ?? '');
  assert.equal(result.candidate, undefined, 'diff mode has no whole-file candidate');
  assert.equal(apply(result.patch), CORRECTED);
});
