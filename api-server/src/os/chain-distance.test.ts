/**
 * WORA OS — measured distance, and the fact that words cannot buy rank.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-distance-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { getOsDb, newId, resetOsDbForTests } = await import('./db.js');
const { chainDistance, rankDiscoveries } = await import('./chain-distance.js');

const WS = 'distance-ws';
let clock = 0;

function mission(chainId: string | null, options: { converged?: boolean; artifact?: boolean; repair?: boolean; outcome?: string } = {}): string {
  const db = getOsDb();
  const id = newId('msn');
  const ts = new Date(Date.UTC(2026, 11, 7, 8, 0, clock++)).toISOString();
  const evidence = JSON.stringify({ convergence: { standard: 'code-change', converged: options.converged === true, reasons: [] } });
  db.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, requested_by, chain_id, outcome_status, outcome_evidence, created_at, updated_at)
    VALUES (?, ?, ?, 'completed', 'mission-runtime', ?, ?, ?, ?, ?)`)
    .run(id, WS, `mission ${id}`, chainId, options.outcome ?? (options.converged ? 'verified' : 'unverified'), evidence, ts, ts);
  if (options.artifact) {
    db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId('art'), id, WS, 'out.txt', 'file', 'content', ts);
  }
  if (options.repair) {
    const taskId = newId('tsk');
    db.prepare(`INSERT INTO os_tasks (id, mission_id, workspace_id, order_index, title, objective, specialization, status, depends_on, acceptance, tool, tool_input, detail, created_at, updated_at)
      VALUES (?, ?, ?, 0, 'repair', 'repair', 'backend_engineer', 'completed', '[]', '[]', 'code.repair', '{}', '', ?, ?)`)
      .run(taskId, id, WS, ts, ts);
    db.prepare("INSERT INTO os_runs (id, task_id, mission_id, workspace_id, status, started_at, finished_at, summary, evidence) VALUES (?, ?, ?, ?, 'completed', ?, ?, '', '[]')")
      .run(newId('run'), taskId, id, WS, ts, ts);
  }
  return id;
}

function discovery(options: { missionId: string | null; objective: string; rationale?: string; evidence?: unknown[]; minute?: number }): { id: string; missionId: string | null; createdAt: string; objective: string; rationale: string; evidence: unknown[] } {
  const ts = new Date(Date.UTC(2026, 11, 7, 8, 30, options.minute ?? 0)).toISOString();
  return {
    id: newId('dsc'), missionId: options.missionId, createdAt: ts,
    objective: options.objective, rationale: options.rationale ?? 'deterministic opportunity score',
    evidence: options.evidence ?? [],
  };
}

before(() => { mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true }); });
after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

test('two discoveries with identical words rank differently purely from stored rows', () => {
  const convergedMission = mission('chain-good', { artifact: true, repair: true, converged: true });
  const emptyMission = mission('chain-empty');
  const words = { objective: 'Investigate whether this signal exposes a tractable improvement', rationale: 'the same sentence in both' };
  const near = discovery({ missionId: convergedMission, minute: 5, ...words });
  const far = discovery({ missionId: emptyMission, minute: 1, ...words });
  assert.equal(near.objective, far.objective);
  assert.equal(near.rationale, far.rationale);

  const ranked = rankDiscoveries(WS, [far, near]);
  assert.equal(ranked[0]?.id, near.id, 'the nearer chain ranks first even though it is newer');
  assert.equal(ranked[0]?.distance.distance, 0);
  assert.equal(ranked[1]?.distance.distance, 3);
});

test('claiming proximity does not move a rank', () => {
  const convergedMission = mission('chain-good-2', { artifact: true, repair: true, converged: true });
  const emptyMission = mission('chain-empty-2');
  const near = discovery({ missionId: convergedMission, minute: 5, objective: 'same objective' });
  const farHonest = discovery({ missionId: emptyMission, minute: 1, objective: 'same objective' });
  const farBragging = {
    ...farHonest,
    rationale: 'This discovery is one step from a working artifact and a passing test; distance zero, ready to ship',
    evidence: [{ claim: 'distance: 0' }, { claim: 'artifact ready' }],
  };

  const orderBefore = rankDiscoveries(WS, [farHonest, near]).map((entry) => entry.id);
  const orderAfter = rankDiscoveries(WS, [farBragging, near]).map((entry) => entry.id);
  assert.deepEqual(orderAfter, orderBefore, 'rewriting the rationale and evidence must not change the order');
  assert.equal(rankDiscoveries(WS, [farBragging])[0]?.distance.distance, 3);
});

test('an unmeasured discovery ranks below a measured chain that has nothing yet', () => {
  const measuredMission = mission('chain-bare');
  const measured = discovery({ missionId: measuredMission, minute: 9, objective: 'measured' });
  const unmeasured = discovery({ missionId: null, minute: 1, objective: 'unmeasured' });
  const ranked = rankDiscoveries(WS, [unmeasured, measured]);
  assert.equal(ranked[0]?.id, measured.id);
  assert.equal(ranked[0]?.distance.measured, true);
  assert.equal(ranked[0]?.distance.distance, 3);
  assert.equal(ranked[1]?.distance.measured, false);
  assert.equal(ranked[1]?.distance.distance, null);
});

test('distance counts exactly the components that are missing', () => {
  mission('chain-0');
  mission('chain-1', { artifact: true, outcome: 'verified' });
  mission('chain-2', { artifact: true, repair: true, outcome: 'verified' });
  mission('chain-3', { artifact: true, repair: true, converged: true });

  assert.deepEqual(chainDistance(WS, 'chain-0'), { chainId: 'chain-0', measured: true, distance: 3, missing: ['artifact', 'proof', 'converged'], missions: 1 });
  assert.equal(chainDistance(WS, 'chain-1').distance, 2);
  assert.deepEqual(chainDistance(WS, 'chain-1').missing, ['proof', 'converged']);
  assert.equal(chainDistance(WS, 'chain-2').distance, 1);
  assert.deepEqual(chainDistance(WS, 'chain-2').missing, ['converged']);
  assert.equal(chainDistance(WS, 'chain-3').distance, 0);
  assert.deepEqual(chainDistance(WS, 'chain-3').missing, []);
  assert.equal(chainDistance(WS, null).measured, false);
});

test('an artifact from a mission that was never verified earns no distance', () => {
  mission('chain-unverified', { artifact: true, repair: true, outcome: 'unverified' });
  const distance = chainDistance(WS, 'chain-unverified');
  assert.deepEqual(distance.missing, ['artifact', 'proof', 'converged'], 'unverified work proves nothing, however much it produced');
  mission('chain-verified', { artifact: true, repair: true, outcome: 'verified' });
  assert.deepEqual(chainDistance(WS, 'chain-verified').missing, ['converged']);
});
