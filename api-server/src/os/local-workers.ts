/**
 * Durable local-worker command channel.
 *
 * A paired owner device polls for jobs with its one-time device token. Jobs are
 * capability-gated, leased, persisted and returned to the central task record.
 * The cloud service never invents local results when no worker is connected.
 */
import { getOsDb, newId, nowIso, audit, parseJson } from './db.js';
import { LOCAL_PROTOCOL_VERSION, authenticateDevice, findDeviceById, listDevices, normalizeCapabilities, type DeviceRecord, type LocalCapability } from './governance.js';
import { redactSecrets } from './secrets.js';

export type LocalJobStatus = 'queued' | 'claimed' | 'completed' | 'failed' | 'expired';

export interface LocalJob {
  id: string; workspaceId: string; deviceId: string; missionId: string | null; taskId: string | null;
  tool: string; input: Record<string, unknown>; requiredCapabilities: LocalCapability[];
  status: LocalJobStatus; leaseExpiresAt: number | null; attempts: number;
  output: unknown; error: string; logs: unknown[]; artifactIds: string[];
  createdAt: string; updatedAt: string; startedAt: string | null; finishedAt: string | null;
}

const DEFAULT_LEASE_MS = 60_000;

function event(workspaceId: string, jobId: string, deviceId: string, kind: string, detail: Record<string, unknown> = {}): void {
  getOsDb().prepare('INSERT INTO os_local_job_events (id, workspace_id, job_id, device_id, kind, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(newId('lje'), workspaceId, jobId, deviceId, kind, JSON.stringify(redactSecrets(detail).value).slice(0, 20_000), nowIso());
}

function rowToJob(row: Record<string, string | number | null>): LocalJob {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), deviceId: String(row['device_id']),
    missionId: row['mission_id'] == null ? null : String(row['mission_id']),
    taskId: row['task_id'] == null ? null : String(row['task_id']),
    tool: String(row['tool']), input: parseJson<Record<string, unknown>>(String(row['input'] ?? '{}'), {}),
    requiredCapabilities: normalizeCapabilities(parseJson(String(row['required_capabilities'] ?? '[]'), [])),
    status: String(row['status']) as LocalJobStatus,
    leaseExpiresAt: row['lease_expires_at'] == null ? null : Number(row['lease_expires_at']),
    attempts: Number(row['attempts'] ?? 0),
    output: row['output'] == null ? null : parseJson(String(row['output']), null),
    error: String(row['error'] ?? ''), logs: parseJson(String(row['logs'] ?? '[]'), []), artifactIds: parseJson(String(row['artifact_ids'] ?? '[]'), []),
    createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
    startedAt: row['started_at'] == null ? null : String(row['started_at']),
    finishedAt: row['finished_at'] == null ? null : String(row['finished_at']),
  };
}

export function getLocalJob(workspaceId: string, jobId: string): LocalJob | null {
  const row = getOsDb().prepare('SELECT * FROM os_local_jobs WHERE workspace_id = ? AND id = ?').get(workspaceId, jobId) as Record<string, string | number | null> | undefined;
  return row ? rowToJob(row) : null;
}

export function listLocalJobs(workspaceId: string, filter: { deviceId?: string; missionId?: string; taskId?: string; limit?: number } = {}): LocalJob[] {
  const clauses = ['workspace_id = ?']; const values: Array<string | number> = [workspaceId];
  if (filter.deviceId) { clauses.push('device_id = ?'); values.push(filter.deviceId); }
  if (filter.missionId) { clauses.push('mission_id = ?'); values.push(filter.missionId); }
  if (filter.taskId) { clauses.push('task_id = ?'); values.push(filter.taskId); }
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  const rows = getOsDb().prepare(`SELECT * FROM os_local_jobs WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT ?`).all(...values, limit) as Array<Record<string, string | number | null>>;
  return rows.map((row) => redactSecrets(rowToJob(row)).value);
}

