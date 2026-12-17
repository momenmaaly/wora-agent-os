/* One item, one path. Run twice per item from shadow-fidelity.mts: `real` creates the mission and executes it
   in its own store, `shadow` executes the same mission in a copy. Separate processes, because the shadow route's
   whole claim is that a copy is an independent run. */
import { cpSync, copyFileSync, existsSync, mkdirSync, readdirSync, lstatSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const arg = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1]! : ''; };
const MODE = arg('mode');
const DIR = arg('dir');
const INDEX = Number(arg('index'));
const OUT = arg('out');

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_ROLE'] = 'worker';
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';

const { getOsDb, resetOsDbForTests } = await import('../os/db.js');
const { addMemory } = await import('../os/memory.js');
const { registerMasterMission, missionRuntimeTick } = await import('../os/mission-runtime.js');
const { executeMission } = await import('../os/orchestrator.js');
const { openTaskToolInput } = await import('../security/task-fields.js');

const OBJECTIVES: Array<{ kind: 'research' | 'engineering' | 'verification' | 'operations'; objective: string }> = [
  { kind: 'research', objective: 'Summarize the quarterly revenue reconciliation procedure for the finance close' },
  { kind: 'research', objective: 'Summarize the supplier onboarding checklist and list its open questions' },
  { kind: 'research', objective: 'Compare the two incident retrospectives and extract the shared root cause' },
  { kind: 'engineering', objective: 'Compute descriptive statistics for [12, 15, 11, 18, 14, 13, 16] and record the result' },
  { kind: 'engineering', objective: 'Compute descriptive statistics for [3, 9, 27, 81, 243] and record the result' },
  { kind: 'verification', objective: 'Verify the release notes against the shipped changelog and record any gap' },
  { kind: 'operations', objective: 'Record the weekly operations summary in shared memory' },
  { kind: 'research', objective: 'Extract the acceptance criteria from the billing migration brief' },
  { kind: 'research', objective: 'Extract the open risks from the vendor security questionnaire' },
  { kind: 'engineering', objective: 'Compute descriptive statistics for [100, 250, 175, 90] and record the result' },
  { kind: 'verification', objective: 'Verify the migration checklist is complete and record the missing items' },
  { kind: 'operations', objective: 'Summarize the on-call handover notes for the week' },
  { kind: 'research', objective: 'Summarize the customer feedback digest for the support review' },
  { kind: 'engineering', objective: 'Compute descriptive statistics for [7, 7, 8, 9, 13] and record the result' },
  { kind: 'research', objective: 'Summarize the data retention policy and list its exceptions' },
  { kind: 'verification', objective: 'Verify the runbook matches the deployed procedure and record the differences' },
  { kind: 'operations', objective: 'Summarize the capacity review notes for the infrastructure meeting' },
  { kind: 'research', objective: 'Extract the decisions from the architecture review minutes' },
  { kind: 'engineering', objective: 'Compute descriptive statistics for [42, 17, 8, 99, 23, 61] and record the result' },
  { kind: 'research', objective: 'Summarize the procurement exceptions report and list its owners' },
];

/* A second set whose plans touch the workspace, so the copy is actually exercised: a plan that only reads and
   summarises cannot tell a faithful copy from an empty one. */
const WRITE_OBJECTIVES: Array<{ kind: 'research' | 'engineering' | 'verification' | 'operations'; objective: string }> = [
  { kind: 'engineering', objective: 'Create a file named notes-alpha.txt containing the exact text alpha-ok' },
  { kind: 'engineering', objective: 'Create a file named notes-beta.txt containing the exact text beta-ok' },
  { kind: 'engineering', objective: 'Create a file named summary-gamma.md containing the word gamma' },
  { kind: 'research', objective: 'Create a file named digest-delta.txt containing the word delta and list it' },
  { kind: 'engineering', objective: 'Create a small script that sorts a list and write it to a file named sort-epsilon.txt' },
  { kind: 'verification', objective: 'Create a file named check-zeta.txt containing the word zeta, then prove it exists by listing it' },
  { kind: 'operations', objective: 'Create a file named ops-eta.txt containing the weekly operations note' },
  { kind: 'engineering', objective: 'Create a file named notes-theta.txt containing the exact text theta-ok' },
  { kind: 'research', objective: 'Create a file named digest-iota.txt containing the word iota' },
  { kind: 'engineering', objective: 'Create a file named notes-kappa.txt containing the exact text kappa-ok' },
];
/* A third set whose plan writes to the workspace and runs a command in it, which is the only shape that can tell
   a faithful copy from an empty one. */
