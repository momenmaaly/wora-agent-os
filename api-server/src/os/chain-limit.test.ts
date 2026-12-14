/**
 * WORA OS — a chain answers to its own limit.
 *
 * The chain counter and the workspace counter used to share one number, and the
 * workspace check ran first. A live exercise showed the consequence: five failed
 * missions in one chain stopped the loop with the workspace message, and the chain
 * that was actually failing was never named. The chain now has its own limit and
 * is consulted before the workspace backstop, which keeps its own higher number.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-chain-limit-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');
const { autonomyTick, setAutonomyEnabled } = await import('./autonomy.js');
const { ensureSeedAgents } = await import('./registry.js');
const { recordFollowUpDiscovery } = await import('./research-followup.js');
const { setExecutionBudget, getExecutionBudget, chainBudgetStatus, currentCommit } = await import('./execution-budget.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

function failedMission(workspaceId: string, chainId: string | null): string {
  const db = getOsDb();
  const id = newId('msn');
  const ts = nowIso();
  // The commit is stamped here because production stamps it: a mission reaches a terminal
  // status through finalizeMission, which records the commit it failed on, and the
  // workspace backstop counts only failures from the commit that is running. A fixture
  // without it would describe a row production never writes, and the backstop these tests
  // are about would read it as stale.
  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, chain_id, outcome_status, outcome_evidence, commit_sha, created_at, updated_at)
    VALUES (?, ?, ?, 'failed', 'mission-runtime', ?, 'failed', ?, ?, ?, ?)`)
    .run(id, workspaceId, `failed fixture ${id}`, chainId, JSON.stringify({ convergence: { standard: 'code-change', converged: false, reasons: [] } }), currentCommit(), ts, ts);
  return id;
}

function discovery(workspaceId: string, question: string, chainId: string | null): string {
  const id = recordFollowUpDiscovery({
    workspaceId, question, rationale: 'chain limit test',
    sources: [{ id: 'src-1', digest: 'digest-1', providerId: 'test', title: 'Public signal', url: 'https://example.org/signal', snippet: 'A documented limit a small change could address.', score: 0.42 }] as never,
    experimentId: newId('exp'), dossierId: newId('dos'), result: 'pass', verification: 'deterministic', actor: 'test', chainId,
  });
  assert.ok(id);
  return id;
}

function workspace(name: string): string {
  ensureSeedAgents(name);
  setAutonomyEnabled(name, true, 'test', 'chain limit test');
  return name;
}

test('a chain dies at its own limit and is named as itself, not as the workspace backstop', async () => {
  const ws = workspace('chain-limit-attribution');
  // Both counters trip at five here, which is the case the live exercise hit: the
  // workspace stop fired first and the failing chain was never named.
  setExecutionBudget(ws, { maxChainFailures: 5, maxConsecutiveFailures: 5 }, 'test');
  assert.equal(getExecutionBudget(ws).maxChainFailures, 5);
  assert.equal(getExecutionBudget(ws).maxConsecutiveFailures, 5);
  for (let index = 0; index < 5; index += 1) failedMission(ws, 'chain-bad');
  discovery(ws, 'Another question in the chain that keeps failing', 'chain-bad');
  assert.equal(chainBudgetStatus(ws, 'chain-bad').allowed, false);
  const result = await autonomyTick({ workspaceId: ws, actor: 'test', force: true });
  assert.equal(result.acted, false, result.reason);
  assert.match(result.reason, /chain limit reached \(5\/5\) for chain chain-bad/u, result.reason);
  assert.doesNotMatch(result.reason, /execution budget stop/u);
  const created = getOsDb().prepare('SELECT count(*) AS n FROM os_missions WHERE workspace_id = ? AND chain_id = ?').get(ws, 'chain-bad') as { n: number };
  assert.equal(created.n, 5, 'no sixth mission in the capped chain');
});

test('the workspace backstop still stops everything, on its own higher number', async () => {
  const ws = workspace('chain-limit-backstop');
  setExecutionBudget(ws, { maxChainFailures: 5, maxConsecutiveFailures: 10 }, 'test');
  // Ten failures, each in its own chain: no single chain reaches its limit, so only
  // the workspace backstop can speak.
  const chains: string[] = [];
  for (let index = 0; index < 10; index += 1) chains.push(failedMission(ws, `chain-${index}`));
  assert.ok(chains.every((chain) => chainBudgetStatus(ws, chain).allowed));
  discovery(ws, 'A question that arrives after ten failures', 'chain-fresh');
  const result = await autonomyTick({ workspaceId: ws, actor: 'test', force: true });
  assert.equal(result.acted, false, result.reason);
  assert.match(result.reason, /execution budget stop: .*consecutive failure limit reached \(10\/10\)/u, result.reason);
});

test('a capped chain does not stop a chain that is still open', async () => {
  const ws = workspace('chain-limit-mixed');
  setExecutionBudget(ws, { maxChainFailures: 5, maxConsecutiveFailures: 10 }, 'test');
  for (let index = 0; index < 5; index += 1) failedMission(ws, 'chain-bad');
  discovery(ws, 'Question in the capped chain', 'chain-bad');
  const openId = discovery(ws, 'Question in a chain that has produced nothing yet', 'chain-open');
  const result = await autonomyTick({ workspaceId: ws, actor: 'test', force: true });
  assert.doesNotMatch(result.reason, /chain limit reached/u, result.reason);
  const missions = getOsDb().prepare('SELECT chain_id FROM os_missions WHERE workspace_id = ? AND chain_id = ?').all(ws, 'chain-open') as Array<{ chain_id: string }>;
  assert.equal(missions.length, 1, `the open chain got its mission (tick said: ${result.reason}; discovery ${openId})`);
  const capped = getOsDb().prepare('SELECT count(*) AS n FROM os_missions WHERE workspace_id = ? AND chain_id = ?').get(ws, 'chain-bad') as { n: number };
  assert.equal(capped.n, 5, 'the capped chain stayed at five');
});