function effectiveCapabilities(device: DeviceRecord): LocalCapability[] {
  return device.reportedCapabilities.filter((capability) => device.grantedCapabilities.includes(capability));
}

export function findLocalWorker(workspaceId: string, required: string[] = ['shell']): DeviceRecord | null {
  const wanted = normalizeCapabilities(required, ['shell']);
  return listDevices(workspaceId).find((device) => device.status === 'paired' && device.online && wanted.every((capability) => effectiveCapabilities(device).includes(capability))) ?? null;
}

export function localWorkerUnavailable(workspaceId: string, required: string[] = ['shell']): Error {
  const error = new Error(`No online local worker with granted capabilities: ${required.join(', ')}`) as Error & { code?: string };
  error.code = 'LOCAL_WORKER_UNAVAILABLE';
  void workspaceId;
  return error;
}

export function enqueueLocalJob(input: {
  workspaceId: string; deviceId: string; tool: string; input: Record<string, unknown>;
  requiredCapabilities?: string[]; missionId?: string | null; taskId?: string | null;
}): LocalJob {
  const db = getOsDb();
  const device = findDeviceById(input.deviceId);
  if (!device || device.status !== 'paired') throw new Error('Local worker is not paired');
  if (!device.online) throw localWorkerUnavailable(input.workspaceId, input.requiredCapabilities ?? ['shell']);
  const required = normalizeCapabilities(input.requiredCapabilities, ['shell']);
  const available = effectiveCapabilities(device);
  const missing = required.filter((capability) => !available.includes(capability));
  if (missing.length) throw localWorkerUnavailable(input.workspaceId, missing);
  const id = newId('lob');
  const now = nowIso();
  db.prepare(`INSERT INTO os_local_jobs
    (id, workspace_id, device_id, mission_id, task_id, tool, input, required_capabilities, status, logs, artifact_ids, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', '[]', '[]', ?, ?)`)
    .run(id, input.workspaceId, input.deviceId, input.missionId ?? null, input.taskId ?? null, input.tool,
      JSON.stringify(redactSecrets(input.input).value), JSON.stringify(required), now, now);
  event(input.workspaceId, id, input.deviceId, 'job.queued', { tool: input.tool, requiredCapabilities: required });
  audit(db, { workspaceId: input.workspaceId, actor: 'orchestrator', action: 'local.job.enqueue', subject: id, detail: { deviceId: input.deviceId, tool: input.tool, required } });
  return getLocalJob(input.workspaceId, id)!;
}

export function claimLocalJob(input: {
  deviceId: string; token: string; capabilities: string[]; resources?: Record<string, unknown>;
  protocolVersion?: number; leaseMs?: number;
}): LocalJob | null {
  const db = getOsDb();
  const device = authenticateDevice(input.deviceId, input.token);
  const reported = normalizeCapabilities(input.capabilities);
  const effective = reported.filter((capability) => device.grantedCapabilities.includes(capability));
  const now = nowIso();
  const leaseMs = Math.min(Math.max(input.leaseMs ?? DEFAULT_LEASE_MS, 5_000), 10 * 60_000);
  db.prepare('UPDATE os_devices SET last_seen_at = ?, reported_capabilities = ?, resources = ?, protocol_version = ?, capabilities_at = ? WHERE id = ?')
    .run(now, JSON.stringify(reported), JSON.stringify(input.resources ?? {}), Math.min(input.protocolVersion ?? LOCAL_PROTOCOL_VERSION, LOCAL_PROTOCOL_VERSION), now, input.deviceId);
  db.exec('BEGIN IMMEDIATE');
  try {
    const candidates = db.prepare("SELECT * FROM os_local_jobs WHERE workspace_id = ? AND device_id = ? AND status = 'queued' ORDER BY created_at ASC LIMIT 20")
      .all(deviceIdWorkspace(input.deviceId), input.deviceId) as Array<Record<string, string | number | null>>;
    const chosen = candidates.find((row) => {
      const required = normalizeCapabilities(parseJson(String(row['required_capabilities'] ?? '[]'), []));
      return required.every((capability) => effective.includes(capability));
    });
    if (!chosen) { db.exec('COMMIT'); return null; }
    const expiresAt = Date.now() + leaseMs;
    db.prepare("UPDATE os_local_jobs SET status = 'claimed', lease_owner = ?, lease_expires_at = ?, attempts = attempts + 1, started_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'")
      .run(input.deviceId, expiresAt, now, now, String(chosen['id']));
    db.exec('COMMIT');
    event(String(chosen['workspace_id']), String(chosen['id']), input.deviceId, 'job.claimed', { expiresAt });
    return getLocalJob(String(chosen['workspace_id']), String(chosen['id']));
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* transaction may be closed */ }
    throw error;
  }
}

