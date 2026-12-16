/**
 * A repair uses the tree the block already prepared, not a fetch it cannot make.
 *
 * Both repairs of 16 December reached code.repair and died there with "Host mirror sync
 * needs WORA_GIT_TOKEN; the sandbox must never fetch for itself": the plan named an
 * owner/repo, so the tool went to the mirror, and the mirror refuses without a token. The
 * block copies the committed tree into its workspace before anything is planned, so the
 * repair is given that copy instead. No credential is created and none is needed.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-prepared-tree-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
delete process.env['WORA_GIT_TOKEN'];
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getTool } = await import('./tools.js');
const { workspacePath } = await import('./workspace.js');
const { resetOsDbForTests } = await import('./db.js');

const WS = 'prepared-tree';
const REPO = 'momenmaaly/wora-agent-os';
const BUG = 'export function add(a, b) { return a - b; }\n';
const TEST = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../calc.js';\ntest('adds', () => assert.equal(add(2, 3), 5));\n";
const PATCH = '--- a/calc.js\n+++ b/calc.js\n@@ -1 +1 @@\n-export function add(a, b) { return a - b; }\n+export function add(a, b) { return a + b; }\n';

function preparedCopy(): string {
  // The layout missionWorkspaceRepository makes: <workspace>/repo/<repo name>.
  const dir = path.join(workspacePath(WS), 'repo', 'wora-agent-os');
  mkdirSync(path.join(dir, 'test'), { recursive: true });
  writeFileSync(path.join(dir, 'calc.js'), BUG);
  writeFileSync(path.join(dir, 'test', 'calc.test.mjs'), TEST);
  const git = (...args: string[]): void => { execFileSync('git', args, { cwd: dir, timeout: 60_000 }); };
  git('init', '-q', '-b', 'fix/health');
  git('add', '-A');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
  return dir;
}

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

test('an owner/repo repair with no token runs against the prepared copy', async () => {
  preparedCopy();
  const tool = getTool('code.repair');
  assert.ok(tool, 'code.repair is not registered');
  let outcome: { ok?: boolean; reason?: string } = {};
  try {
    outcome = await tool!.execute(
      { repo: REPO, defect: 'add subtracts instead of adding', patch: PATCH, testPath: 'test/calc.test.mjs' },
      { workspaceId: WS, actor: 'test' } as never,
    ) as { ok?: boolean; reason?: string };
  } catch (error) {
    // A refusal that names the token would mean the tree was never used.
    assert.doesNotMatch(String((error as Error).message), /WORA_GIT_TOKEN/u);
    throw error;
  }
  assert.doesNotMatch(String(outcome.reason ?? ''), /WORA_GIT_TOKEN/u);
  assert.equal(outcome.ok, true, outcome.reason ?? 'the repair did not run against the prepared copy');
});
