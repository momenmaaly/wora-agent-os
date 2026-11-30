/**
 * WORA Personal — owner-readable operational readiness.
 *
 * The report combines the existing durable database, worker heartbeat, lease,
 * budget, research-loop, runtime, browser and model surfaces. It does not probe
 * paid providers and does not claim a capability is working merely because a
 * static catalog entry exists.
 */
import { accessSync, constants, existsSync } from 'node:fs';
import { getOsDb, nowIso } from './db.js';
import { migrationStateIssues, migrationStatus } from './migrations.js';
import { getAutonomyState } from './autonomy.js';
import { operationsControl, continuousTestStatus } from './operations.js';
import { recoveryReport } from './recovery.js';
import { executionBudgetSnapshot } from './execution-budget.js';
import { getExecutionLimits, listMissionLeases, listTaskLeases } from './task-queue.js';
import { getAsiProgram } from './asi-program.js';
import {
  getResearchDailyAdmission, getResearchLoopState, getResearchWorkspaceLease,
  listResearchBacklog, listResearchCycles, listResearchRuns,
} from './research-loop.js';
import { runtimeStatus } from '../runtime/cloud.js';
import { browserAvailability } from '../runtime/browser.js';
import { modelProbeHistory, modelRegistrySnapshot } from './model-registry.js';
import { redactSecrets } from './secrets.js';

export type ReadinessStatus = 'verified' | 'configured-but-unverified' | 'unavailable' | 'disabled';

export interface ReadinessItem {
  id: string;
  label: string;
  required: boolean;
  status: ReadinessStatus;
  summary: string;
  evidence: string[];
  blockers: string[];
  details?: Record<string, unknown>;
}

export interface OperationalReadinessReport {
  schemaVersion: '1.0';
  generatedAt: string;
  workspaceId: string;
  overall: 'ready' | 'degraded' | 'blocked';
  control: 'running' | 'paused' | 'stopped';
  counts: Record<ReadinessStatus, number>;
  items: ReadinessItem[];
  ownerActions: string[];
  limitations: string[];
}

function item(input: ReadinessItem): ReadinessItem {
  return input;
}

function safeMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500);
}

function databaseItem(workspaceId: string): ReadinessItem {
  const dbPath = process.env['WORA_OS_DB'] ?? 'data/wora-os.db';
  const fileBacked = dbPath !== ':memory:';
  try {
    const db = getOsDb();
    const quickRow = db.prepare('PRAGMA quick_check').get() as Record<string, unknown> | undefined;
    const quickCheck = String(quickRow ? Object.values(quickRow)[0] : 'unknown');
    const migrations = migrationStatus(db);
    const issues = migrationStateIssues(db);
    const exists = fileBacked ? existsSync(dbPath) : false;
    let writable = false;
    if (exists) {
      try { accessSync(dbPath, constants.R_OK | constants.W_OK); writable = true; } catch { writable = false; }
    }
    const blockers = [
      ...(!fileBacked ? ['The database is in-memory and cannot survive a restart.'] : []),
      ...(fileBacked && !exists ? ['The file-backed database path does not exist.'] : []),
      ...(fileBacked && exists && !writable ? ['The database file is not readable and writable by this process.'] : []),
      ...(quickCheck !== 'ok' ? [`SQLite quick_check returned: ${quickCheck}`] : []),
      ...issues,
    ];
    return item({
      id: 'database', label: 'Durable SQLite store', required: true,
      status: blockers.length ? 'unavailable' : 'verified',
      summary: blockers.length ? 'The durable store is not safe for continuous operation.' : 'File-backed SQLite is readable, writable and migration-consistent.',
      evidence: [
        `path=${dbPath}`, `fileBacked=${fileBacked}`, `exists=${exists}`, `writable=${writable}`,
        `quickCheck=${quickCheck}`, `migrationVersion=${migrations.version}`,
        `pendingMigrations=${migrations.pending.length ? migrations.pending.join(',') : 'none'}`,
      ],
      blockers,
      details: { databasePath: dbPath, fileBacked, exists, writable, quickCheck, migrationVersion: migrations.version, pendingMigrations: migrations.pending, workspaceId },
    });
  } catch (error) {
    return item({
      id: 'database', label: 'Durable SQLite store', required: true, status: 'unavailable',
      summary: 'The durable store could not be read.', evidence: [`path=${dbPath}`],
      blockers: [safeMessage(error)], details: { databasePath: dbPath, workspaceId },
    });
  }
}