function deviceIdWorkspace(deviceId: string): string {
  const row = getOsDb().prepare('SELECT workspace_id FROM os_devices WHERE id = ?').get(deviceId) as { workspace_id?: string } | undefined;
  if (!row?.workspace_id) throw new Error('Device not found');
  return row.workspace_id;
}

export function heartbeatLocalJob(input: { deviceId: string; token: string; jobId: string; leaseMs?: number }): LocalJob {
  authenticateDevice(input.deviceId, input.token);
  const workspaceId = deviceIdWorkspace(input.deviceId);
  const job = getLocalJob(workspaceId, input.jobId);
  if (!job || job.deviceId !== input.deviceId) throw new Error('Local job not found for this device');
  if (job.status !== 'claimed') throw new Error(`Local job is ${job.status}`);
  const leaseMs = Math.min(Math.max(input.leaseMs ?? DEFAULT_LEASE_MS, 5_000), 10 * 60_000);
  getOsDb().prepare('UPDATE os_local_jobs SET lease_expires_at = ?, updated_at = ? WHERE id = ?').run(Date.now() + leaseMs, nowIso(), job.id);
  return getLocalJob(workspaceId, job.id)!;
}

export interface LocalArtifactInput { name: string; kind?: string; content: string }

export function completeLocalJob(input: {
  deviceId: string; token: string; jobId: string; status: 'completed' | 'failed';
  output?: unknown; error?: string; logs?: unknown[]; artifacts?: LocalArtifactInput[];
}): LocalJob {
  const db = getOsDb();
  authenticateDevice(input.deviceId, input.token);
  const workspaceId = deviceIdWorkspace(input.deviceId);
  const job = getLocalJob(workspaceId, input.jobId);
  if (!job || job.deviceId !== input.deviceId) throw new Error('Local job not found for this device');
  if (!['queued', 'claimed'].includes(job.status)) throw new Error(`Local job is already ${job.status}`);
  const safeOutput = input.output === undefined ? null : redactSecrets(input.output).value;
  const safeError = redactSecrets(input.error ?? '').value.slice(0, 4_000);
  const safeLogs = redactSecrets((input.logs ?? []).slice(0, 500)).value;
  const artifactIds: string[] = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const artifact of (input.artifacts ?? []).slice(0, 20)) {
      const name = String(artifact.name ?? '').trim().slice(0, 200);
      if (!name) continue;
      const content = redactSecrets(String(artifact.content ?? '')).value;
      if (Buffer.byteLength(content, 'utf8') > 1_000_000) throw new Error(`Artifact ${name} exceeds 1 MB`);
      const id = newId('art');
      db.prepare('INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, job.missionId, workspaceId, name, String(artifact.kind ?? 'file').slice(0, 40), content, nowIso());
      artifactIds.push(id);
    }
    const finished = nowIso();
    db.prepare(`UPDATE os_local_jobs SET status = ?, output = ?, error = ?, logs = ?, artifact_ids = ?, finished_at = ?, updated_at = ?
      WHERE id = ? AND status IN ('queued','claimed')`)
      .run(input.status, safeOutput === null ? null : JSON.stringify(safeOutput), safeError, JSON.stringify(safeLogs), JSON.stringify(artifactIds), finished, finished, job.id);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* transaction may be closed */ }
    throw error;
  }
  event(workspaceId, job.id, input.deviceId, `job.${input.status}`, { error: safeError, artifactIds });
  audit(db, { workspaceId, actor: `device:${input.deviceId.slice(0, 16)}`, action: `local.job.${input.status}`, subject: job.id, detail: { artifactIds, hasOutput: safeOutput !== null } });
  return getLocalJob(workspaceId, job.id)!;
}

