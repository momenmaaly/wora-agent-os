/**
 * WORA Personal — continuous public-source discovery and autonomous objective selection.
 *
 * Autonomy is opt-in and owner-controlled. Every objective has a public-source
 * basis, a bounded budget and a persisted record. No private account access,
 * credential use, purchase or financial commitment is performed here.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { rankDiscoveries, chainForFollowUp } from './chain-distance.js';
import { discoverSources, type DiscoveredSource, type SourceDiscovery } from './search-provider.js';
import { createResearchDossier } from './research-engine.js';
import { runDossierExperiment } from './experiment.js';
import { refreshGlobalRoadmap } from './global-roadmap.js';
import { selectObjective } from './objective-selection.js';
import { evaluateMission } from './evaluation-engine.js';
import { recordFollowUpDiscovery } from './research-followup.js';
import { executionBudgetSnapshot, chainBudgetStatus } from './execution-budget.js';
import { resourcePressure } from './scheduler-ticks.js';

export const AUTONOMY_SCHEMA_VERSION = '1.0';

export const DEFAULT_DISCOVERY_TOPICS = [
  'unresolved reliability and evaluation problems in autonomous AI research agents',
  'emerging scientific discovery automation research gaps and reproducibility problems',
  'public developer tooling pain points and undocumented software engineering problems',
] as const;

export interface AutonomySettings {
  maxDaily: number;
  cooldownMs: number;
  maxActive: number;
}

export interface AutonomyState {
  workspaceId: string;
  enabled: boolean;
  reason: string;
  cycles: number;
  failures: number;
  lastTickAt: string | null;
  nextTickAt: string | null;
  settings: AutonomySettings;
  createdAt: string;
  updatedAt: string;
}

export interface DiscoveryRecord {
  id: string;
  workspaceId: string;
  objective: string;
  status: 'proposed' | 'mission_created' | 'failed' | 'abandoned';
  score: number;
  rationale: string;
  evidence: Array<Record<string, unknown>>;
  sources: DiscoveredSource[];
  missionId: string | null;
  chainId?: string | null;
  /** Measured distance to a converging artifact for the chain this discovery would join. */
  distance?: { measured: boolean; distance: number | null; missing: string[]; missions: number };
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DiscoveryCycle {
  id: string;
  workspaceId: string;
  topics: string[];
  discoveries: DiscoveryRecord[];
  searches: Array<{ topic: string; result: SourceDiscovery }>;
  failures: string[];
  createdAt: string;
}

export interface AutonomySnapshot {
  schemaVersion: typeof AUTONOMY_SCHEMA_VERSION;
  state: AutonomyState;
  discoveries: DiscoveryRecord[];
  activeMissions: number;
  limits: { dailyCreated: number; cooldownMs: number; maxDaily: number; maxActive: number };
  limitations: string[];
}

const DEFAULT_SETTINGS: AutonomySettings = { maxDaily: 3, cooldownMs: 15 * 60_000, maxActive: 1 };
const MAX_TOPICS = 5;

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(Math.max(Math.trunc(number), min), max) : fallback;
}

function settings(value: unknown, env: NodeJS.ProcessEnv = process.env): AutonomySettings {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    maxDaily: clampInt(source['maxDaily'] ?? env['WORA_AUTONOMY_MAX_DAILY'], 1, 20, DEFAULT_SETTINGS.maxDaily),
    cooldownMs: clampInt(source['cooldownMs'] ?? env['WORA_AUTONOMY_COOLDOWN_MS'], 60_000, 24 * 60 * 60_000, DEFAULT_SETTINGS.cooldownMs),
    maxActive: clampInt(source['maxActive'] ?? env['WORA_AUTONOMY_MAX_ACTIVE'], 1, 5, DEFAULT_SETTINGS.maxActive),
  };
}