const WEBAPP_OBJECTIVES: Array<{ kind: 'engineering'; objective: string }> = [
  { kind: 'engineering', objective: 'Build a working web application with a tested API that lists invoices' },
  { kind: 'engineering', objective: 'Build a working web application with a tested API that lists customers' },
  { kind: 'engineering', objective: 'Create a small web app that lists purchase orders and has a test' },
  { kind: 'engineering', objective: 'Create a small web app that lists shipments and has a test' },
  { kind: 'engineering', objective: 'Build a working web application with a tested API that lists suppliers' },
  { kind: 'engineering', objective: 'Create a small web app that lists tickets and has a test' },
];
const setArg = arg('set');
const SET = setArg === 'writes' ? WRITE_OBJECTIVES : setArg === 'webapp' ? WEBAPP_OBJECTIVES : OBJECTIVES;

const ws = `shadow-fidelity-${INDEX}`;
const realDb = path.join(DIR, 'real', 'wora-os.db');
const realWs = path.join(DIR, 'real', 'workspace');
const shadowDb = path.join(DIR, 'shadow', 'wora-os.db');
const shadowWs = path.join(DIR, 'shadow', 'workspace');

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

function planOf(workspaceId: string, missionId: string) {
  const db = getOsDb();
  const rows = db.prepare('SELECT id, tool, tool_input, order_index FROM os_tasks WHERE mission_id = ? ORDER BY order_index').all(missionId) as Array<Record<string, unknown>>;
  const pv = db.prepare('SELECT planner FROM os_plan_versions WHERE mission_id = ? ORDER BY version DESC LIMIT 1').get(missionId) as { planner?: string } | undefined;
  const tasks = rows.map((row) => ({
    tool: (row['tool'] as string | null) ?? null,
    order: Number(row['order_index']),
    input: openTaskToolInput<Record<string, unknown>>(workspaceId, String(row['id']), String(row['tool_input']), {}),
  }));
  return { tasks, hash: sha(tasks), source: pv?.planner ? (JSON.parse(pv.planner) as { source?: string }).source ?? null : null };
}

function outcomeOf(missionId: string) {
  const db = getOsDb();
  const mission = db.prepare('SELECT status, outcome_status, summary FROM os_missions WHERE id = ?').get(missionId) as { status: string; outcome_status: string; summary: string } | undefined;
  const tasks = db.prepare('SELECT status FROM os_tasks WHERE mission_id = ? ORDER BY order_index').all(missionId) as Array<{ status: string }>;
  return { status: String(mission?.status ?? 'missing'), outcome: String(mission?.outcome_status ?? 'missing'), tasks: tasks.map((t) => t.status), note: String(mission?.summary ?? '').slice(0, 140) };
}

function symlinks(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const info = lstatSync(full);
    if (info.isSymbolicLink()) out.push(full);
    else if (info.isDirectory()) symlinks(full, out);
  }
  return out;
}

