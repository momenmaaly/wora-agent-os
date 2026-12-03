/**
 * WORA Personal — durable research-program domain service.
 *
 * Programs group existing WORA missions; they never replace the mission
 * orchestrator. State is append-only in os_artifacts so this first slice needs
 * no destructive schema migration and preserves a complete version history.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { redactSecrets } from './secrets.js';
import { SPECIALIZATION_BY_ID } from './specializations.js';
import { ensureSeedAgents, listAgents } from './registry.js';
import { authorizeTool, resolveCapabilities } from '../extensions/capabilities.js';

export type ResearchProgramStatus = 'draft' | 'active' | 'paused' | 'completed' | 'cancelled';
export type ResearchWorkstreamStatus = 'planned' | 'active' | 'blocked' | 'completed';
export type ResearchCostTier = 'free-local' | 'existing-cloud' | 'paid-compute';

export interface ResearchMilestone {
  id: string;
  title: string;
  acceptanceCriteria: string[];
  status: 'planned' | 'met';
}

export interface ResearchWorkstream {
  id: string;
  title: string;
  objective: string;
  specialization: string;
  dependsOn: string[];
  missionIds: string[];
  status: ResearchWorkstreamStatus;
  deliverables: string[];
  /** Measurable checkpoints. A milestone is not marked met by editing text; the
   *  program record only carries the declared contract and status. */
  milestones: ResearchMilestone[];
  acceptanceCriteria: string[];
  /** 0..1 deterministic prioritization input, not a scientific probability. */
  priority: number;
  /** 0..1 expected information gain estimate; explicitly a planning heuristic. */
  expectedInformationGain: number;
  costTier: ResearchCostTier;
  evidenceRequired: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ResearchProgram {
  schemaVersion: '1.0';
  id: string;
  workspaceId: string;
  title: string;
  objective: string;
  successCriteria: string[];
  status: ResearchProgramStatus;
  workstreams: ResearchWorkstream[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

const MAX_TEXT = 4000;

const STATUS_TRANSITIONS: Record<ResearchProgramStatus, readonly ResearchProgramStatus[]> = {
  draft: ['draft', 'active', 'cancelled'],
  active: ['active', 'paused', 'completed', 'cancelled'],
  paused: ['paused', 'active', 'completed', 'cancelled'],
  completed: ['completed'],
  cancelled: ['cancelled'],
};

function canTransitionStatus(from: ResearchProgramStatus, to: ResearchProgramStatus): boolean {
  return STATUS_TRANSITIONS[from].includes(to);
}

const WORKSTREAM_TRANSITIONS: Record<ResearchWorkstreamStatus, readonly ResearchWorkstreamStatus[]> = {
  planned: ['planned', 'active', 'blocked', 'completed'],
  active: ['active', 'blocked', 'completed'],
  blocked: ['blocked', 'active', 'completed'],
  completed: ['completed'],
};

function canTransitionWorkstream(from: ResearchWorkstreamStatus, to: ResearchWorkstreamStatus): boolean {
  return WORKSTREAM_TRANSITIONS[from].includes(to);
}
const clean = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`);
  const result = value.trim();
  if (result.length > MAX_TEXT) throw new Error(`${label} exceeds ${MAX_TEXT} characters`);
  return result;
};
const unique = (values: string[]): string[] => [...new Set(values.map((v) => v.trim()).filter(Boolean))];
const cleanList = (values: unknown, label: string, max = 30): string[] => {
  if (values === undefined) return [];
  if (!Array.isArray(values)) throw new Error(`${label} must be an array`);
  return unique(values.map((value) => clean(value, label))).slice(0, max);
};
const unit = (value: unknown, label: string, fallback: number): number => {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1) throw new Error(`${label} must be between 0 and 1`);
  return Math.round(number * 1000) / 1000;
};
const COST_TIERS: ResearchCostTier[] = ['free-local', 'existing-cloud', 'paid-compute'];

/** A workstream may only use a catalog specialization with a real, active,
 *  workspace-authorized agent that can execute at least one of its tools. */
function assertWorkstreamScope(workspaceId: string, specialization: string): void {
  const spec = SPECIALIZATION_BY_ID.get(specialization);
  if (!spec) throw new Error(`Unknown specialization "${specialization}"`);
  ensureSeedAgents(workspaceId);
  const agents = listAgents(workspaceId, { specialization, status: 'active' });
  if (!agents.length) throw new Error(`No active agent is available for specialization "${specialization}"`);
  for (const agent of agents) {
    try {
      const profile = resolveCapabilities(workspaceId, agent.id);
      if (!profile.active) continue;
      if (spec.tools.some((toolId) => authorizeTool(workspaceId, profile, toolId).allowed)) return;
    } catch { /* a broken profile cannot authorize a workstream */ }
  }
  throw new Error(`No workspace-authorized tool is available for specialization "${specialization}"`);
}

function assertWorkstreamCanComplete(workspaceId: string, workstream: ResearchWorkstream): void {
  if (!workstream.missionIds.length) throw new Error('A workstream needs at least one linked mission before it can be completed');
  const rows = getOsDb().prepare(`SELECT id, status FROM os_missions WHERE workspace_id = ? AND id IN (${workstream.missionIds.map(() => '?').join(',')})`)
    .all(workspaceId, ...workstream.missionIds) as Array<{ id: string; status: string }>;
  if (rows.length !== workstream.missionIds.length) throw new Error('A linked workstream mission no longer exists in this workspace');
  const incomplete = rows.filter((mission) => mission.status !== 'completed');
  if (incomplete.length) throw new Error(`Workstream missions must complete first: ${incomplete.map((mission) => `${mission.id}=${mission.status}`).join(', ')}`);
}

function normalizeWorkstream(workstream: ResearchWorkstream): ResearchWorkstream {
  return {
    ...workstream,
    milestones: Array.isArray(workstream.milestones) ? workstream.milestones : [],
    acceptanceCriteria: Array.isArray(workstream.acceptanceCriteria) ? workstream.acceptanceCriteria : [],
    priority: typeof workstream.priority === 'number' ? workstream.priority : 0.5,
    expectedInformationGain: typeof workstream.expectedInformationGain === 'number' ? workstream.expectedInformationGain : 0.5,
    costTier: COST_TIERS.includes(workstream.costTier) ? workstream.costTier : 'free-local',
    evidenceRequired: Array.isArray(workstream.evidenceRequired) ? workstream.evidenceRequired : [],
  };
}

function latestProgram(workspaceId: string, programId: string): ResearchProgram | null {
  const rows = getOsDb().prepare(`SELECT content FROM os_artifacts
    WHERE workspace_id = ? AND mission_id IS NULL AND kind = 'research-program' AND name LIKE ?`)
    .all(workspaceId, `program:${programId}:v%`) as Array<{ content: string }>;
  const versions = rows.map((row) => parseJson<ResearchProgram | null>(row.content, null))
    .filter((item): item is ResearchProgram => Boolean(item && item.schemaVersion === '1.0' && item.workspaceId === workspaceId && item.id === programId))
    .map((item) => ({ ...item!, workstreams: (item!.workstreams ?? []).map(normalizeWorkstream) }));
  return versions.sort((left, right) => right.version - left.version)[0] ?? null;
}

function persist(program: ResearchProgram, actor: string): ResearchProgram {
  const db = getOsDb();
  const stored = redactSecrets(program).value;
  // Serialize writers. A read-then-insert check without a write lock can allow
  // two callers with the same expectedVersion to both append version N+1.
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = latestProgram(program.workspaceId, program.id);
    const currentVersion = current?.version ?? 0;
    if (currentVersion !== program.version - 1) {
      throw new Error(`Research program version conflict: expected ${program.version - 1}, current ${currentVersion}`);
    }
    db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
      VALUES (?, NULL, ?, ?, 'research-program', ?, ?)`)
      .run(newId('rpg'), program.workspaceId, `program:${program.id}:v${program.version}`, JSON.stringify(stored), nowIso());
    audit(db, { workspaceId: program.workspaceId, actor, action: 'research.program.version.created',
      subject: program.id, detail: { version: program.version, status: program.status, workstreams: program.workstreams.length } });
    db.exec('COMMIT');
    return stored;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function createResearchProgram(input: {
  workspaceId: string; title: string; objective: string; successCriteria?: string[]; actor?: string;
}): ResearchProgram {
  const workspaceId = clean(input.workspaceId, 'workspaceId');
  const timestamp = nowIso();
  const program: ResearchProgram = {
    schemaVersion: '1.0', id: newId('rprog'), workspaceId,
    title: clean(input.title, 'title'), objective: clean(input.objective, 'objective'),
    successCriteria: unique((input.successCriteria ?? []).map((v) => clean(v, 'success criterion'))).slice(0, 30),
    status: 'draft', workstreams: [], version: 1, createdAt: timestamp, updatedAt: timestamp,
  };
  return persist(program, input.actor ?? 'system');
}

export function getResearchProgram(workspaceId: string, programId: string): ResearchProgram | null {
  return latestProgram(workspaceId, programId);
}

export function listResearchPrograms(workspaceId: string, limit = 50): ResearchProgram[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
  // Read the complete append-only history before collapsing versions. A fixed
  // multiplier can silently omit older programs that have many revisions.
  const rows = getOsDb().prepare(`SELECT content FROM os_artifacts
    WHERE workspace_id = ? AND mission_id IS NULL AND kind = 'research-program'
    ORDER BY created_at DESC`).all(workspaceId) as Array<{ content: string }>;
  const latest = new Map<string, ResearchProgram>();
  for (const row of rows) {
    const item = parseJson<ResearchProgram | null>(row.content, null);
    if (item?.schemaVersion === '1.0' && item.workspaceId === workspaceId && (latest.get(item.id)?.version ?? 0) < item.version) {
      latest.set(item.id, { ...item, workstreams: (item.workstreams ?? []).map(normalizeWorkstream) });
    }
  }
  return [...latest.values()].slice(0, bounded);
}

export function updateResearchProgram(input: {
  workspaceId: string; programId: string; expectedVersion: number; actor?: string;
  patch: { title?: string; objective?: string; successCriteria?: string[]; status?: ResearchProgramStatus };
}): ResearchProgram {
  const current = latestProgram(input.workspaceId, input.programId);
  if (!current) throw new Error('Research program not found');
  if (current.version !== input.expectedVersion) throw new Error(`Research program version conflict: expected ${input.expectedVersion}, current ${current.version}`);
  if (input.patch.status !== undefined && !canTransitionStatus(current.status, input.patch.status)) {
    throw new Error(`Invalid research program status transition: ${current.status} -> ${input.patch.status}`);
  }
  if (input.patch.status === 'completed') {
    if (!current.workstreams.length) throw new Error('Cannot complete a research program with no workstreams');
    const incomplete = current.workstreams.filter((workstream) => workstream.status !== 'completed');
    if (incomplete.length) throw new Error(`Cannot complete a research program while workstreams are incomplete: ${incomplete.map((workstream) => `${workstream.id}=${workstream.status}`).join(', ')}`);
  }
  const next: ResearchProgram = {
    ...current,
    ...(input.patch.title !== undefined ? { title: clean(input.patch.title, 'title') } : {}),
    ...(input.patch.objective !== undefined ? { objective: clean(input.patch.objective, 'objective') } : {}),
    ...(input.patch.successCriteria !== undefined ? { successCriteria: unique(input.patch.successCriteria.map((v) => clean(v, 'success criterion'))).slice(0, 30) } : {}),
    ...(input.patch.status !== undefined ? { status: input.patch.status } : {}),
    version: current.version + 1, updatedAt: nowIso(),
  };
  return persist(next, input.actor ?? 'system');
}

export function addResearchWorkstream(input: {
  workspaceId: string; programId: string; expectedVersion: number; actor?: string;
  workstream: {
    title: string; objective: string; specialization: string; dependsOn?: string[]; deliverables?: string[];
    milestones?: Array<{ title: string; acceptanceCriteria: string[] }>;
    acceptanceCriteria?: string[];
    priority?: number;
    expectedInformationGain?: number;
    costTier?: ResearchCostTier;
    evidenceRequired?: string[];
  };
}): ResearchProgram {
  const current = latestProgram(input.workspaceId, input.programId);
  if (!current) throw new Error('Research program not found');
  if (current.version !== input.expectedVersion) throw new Error(`Research program version conflict: expected ${input.expectedVersion}, current ${current.version}`);
  if (current.status === 'completed' || current.status === 'cancelled') throw new Error('Cannot add workstreams to a terminal research program');
  const specialization = clean(input.workstream.specialization, 'specialization');
  assertWorkstreamScope(input.workspaceId, specialization);
  const id = newId('rws');
  const dependsOn = unique(input.workstream.dependsOn ?? []);
  if (dependsOn.some((dependency) => !current.workstreams.some((item) => item.id === dependency))) throw new Error('Workstream dependency must reference an existing workstream');
  const timestamp = nowIso();
  const costTier = input.workstream.costTier ?? 'free-local';
  if (!COST_TIERS.includes(costTier)) throw new Error(`Unknown cost tier "${String(costTier)}"`);
  const milestones = (input.workstream.milestones ?? []).slice(0, 20).map((milestone) => ({
    id: newId('rms'),
    title: clean(milestone.title, 'milestone title'),
    acceptanceCriteria: cleanList(milestone.acceptanceCriteria, 'milestone acceptance criterion', 20),
    status: 'planned' as const,
  }));
  const workstream: ResearchWorkstream = {
    id, title: clean(input.workstream.title, 'workstream title'),
    objective: clean(input.workstream.objective, 'workstream objective'),
    specialization,
    dependsOn, missionIds: [], status: 'planned',
    deliverables: cleanList(input.workstream.deliverables, 'deliverable'),
    milestones,
    acceptanceCriteria: cleanList(input.workstream.acceptanceCriteria, 'acceptance criterion'),
    priority: unit(input.workstream.priority, 'priority', 0.5),
    expectedInformationGain: unit(input.workstream.expectedInformationGain, 'expectedInformationGain', 0.5),
    costTier,
    evidenceRequired: cleanList(input.workstream.evidenceRequired, 'evidence requirement'),
    createdAt: timestamp, updatedAt: timestamp,
  };
  return persist({ ...current, workstreams: [...current.workstreams, workstream], version: current.version + 1, updatedAt: timestamp }, input.actor ?? 'system');
}

/** Update only workstream lifecycle state; mission evidence is checked before completion. */
export function updateResearchWorkstream(input: {
  workspaceId: string; programId: string; workstreamId: string; expectedVersion: number; actor?: string;
  status: ResearchWorkstreamStatus;
}): ResearchProgram {
  const current = latestProgram(input.workspaceId, input.programId);
  if (!current) throw new Error('Research program not found');
  if (current.version !== input.expectedVersion) throw new Error(`Research program version conflict: expected ${input.expectedVersion}, current ${current.version}`);
  if (current.status === 'completed' || current.status === 'cancelled') throw new Error('Cannot update a workstream in a terminal research program');
  const target = current.workstreams.find((item) => item.id === input.workstreamId);
  if (!target) throw new Error('Research workstream not found');
  if (!canTransitionWorkstream(target.status, input.status)) {
    throw new Error(`Invalid research workstream status transition: ${target.status} -> ${input.status}`);
  }
  if (input.status === 'completed') assertWorkstreamCanComplete(input.workspaceId, target);
  const timestamp = nowIso();
  const workstreams = current.workstreams.map((item) => item.id === target.id
    ? { ...item, status: input.status, updatedAt: timestamp }
    : item);
  return persist({ ...current, workstreams, version: current.version + 1, updatedAt: timestamp }, input.actor ?? 'system');
}

/** Link only missions that already exist in this workspace; no duplicate mission execution is created. */
export function linkMissionToWorkstream(input: {
  workspaceId: string; programId: string; workstreamId: string; missionId: string;
  expectedVersion: number; actor?: string;
}): ResearchProgram {
  const current = latestProgram(input.workspaceId, input.programId);
  if (!current) throw new Error('Research program not found');
  if (current.version !== input.expectedVersion) throw new Error(`Research program version conflict: expected ${input.expectedVersion}, current ${current.version}`);
  if (current.status === 'completed' || current.status === 'cancelled') throw new Error('Cannot link missions to a terminal research program');
  const mission = getOsDb().prepare('SELECT id FROM os_missions WHERE workspace_id = ? AND id = ?').get(input.workspaceId, input.missionId);
  if (!mission) throw new Error('Mission not found in this workspace');
  const target = current.workstreams.find((item) => item.id === input.workstreamId);
  if (!target) throw new Error('Research workstream not found');
  if (target.status === 'completed') throw new Error('Cannot link a mission to a completed workstream');
  const timestamp = nowIso();
  const workstreams = current.workstreams.map((item) => item.id === target.id
    ? { ...item, missionIds: unique([...item.missionIds, input.missionId]), status: 'active' as const, updatedAt: timestamp }
    : item);
  return persist({ ...current, workstreams, status: current.status === 'draft' ? 'active' : current.status, version: current.version + 1, updatedAt: timestamp }, input.actor ?? 'system');
}
