/**
 * Boot an isolated application read path against a restored WORA database.
 *
 * The backup verifier sets WORA_OS_DB and WORA_WORKSPACE to an extracted
 * temporary directory, then runs this process. It uses the real application
 * modules and never contacts a provider or starts a server.
 */
process.env['WORA_OS_ROLE'] = process.env['WORA_OS_ROLE'] ?? 'worker';

const { getOsDb, resetOsDbForTests } = await import('../os/db.js');
const { operationalReadiness } = await import('../os/operational-readiness.js');
const { operationsSnapshot } = await import('../os/operations.js');
const { executionBudgetSnapshot } = await import('../os/execution-budget.js');
const { recoveryReport } = await import('../os/recovery.js');
const { redactSecrets } = await import('../os/secrets.js');

const db = getOsDb();
const requestedWorkspace = process.env['WORA_BACKUP_WORKSPACE_ID'] ?? process.argv[2] ?? '';
const workspaceId = requestedWorkspace || String(
  (db.prepare("SELECT workspace_id FROM os_missions ORDER BY created_at DESC LIMIT 1").get() as { workspace_id?: string } | undefined)?.workspace_id
  ?? (db.prepare("SELECT workspace_id FROM os_research_runs ORDER BY created_at DESC LIMIT 1").get() as { workspace_id?: string } | undefined)?.workspace_id
  ?? (db.prepare("SELECT workspace_id FROM os_settings ORDER BY updated_at DESC LIMIT 1").get() as { workspace_id?: string } | undefined)?.workspace_id
  ?? 'backup-verification',
);

const failures: string[] = [];
const quick = db.prepare('PRAGMA quick_check').get() as Record<string, unknown> | undefined;
const quickCheck = String(quick ? Object.values(quick)[0] : 'unknown');
if (quickCheck !== 'ok') failures.push(`quick_check=${quickCheck}`);

const readiness = await operationalReadiness(workspaceId);
const operations = operationsSnapshot(workspaceId);
const budget = executionBudgetSnapshot(workspaceId);
const recovery = recoveryReport(workspaceId);
const databaseItem = readiness.items.find((entry) => entry.id === 'database');
if (!databaseItem || databaseItem.status === 'unavailable') failures.push(`database readiness=${databaseItem?.status ?? 'missing'}: ${databaseItem?.blockers.join('; ') ?? 'missing item'}`);
if (!operations.generatedAt || !operations.control) failures.push('operations snapshot is missing control state');
if (!budget.limits || !budget.usage) failures.push('execution budget snapshot is incomplete');
if (!recovery || typeof recovery !== 'object') failures.push('recovery report is unreadable');

const result = {
  ok: failures.length === 0,
  workspaceId,
  databaseStatus: databaseItem?.status ?? 'missing',
  overall: readiness.overall,
  control: operations.control,
  quickCheck,
  migrationVersion: Number((db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined)?.user_version ?? 0),
  counts: {
    missions: Number((db.prepare('SELECT COUNT(*) AS n FROM os_missions').get() as { n?: number } | undefined)?.n ?? 0),
    tasks: Number((db.prepare('SELECT COUNT(*) AS n FROM os_tasks').get() as { n?: number } | undefined)?.n ?? 0),
    artifacts: Number((db.prepare('SELECT COUNT(*) AS n FROM os_artifacts').get() as { n?: number } | undefined)?.n ?? 0),
    researchRuns: Number((db.prepare('SELECT COUNT(*) AS n FROM os_research_runs').get() as { n?: number } | undefined)?.n ?? 0),
    researchCycles: Number((db.prepare('SELECT COUNT(*) AS n FROM os_research_cycles').get() as { n?: number } | undefined)?.n ?? 0),
  },
  operations: {
    scheduler: operations.scheduler.ticks.liveness,
    latestSchedulerTick: operations.scheduler.ticks.latest?.id ?? null,
    workerHealth: operations.continuous.health,
    researchLatestRun: operations.research.latestRun?.id ?? null,
  },
  budget: { allowed: budget.allowed, stopReason: budget.stopReason, usage: budget.usage },
  recovery,
  failures,
};
console.log(JSON.stringify(redactSecrets(result).value, null, 2));
db.close();
resetOsDbForTests();
if (failures.length) process.exit(1);
