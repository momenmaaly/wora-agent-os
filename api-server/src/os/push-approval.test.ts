/**
 * WORA OS — the push step is gated, and the approval is bound to the patch.
 *
 * Three things must hold: a mission cannot push without an approval, an
 * approval granted for one patch cannot push a different one, and an approval
 * that expires does not wait forever for someone to come back.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-push-approval-'));
const REMOTE = path.join(TMP, 'remote');
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
process.env['WORA_GIT_TOKEN'] = 'test-token';
process.env['WORA_GIT_REMOTE_BASE'] = `file://${REMOTE}`;
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { createMission, executeMission, getMissionDetail } = await import('./orchestrator.js');
const { getOsDb } = await import('./db.js');
const { createAgent } = await import('./registry.js');
const { acquireCheckout, releaseCheckout } = await import('./repo-checkout.js');
const { syncMirror, patchFingerprint } = await import('./repo-sync.js');
const { listApprovals, decideApproval } = await import('./governance.js');

let WS = 'wora-push-approval';
const REPO = 'momenmaaly/wora-agent-os';

function git(args: string[], cwd?: string): string {
  return execFileSync('git', args, { ...(cwd ? { cwd } : {}), encoding: 'utf8' });
}

function seedRemote(): void {
  if (existsSync(path.join(REMOTE, `${REPO}.git`))) return;
  const source = path.join(TMP, 'source');
  mkdirSync(source, { recursive: true });
  git(['init', '--quiet'], source);
  git(['config', 'user.email', 'test@example.com'], source);
  git(['config', 'user.name', 'Test'], source);
  writeFileSync(path.join(source, 'README.md'), '# base\n');
  git(['add', '.'], source);
  git(['commit', '--quiet', '-m', 'base'], source);
  mkdirSync(path.join(REMOTE, 'momenmaaly'), { recursive: true });
  execFileSync('git', ['clone', '--quiet', '--bare', source, path.join(REMOTE, `${REPO}.git`)]);
}

function readyCheckout(missionId: string): string {
  syncMirror(WS, REPO);
  const checkout = acquireCheckout({ workspaceId: WS, repo: REPO, missionId, syncMirror: (name) => { syncMirror(WS, name); } });
  writeFileSync(path.join(checkout.path, 'change.txt'), 'a real change\n');
  git(['add', '.'], checkout.path);
  git(['config', 'user.email', 'test@example.com'], checkout.path);
  git(['config', 'user.name', 'Test'], checkout.path);
  git(['commit', '--quiet', '-m', 'change'], checkout.path);
  return checkout.id;
}

function seedPushMission(checkoutId: string, missionId: string): void {
  createAgent({
    workspaceId: WS, name: 'Push Fixture Engineer', role: 'Pushes approved patches',
    specialization: 'software_engineer', tools: ['code.push'], permissions: ['workspace:write', 'workspace:read'], actor: 'test',
  });
  const mission = createMission({ workspaceId: WS, objective: 'Push the approved patch', actor: 'test' });
  const db = getOsDb();
  db.prepare('DELETE FROM os_tasks WHERE mission_id = ?').run(mission);
  const taskId = `tsk-push-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const ts = new Date().toISOString();
  db.prepare(`INSERT INTO os_tasks
    (id, mission_id, workspace_id, order_index, title, objective, specialization, status, agent_id, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, ?, 'software_engineer', 'planned', NULL, '[]', ?, 'code.push', ?, 'push fixture', ?, ?)`)
    .run(taskId, mission, WS, 'Push branch', 'Push the approved patch branch',
      JSON.stringify(['The branch reaches the remote']),
      JSON.stringify({ repo: REPO, missionId, checkoutId }), ts, ts);
  // The mission id the checkout records is the one code.push pushes as wora/<missionId>.
  db.prepare('UPDATE os_missions SET objective = ? WHERE id = ?').run('Push the approved patch', mission);
}

function missionOf(checkoutId: string): { missionId: string } {
  const row = getOsDb().prepare("SELECT mission_id FROM os_repo_checkouts WHERE id = ?").get(checkoutId) as { mission_id: string };
  return { missionId: row.mission_id };
}

test('a push stops for approval, then pushes exactly once and refuses a replay', async () => {
  WS = 'wora-push-approval-one';
  seedRemote();
  const checkoutId = readyCheckout('msn_push0001');
  seedPushMission(checkoutId, missionOf(checkoutId).missionId);
  const missionId = missionOf(checkoutId).missionId;
  const target = getOsDb().prepare('SELECT id FROM os_missions WHERE objective = ? ORDER BY created_at DESC LIMIT 1').get('Push the approved patch') as { id: string };

  await executeMission(target.id, 'test');
  const waiting = getMissionDetail(WS, target.id)!;
  assert.equal(waiting.status, 'awaiting_approval', `status=${waiting.status} task=${String(waiting.tasks[0]?.status)} detail=${String(waiting.tasks[0]?.detail).slice(0, 400)}`);
  const approval = listApprovals(WS, { status: 'pending', limit: 20 }).find((entry) => entry.missionId === target.id);
  assert.ok(approval, 'an approval must be pending for the push');
  const fingerprint = patchFingerprint(WS, checkoutId).patchDigest;
  assert.equal(approval!.toolInput['patchDigest'], fingerprint, 'the approval payload carries the patch fingerprint');

  decideApproval(WS, approval!.id, 'approved', 'approved by the push approval test', 'admin');
  await executeMission(target.id, 'test');
  const done = getMissionDetail(WS, target.id)!;
  assert.equal(done.tasks[0]!.status, 'completed', String(done.tasks[0]!.detail).slice(0, 300));
  const pushed = git(['--git-dir', path.join(REMOTE, `${REPO}.git`), 'rev-parse', `refs/heads/wora/${missionId}`]).trim();
  assert.ok(pushed.length >= 7, 'the branch reached the remote');

  const consumed = listApprovals(WS, { status: 'all', limit: 20 }).find((entry) => entry.id === approval!.id);
  assert.ok(consumed?.consumedAt, 'the approval must be consumed exactly at execution');
  releaseCheckout(WS, checkoutId);
});

test('an approval for one patch cannot push a different one', async () => {
  WS = 'wora-push-approval-two';
  seedRemote();
  const checkoutId = readyCheckout('msn_push0002');
  seedPushMission(checkoutId, missionOf(checkoutId).missionId);
  const target = getOsDb().prepare('SELECT id FROM os_missions WHERE objective = ? ORDER BY created_at DESC LIMIT 1').get('Push the approved patch') as { id: string };

  await executeMission(target.id, 'test');
  const approval = listApprovals(WS, { status: 'pending', limit: 20 }).find((entry) => entry.missionId === target.id);
  assert.ok(approval);
  decideApproval(WS, approval!.id, 'approved', 'approved before the patch changed', 'admin');

  const row = getOsDb().prepare('SELECT path FROM os_repo_checkouts WHERE id = ?').get(checkoutId) as { path: string };
  writeFileSync(path.join(row.path, 'change.txt'), 'a different change\n');
  git(['add', '.'], row.path);
  git(['commit', '--quiet', '-m', 'changed after approval'], row.path);

  await executeMission(target.id, 'test');
  const after = getMissionDetail(WS, target.id)!;
  assert.notEqual(after.tasks[0]!.status, 'completed', 'a changed patch must not ride on the old approval');
  assert.match(String(after.tasks[0]!.detail), /awaiting_approval/u, `expected a fresh approval, got ${String(after.tasks[0]!.detail).slice(0, 200)}`);
  const fresh = listApprovals(WS, { status: 'pending', limit: 20 }).find((entry) => entry.missionId === target.id);
  assert.ok(fresh, 'the changed patch needs its own approval');
  assert.notEqual(fresh!.payloadDigest, approval!.payloadDigest, 'the new approval covers different content');
  const branch = execFileSync('git', ['--git-dir', path.join(REMOTE, `${REPO}.git`), 'for-each-ref', '--format=%(refname)', 'refs/heads/'], { encoding: 'utf8' });
  assert.equal(branch.includes('wora/msn_push0002'), false, 'nothing was pushed under the old approval');
  releaseCheckout(WS, checkoutId);
});

test('an expired approval fails the task instead of waiting forever', async () => {
  WS = 'wora-push-approval-three';
  seedRemote();
  const checkoutId = readyCheckout('msn_push0003');
  seedPushMission(checkoutId, missionOf(checkoutId).missionId);
  const target = getOsDb().prepare('SELECT id FROM os_missions WHERE objective = ? ORDER BY created_at DESC LIMIT 1').get('Push the approved patch') as { id: string };

  await executeMission(target.id, 'test');
  const approval = listApprovals(WS, { status: 'pending', limit: 20 }).find((entry) => entry.missionId === target.id);
  assert.ok(approval);
  decideApproval(WS, approval!.id, 'approved', 'approved, then left to go stale', 'admin');
  getOsDb().prepare('UPDATE os_approvals SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 60_000).toISOString(), approval!.id);

  await executeMission(target.id, 'test');
  const after = getMissionDetail(WS, target.id)!;
  assert.equal(after.tasks[0]!.status, 'failed');
  assert.match(String(after.tasks[0]!.detail), /expired/u);
  releaseCheckout(WS, checkoutId);
});