function schedulerItem(database: ReadinessItem, workspaceId: string): ReadinessItem {
  try {
    const limits = getExecutionLimits(workspaceId);
    const nowMs = Date.now();
    const missionLeases = listMissionLeases(workspaceId);
    const taskLeases = listTaskLeases(workspaceId);
    const activeMissionLeases = missionLeases.filter((lease) => lease.expiresAt > nowMs).length;
    const activeTaskLeases = taskLeases.filter((lease) => lease.expiresAt > nowMs).length;
    const persistedConfig = Number((getOsDb().prepare("SELECT COUNT(*) AS n FROM os_settings WHERE workspace_id = ? AND key = 'execution_limits'").get(workspaceId) as { n?: number } | undefined)?.n ?? 0) > 0;
    const status: ReadinessStatus = database.status !== 'verified'
      ? 'unavailable'
      : activeMissionLeases + activeTaskLeases > 0
        ? 'verified'
        : 'configured-but-unverified';
    const blockers = status === 'verified'
      ? []
      : status === 'unavailable'
        ? database.blockers
        : ['No unexpired mission or task lease was observed; readable lease tables are not proof that the scheduler is running.'];
    return item({
      id: 'scheduler', label: 'Lease-protected scheduler', required: true, status,
      summary: status === 'verified'
        ? `The scheduler is holding ${activeMissionLeases} active mission lease(s) and ${activeTaskLeases} active task lease(s).`
        : status === 'configured-but-unverified'
          ? 'Scheduler configuration and lease tables are readable, but no live lease proves the scheduler is running.'
          : 'The scheduler depends on the durable store.',
      evidence: [
        `executor=opt-in-durable-worker`, `persistedConfig=${persistedConfig}`,
        `missionLeases=${missionLeases.length}`, `activeMissionLeases=${activeMissionLeases}`,
        `taskLeases=${taskLeases.length}`, `activeTaskLeases=${activeTaskLeases}`,
        `maxConcurrentTasks=${limits.maxConcurrentTasks}`, `leaseTtlMs=${limits.leaseTtlMs}`, `maxAttempts=${limits.maxAttempts}`,
      ],
      blockers,
      details: { limits, persistedConfig, missionLeases: missionLeases.length, taskLeases: taskLeases.length, activeMissionLeases, activeTaskLeases },
    });
  } catch (error) {
    return item({
      id: 'scheduler', label: 'Lease-protected scheduler', required: true, status: 'unavailable',
      summary: 'The scheduler lease state could not be read.', evidence: [], blockers: [safeMessage(error)],
    });
  }
}

function workerItem(database: ReadinessItem, workspaceId: string): ReadinessItem {
  try {
    const continuous = continuousTestStatus(workspaceId);
    const healthy = continuous.healthy;
    const status: ReadinessStatus = healthy ? 'verified' : 'unavailable';
    const evidence = [
      `health=${continuous.health}`, `cycles=${continuous.cycles}`,
      `lastHeartbeatAt=${continuous.lastHeartbeatAt ?? 'never'}`,
      `heartbeatAgeMs=${continuous.heartbeatAgeMs ?? 'unknown'}`,
      `intervalMs=${continuous.expectedIntervalMs}`, `staleAfterMs=${continuous.staleAfterMs}`,
      `durationMs=${continuous.durationMs}`,
    ];
    return item({
      id: 'worker', label: 'Durable worker heartbeat', required: true, status,
      summary: healthy ? `Worker is ${continuous.health} based on its persisted heartbeat.` : 'No healthy worker heartbeat is present.',
      evidence,
      blockers: healthy ? [] : [continuous.notes, ...database.blockers],
      details: { continuous, databaseStatus: database.status },
    });
  } catch (error) {
    return item({
      id: 'worker', label: 'Durable worker heartbeat', required: true, status: 'unavailable',
      summary: 'The worker heartbeat could not be read.', evidence: [], blockers: [safeMessage(error)],
    });
  }
}

