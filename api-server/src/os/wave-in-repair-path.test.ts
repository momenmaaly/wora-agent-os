/**
 * A repair runs the candidates a wave proved, and falls back when the wave cannot help.
 *
 * The wave is only worth a dispatch if the mission then runs the candidate that proved
 * itself in a lane rather than all of them again in-process. And the wave must never be the
 * reason a repair does not happen: any refusal, failure or empty choice falls through to the
 * fan-out every mission used before it existed.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-wave-path-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_WAVE'] = '1';
process.env['GITHUB_TOKEN'] = 'test-token';
process.env['GITHUB_REPOSITORY'] = 'owner/repo';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { runMissionCandidates } = await import('./repair-candidates.js');
const { workspacePath } = await import('./workspace.js');
const { resetOsDbForTests } = await import('./db.js');

const WS = 'wave-path';
const TEST_PATH = 'test/calc.test.mjs';

function repoCopy(): string {
  const dir = path.join(workspacePath(WS), 'repo');
  mkdirSync(path.join(dir, 'test'), { recursive: true });
  writeFileSync(path.join(dir, 'calc.js'), 'export function add(a, b) { return a - b; }\n');
  writeFileSync(path.join(dir, TEST_PATH), "import test from 'node:test';\ntest('adds', () => {});\n");
  return 'repo';
}

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

/* A candidate must carry every field the plan's own input carried - the gate refuses an
   input that silently drops one - so the stub starts from the same shape. */
const baseInput = (repoPath: string) => ({ repoPath, testPath: TEST_PATH, defect: 'add subtracts', patch: 'x' });
const draw = (repoPath: string) => async ({ index }: { index: number }) => ({
  input: {
    ...baseInput(repoPath),
    patch: `--- a/calc.js\n+++ b/calc.js\n@@ -1 +1 @@\n-export function add(a, b) { return a - b; }\n+export function add(a, b) { return a + b; } /* ${index} */\n`,
  },
  rationale: `candidate ${index}`,
});

test('the mission runs the candidate the wave chose, once', async () => {
  const repoPath = repoCopy();
  const ran: string[] = [];
  const outcome = await runMissionCandidates({
    workspaceId: WS,
    objective: 'repair the add function',
    tool: 'code.repair',
    baseInput: baseInput(repoPath),
    approvalRequired: false,
    count: 3,
    draw: draw(repoPath) as never,
    targetTest: 'adds',
    wave: async () => ({
      branch: 'wave/bundle-1', runId: 7,
      verdicts: [
        { id: 'planned', ok: false, regressions: [], diffLines: 1, reason: 'the target did not pass' },
        { id: 'cand1', ok: true, regressions: [], diffLines: 1 },
      ],
      choice: { winnerId: 'cand1', reason: 'smallest diff', eligible: ['cand1'] },
    }),
    runTool: async (input) => { ran.push(String(input['patch']).slice(0, 20)); return { ok: true, tool: 'code.repair', durationMs: 1, output: {}, error: null } as never; },
  });
  assert.equal(outcome.used, true);
  assert.equal(ran.length, 1, 'the winner is run once, not the whole field again');
  assert.equal(outcome.record?.['wave'], true);
  assert.equal((outcome.record?.['choice'] as { winnerId?: string }).winnerId, 'cand1');
});

test('a wave that chooses nobody falls back to the in-process fan-out', async () => {
  const repoPath = repoCopy();
  let calls = 0;
  const outcome = await runMissionCandidates({
    workspaceId: WS,
    objective: 'repair the add function',
    tool: 'code.repair',
    baseInput: baseInput(repoPath),
    approvalRequired: false,
    count: 2,
    draw: draw(repoPath) as never,
    targetTest: 'adds',
    wave: async () => ({ branch: 'wave/bundle-2', runId: 8, verdicts: [], choice: { winnerId: null, reason: 'no candidate passed its own verification', eligible: [] } }),
    runTool: async () => { calls += 1; return { ok: false, tool: 'code.repair', durationMs: 1, output: {}, error: 'nope' } as never; },
  });
  assert.ok(calls >= 2, `the fallback must still run the field, ran ${calls}`);
  assert.notEqual(outcome.record?.['wave'], true);
});

test('a wave that fails outright never stops the repair', async () => {
  const repoPath = repoCopy();
  let calls = 0;
  const outcome = await runMissionCandidates({
    workspaceId: WS,
    objective: 'repair the add function',
    tool: 'code.repair',
    baseInput: baseInput(repoPath),
    approvalRequired: false,
    count: 2,
    draw: draw(repoPath) as never,
    targetTest: 'adds',
    wave: async () => ({ branch: '', runId: null, verdicts: [], choice: { winnerId: null, reason: 'the dispatch was refused (403)', eligible: [] }, failure: 'the dispatch was refused (403)' }),
    runTool: async () => { calls += 1; return { ok: false, tool: 'code.repair', durationMs: 1, output: {}, error: 'nope' } as never; },
  });
  assert.ok(calls >= 2, 'the fallback still ran');
  assert.equal(outcome.used, true);
});
