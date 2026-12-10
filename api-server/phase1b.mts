import { createMission, executeMission, getMissionDetail } from './src/os/orchestrator.js';
import { getOsDb } from './src/os/db.js';
import { ensureSeedAgents } from './src/os/registry.js';
import { setExecutionLimits } from './src/os/task-queue.js';
import { invokeProvider, resolvePlannerConfig } from './src/os/planner.js';

const WS = 'wora-phase1';
const TEST = 'api-server/src/os/structured-input.test.ts';
const SOURCE = 'api-server/src/os/structured-input.ts';
const DEFECT = 'extractStructuredJsonBlocks keeps a brace-depth counter and decrements it for every closing brace it meets outside a string, so one unbalanced closing brace in the prose drives the counter below zero and every complete JSON object after it is dropped silently.';

// Step A: the model writes the patch. Same provider and interface the planner uses.
const cfg = resolvePlannerConfig();
if ('error' in cfg) { console.log('NO_PROVIDER', cfg.error); process.exit(1); }
const file = await import('node:fs').then((fs) => fs.readFileSync('/tmp/phase1/workspace/wora-phase1/repair-target/' + SOURCE, 'utf8'));
const system = 'You are a senior engineer repairing a real defect. Reply with one JSON object and nothing else: {"patch": "<unified diff>", "defect": "<one sentence>"}. The patch must be a unified diff with a/ and b/ prefixes relative to the repository root, must edit only ' + SOURCE + ', and must not touch any test file.';
const user = ['Defect: ' + DEFECT, 'Failing test: ' + TEST + ' (a stray closing brace before a complete JSON object must not swallow it; braces inside strings must stay content).', 'Current file:', file].join('\n\n');
const reply = await invokeProvider(cfg, system, user);
const raw = reply.text.trim().replace(/^```(?:json)?/u, '').replace(/```$/u, '').trim();
console.log('MODEL_RAW', raw.slice(0, 2500));
const drawn = JSON.parse(raw) as { patch?: string; defect?: string };
const patch = String(drawn.patch ?? '');
console.log('MODEL_PATCH_BYTES', Buffer.byteLength(patch));
if (!patch.trim()) process.exit(1);

// Step B: the real execution path - a mission whose code.repair task carries the model's patch.
ensureSeedAgents(WS);
setExecutionLimits(WS, { maxAttempts: 2 }, 'phase1');
const missionId = createMission({ workspaceId: WS, objective: 'Repair the structured-input brace-depth defect exposed by ' + TEST + ' in the repository at repair-target, and prove it with the failing test on the same tree.', actor: 'phase1' });
const db = getOsDb();
db.prepare('DELETE FROM os_tasks WHERE mission_id = ?').run(missionId);
const { newId, nowIso } = await import('./src/os/db.js');
const ts = nowIso();
db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, agent_id, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
  VALUES (?, ?, ?, 0, ?, ?, 'software_engineer', 'planned', NULL, '[]', ?, 'code.repair', ?, 'phase1 repair task', ?, ?)`)
  .run(newId('tsk'), missionId, WS, 'Repair the brace-depth defect', 'Repair the brace-depth defect in ' + SOURCE,
    JSON.stringify(['code.repair completes and its tests pass']),
    JSON.stringify({ repoPath: 'repair-target', defect: drawn.defect ?? DEFECT, patch, testPath: TEST }), ts, ts);
console.log('MISSION', missionId);
await executeMission(missionId, 'phase1');
const detail = getMissionDetail(WS, missionId)!;
console.log('TASKS', JSON.stringify(detail.tasks.map((task) => ({ tool: task.tool, status: task.status, detail: String(task.detail ?? '').slice(0, 200) }))));
const runs = db.prepare('SELECT status, issues, substr(summary,1,160) AS summary FROM os_runs WHERE mission_id = ? ORDER BY started_at').all(missionId) as Array<{ status: string; issues: string; summary: string }>;
console.log('RUNS', JSON.stringify(runs));
const ev = db.prepare('SELECT evidence FROM os_runs WHERE mission_id = ? ORDER BY started_at DESC LIMIT 1').get(missionId) as { evidence?: string } | undefined;
console.log('EVIDENCE', (ev?.evidence ?? '[]').slice(0, 2500));