/** Mark leases whose worker disappeared as failed; never converts them into a fake success. */
export function expireLocalJobs(workspaceId?: string): number {
  const db = getOsDb();
  const rows = workspaceId
    ? db.prepare("SELECT id, workspace_id, device_id FROM os_local_jobs WHERE workspace_id = ? AND status = 'claimed' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?").all(workspaceId, Date.now()) as Array<Record<string, string>>
    : db.prepare("SELECT id, workspace_id, device_id FROM os_local_jobs WHERE status = 'claimed' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?").all(Date.now()) as Array<Record<string, string>>;
  for (const row of rows) {
    db.prepare("UPDATE os_local_jobs SET status = 'expired', error = 'local_worker_lease_expired', finished_at = ?, updated_at = ? WHERE id = ? AND status = 'claimed'")
      .run(nowIso(), nowIso(), String(row['id']));
    event(String(row['workspace_id']), String(row['id']), String(row['device_id']), 'job.expired');
  }
  return rows.length;
}

export interface LocalDispatchResult {
  environment: 'local';
  provider: 'local-worker';
  deviceId: string;
  jobId: string;
  output: unknown;
  artifactIds: string[];
}

/** Enqueue a job and wait for the worker's real result. Never substitutes a cloud result for a local-only request. */
export async function dispatchLocalJob(input: {
  workspaceId: string; deviceId?: string; tool: string; input: Record<string, unknown>;
  requiredCapabilities?: string[]; missionId?: string | null; taskId?: string | null; timeoutMs?: number;
}): Promise<LocalDispatchResult> {
  const required = normalizeCapabilities(input.requiredCapabilities, ['shell']);
  const device = input.deviceId ? findDeviceById(input.deviceId) : findLocalWorker(input.workspaceId, required);
  if (!device || device.status !== 'paired') throw localWorkerUnavailable(input.workspaceId, required);
  if (!device.online) throw localWorkerUnavailable(input.workspaceId, required);
  const job = enqueueLocalJob({ ...input, deviceId: device.id, requiredCapabilities: required });
  const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 60_000, 1_000), 10 * 60_000);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const current = getLocalJob(input.workspaceId, job.id);
    if (current?.status === 'completed') return { environment: 'local', provider: 'local-worker', deviceId: device.id, jobId: current.id, output: current.output, artifactIds: current.artifactIds };
    if (current?.status === 'failed' || current?.status === 'expired') {
      const error = new Error(current.error || `Local job ${current.status}`) as Error & { code?: string };
      error.code = current.status === 'expired' ? 'LOCAL_JOB_EXPIRED' : 'LOCAL_JOB_FAILED';
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const current = getLocalJob(input.workspaceId, job.id);
  if (current?.status === 'queued' || current?.status === 'claimed') {
    getOsDb().prepare("UPDATE os_local_jobs SET status = 'expired', error = 'local_dispatch_timeout', finished_at = ?, updated_at = ? WHERE id = ? AND status IN ('queued','claimed')")
      .run(nowIso(), nowIso(), job.id);
  }
  const error = new Error(`Local worker did not return job ${job.id} within ${timeoutMs}ms`) as Error & { code?: string };
  error.code = 'LOCAL_JOB_TIMEOUT';
  throw error;
}