export function getAutonomyState(workspaceId: string): AutonomyState {
  const row = getOsDb().prepare('SELECT * FROM os_autonomy_state WHERE workspace_id = ?').get(workspaceId) as Record<string, unknown> | undefined;
  if (!row) {
    const ts = nowIso();
    return {
      workspaceId, enabled: false, reason: 'disabled by default; owner must enable autonomous execution',
      cycles: 0, failures: 0, lastTickAt: null, nextTickAt: null, settings: settings({}), createdAt: ts, updatedAt: ts,
    };
  }
  return {
    workspaceId: String(row['workspace_id']),
    enabled: Number(row['enabled']) === 1,
    reason: String(row['reason'] ?? ''),
    cycles: Number(row['cycles'] ?? 0),
    failures: Number(row['failures'] ?? 0),
    lastTickAt: row['last_tick_at'] ? String(row['last_tick_at']) : null,
    nextTickAt: row['next_tick_at'] ? String(row['next_tick_at']) : null,
    settings: settings(parseJson<Record<string, unknown>>(String(row['settings'] ?? '{}'), {})),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
  };
}

export function setAutonomyEnabled(workspaceId: string, enabled: boolean, actor: string, reason?: string, input?: Partial<AutonomySettings>): AutonomyState {
  const db = getOsDb();
  const now = nowIso();
  const current = getAutonomyState(workspaceId);
  const nextSettings = settings({ ...current.settings, ...input });
  const nextReason = reason ?? (enabled ? 'owner enabled autonomous discovery and research' : 'paused by owner');
  db.prepare(`INSERT INTO os_autonomy_state (workspace_id, enabled, reason, cycles, failures, last_tick_at, next_tick_at, settings, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(workspace_id) DO UPDATE SET enabled = excluded.enabled, reason = excluded.reason,
      next_tick_at = excluded.next_tick_at, settings = excluded.settings, updated_at = excluded.updated_at`)
    .run(workspaceId, enabled ? 1 : 0, nextReason, current.cycles, current.failures, current.lastTickAt,
      enabled ? (current.nextTickAt ?? now) : null, JSON.stringify(nextSettings), current.createdAt, now);
  audit(db, { workspaceId, actor, action: enabled ? 'autonomy.enable' : 'autonomy.pause', subject: workspaceId, detail: { reason: nextReason, settings: nextSettings } });
  return getAutonomyState(workspaceId);
}

function viewDiscovery(row: Record<string, unknown>): DiscoveryRecord {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), objective: String(row['objective']),
    status: String(row['status']) as DiscoveryRecord['status'], score: Number(row['score'] ?? 0),
    rationale: String(row['rationale'] ?? ''),
    evidence: parseJson<Array<Record<string, unknown>>>(String(row['evidence'] ?? '[]'), []),
    sources: parseJson<DiscoveredSource[]>(String(row['sources'] ?? '[]'), []),
    missionId: row['mission_id'] ? String(row['mission_id']) : null,
    chainId: row['chain_id'] ? String(row['chain_id']) : null,
    createdBy: String(row['created_by'] ?? 'autonomy'), createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

export function listDiscoveries(workspaceId: string, limit = 20, status?: DiscoveryRecord['status']): DiscoveryRecord[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 20, 1), 100);
  // Ranking is measured distance to a converging artifact, not novelty: the
  // stored `score` is kept for audit and no longer orders the list. A discovery
  // whose chain has never run is unmeasured and ranks below every measured one.
  const rows = status
    ? getOsDb().prepare('SELECT * FROM os_discoveries WHERE workspace_id = ? AND status = ? ORDER BY created_at DESC LIMIT 100').all(workspaceId, status)
    : getOsDb().prepare('SELECT * FROM os_discoveries WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 100').all(workspaceId);
  const ranked = rankDiscoveries(workspaceId, (rows as unknown as Array<Record<string, unknown>>).map(viewDiscovery));
  return ranked.slice(0, bounded).map((discovery) => ({ ...discovery, distance: discovery.distance }));
}

function discoveryObjective(source: DiscoveredSource): string {
  const title = source.title.replace(/\s+/gu, ' ').trim().slice(0, 240);
  return `Investigate and verify whether this public signal exposes a tractable improvement: ${title}`;
}

