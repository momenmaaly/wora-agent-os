/**
 * WORA Personal — dynamic capability discovery.
 *
 * Candidates are public leads, not installed capabilities. A lead is persisted
 * with its evidence and security notes, then evaluated with a read-only fetch.
 * Adoption always remains an owner-reviewed extension change.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { discoverSources, type DiscoveredSource } from './search-provider.js';

export type CapabilityStatus = 'discovered' | 'evaluated' | 'monitor' | 'adopted' | 'rejected';

export interface CapabilityCandidate {
  id: string; workspaceId: string; name: string; sourceUrl: string; kind: string;
  status: CapabilityStatus; relevance: number; securityNotes: string[]; evidence: Record<string, unknown>;
  decisionReason: string; createdAt: string; updatedAt: string;
}

const DEFAULT_TOPICS = [
  'open source AI agent tools public GitHub repository',
  'public API for research retrieval technical documentation',
  'open weight coding model local inference tool',
] as const;

function classify(source: DiscoveredSource): string {
  const text = `${source.title} ${source.url}`.toLowerCase();
  if (text.includes('github.com')) return 'public-repository';
  if (/(api|sdk|docs|documentation)/u.test(text)) return 'api-or-documentation';
  if (/(model|weights|llama|whisper|embedding)/u.test(text)) return 'model';
  if (/(tool|cli|library|framework|package)/u.test(text)) return 'tool-or-library';
  return 'public-source';
}

function securityNotes(source: DiscoveredSource): string[] {
  const notes = ['Candidate is untrusted until its documentation and code are reviewed in an isolated environment.'];
  if (/github\.com/iu.test(source.url)) notes.push('Repository code is not executed by discovery; installation requires an isolated evaluation and owner review.');
  if (/api/iu.test(`${source.title} ${source.url}`)) notes.push('API use may require credentials, terms acceptance, or paid usage; none is activated automatically.');
  if (!/^https:/u.test(source.url)) notes.push('Source is not HTTPS; transport cannot be trusted.');
  return notes;
}

function relevance(source: DiscoveredSource): number {
  const text = `${source.title} ${source.snippet}`.toLowerCase();
  const signals = (text.match(/agent|research|automation|model|api|tool|sdk|repo|benchmark|evaluation|documentation|open source/gu) ?? []).length;
  return Math.min(1, Number((0.35 + signals * 0.06 + Math.max(0, source.score) * 0.15).toFixed(3)));
}

export async function discoverCapabilityCandidates(input: { workspaceId: string; actor?: string; topics?: string[]; env?: NodeJS.ProcessEnv }): Promise<{ candidates: CapabilityCandidate[]; failures: string[]; searches: number }> {
  const env = input.env ?? process.env;
  const topics = (input.topics?.length ? input.topics : [...DEFAULT_TOPICS]).slice(0, 3);
  const db = getOsDb();
  const candidates: CapabilityCandidate[] = [];
  const failures: string[] = [];
  for (const topic of topics) {
    try {
      const result = await discoverSources({ objective: topic, maxSources: 4, maxQueries: 1, env });
      for (const source of result.selected) {
        const existing = db.prepare('SELECT id FROM os_capability_candidates WHERE workspace_id = ? AND source_url = ?').get(input.workspaceId, source.url) as { id?: string } | undefined;
        if (existing?.id) continue;
        const id = newId('cap');
        const stamp = nowIso();
        db.prepare(`INSERT INTO os_capability_candidates (id, workspace_id, name, source_url, kind, status, relevance, security_notes, evidence, decision_reason, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'discovered', ?, ?, ?, ?, ?, ?)`)
          .run(id, input.workspaceId, source.title.slice(0, 300), source.url, classify(source), relevance(source), JSON.stringify(securityNotes(source)),
            JSON.stringify({ providerId: source.providerId, title: source.title, snippet: source.snippet, publishedAt: source.publishedAt, sourceScore: source.score }),
            'Discovered from a public search; not evaluated or installed.', stamp, stamp);
        candidates.push(getCapabilityCandidate(input.workspaceId, id)!);
      }
    } catch (error) {
      failures.push(`${topic.slice(0, 100)}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500));
    }
  }
  if (candidates.length) audit(db, { workspaceId: input.workspaceId, actor: input.actor ?? 'capability-discovery', action: 'capabilities.discover', subject: input.workspaceId, detail: { topics: topics.length, candidates: candidates.length, failures } });
  return { candidates, failures, searches: topics.length };
}

function view(row: Record<string, unknown>): CapabilityCandidate {
  return {
    id: String(row['id']), workspaceId: String(row['workspace_id']), name: String(row['name']), sourceUrl: String(row['source_url']),
    kind: String(row['kind']), status: String(row['status']) as CapabilityStatus, relevance: Number(row['relevance'] ?? 0),
    securityNotes: parseJson<string[]>(String(row['security_notes'] ?? '[]'), []), evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
    decisionReason: String(row['decision_reason'] ?? ''), createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
  };
}

export function getCapabilityCandidate(workspaceId: string, id: string): CapabilityCandidate | null {
  const row = getOsDb().prepare('SELECT * FROM os_capability_candidates WHERE workspace_id = ? AND id = ?').get(workspaceId, id) as Record<string, unknown> | undefined;
  return row ? view(row) : null;
}

export function listCapabilityCandidates(workspaceId: string, limit = 50, status?: CapabilityStatus): CapabilityCandidate[] {
  const bounded = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200);
  const rows = status
    ? getOsDb().prepare('SELECT * FROM os_capability_candidates WHERE workspace_id = ? AND status = ? ORDER BY relevance DESC, created_at DESC LIMIT ?').all(workspaceId, status, bounded)
    : getOsDb().prepare('SELECT * FROM os_capability_candidates WHERE workspace_id = ? ORDER BY relevance DESC, created_at DESC LIMIT ?').all(workspaceId, bounded);
  return (rows as unknown as Array<Record<string, unknown>>).map(view);
}

/** Evaluate with a read-only GET, never execute discovered code or install packages. */
export async function evaluateCapabilityCandidate(input: { workspaceId: string; id: string; actor?: string; env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch }): Promise<CapabilityCandidate | null> {
  const candidate = getCapabilityCandidate(input.workspaceId, input.id);
  if (!candidate) return null;
  const fetchImpl = input.fetchImpl ?? fetch;
  let ok = false; let status = 0; let readable = false; let error: string | null = null; let latencyMs = 0;
  const started = Date.now();
  try {
    const response = await fetchImpl(candidate.sourceUrl, { method: 'GET', headers: { accept: 'text/html,application/json,text/plain' }, signal: AbortSignal.timeout(12_000) });
    status = response.status; ok = response.ok;
    const text = await response.text();
    readable = text.trim().length > 80;
  } catch (err) {
    error = err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
  } finally { latencyMs = Date.now() - started; }
  const security = [...candidate.securityNotes];
  if (!ok) security.push(`Read-only fetch failed (HTTP ${status || 'n/a'}); availability is unverified.`);
  if (!candidate.sourceUrl.startsWith('https://')) security.push('Candidate is not HTTPS.');
  const statusNext: CapabilityStatus = ok && readable ? 'monitor' : 'evaluated';
  const reason = ok && readable ? 'Source documentation is reachable and readable; monitor for an owner-reviewed isolated trial.' : 'Source was not readable; no adoption is justified.';
  const evidence = { ...candidate.evidence, probe: { ok, status, readable, latencyMs, error, checkedAt: nowIso() } };
  getOsDb().prepare(`UPDATE os_capability_candidates SET status = ?, security_notes = ?, evidence = ?, decision_reason = ?, updated_at = ? WHERE workspace_id = ? AND id = ?`)
    .run(statusNext, JSON.stringify([...new Set(security)]), JSON.stringify(evidence), reason, nowIso(), input.workspaceId, input.id);
  audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor ?? 'capability-discovery', action: 'capabilities.evaluate', subject: input.id, detail: { ok, status, readable, latencyMs, error } });
  return getCapabilityCandidate(input.workspaceId, input.id);
}

export function decideCapability(input: { workspaceId: string; id: string; actor: string; decision: 'adopt' | 'reject' | 'monitor'; reason: string }): CapabilityCandidate | null {
  const candidate = getCapabilityCandidate(input.workspaceId, input.id);
  if (!candidate) return null;
  if (input.decision === 'adopt' && candidate.status !== 'monitor') throw new Error('Only an evaluated, readable candidate may be adopted after isolated review');
  const map = { adopt: 'adopted', reject: 'rejected', monitor: 'monitor' } as const;
  getOsDb().prepare('UPDATE os_capability_candidates SET status = ?, decision_reason = ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
    .run(map[input.decision], input.reason.slice(0, 1_000), nowIso(), input.workspaceId, input.id);
  audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor, action: `capabilities.${input.decision}`, subject: input.id, detail: { reason: input.reason.slice(0, 500) } });
  return getCapabilityCandidate(input.workspaceId, input.id);
}
