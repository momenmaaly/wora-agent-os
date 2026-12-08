/**
 * WORA Personal — durable follow-up research questions.
 *
 * A verified experiment may propose the next question. It is persisted as a
 * normal discovery so the existing objective selector and worker own the next
 * cycle; this module does not execute research itself.
 */
import { getOsDb, newId, nowIso, audit } from './db.js';
import type { DiscoveredSource } from './search-provider.js';

export function recordFollowUpDiscovery(input: {
  workspaceId: string; question: string; rationale: string; sources: DiscoveredSource[];
  experimentId: string; dossierId: string; result: string; verification: string; actor: string;
  /** The chain this question inherits, so a line of follow-ups can be measured and capped. */
  chainId?: string | null;
}): string | null {
  const objective = `Follow-up experiment: ${input.question}`.slice(0, 4_000);
  const db = getOsDb();
  const existing = db.prepare('SELECT id, sources FROM os_discoveries WHERE workspace_id = ? AND objective = ?').get(input.workspaceId, objective) as { id?: string; sources?: string } | undefined;
  if (existing?.id) {
    const existingSources = (() => { try { return JSON.parse(existing.sources ?? '[]') as unknown[]; } catch { return []; } })();
    if (!existingSources.length && input.sources.length) {
      db.prepare('UPDATE os_discoveries SET sources = ?, updated_at = ? WHERE workspace_id = ? AND id = ?')
        .run(JSON.stringify(input.sources), nowIso(), input.workspaceId, existing.id);
    }
    if (input.chainId) {
      db.prepare('UPDATE os_discoveries SET chain_id = COALESCE(chain_id, ?), updated_at = ? WHERE workspace_id = ? AND id = ?')
        .run(input.chainId, nowIso(), input.workspaceId, existing.id);
    }
    return existing.id;
  }
  const id = newId('dsc');
  const now = nowIso();
  db.prepare(`INSERT INTO os_discoveries (id, workspace_id, objective, status, score, rationale, evidence, sources, mission_id, chain_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, 'proposed', 0.95, ?, ?, ?, NULL, ?, 'research-follow-up', ?, ?)`)
    .run(id, input.workspaceId, objective, input.rationale.slice(0, 1_000),
      JSON.stringify([{ kind: 'follow-up', experimentId: input.experimentId, dossierId: input.dossierId, experimentResult: input.result, verification: input.verification }]),
      JSON.stringify(input.sources), input.chainId ?? null, now, now);
  audit(db, { workspaceId: input.workspaceId, actor: input.actor, action: 'research.followup.proposed', subject: id, detail: { experimentId: input.experimentId, dossierId: input.dossierId, sources: input.sources.length, question: input.question.slice(0, 300) } });
  return id;
}
