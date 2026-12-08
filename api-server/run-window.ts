import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-window-'));
const WS = path.join(TMP, 'ws');
const REPO = path.join(WS, 'fixture');
mkdirSync(REPO, { recursive: true });
Object.assign(process.env, {
  NODE_ENV: 'test', WORA_OS_DB: path.join(TMP, 'wora-os.db'), WORA_OS_ROLE: 'worker',
  WORA_OS_WORKSPACE_ID: 'window', WORA_WORKSPACE: WS, WORA_RESOURCE_MIN_FREE_DISK_MB: '0',
  WORA_CLOUD_PROVIDER: 'process', WORA_CLOUD_ALLOW_PROCESS_PROVIDER: '1',
});
writeFileSync(path.join(REPO, 'package.json'), JSON.stringify({ name: 'fixture', type: 'module', private: true }, null, 2));
mkdirSync(path.join(REPO, 'src'), { recursive: true });
mkdirSync(path.join(REPO, 'test'), { recursive: true });
writeFileSync(path.join(REPO, 'src', 'math.mjs'), 'export function add(a, b) {\n  return a - b;\n}\n');
writeFileSync(path.join(REPO, 'test', 'math.test.mjs'),
  "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/math.mjs';\ntest('add', () => { assert.equal(add(2, 3), 5); });\n");
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: REPO });
execFileSync('git', ['add', '-A'], { cwd: REPO });
execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'fixture'], { cwd: REPO });

const { createPlannedMission, executeMission } = await import('./src/os/orchestrator.js');
const { assessConvergence } = await import('./src/os/convergence.js');
const { getOsDb } = await import('./src/os/db.js');

const objective = 'Repair the defect in fixture/src/math.mjs: add(2, 3) returns -1 because the function subtracts instead of adding. The failing test is test/math.test.mjs. Use code.repair with repoPath "fixture", testPath "test/math.test.mjs", a defect description, and a unified diff patch that makes the body return a + b.';
const { missionId, planner } = await createPlannedMission({ workspaceId: 'window', objective, actor: 'window' });
await executeMission(missionId, 'window');
const row = getOsDb().prepare('SELECT status, outcome_status FROM os_missions WHERE id = ?').get(missionId) as any;
const tools = getOsDb().prepare('SELECT tool, status FROM os_tasks WHERE mission_id = ?').all(missionId) as any[];
const a = assessConvergence('window', missionId);
console.log(JSON.stringify({ plannerSource: planner.source, fallback: (planner as any).fallbackReason ?? null, row, tools: tools.map((t) => `${t.tool}:${t.status}`), proof: a.proof ?? null, reasons: a.reasons }, null, 1));
console.log('TMP ' + TMP);
