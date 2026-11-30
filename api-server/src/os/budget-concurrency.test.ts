import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-budget-concurrency-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'os.db');
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const tsx = path.resolve(repo, 'node_modules/.bin/tsx');
const WS = 'budget-concurrency';

after(async () => {
  const { resetOsDbForTests } = await import('./db.js');
  resetOsDbForTests();
  rmSync(TMP, { recursive: true, force: true });
});

function runChild(code: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(tsx, ['-'], { cwd: repo, env: { ...process.env, WORA_OS_ROLE: 'worker' } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    child.stdin.end(code);
  });
}

test('concurrent autonomous mission creation cannot exceed the owner budget', { timeout: 60_000 }, async () => {
  const { setExecutionBudget, executionBudgetSnapshot } = await import('./execution-budget.js');
  const { getOsDb } = await import('./db.js');
  setExecutionBudget(WS, { maxMissionsPerDay: 1 }, 'owner');
  assert.equal(executionBudgetSnapshot(WS).usage.missionsToday, 0);

  const orchestrator = pathToFileURL(path.join(here, 'orchestrator.ts')).href;
  const budget = pathToFileURL(path.join(here, 'execution-budget.ts')).href;
  const code = `
    import { createMission } from '${orchestrator}';
    import { executionBudgetSnapshot } from '${budget}';
    try {
      const id = createMission({ workspaceId: '${WS}', objective: 'Concurrent autonomous probe', actor: 'autonomy', requestedBy: 'autonomy' });
      console.log(JSON.stringify({ ok: true, id, missions: executionBudgetSnapshot('${WS}').usage.missionsToday }));
    } catch (error) {
      console.log(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error), missions: executionBudgetSnapshot('${WS}').usage.missionsToday }));
    }
  `;
  const [left, right] = await Promise.all([runChild(code), runChild(code)]);
  const results = [left, right].map((result) => {
    const line = result.stdout.trim().split(/\r?\n/u).reverse().find((entry) => entry.startsWith('{'));
    assert.ok(line, `child produced no result: ${result.stderr.slice(0, 500)}`);
    return JSON.parse(line) as { ok: boolean; error?: string; missions: number };
  });
  assert.equal(results.filter((result) => result.ok).length, 1, JSON.stringify(results));
  assert.equal(results.filter((result) => !result.ok && /execution budget stop/u.test(String(result.error))).length, 1, JSON.stringify(results));
  const count = Number((getOsDb().prepare("SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND requested_by = 'autonomy'").get(WS) as { n: number }).n);
  assert.equal(count, 1);
});
