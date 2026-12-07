/**
 * WORA OS — claims registry.
 *
 * The lab half of the system. A claim is only worth recording if it could be
 * wrong, so every record carries the observation that would refute it, and a
 * verdict of supported or refuted is refused unless at least one evidence
 * reference is attached. Undetermined is the honest default, not a failure.
 *
 * Nothing in mission execution reads or writes this yet; it is a store with a
 * rule in it, so the rule can be tested before anything depends on it.
 */
import { getOsDb, newId, nowIso } from './db.js';

export type ClaimVerdict = 'supported' | 'refuted' | 'undetermined';
export type EvidenceKind = 'test' | 'run' | 'artifact' | 'output' | 'file';

export type EvidenceRef = {
  /** What sort of thing the reference points at. */
  kind: EvidenceKind;
  /** A test file and name, a run id, an artifact id, a file path or captured output. */
  ref: string;
  /** Optional short note on what the reference shows. */
  note?: string;
};

export type ClaimInput = {
  /** The claim itself, in one sentence. */
  statement: string;
  /** What we believed before testing it. */
  hypothesis: string;
  /** The specific observation that would prove the claim wrong. Required. */
  falsifier: string;
  evidence?: EvidenceRef[];
  /** Defaults to undetermined. */
  verdict?: ClaimVerdict;
  missionId?: string | null;
  workspaceId?: string;
};

export type ClaimRecord = {
  id: string;
  workspaceId: string;
  statement: string;
  hypothesis: string;
  falsifier: string;
  evidence: EvidenceRef[];
  verdict: ClaimVerdict;
  missionId: string | null;
  createdAt: string;
  decidedAt: string | null;
};

/** Thrown when a claim breaks the registry's rule. Nothing is written. */
export class ClaimError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClaimError';
  }
}

const VERDICTS: ClaimVerdict[] = ['supported', 'refuted', 'undetermined'];
const KINDS: EvidenceKind[] = ['test', 'run', 'artifact', 'output', 'file'];

const DDL = `
CREATE TABLE IF NOT EXISTS os_claims (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL DEFAULT '',
  statement TEXT NOT NULL,
  hypothesis TEXT NOT NULL,
  falsifier TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '[]',
  verdict TEXT NOT NULL DEFAULT 'undetermined',
  mission_id TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_os_claims_ws ON os_claims(workspace_id, created_at);
CREATE INDEX IF NOT EXISTS idx_os_claims_verdict ON os_claims(verdict);
`;

let ensured = false;
function ensureTable(): void {
  if (ensured) return;
  getOsDb().exec(DDL);
  ensured = true;
}

function required(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ClaimError(`${field} is required: a claim without one cannot be tested`);
  }
  return value.trim();
}

function normalizeEvidence(input: unknown): EvidenceRef[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new ClaimError('evidence must be an array of references');
  return input.map((item, index) => {
    const ref = item as Partial<EvidenceRef> | null;
    if (!ref || typeof ref !== 'object') throw new ClaimError(`evidence[${index}] must be an object`);
    if (!KINDS.includes(ref.kind as EvidenceKind)) {
      throw new ClaimError(`evidence[${index}].kind must be one of ${KINDS.join(', ')}`);
    }
    if (typeof ref.ref !== 'string' || ref.ref.trim().length === 0) {
      throw new ClaimError(`evidence[${index}].ref is required: a reference has to point at something`);
    }
    const out: EvidenceRef = { kind: ref.kind as EvidenceKind, ref: ref.ref.trim() };
    if (typeof ref.note === 'string' && ref.note.trim().length > 0) out.note = ref.note.trim();
    return out;
  });
}

function rowToRecord(row: Record<string, unknown>): ClaimRecord {
  return {
    id: String(row['id']),
    workspaceId: String(row['workspace_id'] ?? ''),
    statement: String(row['statement']),
    hypothesis: String(row['hypothesis']),
    falsifier: String(row['falsifier']),
    evidence: JSON.parse(String(row['evidence'] ?? '[]')) as EvidenceRef[],
    verdict: String(row['verdict']) as ClaimVerdict,
    missionId: row['mission_id'] === null || row['mission_id'] === undefined ? null : String(row['mission_id']),
    createdAt: String(row['created_at']),
    decidedAt: row['decided_at'] === null || row['decided_at'] === undefined ? null : String(row['decided_at']),
  };
}

/**
 * Record a claim. Refuses, writing nothing, when the claim is unsupported by
 * evidence or cannot be tested at all.
 */
export function recordClaim(input: ClaimInput): ClaimRecord {
  const statement = required(input?.statement, 'statement');
  const hypothesis = required(input?.hypothesis, 'hypothesis');
  const falsifier = required(input?.falsifier, 'falsifier');
  const evidence = normalizeEvidence(input?.evidence);
  const verdict = (input?.verdict ?? 'undetermined') as ClaimVerdict;
  if (!VERDICTS.includes(verdict)) {
    throw new ClaimError(`verdict must be one of ${VERDICTS.join(', ')}`);
  }
  if (verdict !== 'undetermined' && evidence.length === 0) {
    throw new ClaimError(
      `refusing a ${verdict} claim with no evidence: attach at least one evidence reference, or record it as undetermined`,
    );
  }
  const decided = verdict === 'undetermined' ? null : nowIso();
  const record: ClaimRecord = {
    id: newId('clm'),
    workspaceId: typeof input?.workspaceId === 'string' ? input.workspaceId : '',
    statement,
    hypothesis,
    falsifier,
    evidence,
    verdict,
    missionId: typeof input?.missionId === 'string' && input.missionId.length > 0 ? input.missionId : null,
    createdAt: nowIso(),
    decidedAt: decided,
  };
  ensureTable();
  getOsDb().prepare(`INSERT INTO os_claims
    (id, workspace_id, statement, hypothesis, falsifier, evidence, verdict, mission_id, created_at, decided_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    record.id, record.workspaceId, record.statement, record.hypothesis, record.falsifier,
    JSON.stringify(record.evidence), record.verdict, record.missionId, record.createdAt, record.decidedAt,
  );
  return record;
}

export function getClaim(id: string): ClaimRecord | null {
  ensureTable();
  const row = getOsDb().prepare('SELECT * FROM os_claims WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? rowToRecord(row) : null;
}

export function listClaims(filter: { workspaceId?: string; verdict?: ClaimVerdict; missionId?: string } = {}): ClaimRecord[] {
  ensureTable();
  const where: string[] = [];
  const args: unknown[] = [];
  if (filter.workspaceId !== undefined) { where.push('workspace_id = ?'); args.push(filter.workspaceId); }
  if (filter.verdict !== undefined) { where.push('verdict = ?'); args.push(filter.verdict); }
  if (filter.missionId !== undefined) { where.push('mission_id = ?'); args.push(filter.missionId); }
  const sql = `SELECT * FROM os_claims${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC`;
  return (getOsDb().prepare(sql).all(...(args as never[])) as Array<Record<string, unknown>>).map(rowToRecord);
}
