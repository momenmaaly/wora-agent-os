/**
 * WORA OS — the chain cap.
 *
 * Rule 3: a chain that keeps spawning missions without producing an artifact is
 * capped, and the cap reuses the execution budget's own consecutive-failure
 * limit rather than adding a second mechanism. These tests prove the cap fires,
 * that convergence resets it, that owner work is exempt, and that the two
 * counters read the same single number.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-chain-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getOsDb, newId, nowIso, resetOsDbForTests } = await import('./db.js');
const { chainBudgetStatus, executionBudgetSnapshot, setExecutionBudget } = await import('./execution-budget.js');
const { createMission } = await import('./orchestrator.js');

function missionRow(options: {
  workspaceId: string; chainId: string | null; status?: string; requestedBy?: string; converged?: boolean;
}): string {
  const db = getOsDb();
  const id = newId('msn');
  const ts = nowIso();
  const evidence = JSON.stringify({ convergence: { standard: 'code-change', converged: options.converged === true, reasons: [] } });
  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, chain_id, outcome_status, outcome_evidence, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, options.workspaceId, `chain fixture ${id}`, options.status ?? 'completed',
      options.requestedBy ?? 'mission-runtime', options.chainId, options.converged === true ? 'verified' : 'unverified', evidence, ts, ts);
  return id;
}

before(() => { mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true }); });
after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

test('five missions in a chain that never converge stop the sixth', () => {
  const ws = 'chain-ws-a';
  for (let index = 0; index < 5; index += 1) missionRow({ workspaceId: ws, chainId: 'chain-a' });
  const status = chainBudgetStatus(ws, 'chain-a');
  assert.equal(status.allowed, false);
  assert.equal(status.consecutiveFailures, 5);
  assert.equal(status.limit, 5);
  assert.match(status.stopReason ?? '', /chain limit reached \(5\/5\) for chain chain-a/u);
});

test('the guard is wired into mission creation, not just the counter', () => {
  const ws = 'chain-ws-a';
  assert.throws(
    () => createMission({ workspaceId: ws, objective: 'spawn another discovery', actor: 'test', requestedBy: 'mission-runtime', chainId: 'chain-a' }),
    /chain limit reached \(5\/5\) for chain chain-a/u,
  );
});

test('a mission that converges resets the chain', () => {
  const ws = 'chain-ws-b';
  missionRow({ workspaceId: ws, chainId: 'chain-b' });
  missionRow({ workspaceId: ws, chainId: 'chain-b' });
  missionRow({ workspaceId: ws, chainId: 'chain-b', converged: true });
  missionRow({ workspaceId: ws, chainId: 'chain-b' });
  const status = chainBudgetStatus(ws, 'chain-b');
  assert.equal(status.consecutiveFailures, 1, 'only the failure after the converged mission counts');
  assert.equal(status.allowed, true);
});

test('owner missions in the same chain neither count nor get blocked', () => {
  const ws = 'chain-ws-c';
  for (let index = 0; index < 5; index += 1) missionRow({ workspaceId: ws, chainId: 'chain-c', requestedBy: 'user' });
  assert.equal(chainBudgetStatus(ws, 'chain-c').allowed, true);
  const id = createMission({ workspaceId: ws, objective: 'autonomous work in an owner-heavy chain', actor: 'test', requestedBy: 'mission-runtime', chainId: 'chain-c' });
  assert.ok(id);
});

test('each counter reads its own number: the chain limit and the workspace backstop move separately', () => {
  const ws = 'chain-ws-d';
  setExecutionBudget(ws, { maxChainFailures: 2, maxConsecutiveFailures: 3 }, 'test');
  missionRow({ workspaceId: ws, chainId: 'chain-d', status: 'failed' });
  missionRow({ workspaceId: ws, chainId: 'chain-d', status: 'failed' });

  const chain = chainBudgetStatus(ws, 'chain-d');
  const workspace = executionBudgetSnapshot(ws);
  assert.equal(chain.allowed, false);
  assert.equal(chain.limit, 2, 'the chain reads its own limit');
  assert.match(chain.stopReason ?? '', /chain limit reached \(2\/2\)/u);
  assert.equal(workspace.allowed, true, 'two failures sit below the workspace backstop of three');
  assert.equal(workspace.limits.maxConsecutiveFailures, 3);
  assert.notEqual(chain.limit, workspace.limits.maxConsecutiveFailures, 'the two counters no longer share a number');

  // Raising the chain limit releases the chain and leaves the backstop where it was.
  setExecutionBudget(ws, { maxChainFailures: 3 }, 'test');
  assert.equal(chainBudgetStatus(ws, 'chain-d').allowed, true);
  assert.equal(executionBudgetSnapshot(ws).limits.maxConsecutiveFailures, 3);

  // A third failure elsewhere reaches the backstop while the chain is inside its own limit.
  missionRow({ workspaceId: ws, chainId: 'chain-other', status: 'failed' });
  assert.equal(chainBudgetStatus(ws, 'chain-d').allowed, true);
  assert.equal(executionBudgetSnapshot(ws).allowed, false);
  assert.match(executionBudgetSnapshot(ws).stopReason ?? '', /consecutive failure limit reached \(3\/3\)/u);
});