function controlItem(workspaceId: string): ReadinessItem {
  try {
    const state = getAutonomyState(workspaceId);
    const control = operationsControl(workspaceId);
    const persisted = Number((getOsDb().prepare('SELECT COUNT(*) AS n FROM os_autonomy_state WHERE workspace_id = ?').get(workspaceId) as { n?: number } | undefined)?.n ?? 0) > 0;
    const status: ReadinessStatus = persisted ? 'verified' : 'configured-but-unverified';
    return item({
      id: 'owner-control', label: 'Owner pause/resume/stop control', required: true, status,
      summary: persisted ? `Persisted control state is ${control}.` : 'No owner control decision has been persisted yet.',
      evidence: [`control=${control}`, `autonomyEnabled=${state.enabled}`, `reason=${state.reason}`, `persisted=${persisted}`],
      blockers: persisted ? [] : ['The owner has not recorded an explicit autonomy decision.'],
      details: { control, enabled: state.enabled, reason: state.reason, persisted },
    });
  } catch (error) {
    return item({
      id: 'owner-control', label: 'Owner pause/resume/stop control', required: true, status: 'unavailable',
      summary: 'The owner control state could not be read.', evidence: [], blockers: [safeMessage(error)],
    });
  }
}

function researchItem(workspaceId: string, autonomyEnabled: boolean): ReadinessItem {
  try {
    const program = getAsiProgram(workspaceId);
    const state = getResearchLoopState(workspaceId);
    const lease = getResearchWorkspaceLease(workspaceId);
    const admission = getResearchDailyAdmission(workspaceId);
    const runs = listResearchRuns(workspaceId, 5);
    const cycles = listResearchCycles(workspaceId, 5);
    const backlog = listResearchBacklog(workspaceId, 200);
    const latestRun = runs[0] ?? null;
    const latestCycle = cycles[0] ?? null;
    const nextCandidate = backlog.find((entry) => entry.status === 'proposed' || entry.status === 'ready') ?? null;
    const blockers: string[] = [];
    if (!program) blockers.push('No ASI research program is bootstrapped.');
    if (!autonomyEnabled) blockers.push('Autonomy is paused or stopped by the owner.');
    if (state.lastError) blockers.push(`Last research error: ${state.lastError.slice(0, 300)}`);
    let status: ReadinessStatus;
    if (!program) status = 'unavailable';
    else if (!autonomyEnabled) status = 'disabled';
    else if (runs.length > 0) status = 'verified';
    else status = 'configured-but-unverified';
    return item({
      id: 'research-loop', label: 'Autonomous research loop', required: true, status,
      summary: status === 'verified'
        ? 'The program has persisted research runs and a readable loop state.'
        : status === 'disabled'
          ? 'The program exists but autonomous research is disabled by the owner.'
          : status === 'configured-but-unverified'
            ? 'The program is bootstrapped but no persisted research run exists yet.'
            : 'No research program exists.',
      evidence: [
        `program=${program ? `${program.id}@v${program.version}:${program.status}` : 'none'}`,
        `cycles=${state.cycles}`, `failures=${state.failures}`,
        `nextCycleAt=${state.nextCycleAt ?? 'none'}`, `lastCycleAt=${state.lastCycleAt ?? 'none'}`,
        `dailyAdmission=${admission.admitted}`, `activeLease=${lease ? `fence=${lease.fencing}:cycle=${lease.cycleId ?? 'none'}` : 'none'}`,
        `runs=${runs.length}`, `cyclesStored=${cycles.length}`,
        `latestRun=${latestRun ? `${latestRun.id}:${latestRun.status}:${latestRun.result}` : 'none'}`,
        `latestCycle=${latestCycle ? `${latestCycle.id}:${latestCycle.status}` : 'none'}`,
        `nextCandidate=${nextCandidate ? nextCandidate.id : 'none'}`,
      ],
      blockers,
      details: {
        program: program ? { id: program.id, version: program.version, status: program.status } : null,
        state: { cycles: state.cycles, failures: state.failures, nextCycleAt: state.nextCycleAt, lastCycleAt: state.lastCycleAt, lastError: state.lastError },
        activeLease: lease ? { cycleId: lease.cycleId, manifestId: lease.manifestId, fencing: lease.fencing, expiresAt: lease.expiresAt } : null,
        dailyAdmission: admission,
        latestRun: latestRun ? { id: latestRun.id, manifestId: latestRun.manifestId, status: latestRun.status, result: latestRun.result, durationMs: latestRun.durationMs } : null,
        latestCycle: latestCycle ? { id: latestCycle.id, status: latestCycle.status, reason: latestCycle.reason, error: latestCycle.error } : null,
        nextCandidate: nextCandidate ? { id: nextCandidate.id, title: nextCandidate.title, suggestedKind: nextCandidate.suggestedKind } : null,
      },
    });
  } catch (error) {
    return item({
      id: 'research-loop', label: 'Autonomous research loop', required: true, status: 'unavailable',
      summary: 'The research loop state could not be read.', evidence: [], blockers: [safeMessage(error)],
    });
  }
}

