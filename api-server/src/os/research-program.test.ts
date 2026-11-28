import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';
const { getOsDb } = await import('./db.js');
const { createResearchProgram, getResearchProgram, listResearchPrograms, updateResearchProgram, addResearchWorkstream, updateResearchWorkstream, linkMissionToWorkstream } = await import('./research-program.js');
const { listAgents, updateAgent } = await import('./registry.js');
const WS = 'wora-personal-program-tests';

beforeEach(() => {
  const db = getOsDb();
  db.exec('DELETE FROM os_artifacts; DELETE FROM os_missions; DELETE FROM os_audit;');
});

test('research programs persist append-only versions and list the latest version', () => {
  const created = createResearchProgram({ workspaceId: WS, title: 'WORA Personal R&D', objective: 'Build a reproducible autonomous research system', successCriteria: ['Verified experiments'], actor: 'test' });
  const updated = updateResearchProgram({ workspaceId: WS, programId: created.id, expectedVersion: 1, actor: 'test', patch: { status: 'active' } });
  assert.equal(updated.version, 2);
  assert.equal(getResearchProgram(WS, created.id)?.status, 'active');
  assert.equal(listResearchPrograms(WS)[0]?.version, 2);
  assert.equal(getOsDb().prepare("SELECT COUNT(*) AS count FROM os_artifacts WHERE kind = 'research-program'").get()?.count, 2);
});

test('stale writes are rejected instead of silently overwriting newer program state', () => {
  const created = createResearchProgram({ workspaceId: WS, title: 'Program', objective: 'Objective' });
  updateResearchProgram({ workspaceId: WS, programId: created.id, expectedVersion: 1, patch: { status: 'active' } });
  assert.throws(() => updateResearchProgram({ workspaceId: WS, programId: created.id, expectedVersion: 1, patch: { title: 'Stale' } }), /version conflict/);
});

test('workstreams enforce valid dependencies and preserve explicit deliverables', () => {
  const created = createResearchProgram({ workspaceId: WS, title: 'Program', objective: 'Objective' });
  const first = addResearchWorkstream({ workspaceId: WS, programId: created.id, expectedVersion: 1, workstream: { title: 'Literature review', objective: 'Map prior work', specialization: 'research', deliverables: ['Evidence map'] } });
  const firstId = first.workstreams[0]!.id;
  const second = addResearchWorkstream({ workspaceId: WS, programId: created.id, expectedVersion: 2, workstream: { title: 'Benchmark', objective: 'Test candidate methods', specialization: 'qa_engineer', dependsOn: [firstId] } });
  assert.deepEqual(second.workstreams[1]!.dependsOn, [firstId]);
  assert.throws(() => addResearchWorkstream({ workspaceId: WS, programId: created.id, expectedVersion: 3, workstream: { title: 'Invalid', objective: 'Invalid dependency', specialization: 'qa_engineer', dependsOn: ['missing'] } }), /existing workstream/);
});

test('mission links are workspace-scoped and never create duplicate missions', () => {
  const db = getOsDb();
  const created = createResearchProgram({ workspaceId: WS, title: 'Program', objective: 'Objective' });
  const withStream = addResearchWorkstream({ workspaceId: WS, programId: created.id, expectedVersion: 1, workstream: { title: 'Implementation', objective: 'Build the code', specialization: 'software_engineer' } });
  db.prepare("INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES ('mission-a', ?, 'Existing mission', 'planning', datetime('now'), datetime('now'))").run(WS);
  const linked = linkMissionToWorkstream({ workspaceId: WS, programId: created.id, workstreamId: withStream.workstreams[0]!.id, missionId: 'mission-a', expectedVersion: 2 });
  assert.deepEqual(linked.workstreams[0]!.missionIds, ['mission-a']);
  assert.throws(() => linkMissionToWorkstream({ workspaceId: 'other-workspace', programId: created.id, workstreamId: withStream.workstreams[0]!.id, missionId: 'mission-a', expectedVersion: 3 }), /not found/);
});

