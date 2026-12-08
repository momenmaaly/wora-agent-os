import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-window-stub-'));
const WS = path.join(TMP, 'ws');
const REPO = path.join(WS, 'window', 'fixture');
mkdirSync(REPO, { recursive: true });
writeFileSync(path.join(REPO, 'package.json'), JSON.stringify({ name: 'fixture', type: 'module', private: true }, null, 2));
mkdirSync(path.join(REPO, 'src'), { recursive: true });
mkdirSync(path.join(REPO, 'test'), { recursive: true });
writeFileSync(path.join(REPO, 'src', 'math.mjs'), 'export function add(a, b) {\n  return a - b;\n}\n');
writeFileSync(path.join(REPO, 'test', 'math.test.mjs'),
  "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/math.mjs';\ntest('add', () => { assert.equal(add(2, 3), 5); });\n");
execFileSync('git', ['init', '-q', '-b', 'fix/math-add'], { cwd: REPO });
execFileSync('git', ['add', '-A'], { cwd: REPO });
execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'fixture'], { cwd: REPO });

const patch = ['--- a/src/math.mjs', '+++ b/src/math.mjs', '@@ -1,3 +1,3 @@', ' export function add(a, b) {', '-  return a - b;', '+  return a + b;', ' }', ''].join('\n');
const plan = {
  tasks: [{
    title: 'Repair add()', objective: 'Make add(2,3) return 5 by fixing the subtraction.', specialization: 'software_engineer',
    tool: 'code.repair',
    toolInput: { repoPath: 'fixture', defect: 'add() subtracts instead of adding', patch, testPath: 'test/math.test.mjs' },
    dependsOn: [], acceptance: ['test/math.test.mjs passes after the patch'], detail: 'Bounded one-line diff.',
  }],
  assumptions: [], risks: [],
};
Object.assign(process.env, {
  NODE_ENV: 'test', WORA_OS_DB: path.join(TMP, 'wora-os.db'), WORA_OS_ROLE: 'worker',
  WORA_OS_WORKSPACE_ID: 'window', WORA_WORKSPACE: WS, WORA_RESOURCE_MIN_FREE_DISK_MB: '0',
  WORA_CLOUD_PROVIDER: 'process', WORA_CLOUD_ALLOW_PROCESS_PROVIDER: '1',
});
const { createMission, executeMission } = await import('./src/os/orchestrator.js');
const { assessConvergence } = await import('./src/os/convergence.js');
const { getOsDb } = await import('./src/os/db.js');

const missionId = createMission({
  workspaceId: 'window',
  objective: 'Repair the defect in fixture/src/math.mjs: add(2,3) returns -1. The failing test is test/math.test.mjs.',
  actor: 'window',
  plan: plan.tasks as any,
  planProvenance: { source: 'model', provider: 'stub', model: 'stub' } as any,
});
await executeMission(missionId, 'window');
const row = getOsDb().prepare('SELECT status, outcome_status, convergence_components_missing FROM os_missions WHERE id = ?').get(missionId) as any;
const tools = getOsDb().prepare('SELECT tool, status FROM os_tasks WHERE mission_id = ?').all(missionId) as any[];
const a = assessConvergence('window', missionId);
console.log(JSON.stringify({ row, tools: tools.map((t) => `${t.tool}:${t.status}`), proof: a.proof ?? null, reasons: a.reasons }, null, 1));
console.log('TMP ' + TMP);