function budgetItem(workspaceId: string): ReadinessItem {
  try {
    const budget = executionBudgetSnapshot(workspaceId);
    const status: ReadinessStatus = budget.limits.enabled ? 'verified' : 'disabled';
    return item({
      id: 'budget', label: 'Persisted execution budget', required: true, status,
      summary: budget.allowed ? 'Budget enforcement is active and currently allows work.' : 'Budget enforcement is active and currently stopping new autonomous work.',
      evidence: [
        `allowed=${budget.allowed}`, `stopReason=${budget.stopReason ?? 'none'}`,
        `missionsToday=${budget.usage.missionsToday}/${budget.limits.maxMissionsPerDay}`,
        `taskRunsToday=${budget.usage.taskRunsToday}`,
        `tokensToday=${budget.usage.aiTokensToday}/${budget.limits.maxAiTokensPerDay}`,
        `researchRuntimeMinutesToday=${budget.usage.researchRuntimeMinutesToday}/${budget.limits.maxResearchRuntimeMinutesPerDay}`,
        `costUsdToday=${budget.usage.costUsdToday}/${budget.limits.maxCostUsdPerDay}`,
        `consecutiveFailures=${budget.usage.consecutiveFailures}/${budget.limits.maxConsecutiveFailures}`,
      ],
      blockers: budget.stopReason ? [budget.stopReason] : [],
      details: { limits: budget.limits, usage: budget.usage, allowed: budget.allowed },
    });
  } catch (error) {
    return item({
      id: 'budget', label: 'Persisted execution budget', required: true, status: 'unavailable',
      summary: 'The execution budget could not be read.', evidence: [], blockers: [safeMessage(error)],
    });
  }
}

async function runtimeItem(): Promise<ReadinessItem> {
  try {
    const status = await runtimeStatus();
    const operational = status['operational'] === true;
    return item({
      id: 'cloud-runtime', label: 'Isolated cloud runtime', required: false, status: operational ? 'verified' : 'unavailable',
      summary: operational ? 'The selected isolated runtime provider is operational.' : 'No selected cloud runtime provider is operational.',
      evidence: [
        `configured=${String(status['configuredProvider'] ?? 'auto')}`,
        `selected=${String(status['selected'] ?? 'none')}`,
        `operational=${operational}`,
        `isolated=${String(status['isolated'] ?? false)}`,
        `activeSessions=${String(status['activeSessions'] ?? 0)}`,
        `failedSessions=${String(status['failedSessions'] ?? 0)}`,
      ],
      blockers: operational ? [] : [String(status['truth'] ?? 'The cloud runtime is unavailable.')],
      details: { configuredProvider: status['configuredProvider'], selected: status['selected'], isolated: status['isolated'] },
    });
  } catch (error) {
    return item({
      id: 'cloud-runtime', label: 'Isolated cloud runtime', required: false, status: 'unavailable',
      summary: 'The cloud runtime status could not be read.', evidence: [], blockers: [safeMessage(error)],
    });
  }
}

