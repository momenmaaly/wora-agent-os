import { createMission, executeMission, getMissionDetail } from './src/os/orchestrator.js';
import { getOsDb } from './src/os/db.js';
import { ensureSeedAgents } from './src/os/registry.js';
import { setExecutionLimits } from './src/os/task-queue.js';

const WS = 'wora-phase1';
const OBJECTIVE = [
  'Repair the defect exposed by api-server/src/os/structured-input.test.ts in the repository at repair-target.',
  'extractStructuredJsonBlocks in api-server/src/os/structured-input.ts keeps a brace-depth counter. It decrements that counter for every closing brace it meets outside a string, so one unbalanced closing brace in the prose drives the counter below zero and every complete JSON object after it is dropped, silently.',
  'Expected behaviour: a stray closing brace is ignored, and the complete objects after it are still returned. Braces inside strings stay content. The existing controls in the test file must keep passing.',
  'Plan this as a repair of existing source with code.repair: repoPath "repair-target", testPath "api-server/src/os/structured-input.test.ts", a defect that states the above, and patch as a unified diff with a/ and b/ prefixes relative to the repository root that edits only api-server/src/os/structured-input.ts. Do not edit the test.',
].join(' ');

ensureSeedAgents(WS);
setExecutionLimits(WS, { maxAttempts: 2 }, 'phase1');
const missionId = createMission({ workspaceId: WS, objective: OBJECTIVE, actor: 'phase1' });
console.log('MISSION', missionId);
await executeMission(missionId, 'phase1');
const detail = getMissionDetail(WS, missionId)!;
const db = getOsDb();
console.log('MISSION_STATUS', JSON.stringify({ status: detail.mission?.status, outcome: (detail as unknown as { outcome?: { status?: string } }).outcome?.status ?? null }));
console.log('TASKS', JSON.stringify(detail.tasks.map((task) => ({ tool: task.tool, status: task.status, detail: String(task.detail ?? '').slice(0, 300) }))));
const runs = db.prepare('SELECT status, issues, substr(summary,1,200) AS summary FROM os_runs WHERE mission_id = ? ORDER BY started_at').all(missionId) as Array<{ status: string; issues: string; summary: string }>;
console.log('RUNS', JSON.stringify(runs.map((run) => ({ status: run.status, summary: run.summary, issues: String(run.issues).slice(0, 300) }))));
const evidence = db.prepare('SELECT evidence FROM os_runs WHERE mission_id = ? ORDER BY started_at DESC LIMIT 1').get(missionId) as { evidence?: string } | undefined;
console.log('EVIDENCE', (evidence?.evidence ?? '[]').slice(0, 3000));