function topicTokens(topic: string): string[] {
  return topic.toLowerCase().split(/[^a-z0-9]+/u).filter((token) => token.length >= 3 && !['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'over', 'under', 'about', 'user', 'users', 'needs', 'unmet'].includes(token));
}

/** Reject a public hit that shares no domain signal with the requested topic. */
function sourceMatchesTopic(topic: string, source: DiscoveredSource): boolean {
  const sourceText = `${source.title} ${source.snippet}`.toLowerCase();
  const tokens = topicTokens(topic);
  if (!tokens.length) return true;
  return tokens.some((token) => sourceText.includes(token));
}

function opportunityScore(source: DiscoveredSource): number {
  const text = `${source.title} ${source.snippet}`;
  const signals = (text.match(/problem|challenge|gap|missing|fail|slow|expensive|risk|unreliable|need|opportunit|benchmark|survey|study|issue|limitation/giu) ?? []).length;
  return Number((source.score + Math.min(signals, 5) * 0.03).toFixed(4));
}

/** Prefer sources that are likely to render as readable public pages, not DOI landing pages. */
function sourceReadability(source: DiscoveredSource): number {
  try {
    const host = new URL(source.url).hostname.toLowerCase();
    if (host.endsWith('doi.org')) return 0;
    if (host.endsWith('arxiv.org')) return 3;
    if (host.endsWith('wikipedia.org') || host.endsWith('wikimedia.org')) return 2;
    if (host.endsWith('news.ycombinator.com')) return 1;
    return 1;
  } catch { return 0; }
}

function markDiscovery(workspaceId: string, discoveryId: string, status: 'failed' | 'mission_created', missionId: string | null, note: string): void {
  const db = getOsDb();
  db.prepare('UPDATE os_discoveries SET status = ?, mission_id = ?, rationale = rationale || ? , updated_at = ? WHERE workspace_id = ? AND id = ?')
    .run(status, missionId, ` | ${note}`.slice(0, 500), nowIso(), workspaceId, discoveryId);
}

function discoveryTopics(workspaceId: string, env: NodeJS.ProcessEnv): string[] {
  const configured = (env['WORA_DISCOVERY_TOPICS'] ?? '').split('||').map((entry) => entry.trim()).filter(Boolean);
  if (configured.length) return configured.slice(0, MAX_TOPICS);
  const db = getOsDb();
  const master = db.prepare("SELECT objective FROM os_master_missions WHERE workspace_id = ? AND status IN ('active','blocked') ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1")
    .get(workspaceId) as { objective?: string } | undefined;
  const gaps = db.prepare("SELECT title FROM os_knowledge WHERE workspace_id = ? AND (kind = 'failed_approach' OR title LIKE 'open-questions:%') ORDER BY created_at DESC LIMIT 2")
    .all(workspaceId) as Array<{ title: string }>;
  const derived = [
    master?.objective ? master.objective.slice(0, 240) : null,
    ...gaps.map((gap) => gap.title.replace(/^open-questions:/u, '').slice(0, 240)),
  ].filter((topic): topic is string => Boolean(topic));
  return (derived.length ? derived : [...DEFAULT_DISCOVERY_TOPICS]).slice(0, MAX_TOPICS);
}

/** Observe public sources and turn the strongest signals into persisted objectives. */
export async function runDiscoveryCycle(input: { workspaceId: string; actor?: string; topics?: string[]; env?: NodeJS.ProcessEnv }): Promise<DiscoveryCycle> {
  const env = input.env ?? process.env;
  const topics = (input.topics?.length ? input.topics : discoveryTopics(input.workspaceId, env)).slice(0, MAX_TOPICS);
  const searches: Array<{ topic: string; result: SourceDiscovery }> = [];
  const failures: string[] = [];
  for (const topic of topics) {
    try {
      searches.push({ topic, result: await discoverSources({ objective: topic, maxSources: 4, maxQueries: 2, env }) });
    } catch (error) {
      failures.push(`${topic.slice(0, 120)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const db = getOsDb();
  const created: DiscoveryRecord[] = [];
  const seen = new Set<string>();
  for (const search of searches) {
    const sources: DiscoveredSource[] = [...search.result.selected];
    for (const hit of search.result.results) {
      if (!sources.some((source) => source.url === hit.url)) {
        sources.push({ ...hit, id: `src_${hit.providerId}_${Math.abs(hash(hit.url)).toString(16)}`, digest: '' });
      }
    }
    for (const source of sources) {
      if (!sourceMatchesTopic(search.topic, source)) continue;
      const objective = discoveryObjective(source);
      if (seen.has(objective)) continue;
      seen.add(objective);
      const existing = db.prepare('SELECT id FROM os_discoveries WHERE workspace_id = ? AND objective = ?').get(input.workspaceId, objective) as { id?: string } | undefined;
      if (existing?.id) continue;
      const id = newId('dsc');
      const now = nowIso();
      const score = opportunityScore(source);
      const rationale = `Public signal from ${source.providerId}: ${source.title}. Deterministic opportunity score ${score.toFixed(3)}; the source is a lead, not proof.`;
      db.prepare(`INSERT INTO os_discoveries (id, workspace_id, objective, status, score, rationale, evidence, sources, mission_id, created_by, created_at, updated_at)
        VALUES (?, ?, ?, 'proposed', ?, ?, ?, ?, NULL, ?, ?, ?)`)
        .run(id, input.workspaceId, objective, score, rationale,
          JSON.stringify([{ providerId: source.providerId, title: source.title, url: source.url, snippet: source.snippet, publishedAt: source.publishedAt }]),
          JSON.stringify([source]), input.actor ?? 'autonomy', now, now);
      created.push(viewDiscovery(db.prepare('SELECT * FROM os_discoveries WHERE id = ?').get(id) as Record<string, unknown>));
    }
  }
  if (created.length) {
    audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'autonomy', action: 'autonomy.discover', subject: input.workspaceId, detail: { topics: topics.length, discoveries: created.length, failures } });
  }
  return { id: newId('dcy'), workspaceId: input.workspaceId, topics, discoveries: created, searches, failures, createdAt: nowIso() };
}

function hash(value: string): number {
  let out = 0;
  for (const char of value) out = ((out << 5) - out + char.charCodeAt(0)) | 0;
  return out;
}

function activeMissionCount(workspaceId: string): number {
  const row = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND status IN ('planning','running','awaiting_approval','paused')").get(workspaceId) as { n: number };
  return Number(row.n);
}

function dailyMissionCount(workspaceId: string): number {
  const start = new Date(); start.setUTCHours(0, 0, 0, 0);
  const row = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ? AND requested_by = 'autonomy' AND created_at >= ?").get(workspaceId, start.toISOString()) as { n: number };
  return Number(row.n);
}

/** Split candidates into the chains that may still run, and the first chain that may not. */
function gateCappedChains(workspaceId: string, discoveries: DiscoveryRecord[]): { open: DiscoveryRecord[]; stopReason: string | null } {
  const open: DiscoveryRecord[] = [];
  let stopReason: string | null = null;
  for (const discovery of discoveries) {
    const chain = chainBudgetStatus(workspaceId, discovery.chainId ?? discovery.id);
    if (chain.allowed) open.push(discovery);
    else if (!stopReason) stopReason = chain.stopReason;
  }
  return { open, stopReason };
}

/** Select at most one objective and create a real cited research mission. */
export async function autonomyTick(input: { workspaceId: string; actor?: string; env?: NodeJS.ProcessEnv; force?: boolean }): Promise<{ acted: boolean; reason: string; discovery?: DiscoveryRecord; missionId?: string; dossierStatus?: string; experimentId?: string; experimentResult?: string; missionEvaluationId?: string; followUpDiscoveryId?: string; plannerFallback?: string | null }> {
  const env = input.env ?? process.env;
  const state = getAutonomyState(input.workspaceId);
  if (!state.enabled) return { acted: false, reason: state.reason };
  // A line of follow-ups answers to its own limit first: one bad chain dies at its
  // own number and is named as itself, instead of the workspace backstop speaking
  // on its behalf. The backstop still stops everything else, on its own number.
  const seeded = listDiscoveries(input.workspaceId, 20, 'proposed').filter((item) => item.sources.length > 0 || item.createdBy === 'research-follow-up');
  const chainGate = gateCappedChains(input.workspaceId, seeded);
  const budget = executionBudgetSnapshot(input.workspaceId);
  if (!budget.allowed) {
    const masked = chainGate.stopReason && !chainGate.open.length && /consecutive failure/iu.test(String(budget.stopReason ?? ''));
    return { acted: false, reason: masked ? chainGate.stopReason! : `execution budget stop: ${budget.stopReason}` };
  }
  const pressure = resourcePressure(input.workspaceId);
  if (pressure.blocked) return { acted: false, reason: `resource pressure: ${pressure.reasons.join('; ')}` };
  if (!input.force && state.nextTickAt && Date.parse(state.nextTickAt) > Date.now()) return { acted: false, reason: `cooldown until ${state.nextTickAt}` };
  if (activeMissionCount(input.workspaceId) >= state.settings.maxActive) return { acted: false, reason: `active mission limit (${state.settings.maxActive}) reached` };
  if (dailyMissionCount(input.workspaceId) >= state.settings.maxDaily) return { acted: false, reason: `daily mission limit (${state.settings.maxDaily}) reached` };
  let proposed = chainGate.open;
  if (!proposed.length && chainGate.stopReason) return { acted: false, reason: chainGate.stopReason };
  if (!proposed.length) {
    const cycle = await runDiscoveryCycle({ workspaceId: input.workspaceId, actor: input.actor ?? 'autonomy', env });
    proposed = cycle.discoveries.filter((item) => item.sources.length > 0);
  }
  const selection = selectObjective({ workspaceId: input.workspaceId, discoveries: proposed, actor: input.actor ?? 'autonomy' });
  const byId = new Map(proposed.map((item) => [item.id, item]));
  const candidates = selection.decision.candidates
    .map((score) => byId.get(score.discoveryId))
    .filter((item): item is DiscoveryRecord => Boolean(item));
  if (!candidates.length) {
    const db = getOsDb();
    const now = nowIso();
    db.prepare('UPDATE os_autonomy_state SET failures = failures + 1, last_tick_at = ?, next_tick_at = ?, updated_at = ? WHERE workspace_id = ?')
      .run(now, new Date(Date.now() + state.settings.cooldownMs).toISOString(), now, input.workspaceId);
    return { acted: false, reason: 'no public source produced a usable discovery' };
  }
  const attempted: Array<{ id: string; reason: string }> = [];
  const dailyRemaining = Math.max(0, state.settings.maxDaily - dailyMissionCount(input.workspaceId));
  // A verified experiment's follow-up is the next eligible research task. It is
  // tried first; if its retrieval fails, the loop still falls back to other
  // discoveries instead of stalling.
  const orderedCandidates = [
    ...candidates.filter((item) => item.createdBy === 'research-follow-up'),
    ...candidates.filter((item) => item.createdBy !== 'research-follow-up'),
  ];
  for (const discovery of orderedCandidates.slice(0, Math.min(3, dailyRemaining || 1))) {
    let sources = [...discovery.sources].sort((left, right) => sourceReadability(right) - sourceReadability(left)).slice(0, 3);
    try {
      if (!sources.length) {
        const search = await discoverSources({ objective: discovery.objective, maxSources: 3, maxQueries: 2, env });
        sources = search.selected;
        if (sources.length) {
          getOsDb().prepare('UPDATE os_discoveries SET sources = ?, evidence = ?, rationale = rationale || ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
            .run(JSON.stringify(sources), JSON.stringify([{ kind: 'follow-up-source-discovery', queries: search.queries, attempts: search.attempts, limitations: search.limitations }]),
              ` | Follow-up retrieval selected ${sources.length} public source(s).`.slice(0, 500), nowIso(), input.workspaceId, discovery.id);
        }
      }
      if (!sources.length) {
        attempted.push({ id: discovery.id, reason: 'follow-up question produced no usable public source' });
        markDiscovery(input.workspaceId, discovery.id, 'failed', null, 'Follow-up retrieval produced no usable public source.');
        continue;
      }
      if (sources.length < 2) {
        const extra = await discoverSources({ objective: discovery.objective, maxSources: 4, maxQueries: 3, env }).catch(() => null);
        if (extra) {
          const seenUrls = new Set(sources.map((source) => source.url));
          for (const source of extra.selected) {
            if (!seenUrls.has(source.url)) { seenUrls.add(source.url); sources.push(source); }
          }
          sources = sources.sort((left, right) => sourceReadability(right) - sourceReadability(left)).slice(0, 3);
          getOsDb().prepare('UPDATE os_discoveries SET sources = ?, rationale = rationale || ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
            .run(JSON.stringify(sources), ` | Secondary retrieval expanded the source set to ${sources.length}.`.slice(0, 500), nowIso(), input.workspaceId, discovery.id);
        }
      }
      const dossier = await createResearchDossier({
        workspaceId: input.workspaceId,
        objective: discovery.objective,
        urls: sources.map((source) => source.url),
        actor: input.actor ?? 'autonomy',
        chainId: discovery.chainId ?? discovery.id,
        requestedBy: 'autonomy',
      });
      if (dossier.status === 'failed') {
        attempted.push({ id: discovery.id, reason: 'all discovered sources failed to produce readable evidence' });
        markDiscovery(input.workspaceId, discovery.id, 'failed', dossier.missionId, 'Autonomous research failed: all discovered sources were unreadable.');
        audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor ?? 'autonomy', action: 'autonomy.tick.no_evidence', subject: discovery.id, detail: { missionId: dossier.missionId } });
        continue;
      }
      const db = getOsDb();
      const now = nowIso();
      db.prepare("UPDATE os_discoveries SET status = 'mission_created', mission_id = ?, updated_at = ? WHERE id = ? AND workspace_id = ?")
        .run(dossier.missionId, now, discovery.id, input.workspaceId);
      db.prepare('UPDATE os_autonomy_state SET cycles = cycles + 1, last_tick_at = ?, next_tick_at = ?, updated_at = ? WHERE workspace_id = ?')
        .run(now, new Date(Date.now() + state.settings.cooldownMs).toISOString(), now, input.workspaceId);
      let experimentId: string | undefined;
      let experimentResult: string | undefined;
      let followUpDiscoveryId: string | undefined;
      try {
        const experiment = await runDossierExperiment({ workspaceId: input.workspaceId, dossierId: dossier.id, actor: input.actor ?? 'autonomy' });
        experimentId = experiment.id;
        experimentResult = experiment.result;
        if (experiment.followUp) {
          const followUpSearch = await discoverSources({ objective: experiment.followUp.question, maxSources: 3, maxQueries: 2, env }).catch(() => null);
          const followUpSources = followUpSearch?.selected ?? [];
          followUpDiscoveryId = recordFollowUpDiscovery({
            workspaceId: input.workspaceId, question: experiment.followUp.question, rationale: experiment.followUp.rationale,
            sources: followUpSources, experimentId: experiment.id, dossierId: dossier.id,
            result: experiment.result, verification: experiment.verification?.status ?? 'not-recorded', actor: input.actor ?? 'autonomy',
            chainId: chainForFollowUp(input.workspaceId, dossier.missionId),
          }) ?? undefined;
        }
      } catch { /* a research dossier remains valid even when its experiment cannot be computed */ }
      try { refreshGlobalRoadmap(input.workspaceId, input.actor ?? 'autonomy'); } catch { /* roadmap refresh is additive */ }
      audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'autonomy', action: 'autonomy.tick', subject: discovery.id, detail: { objectiveDecisionId: selection.decision.id, missionId: dossier.missionId, dossierStatus: dossier.status, experimentId: experimentId ?? null, experimentResult: experimentResult ?? null, followUpDiscoveryId: followUpDiscoveryId ?? null, sources: sources.map((source) => source.url) } });
      let missionEvaluationId: string | undefined;
      try { missionEvaluationId = evaluateMission({ workspaceId: input.workspaceId, missionId: dossier.missionId, actor: input.actor ?? 'autonomy' }).id; } catch { /* evaluation is additive */ }
      return { acted: true, reason: 'created and executed a cited research mission from a discovered public source', discovery: { ...discovery, missionId: dossier.missionId, status: 'mission_created' }, missionId: dossier.missionId, dossierStatus: dossier.status, experimentId, experimentResult, missionEvaluationId, followUpDiscoveryId, plannerFallback: 'research_dossier_public_source_discovery' };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      attempted.push({ id: discovery.id, reason: reason.slice(0, 300) });
      markDiscovery(input.workspaceId, discovery.id, 'failed', null, `Autonomous research failed: ${reason}`);
      audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor ?? 'autonomy', action: 'autonomy.tick.failed', subject: discovery.id, detail: { reason: reason.slice(0, 500) } });
    }
  }
  {
    const db = getOsDb();
    const now = nowIso();
    db.prepare('UPDATE os_autonomy_state SET failures = failures + 1, last_tick_at = ?, next_tick_at = ?, updated_at = ? WHERE workspace_id = ?')
      .run(now, new Date(Date.now() + state.settings.cooldownMs).toISOString(), now, input.workspaceId);
    return { acted: false, reason: attempted.length ? `all candidate sources were unreadable: ${attempted.map((item) => item.reason).join(' | ').slice(0, 500)}` : 'no public source produced a usable discovery' };
  }
}

export function autonomySnapshot(workspaceId: string): AutonomySnapshot {
  const state = getAutonomyState(workspaceId);
  return {
    schemaVersion: AUTONOMY_SCHEMA_VERSION,
    state,
    discoveries: listDiscoveries(workspaceId, 20),
    activeMissions: activeMissionCount(workspaceId),
    limits: { dailyCreated: dailyMissionCount(workspaceId), cooldownMs: state.settings.cooldownMs, maxDaily: state.settings.maxDaily, maxActive: state.settings.maxActive },
    limitations: [
      'Autonomous execution is opt-in and paused by default.',
      'Discovery uses public APIs only; no private accounts, credentials or bypassed access controls.',
      'Each autonomous mission creates a cited research dossier; unproductive directions remain visible and can be abandoned.',
      'No purchase, subscription, payment or transfer is permitted without explicit owner approval.',
    ],
  };
}

export function abandonDiscovery(workspaceId: string, discoveryId: string, actor: string, reason = 'owner abandoned an unproductive direction'): DiscoveryRecord | null {
  const db = getOsDb();
  const row = db.prepare('SELECT * FROM os_discoveries WHERE workspace_id = ? AND id = ?').get(workspaceId, discoveryId) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (row['status'] === 'mission_created') throw new Error('A discovery with a created mission cannot be abandoned; pause or cancel the mission instead');
  db.prepare("UPDATE os_discoveries SET status = 'abandoned', rationale = rationale || ' | ' || ?, updated_at = ? WHERE workspace_id = ? AND id = ?")
    .run(reason.slice(0, 500), nowIso(), workspaceId, discoveryId);
  audit(db, { workspaceId, actor, action: 'autonomy.discovery.abandon', subject: discoveryId, detail: { reason: reason.slice(0, 300) } });
  return viewDiscovery(db.prepare('SELECT * FROM os_discoveries WHERE id = ?').get(discoveryId) as Record<string, unknown>);
}
