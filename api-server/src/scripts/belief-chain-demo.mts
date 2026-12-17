/**
 * One chain, end to end, on a store built for it: a mission's outcome writes a belief row, a later item with the
 * same signature takes a different route because of that row, and the route line names the row and the number.
 *
 * Nothing is seeded into the belief table. The row in this demonstration is written by finalisation from the first
 * mission's own outcome, and the script asserts the table is empty before that mission runs. The control is a second
 * workspace in the same store: the belief is keyed by workspace, so the same repair objective there reads no row and
 * takes the default route, which is what makes the difference attributable to the row rather than to the objective.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = mkdtempSync(path.join(os.tmpdir(), 'wora-belief-chain-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_OS_DB'] = path.join(ROOT, 'wora-os.db');
process.env['WORA_WORKSPACE'] = path.join(ROOT, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { getOsDb } = await import('../os/db.js');
const { addMemory } = await import('../os/memory.js');
const { registerMasterMission, missionRuntimeTick } = await import('../os/mission-runtime.js');

const traced: string[] = [];
const realLog = console.log.bind(console);
console.log = (...args: unknown[]) => { traced.push(args.map(String).join(' ')); realLog(...args); };

const db = getOsDb();
const beliefRows = () => db.prepare('SELECT signature, n_support, n_refute, expected_success, last_mission_id, writer FROM belief_measured ORDER BY signature').all() as Array<Record<string, unknown>>;

const RUN1 = 'Summarize the engineering change log for the release and list its open questions';
const RUN2 = 'Repair the failing check: the billing test does not pass. Make the failing check pass.';

function master(ws: string, key: string, title: string, item: { objective: string; kind: 'engineering' }) {
  return registerMasterMission(ws, {
    key, title, objective: `Belief chain demonstration for ${key}.`,
    objectives: [{ title: 'One', milestones: [{ title: 'All' }], backlog: [{ ...item, title: key, priority: 10 }] }],
  }, 'demo');
}

/* The store is filled to the shape the live one has (block 57: 155 missions, 218 backlog items) before the chain
   runs, so the chain is demonstrated inside a populated store rather than an empty one. Nothing here touches
   belief_measured: the point of the demonstration is that its only row comes from a mission's outcome. */
const SEED_WS = 'belief-chain-seed';
const seedMaster = registerMasterMission(SEED_WS, {
  key: 'belief-chain-seed', title: 'Seed store', objective: 'Fill the store to the shape of the live one.',
  objectives: [{ title: 'Seed', milestones: [{ title: 'All' }], backlog: Array.from({ length: 150 }, (_, index) => ({
    title: `seed-${index}`, objective: `Seed backlog item ${index} for the belief chain demonstration.`,
    kind: (['research', 'engineering', 'verification', 'operations'] as const)[index % 4], priority: 100 + index,
  })) }],
}, 'demo');
{
  const seedDb = getOsDb();
  const now = new Date().toISOString();
  const insert = seedDb.prepare(`INSERT INTO os_missions (id, workspace_id, objective, status, outcome_status, requested_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'mission-runtime', ?, ?)`);
  for (let i = 0; i < 150; i += 1) {
    insert.run(`msn_seed${String(i).padStart(6, '0')}`, SEED_WS, `Seed mission ${i}`, i % 5 === 0 ? 'failed' : 'completed', i % 5 === 0 ? 'degraded' : 'unverified', now, now);
  }
}
const WS = 'belief-chain-demo';
addMemory({ workspaceId: WS, scope: 'workspace', content: 'quarterly revenue reconciliation procedure for the finance close', actor: 'user' });
addMemory({ workspaceId: WS, scope: 'workspace', content: 'failing check reproduction notes for the repair of the billing test', actor: 'user' });

const before = beliefRows();

/* Run 1: a non-repair engineering item. Default route is deterministic; its outcome is the only thing that will
   write a row. */
const m1 = master(WS, 'chain-run1', 'Chain run 1', { objective: RUN1, kind: 'engineering' });
const tick1 = await missionRuntimeTick({ workspaceId: WS, masterId: m1.id, actor: 'demo', execute: true });
const afterRun1 = beliefRows();
const mission1 = db.prepare('SELECT id, status, outcome_status, summary FROM os_missions WHERE id = ?').get(tick1.missionId ?? '') as Record<string, unknown> | undefined;
const plan1 = tick1.missionId
  ? db.prepare('SELECT planner FROM os_plan_versions WHERE mission_id = ? ORDER BY version DESC LIMIT 1').get(tick1.missionId) as { planner?: string } | undefined
  : undefined;

/* Run 2: a repair item of the same kind and the same evidence class, so the same signature. */
const m2 = master(WS, 'chain-run2', 'Chain run 2', { objective: RUN2, kind: 'engineering' });
const tick2 = await missionRuntimeTick({ workspaceId: WS, masterId: m2.id, actor: 'demo', execute: false });

