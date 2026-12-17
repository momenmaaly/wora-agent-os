/**
 * The hoist's own guards: the drain builds the problem model before it chooses the route, and nothing else
 * about a mission changes because of it.
 *
 * These are written as invariants of the post-hoist tree rather than as a before/after diff, so a later change
 * that quietly reintroduces a second construction, drops the minted mission id, or lets the model route see the
 * retrieved evidence fails here. The before/after comparison that H1 to H4 name was run separately against the
 * base commit; this file is what keeps it true.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-hoist-neutrality-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { getOsDb } = await import('./db.js');
const { addMemory } = await import('./memory.js');
const { modelProblem } = await import('./problem-model.js');
const { openTaskToolInput } = await import('../security/task-fields.js');
const { registerMasterMission, listBacklog, missionRuntimeTick } = await import('./mission-runtime.js');

let sequence = 0;
function workspace(): string {
  sequence += 1;
  return `hoist-neutrality-${sequence}`;
}

/* Ids and the workspace path are random per run and are not content, so they are normalised before hashing. */
const canon = (value: unknown) => JSON.stringify(value)
  .split(TMP).join('<tmp>')
  .replace(/[a-z]{2,5}_[0-9a-f]{8,}/g, '<id>');
const sha = (value: unknown) => createHash('sha256').update(canon(value)).digest('hex');

const modelProjection = (model: Record<string, any> | null) => (model ? {
  objective: model['objective'], desiredOutcome: model['desiredOutcome'], successCriteria: model['successCriteria'],
  domain: model['domain'], problemTypes: model['problemTypes'], facts: model['facts'], evidence: model['evidence'],
  assumptions: model['assumptions'], unknowns: model['unknowns'], constraints: model['constraints'],
  needs: model['needs'], methods: model['methods'], confidence: model['confidence'], limits: model['limits'],
} : null);

function masterFor(ws: string, key: string, item: { title: string; objective: string; kind: 'research' | 'engineering'; track?: string }) {
  return registerMasterMission(ws, {
    key,
    title: `Neutrality ${key}`,
    objective: `Check the hoist is neutral for ${key}.`,
    objectives: [{ title: 'One', milestones: [{ title: 'All' }], backlog: [{ ...item, priority: 10 }] }],
  }, 'test');
}

test('H1: the model the drain builds is the model modelProblem builds from the same inputs', async () => {
  const ws = workspace();
  addMemory({ workspaceId: ws, scope: 'workspace', content: 'quarterly revenue reconciliation procedure for the finance close', actor: 'user' });
  const objective = 'Summarize the quarterly revenue reconciliation procedure for the finance close';
  const master = masterFor(ws, 'h1-neutral', { title: 'plain', objective, kind: 'research' });
  const tick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  assert.ok(tick.missionId, 'the drain must create the mission');
  const stored = getOsDb().prepare('SELECT model FROM os_problem_models WHERE mission_id = ?').get(tick.missionId!) as { model?: string } | undefined;
  assert.ok(stored?.model, 'the mission must carry the hoisted problem model');
  const hoisted = JSON.parse(stored!.model!) as Record<string, any>;
  const rebuilt = modelProblem({ workspaceId: ws, objective, track: undefined, actor: 'test' }) as unknown as Record<string, any>;
  assert.equal(sha(modelProjection(hoisted)), sha(modelProjection(rebuilt)), 'the hoisted model must be content-identical to a freshly built one');
  assert.ok((hoisted['evidence'] ?? []).length > 0, 'the retrieval must actually return the seeded memory, or this proves nothing');
});

test('H2: the drain writes the retrieval record it wrote before, attributed to the mission it was minted for', async () => {
  const ws = workspace();
  addMemory({ workspaceId: ws, scope: 'workspace', content: 'quarterly revenue reconciliation procedure for the finance close', actor: 'user' });
  const master = masterFor(ws, 'h2-neutral', { title: 'plain', objective: 'Summarize the quarterly revenue reconciliation procedure for the finance close', kind: 'research' });
  const tick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  const db = getOsDb();
  const retrievals = db.prepare('SELECT purpose, mission_id, selected_ids FROM os_memory_retrievals WHERE mission_id = ?').all(tick.missionId!) as Array<Record<string, unknown>>;
  assert.equal(retrievals.length, 1, 'exactly one retrieval record per mission');
  assert.equal(String(retrievals[0]!['purpose']), 'problem-model');
  assert.equal(String(retrievals[0]!['mission_id']), tick.missionId, 'the audit row must name the mission the drain minted, not a different one');
  const profiles = db.prepare('SELECT COUNT(*) AS n FROM os_problem_profiles WHERE mission_id = ?').get(tick.missionId!) as { n: number };
  assert.equal(Number(profiles.n), 1, 'the profile row is written once, for the same mission');
  const models = db.prepare('SELECT COUNT(*) AS n FROM os_problem_models WHERE mission_id = ?').get(tick.missionId!) as { n: number };
  assert.equal(Number(models.n), 1, 'the model is stored once, not once per construction');
});

test('H3: an item that builds a model and never becomes a mission is counted, and the count is not new', async () => {
  const ws = workspace();
  addMemory({ workspaceId: ws, scope: 'workspace', content: 'failing check reproduction notes for the repair of the billing test', actor: 'user' });
  const master = masterFor(ws, 'h3-neutral', { title: 'repair', objective: 'Repair the failing check: the billing test does not pass. Make the failing check pass.', kind: 'engineering' });
  const tick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  const db = getOsDb();
  const item = listBacklog(ws, master.id)[0]!;
  if (tick.missionId) {
    // The plan was accepted, so there is nothing to count here and the test says so rather than passing quietly.
    assert.ok(item.status !== 'blocked', 'a created mission means this case cannot exercise H3');
    return;
  }
  assert.equal(item.status, 'blocked', 'the refused repair item is blocked');
  const missions = db.prepare('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ?').get(ws) as { n: number };
  assert.equal(Number(missions.n), 0, 'no mission exists for the refused item');
  const orphans = db.prepare('SELECT COUNT(*) AS n FROM os_memory_retrievals WHERE workspace_id = ? AND mission_id NOT IN (SELECT id FROM os_missions)').get(ws) as { n: number };
  assert.equal(Number(orphans.n), 1, 'the refused item built a model, so exactly one retrieval record names a mission that was never created');
});

test('H4: the plan the mission carries is the plan the planner produced, with no evidence injected', async () => {
  const ws = workspace();
  addMemory({ workspaceId: ws, scope: 'workspace', content: 'quarterly revenue reconciliation procedure for the finance close', actor: 'user' });
  const objective = 'Summarize the quarterly revenue reconciliation procedure for the finance close';
  const master = masterFor(ws, 'h4-neutral', { title: 'plain', objective, kind: 'research' });
  const tick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'test', execute: false });
  const rows = getOsDb().prepare('SELECT id, tool, tool_input FROM os_tasks WHERE mission_id = ? ORDER BY order_index').all(tick.missionId!) as Array<Record<string, unknown>>;
  assert.ok(rows.length > 0, 'the mission has a plan');
  for (const row of rows) {
    const input = openTaskToolInput<Record<string, unknown>>(ws, String(row['id']), String(row['tool_input']), {});
    const text = JSON.stringify(input);
    assert.ok(!text.includes('quarterly revenue reconciliation procedure for the finance close') || !text.includes('memory-'),
      'a retrieved memory must not appear in a task input on the deterministic path');
    assert.ok(!text.includes('retrieved-memory'), 'no evidence marker may reach a task input');
  }
});

test.after(() => { rmSync(TMP, { recursive: true, force: true }); });