async function browserItem(): Promise<ReadinessItem> {
  try {
    const availability = await browserAvailability();
    return item({
      id: 'browser', label: 'Isolated browser runtime', required: false, status: availability.available ? 'verified' : 'unavailable',
      summary: availability.available ? 'The isolated browser provider is available.' : 'The isolated browser provider is unavailable.',
      evidence: [
        `provider=${availability.provider}`, `isolated=${availability.isolated}`, `sandbox=${availability.sandbox}`,
        `available=${availability.available}`, `executable=${availability.executable ?? 'none'}`,
      ],
      blockers: availability.available ? [] : [availability.reason],
      details: { provider: availability.provider, isolated: availability.isolated, sandbox: availability.sandbox },
    });
  } catch (error) {
    return item({
      id: 'browser', label: 'Isolated browser runtime', required: false, status: 'unavailable',
      summary: 'The browser status could not be read.', evidence: [], blockers: [safeMessage(error)],
    });
  }
}

function modelItem(workspaceId: string): ReadinessItem {
  try {
    const registry = modelRegistrySnapshot();
    const probes = modelProbeHistory(workspaceId, 50);
    const verifiedProbes = probes.filter((probe) => String(probe['status']) === 'verified');
    const verifiedModels = registry.models.filter((model) => model.status === 'verified');
    const configuredProviders = registry.providers.filter((provider) => provider.configured);
    const plannerConfigured = registry.planner.configured;
    const status: ReadinessStatus = plannerConfigured && verifiedModels.length > 0
      ? 'verified'
      : plannerConfigured || configuredProviders.length > 0 || verifiedProbes.length > 0
        ? 'configured-but-unverified'
        : 'unavailable';
    return item({
      id: 'model-provider', label: 'Model provider or deterministic fallback', required: false, status,
      summary: status === 'verified'
        ? 'A configured planner has at least one provider-verified model.'
        : status === 'configured-but-unverified'
          ? 'A model provider is configured but no current discovery has verified it.'
          : 'No model provider is configured; deterministic planning remains available.',
      evidence: [
        `plannerConfigured=${plannerConfigured}`,
        `plannerProvider=${registry.planner.provider ?? 'none'}`,
        `configuredProviders=${configuredProviders.map((provider) => provider.id).join(',') || 'none'}`,
        `verifiedModels=${verifiedModels.length}`,
        `verifiedProbeRecords=${verifiedProbes.length}`,
        `deterministicFallback=${registry.deterministicFallback}`,
      ],
      blockers: status === 'unavailable' ? ['No model endpoint or credential is configured; deterministic fallback is active.'] : [],
      details: { planner: registry.planner, deterministicFallback: registry.deterministicFallback, verifiedModels: verifiedModels.length },
    });
  } catch (error) {
    return item({
      id: 'model-provider', label: 'Model provider or deterministic fallback', required: false, status: 'unavailable',
      summary: 'The model registry could not be read.', evidence: [], blockers: [safeMessage(error)],
    });
  }
}

function backupItem(): ReadinessItem {
  const backupDirectory = process.env['WORA_BACKUP_DIR'] ?? 'backups';
  const exists = existsSync(backupDirectory);
  return item({
    id: 'backup', label: 'Backup and restore verification', required: false,
    status: exists ? 'configured-but-unverified' : 'unavailable',
    summary: exists ? 'A backup directory exists; integrity must be verified by the operator script.' : 'No backup directory is configured or present.',
    evidence: [`backupDirectory=${backupDirectory}`, `exists=${exists}`, 'verification=scripts/alpha-verify-backup.sh'],
    blockers: exists ? ['Backup integrity has not been verified in this report. Run scripts/alpha-verify-backup.sh.'] : ['No backup directory is present.'],
    details: { backupDirectory, exists },
  });
}

