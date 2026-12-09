#!/usr/bin/env node
/**
 * Queue the two proof missions for the failure path, as ordinary queue items.
 *
 * Stage 5 needs two runs a stranger can open: one mission that fails after its
 * retries and ends failed with the reason recorded, and one risky action that
 * stops at the approval gate with a pending approval recorded instead of
 * executing. Both are real: a real shipped tool, a real payload, and for the
 * gate a real checkout whose patch fingerprint is what the approval binds to.
 *
 * Usage: proof-seed.mjs <gate|fail>
 * Env:   WORA_OS_WORKSPACE_ID, WORA_OS_DB, WORA_GATE_REPO (gate only)
 */
import { getOsDb } from '../os/db.js';
import { addBacklogItem, getActiveMasterMission, missionRuntimeTick, registerMasterMission } from '../os/mission-runtime.js';
import { acquireCheckout, listCheckouts, releaseCheckout } from '../os/repo-checkout.js';
import { patchFingerprint, syncMirror } from '../os/repo-sync.js';
import { openTaskToolInput, sealTaskToolInput } from '../security/task-fields.js';
import { createAgent, listAgents } from '../os/registry.js';

const mode = process.argv[2];
if (mode !== 'gate' && mode !== 'fail') { console.error('usage: proof-seed.mjs <gate|fail>'); process.exit(2); }
const workspaceId = process.env['WORA_OS_WORKSPACE_ID'] ?? '';
if (!workspaceId) { console.error('WORA_OS_WORKSPACE_ID is required'); process.exit(2); }

const actor = 'proof-seed';
const master = getActiveMasterMission(workspaceId) ?? registerMasterMission(workspaceId, {
  key: 'queue-block',
  title: 'Mission queue',
  objective: 'Keep one queue of work that a runner picks up and executes without a person.',
  objectives: [{ title: 'Queue drain', priority: 100, milestones: [{ title: 'One queued item executes', acceptance: ['The item has a mission and evidence'] }], backlog: [] }],
}, actor);

const gate = mode === 'gate';
const repo = process.env['WORA_GATE_REPO'] ?? '';
if (gate && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(repo)) {
  console.error('WORA_GATE_REPO (owner/name) is required for the gate proof'); process.exit(2);
}

const item = addBacklogItem(workspaceId, master.id, {
  title: gate ? 'Push a patch that needs owner approval' : 'Fetch a source that is not there',
  objective: gate
    ? `Push the prepared patch in ${repo} to the remote. This is a high-risk action: it must stop at the approval gate until the owner approves the exact payload.`
    : 'Fetch and summarize http://127.0.0.1:9/unreachable, a port that refuses every connection, so the tool fails for a real reason and the mission retries to its limit.',
  kind: 'verification',
  track: 'generic',
  priority: 100,
  requiresModel: false,
  status: 'ready',
  maxAttempts: 2,
}, actor);

/* The plan is prescribed here rather than left to the deterministic planner:
   the point of these two runs is the tool that runs, not the objective parser. */
const plan = gate
  ? [{
    title: 'Push the prepared patch', objective: item.objective, specialization: 'software_engineer',
    tool: 'code.push', toolInput: { repo }, dependsOn: [],
    acceptance: ['The push reaches the remote only after an approval that matches this payload'],
    detail: 'High-risk by design: the approval gate stops this before the tool runs.',
  }]
  : [{
    title: 'Fetch the source', objective: item.objective, specialization: 'research',
    tool: 'web.fetch_read', toolInput: { url: 'http://127.0.0.1:9/unreachable' }, dependsOn: [],
    acceptance: ['The fetched page is the requested URL'],
    detail: 'The port refuses every connection, so this fails for a real reason.',
  }];

/* The plan goes into the item and the runtime creates the mission, the same path
   production uses: a proof that builds its own mission proves the proof. */
getOsDb().prepare('UPDATE os_master_mission_backlog SET evidence = ?, updated_at = ? WHERE id = ?')
  .run(JSON.stringify({ plan }), new Date().toISOString(), item.id);
const created = await missionRuntimeTick({ workspaceId, execute: false });
const missionId = (getOsDb().prepare('SELECT mission_id FROM os_master_mission_backlog WHERE id = ?').get(item.id)?.mission_id) ?? null;
if (!missionId || created.backlogId !== item.id) {
  console.error(`runtime did not create a mission for item ${item.id}: ${JSON.stringify(created)}`);
  process.exit(1);
}

if (gate) {
  /* The gate can only stop an action an agent is authorized to take. Without an
     agent holding code.push and workspace:write, capability selection refuses
     first and the gate is never reached, which would prove nothing about it. */
  if (!listAgents(workspaceId).some((agent) => (agent.tools ?? []).includes('code.push') && (agent.permissions ?? []).includes('workspace:write'))) {
    createAgent({ workspaceId, name: 'Release Engineer', role: 'Prepares and pushes patches for the owner to approve.', specialization: 'software_engineer', tools: ['code.push', 'text.extract_summary'], permissions: ['workspace:write', 'memory:read'] });
  }
  for (const record of listCheckouts(workspaceId).filter((entry) => entry.repo === repo)) releaseCheckout(workspaceId, record.id);
  const mirror = syncMirror(workspaceId, repo);
  const checkout = acquireCheckout({ workspaceId, repo, missionId, syncMirror: () => mirror });
  const fingerprint = patchFingerprint(workspaceId, checkout.id);
  const task = getOsDb().prepare('SELECT id, tool_input FROM os_tasks WHERE mission_id = ? ORDER BY order_index LIMIT 1').get(missionId);
  const opened = openTaskToolInput(workspaceId, task.id, task.tool_input, {});
  const input = { ...opened, repo, missionId, checkoutId: checkout.id, patchDigest: fingerprint.patchDigest };
  getOsDb().prepare('UPDATE os_tasks SET tool_input = ? WHERE id = ?').run(sealTaskToolInput(workspaceId, task.id, input), task.id);
  console.log(`checkout ${checkout.id} kind=${checkout.kind} patch=${fingerprint.patchDigest.slice(0, 12)}... files=${fingerprint.files}`);
}

console.log(`seeded ${mode} item ${item.id} mission ${missionId} master ${master.id}`);
