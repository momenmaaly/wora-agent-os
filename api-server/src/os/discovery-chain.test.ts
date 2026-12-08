/**
 * WORA OS — discovery chains: inherited, capped, and measured.
 *
 * Rule 2 (rank by measured distance, not novelty) and rule 3 (cap a chain that
 * spawns without producing an artifact) only mean something if an autonomy
 * discovery actually belongs to a chain. It did not: the autonomy and research
 * path created its mission with no chain at all, so every discovery was
 * unmeasured and the chain cap was never reached. A live exercise found that in
 * twenty minutes after the unit tests had called both features green.
 *
 * These tests pin the wiring: a follow-up inherits the chain of the mission that
 * produced it, a line of follow-ups stops at the limit, and the ranking orders by
 * measured distance rather than by stored score.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-discovery-chain-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');
const { createMission } = await import('./orchestrator.js');
const { recordFollowUpDiscovery } = await import('./research-followup.js');
const { chainForFollowUp, chainForDossier, chainDistance } = await import('./chain-distance.js');
const { listDiscoveries, autonomyTick, setAutonomyEnabled } = await import('./autonomy.js');
const { ensureSeedAgents } = await import('./registry.js');
const { chainBudgetStatus } = await import('./execution-budget.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

function missionRow(options: {
  workspaceId: string; chainId: string | null; status?: string; converged?: boolean;
  artifact?: boolean; proof?: boolean;
}): string {
  const db = getOsDb();
  const id = newId('msn');
  const ts = nowIso();
  const evidence = JSON.stringify({ convergence: { standard: 'code-change', converged: options.converged === true, reasons: [] } });
  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, chain_id, outcome_status, outcome_evidence, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'mission-runtime', ?, ?, ?, ?, ?)`)
    .run(id, options.workspaceId, `chain fixture ${id}`, options.status ?? 'failed', options.chainId,
      options.converged === true ? 'verified' : 'unverified', evidence, ts, ts);
  if (options.artifact) {
    db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId('art'), id, options.workspaceId, 'fix.js', 'code', '// fix\n', ts);
  }
  if (options.proof) {
    const taskId = newId('tsk');
    db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, created_at, updated_at)
      VALUES (?, ?, ?, 0, 'prove', 'prove', 'engineering', 'completed', ?, ?)`).run(taskId, id, options.workspaceId, ts, ts);
    db.prepare(`INSERT INTO os_verifications (id, workspace_id, mission_id, task_id, run_id, objective, result, verifier, created_at)
      VALUES (?, ?, ?, ?, ?, 'prove', 'passed', 'test', ?)`).run(newId('ver'), options.workspaceId, id, taskId, newId('run'), ts);
  }
  return id;
}

function followUp(workspaceId: string, question: string, chainId: string | null): string {
  const id = recordFollowUpDiscovery({
    workspaceId, question, rationale: 'inheritance test',
    sources: [{ id: 'src-1', digest: 'digest-1', providerId: 'test', title: 'Public signal', url: 'https://example.org/signal', snippet: 'A documented limit a small change could address.', score: 0.42 }] as never,
    experimentId: newId('exp'),
    dossierId: newId('dos'), result: 'pass', verification: 'deterministic', actor: 'test', chainId,
  });
  assert.ok(id, 'the follow-up writer returned an id');
  return id;
}

function chainOf(workspaceId: string, discoveryId: string): string | null {
  const row = getOsDb().prepare('SELECT chain_id FROM os_discoveries WHERE workspace_id = ? AND id = ?')
    .get(workspaceId, discoveryId) as { chain_id?: string | null } | undefined;
  return row?.chain_id ?? null;
}

test('a follow-up inherits the chain of the mission that produced it', () => {
  const ws = 'chain-inherit';
  const missionId = missionRow({ workspaceId: ws, chainId: 'chain-root' });
  const inherited = chainForFollowUp(ws, missionId);
  assert.equal(inherited, 'chain-root');
  const discoveryId = followUp(ws, 'Which retrieval strategy covers more questions?', inherited);
  assert.equal(chainOf(ws, discoveryId), 'chain-root', 'the discovery carries the chain, so it can be measured before its own mission exists');
  assert.equal(chainDistance(ws, 'chain-root').measured, true);
});

test('a follow-up whose mission has no chain starts one at that mission', () => {
  const ws = 'chain-inherit';
  const missionId = missionRow({ workspaceId: ws, chainId: null });
  const started = chainForFollowUp(ws, missionId);
  assert.equal(started, missionId, 'the first mission of a line becomes the identity of that line');
  const discoveryId = followUp(ws, 'What does the first mission leave unmeasured?', started);
  assert.equal(chainOf(ws, discoveryId), missionId);
  assert.equal(chainForFollowUp(ws, null), null);
});

test('a line of follow-ups stops at the chain limit, through the chain the discovery carries', () => {
  const ws = 'chain-line';
  const last = missionRow({ workspaceId: ws, chainId: 'chain-line' });
  for (let index = 0; index < 4; index += 1) missionRow({ workspaceId: ws, chainId: 'chain-line' });
  const status = chainBudgetStatus(ws, 'chain-line');
  assert.equal(status.allowed, false);
  assert.match(status.stopReason ?? '', /chain limit reached \(5\/5\) for chain chain-line/u);
  // The chain a follow-up inherits is exactly the chain the cap refuses.
  const discoveryId = followUp(ws, 'Another question in a capped line', chainForFollowUp(ws, last));
  assert.equal(chainOf(ws, discoveryId), 'chain-line');
  assert.throws(
    () => createMission({ workspaceId: ws, objective: 'spawn another follow-up', actor: 'test', requestedBy: 'mission-runtime', chainId: chainOf(ws, discoveryId) }),
    /chain limit reached \(5\/5\) for chain chain-line/u,
  );
});

test('ranking orders by measured distance, not by stored score', () => {
  const ws = 'chain-rank';
  const near = missionRow({ workspaceId: ws, chainId: 'chain-near', status: 'completed', converged: true, artifact: true, proof: true });
  missionRow({ workspaceId: ws, chainId: 'chain-far' });
  const nearId = followUp(ws, 'Near the artifact', chainForFollowUp(ws, near));
  const farId = followUp(ws, 'Far from any artifact', 'chain-far');
  const unmeasuredId = followUp(ws, 'Never measured at all', null);
  const db = getOsDb();
  db.prepare('UPDATE os_discoveries SET score = 0.1 WHERE id = ?').run(nearId);
  db.prepare('UPDATE os_discoveries SET score = 0.9 WHERE id = ?').run(farId);
  db.prepare('UPDATE os_discoveries SET score = 0.99 WHERE id = ?').run(unmeasuredId);
  const order = listDiscoveries(ws, 10).map((discovery) => discovery.id);
  assert.deepEqual(order, [nearId, farId, unmeasuredId], 'nearest first, then farther, then unmeasured, whatever the stored score says');
  assert.equal(listDiscoveries(ws, 10)[0]?.distance?.distance, 0);
  assert.equal(listDiscoveries(ws, 10)[1]?.distance?.distance, 3);
  assert.equal(listDiscoveries(ws, 10)[2]?.distance?.measured, false);
});

test('a line of follow-ups stops at the chain limit through the autonomy tick', { timeout: 60_000 }, async () => {
  const ws = 'chain-autonomy';
  ensureSeedAgents(ws);
  setAutonomyEnabled(ws, true, 'test', 'chain cap test');
  // Five missions in one chain that completed without converging. The chain
  // counter counts non-converged missions; the workspace counter counts only
  // status=failed, so the chain is the limit that binds here.
  for (let index = 0; index < 5; index += 1) {
    missionRow({ workspaceId: ws, chainId: 'chain-tick', status: 'completed', converged: false });
  }
  const discoveryId = followUp(ws, 'Another question in a line that has produced nothing', 'chain-tick');
  let outcome = '';
  try {
    const result = await autonomyTick({ workspaceId: ws, actor: 'test', force: true });
    outcome = `acted=${result.acted} reason=${result.reason}`;
  } catch (error) {
    outcome = error instanceof Error ? error.message : String(error);
  }
  assert.match(outcome, /chain limit reached \(5\/5\) for chain chain-tick/u, outcome);
  assert.equal(chainOf(ws, discoveryId), 'chain-tick');
  const missions = getOsDb().prepare('SELECT count(*) AS n FROM os_missions WHERE workspace_id = ? AND chain_id = ?')
    .get(ws, 'chain-tick') as { n: number };
  assert.equal(missions.n, 5, 'the tick created no sixth mission in the capped chain');
});

test('an experiment follow-up finds its chain through the dossier it came from', () => {
  const ws = 'chain-dossier';
  const missionId = missionRow({ workspaceId: ws, chainId: 'chain-dossier-root' });
  const dossierId = newId('dos');
  getOsDb().prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(newId('art'), missionId, ws, 'dossier.json', 'research-dossier', JSON.stringify({ id: dossierId, missionId }), nowIso());
  assert.equal(chainForDossier(ws, dossierId), 'chain-dossier-root');
  assert.equal(chainForDossier(ws, 'dos-unknown'), null);
});