test('program lifecycle enforces completed workstreams and rejects reopening', () => {
  const db = getOsDb();
  const created = createResearchProgram({ workspaceId: WS, title: 'Lifecycle', objective: 'Validate status transitions' });
  const active = updateResearchProgram({ workspaceId: WS, programId: created.id, expectedVersion: 1, patch: { status: 'active' } });
  assert.throws(() => updateResearchProgram({ workspaceId: WS, programId: created.id, expectedVersion: active.version, patch: { status: 'completed' } }), /no workstreams/);
  const withStream = addResearchWorkstream({ workspaceId: WS, programId: created.id, expectedVersion: active.version, workstream: { title: 'Evidence', objective: 'Produce evidence', specialization: 'research' } });
  assert.throws(() => updateResearchProgram({ workspaceId: WS, programId: created.id, expectedVersion: withStream.version, patch: { status: 'completed' } }), /incomplete/);
  db.prepare("INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES ('mission-lifecycle', ?, 'Evidence mission', 'completed', datetime('now'), datetime('now'))").run(WS);
  const linked = linkMissionToWorkstream({ workspaceId: WS, programId: created.id, workstreamId: withStream.workstreams[0]!.id, missionId: 'mission-lifecycle', expectedVersion: withStream.version });
  const streamDone = updateResearchWorkstream({ workspaceId: WS, programId: created.id, workstreamId: withStream.workstreams[0]!.id, expectedVersion: linked.version, status: 'completed' });
  const completed = updateResearchProgram({ workspaceId: WS, programId: created.id, expectedVersion: streamDone.version, patch: { status: 'completed' } });
  assert.equal(completed.status, 'completed');
  assert.throws(
    () => updateResearchProgram({ workspaceId: WS, programId: created.id, expectedVersion: completed.version, patch: { status: 'active' } }),
    /Invalid research program status transition/,
  );
});

test('workstream scope rejects unknown specializations and narrowed workspace agents', () => {
  const created = createResearchProgram({ workspaceId: WS, title: 'Scope', objective: 'Validate authorization' });
  assert.throws(() => addResearchWorkstream({ workspaceId: WS, programId: created.id, expectedVersion: 1, workstream: { title: 'Bad', objective: 'Unknown spec', specialization: 'not_a_specialization' } }), /Unknown specialization/);
  const narrowedWorkspace = `${WS}-narrowed`;
  // Seed the catalog, then remove every tool from the research agents in this workspace.
  for (const agent of listAgents(narrowedWorkspace, { specialization: 'research', status: 'active' })) {
    updateAgent(narrowedWorkspace, agent.id, { tools: [], permissions: [] }, 'test');
  }
  const narrowed = createResearchProgram({ workspaceId: narrowedWorkspace, title: 'Narrow', objective: 'No tools' });
  assert.throws(() => addResearchWorkstream({ workspaceId: narrowedWorkspace, programId: narrowed.id, expectedVersion: 1, workstream: { title: 'Denied', objective: 'No authorized tool', specialization: 'research' } }), /No workspace-authorized tool/);
});

test('workstream completion requires a completed linked mission', () => {
  const db = getOsDb();
  const created = createResearchProgram({ workspaceId: WS, title: 'Evidence gate', objective: 'Do not complete without evidence' });
  const withStream = addResearchWorkstream({ workspaceId: WS, programId: created.id, expectedVersion: 1, workstream: { title: 'Evidence', objective: 'Produce evidence', specialization: 'research' } });
  const streamId = withStream.workstreams[0]!.id;
  assert.throws(() => updateResearchWorkstream({ workspaceId: WS, programId: created.id, workstreamId: streamId, expectedVersion: withStream.version, status: 'completed' }), /at least one linked mission/);
  db.prepare("INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES ('mission-planning', ?, 'Planning mission', 'planning', datetime('now'), datetime('now'))").run(WS);
  const linked = linkMissionToWorkstream({ workspaceId: WS, programId: created.id, workstreamId: streamId, missionId: 'mission-planning', expectedVersion: withStream.version });
  assert.throws(() => updateResearchWorkstream({ workspaceId: WS, programId: created.id, workstreamId: streamId, expectedVersion: linked.version, status: 'completed' }), /must complete first/);
  const blocked = updateResearchWorkstream({ workspaceId: WS, programId: created.id, workstreamId: streamId, expectedVersion: linked.version, status: 'blocked' });
  assert.equal(blocked.workstreams[0]!.status, 'blocked');
});

test('append-only version writes reject a stale concurrent append', () => {
  const created = createResearchProgram({ workspaceId: WS, title: 'Concurrency', objective: 'Serialize writes' });
  const first = updateResearchProgram({ workspaceId: WS, programId: created.id, expectedVersion: 1, patch: { title: 'Winner' } });
  assert.equal(first.version, 2);
  // Simulate a caller that constructed a next version from an outdated snapshot.
  assert.throws(
    () => updateResearchProgram({ workspaceId: WS, programId: created.id, expectedVersion: 1, patch: { title: 'Stale writer' } }),
    /version conflict/,
  );
  assert.equal(getResearchProgram(WS, created.id)?.title, 'Winner');
});