/* Control: the same repair objective in a workspace with no belief rows. Same store, same code, different key. */
const WS2 = 'belief-chain-control';
addMemory({ workspaceId: WS2, scope: 'workspace', content: 'failing check reproduction notes for the repair of the billing test', actor: 'user' });
const m3 = master(WS2, 'chain-control', 'Chain control', { objective: RUN2, kind: 'engineering' });
const tick3 = await missionRuntimeTick({ workspaceId: WS2, masterId: m3.id, actor: 'demo', execute: false });

/* Run 3: another produce item of the same kind and evidence class, so the same key run 1 wrote under. The row is
   found and read; whether it changes anything is a separate question from whether it is visible. */
const m4 = master(WS, 'chain-run3', 'Chain run 3', { objective: 'Summarize the supplier onboarding checklist and list its open questions', kind: 'engineering' });
const tick4 = await missionRuntimeTick({ workspaceId: WS, masterId: m4.id, actor: 'demo', execute: false });

const routeLines = traced.filter((line) => line.startsWith('ROUTE '));
const parseRoute = (line: string | undefined) => (line ? JSON.parse(line.slice(6)) as Record<string, unknown> : null);
const routes = routeLines.map(parseRoute);

const storeShape = {
  missions: (db.prepare('SELECT COUNT(*) AS n FROM os_missions').get() as { n: number }).n,
  backlog: (db.prepare('SELECT COUNT(*) AS n FROM os_master_mission_backlog').get() as { n: number }).n,
  belief_rows: (db.prepare('SELECT COUNT(*) AS n FROM belief_measured').get() as { n: number }).n,
};
const report: Record<string, unknown> = {
  store_shape_at_end: storeShape,
  seed_master: seedMaster.id,
  belief_rows_before_run1: before,
  run1: {
    mission_id: tick1.missionId ?? null,
    action: tick1.action,
    mission: mission1 ? { status: mission1['status'], outcome_status: mission1['outcome_status'] } : null,
    plan_source: plan1?.planner ? (JSON.parse(plan1.planner) as { source?: string }).source ?? null : null,
    route: routes[0] ?? null,
  },
  belief_rows_after_run1: afterRun1,
  run2: {
    action: tick2.action,
    reason: tick2.reason ?? null,
    mission_id: tick2.missionId ?? null,
    route: routes[1] ?? null,
  },
  run3_same_key: {
    action: tick4.action,
    reason: tick4.reason ?? null,
    mission_id: tick4.missionId ?? null,
    route: routes[3] ?? null,
  },
  control: {
    action: tick3.action,
    reason: tick3.reason ?? null,
    mission_id: tick3.missionId ?? null,
    route: routes[2] ?? null,
  },
};
report['keys'] = {
  written_by_run1: afterRun1.map((row) => String(row['signature'])),
  looked_for_by_run2: (routes[1]?.['belief'] as Record<string, unknown> | null)?.['signature'] ?? null,
  looked_for_by_control: (routes[2]?.['belief'] as Record<string, unknown> | null)?.['signature'] ?? null,
  looked_for_by_run3: (routes[3]?.['belief'] as Record<string, unknown> | null)?.['signature'] ?? null,
};
report['chain'] = {
  row_written_by_finalisation: before.length === 0 && afterRun1.length === 1 && String(afterRun1[0]?.['writer']) === 'finalisation',
  row_matches_run1: String(afterRun1[0]?.['last_mission_id'] ?? '') === String(tick1.missionId ?? ''),
  same_signature: (routes[1]?.['belief'] as Record<string, unknown> | null)?.['signature'] === (routes[0]?.['belief'] as Record<string, unknown> | null)?.['signature'],
  belief_acted_on_run2: (routes[1]?.['belief'] as Record<string, unknown> | null)?.['acted'] === true,
  route_changed_vs_control: routes[1]?.['route'] !== routes[2]?.['route'],
  same_key_row_found_for_run3: (routes[3]?.['belief'] as Record<string, unknown> | null)?.['decisionSource'] === 'measured',
  run3_row_changed_the_route: (routes[3]?.['belief'] as Record<string, unknown> | null)?.['acted'] === true,
  control_decision_source: (routes[2]?.['belief'] as Record<string, unknown> | null)?.['decisionSource'] ?? null,
};

writeFileSync(process.argv[2] ?? '/tmp/belief-chain.json', `${JSON.stringify(report, null, 2)}\n`);
realLog(JSON.stringify(report['chain']));
realLog(JSON.stringify({ run1_route: routes[0], run2_route: routes[1], control_route: routes[2] }, null, 1));
rmSync(ROOT, { recursive: true, force: true });
process.exit(0);