function ownerActions(items: ReadinessItem[], control: 'running' | 'paused' | 'stopped'): string[] {
  const actions: string[] = [];
  const byId = new Map(items.map((entry) => [entry.id, entry]));
  const database = byId.get('database');
  if (database?.status === 'unavailable') actions.push('Restore or repair the durable SQLite database before enabling autonomy.');
  const worker = byId.get('worker');
  if (worker?.status === 'unavailable') actions.push('Start the durable worker and verify scripts/alpha-worker-health.sh.');
  const scheduler = byId.get('scheduler');
  if (scheduler?.status === 'configured-but-unverified') actions.push('Observe an active mission or task lease before treating the scheduler as verified; readable lease tables are not live evidence.');
  const research = byId.get('research-loop');
  if (research?.status === 'unavailable') actions.push('Bootstrap the ASI research program before starting the research loop.');
  if (research?.status === 'disabled' || control !== 'running') actions.push('Review the budget, then resume autonomy deliberately when the owner is ready.');
  const budget = byId.get('budget');
  if (budget?.blockers.length) actions.push(`Review the execution budget stop: ${budget.blockers[0]}.`);
  const runtime = byId.get('cloud-runtime');
  if (runtime?.status === 'unavailable') actions.push('Start the isolated cloud runtime or record the degraded local-only mode.');
  const browser = byId.get('browser');
  if (browser?.status === 'unavailable') actions.push('Start the isolated browser runtime if browser work is required.');
  const model = byId.get('model-provider');
  if (model?.status !== 'verified') actions.push('Configure and probe a local model endpoint, or continue with the labeled deterministic fallback.');
  const backup = byId.get('backup');
  if (backup?.status !== 'verified') actions.push('Create a backup and run scripts/alpha-verify-backup.sh before a long soak.');
  return [...new Set(actions)];
}

export async function operationalReadiness(workspaceId: string): Promise<OperationalReadinessReport> {
  const database = databaseItem(workspaceId);
  const scheduler = schedulerItem(database, workspaceId);
  const worker = workerItem(database, workspaceId);
  const ownerControl = controlItem(workspaceId);
  const autonomy = getAutonomyState(workspaceId);
  const research = researchItem(workspaceId, autonomy.enabled);
  const budget = budgetItem(workspaceId);
  const [cloudRuntime, browser, model] = await Promise.all([runtimeItem(), browserItem(), Promise.resolve(modelItem(workspaceId))]);
  const items = [database, scheduler, worker, ownerControl, research, budget, cloudRuntime, browser, model, backupItem()];
  const counts: Record<ReadinessStatus, number> = {
    verified: items.filter((entry) => entry.status === 'verified').length,
    'configured-but-unverified': items.filter((entry) => entry.status === 'configured-but-unverified').length,
    unavailable: items.filter((entry) => entry.status === 'unavailable').length,
    disabled: items.filter((entry) => entry.status === 'disabled').length,
  };
  const required = items.filter((entry) => entry.required);
  const blocked = required.some((entry) => entry.status === 'unavailable');
  const degraded = !blocked && required.some((entry) => entry.status !== 'verified');
  const control = operationsControl(workspaceId);
  const report: OperationalReadinessReport = {
    schemaVersion: '1.0', generatedAt: nowIso(), workspaceId,
    overall: blocked ? 'blocked' : degraded ? 'degraded' : 'ready',
    control, counts, items,
    ownerActions: ownerActions(items, control),
    limitations: [
      'The report reads current persisted state; it does not prove that an external provider will complete a future request.',
      'A configured provider is not marked verified until provider discovery returns it. No paid completion is made by this report.',
      'The scheduler is verified only while an unexpired mission or task lease exists; persisted configuration alone is reported as configured-but-unverified.',
      'Cloud and browser runtimes are optional for deterministic local research but remain unavailable when their probe fails.',
      'Backup integrity requires the operator script; a directory existing is not proof of a restorable backup.',
      `Recovery report: ${JSON.stringify(recoveryReport(workspaceId))}`,
    ],
  };
  return redactSecrets(report).value;
}