if (MODE === 'real') {
  mkdirSync(realWs, { recursive: true });
  process.env['WORA_OS_DB'] = realDb;
  process.env['WORA_WORKSPACE'] = realWs;
  resetOsDbForTests();
  addMemory({ workspaceId: ws, scope: 'workspace', content: 'quarterly revenue reconciliation procedure for the finance close', actor: 'user' });
  addMemory({ workspaceId: ws, scope: 'workspace', content: 'supplier onboarding checklist with open questions', actor: 'user' });
  const spec = SET[INDEX]!;
  const master = registerMasterMission(ws, {
    key: `shadow-fidelity-${INDEX}`,
    title: `Shadow fidelity ${INDEX}`,
    objective: `Validate shadow fidelity for case ${INDEX}.`,
    objectives: [{ title: 'One', milestones: [{ title: 'All' }], backlog: [{ title: spec.kind, objective: spec.objective, kind: spec.kind, priority: 10 }] }],
  }, 'probe');
  const tick = await missionRuntimeTick({ workspaceId: ws, masterId: master.id, actor: 'probe', execute: false });
  const missionId = tick.missionId;
  if (!missionId) {
    writeFileSync(OUT, `${JSON.stringify({ index: INDEX, skipped: tick.action }, null, 2)}\n`);
    process.exit(0);
  }
  const plan = planOf(ws, missionId);

  mkdirSync(path.join(DIR, 'shadow'), { recursive: true });
  /* WAL mode: the main file is not the whole store until it is checkpointed. The -shm file is a shared-memory
     index and is not copied; SQLite rebuilds it, and a stale copy fails with a SQL logic error. */
  getOsDb().exec('PRAGMA wal_checkpoint(TRUNCATE)');
  copyFileSync(realDb, shadowDb);
  for (const suffix of ['-wal', '-shm']) if (existsSync(`${shadowDb}${suffix}`)) rmSync(`${shadowDb}${suffix}`, { force: true });
  cpSync(realWs, shadowWs, {
    recursive: true,
    filter: (file) => !/(?:^|\/)(?:node_modules|\.git|\.repairs|\.engineering)(?:\/|$)/u.test(file.slice(realWs.length)),
  });

  const realRoot = realpathSync(path.join(DIR, 'real'));
  const shadowRoot = realpathSync(path.join(DIR, 'shadow'));
  const isolation = {
    nested: shadowRoot.startsWith(`${realRoot}${path.sep}`) || realRoot.startsWith(`${shadowRoot}${path.sep}`),
    same_store_inode: statSync(realDb).ino === statSync(shadowDb).ino,
    symlink_leaks: symlinks(shadowWs).filter((link) => { try { return realpathSync(link).startsWith(realRoot); } catch { return true; } }).length,
  };

  const runsBefore = (getOsDb().prepare('SELECT COUNT(*) AS n FROM os_runs').get() as { n: number }).n;
  await executeMission(missionId, 'shadow-probe');
  const real = outcomeOf(missionId);
  const runsAfter = (getOsDb().prepare('SELECT COUNT(*) AS n FROM os_runs').get() as { n: number }).n;

  writeFileSync(OUT, `${JSON.stringify({ index: INDEX, item: spec.objective, kind: spec.kind, mission_id: missionId, plan_hash: plan.hash, plan_source: plan.source, tools: [...new Set(plan.tasks.map((t) => t.tool))], real, isolation, real_runs_before: runsBefore, real_runs_after: runsAfter }, null, 2)}\n`);
  process.exit(0);
}

if (MODE === 'shadow') {
  process.env['WORA_OS_DB'] = shadowDb;
  process.env['WORA_WORKSPACE'] = shadowWs;
  resetOsDbForTests();
  const real = JSON.parse((await import('node:fs')).readFileSync(OUT.replace('shadow.json', 'real.json'), 'utf8')) as { mission_id: string; plan_hash: string };
  const plan = planOf(ws, real.mission_id);
  const runsBefore = (getOsDb().prepare('SELECT COUNT(*) AS n FROM os_runs').get() as { n: number }).n;
  await executeMission(real.mission_id, 'shadow-probe');
  const shadow = outcomeOf(real.mission_id);
  const runsAfter = (getOsDb().prepare('SELECT COUNT(*) AS n FROM os_runs').get() as { n: number }).n;
  writeFileSync(OUT, `${JSON.stringify({ index: INDEX, mission_id: real.mission_id, plan_hash: plan.hash, plan_identical: plan.hash === real.plan_hash, shadow, shadow_runs_before: runsBefore, shadow_runs_after: runsAfter }, null, 2)}\n`);
  process.exit(0);
}

throw new Error(`unknown mode ${MODE}`);
