import { mkdirSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-conv-'));
Object.assign(process.env, {
  NODE_ENV: 'test', WORA_OS_DB: path.join(TMP, 'wora-os.db'), WORA_OS_ROLE: 'worker',
  WORA_OS_WORKSPACE_ID: 'conv-check', WORA_WORKSPACE: path.join(TMP, 'ws'),
  WORA_RESOURCE_MIN_FREE_DISK_MB: '0', WORA_CLOUD_PROVIDER: 'process', WORA_CLOUD_ALLOW_PROCESS_PROVIDER: '1',
});
delete process.env['WORA_PLANNER_PROVIDER'];
mkdirSync(path.join(TMP, 'ws'), { recursive: true });
const { createPlannedMission, executeMission } = await import('./src/os/orchestrator.js');
const { getOsDb } = await import('./src/os/db.js');
const objectives = [
  'Create a file named artifact-one.txt containing the exact text artifact-one-ok, then prove it exists by listing it.',
  'Summarize this operational note: the queue drained overnight.',
];
for (const objective of objectives) {
  const { missionId, planner } = await createPlannedMission({ workspaceId: 'conv-check', objective, actor: 'conv-check' });
  await executeMission(missionId, 'conv-check');
  const row = getOsDb().prepare('SELECT id, objective, status, outcome_status, convergence_components_missing FROM os_missions WHERE id = ?').get(missionId) as any;
  console.log(JSON.stringify({ plannerSource: planner.source, fallback: planner.fallbackReason ?? null, ...row }));
}
// One mission whose provider fails, to show a degraded row under the new column rules.
Object.assign(process.env, { WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: 'http://127.0.0.1:9/v1', WORA_PLANNER_API_KEY: 'x', WORA_PLANNER_TIMEOUT_MS: '2000' });
{
  const { missionId, planner } = await createPlannedMission({ workspaceId: 'conv-check', objective: 'Create a file named artifact-three.txt containing the exact text artifact-three-ok, then prove it exists.', actor: 'conv-check' });
  await executeMission(missionId, 'conv-check');
  const row = getOsDb().prepare('SELECT id, objective, status, outcome_status, convergence_components_missing FROM os_missions WHERE id = ?').get(missionId) as any;
  console.log(JSON.stringify({ plannerSource: planner.source, fallback: planner.fallbackReason ?? null, ...row }));
}
console.log('DBPATH ' + path.join(TMP, 'wora-os.db'));
