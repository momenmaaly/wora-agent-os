/**
 * WORA OS — measured distance to a converging artifact.
 *
 * Rule 2: a discovery is ranked by the measured distance of the chain it would
 * join, computed only from stored rows. A discovery's own words are not inputs,
 * so no amount of claiming proximity moves a rank.
 */
import { getOsDb, parseJson } from './db.js';
import { DESCRIPTIVE_ARTIFACT_KINDS } from './convergence.js';

export type ConvergenceComponent = 'artifact' | 'proof' | 'converged';
export const CONVERGENCE_COMPONENTS: ConvergenceComponent[] = ['artifact', 'proof', 'converged'];

export interface ChainDistance {
  chainId: string | null;
  measured: boolean;
  distance: number | null;
  missing: ConvergenceComponent[];
  missions: number;
}

const UNMEASURED: ChainDistance = { chainId: null, measured: false, distance: null, missing: [...CONVERGENCE_COMPONENTS], missions: 0 };

/** The missing component names for a stored assessment, for the derived column. */
export function missingComponents(assessment: { converged: boolean; artifact: unknown; proof: unknown }): ConvergenceComponent[] {
  const missing: ConvergenceComponent[] = [];
  if (!assessment.artifact) missing.push('artifact');
  if (!assessment.proof) missing.push('proof');
  if (!assessment.converged) missing.push('converged');
  return missing;
}

export function chainDistance(workspaceId: string, chainId: string | null): ChainDistance {
  if (!chainId) return { ...UNMEASURED };
  const db = getOsDb();
  const missions = db.prepare(`SELECT id, status, outcome_evidence, created_at FROM os_missions
    WHERE workspace_id = ? AND chain_id = ? AND status IN ('completed','failed','canceled','partial')
    ORDER BY created_at DESC LIMIT 200`).all(workspaceId, chainId) as Array<{ id?: string; status?: string; outcome_evidence?: string }>;
  if (missions.length === 0) return { ...UNMEASURED, chainId };

  const placeholders = DESCRIPTIVE_ARTIFACT_KINDS.map(() => '?').join(', ');
  // Only a verified mission's artifacts earn distance. A mission that was never
  // verified, or that carries a citation gap, produced something - a report, a
  // partial dossier - but nothing that proves convergence, and a chain that counted
  // it would look closer to done than it is.
  const artifact = db.prepare(`SELECT 1 AS ok FROM os_artifacts a JOIN os_missions m ON m.id = a.mission_id
    WHERE m.workspace_id = ? AND m.chain_id = ? AND a.kind NOT IN (${placeholders})
      AND m.outcome_status = 'verified' LIMIT 1`)
    .get(workspaceId, chainId, ...DESCRIPTIVE_ARTIFACT_KINDS) as { ok?: number } | undefined;

  // Proof is a completed repair run or a passed verification, in both cases from a
  // mission whose own outcome was verified: proof from an unverified mission proves
  // nothing about the chain.
  const repair = db.prepare(`SELECT 1 AS ok FROM os_runs r JOIN os_tasks t ON t.id = r.task_id JOIN os_missions m ON m.id = r.mission_id
    WHERE m.workspace_id = ? AND m.chain_id = ? AND t.tool = 'code.repair' AND r.status = 'completed' AND m.outcome_status = 'verified' LIMIT 1`)
    .get(workspaceId, chainId) as { ok?: number } | undefined;
  const verified = db.prepare(`SELECT 1 AS ok FROM os_verifications v JOIN os_missions m ON m.id = v.mission_id
    WHERE m.workspace_id = ? AND m.chain_id = ? AND v.result = 'passed' AND m.outcome_status = 'verified' LIMIT 1`)
    .get(workspaceId, chainId) as { ok?: number } | undefined;

  const evidence = parseJson<Record<string, unknown>>(String(missions[0]?.outcome_evidence ?? '{}'), {});
  const converged = (evidence['convergence'] as { converged?: boolean } | undefined)?.converged === true;

  const missing: ConvergenceComponent[] = [];
  if (!artifact) missing.push('artifact');
  if (!repair && !verified) missing.push('proof');
  if (!converged) missing.push('converged');
  return { chainId, measured: true, distance: missing.length, missing, missions: missions.length };
}

/** The chain a mission-born follow-up inherits: the mission's own chain, else the mission itself. */
export function chainForFollowUp(workspaceId: string, missionId: string | null | undefined): string | null {
  if (!missionId) return null;
  const row = getOsDb().prepare('SELECT chain_id FROM os_missions WHERE workspace_id = ? AND id = ?')
    .get(workspaceId, missionId) as { chain_id?: string | null } | undefined;
  return row?.chain_id ?? missionId;
}

/** The same inheritance for a follow-up that only knows its dossier. */
export function chainForDossier(workspaceId: string, dossierId: string | null | undefined): string | null {
  if (!dossierId) return null;
  const rows = getOsDb().prepare("SELECT content FROM os_artifacts WHERE workspace_id = ? AND kind = 'research-dossier' ORDER BY created_at DESC LIMIT 200")
    .all(workspaceId) as Array<{ content: string }>;
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.content) as { id?: string; missionId?: string };
      if (parsed.id === dossierId && parsed.missionId) return chainForFollowUp(workspaceId, parsed.missionId);
    } catch { /* a dossier that does not parse cannot name a chain */ }
  }
  return null;
}

export interface RankableDiscovery { id: string; chainId?: string | null; missionId?: string | null; createdAt: string }

/** The chain a discovery belongs to: its own chain_id, else the chain of the mission it became. */
export function discoveryChain(workspaceId: string, discovery: { chainId?: string | null; missionId?: string | null }): string | null {
  if (discovery.chainId) return discovery.chainId;
  if (!discovery.missionId) return null;
  const row = getOsDb().prepare('SELECT chain_id FROM os_missions WHERE workspace_id = ? AND id = ?')
    .get(workspaceId, discovery.missionId) as { chain_id?: string | null } | undefined;
  return row?.chain_id ?? null;
}

/** Measured before unmeasured, then nearest first, then oldest first. The text is never read. */
export function rankDiscoveries<T extends RankableDiscovery>(workspaceId: string, discoveries: T[]): Array<T & { distance: ChainDistance }> {
  const cache = new Map<string, ChainDistance>();
  const measured = discoveries.map((discovery) => {
    const chainId = discoveryChain(workspaceId, discovery);
    const key = chainId ?? '';
    if (!cache.has(key)) cache.set(key, chainDistance(workspaceId, chainId));
    return { ...discovery, distance: cache.get(key)! };
  });
  return measured.sort((left, right) => {
    if (left.distance.measured !== right.distance.measured) return left.distance.measured ? -1 : 1;
    const leftDistance = left.distance.distance ?? Number.MAX_SAFE_INTEGER;
    const rightDistance = right.distance.distance ?? Number.MAX_SAFE_INTEGER;
    if (leftDistance !== rightDistance) return leftDistance - rightDistance;
    return left.createdAt.localeCompare(right.createdAt);
  });
}
