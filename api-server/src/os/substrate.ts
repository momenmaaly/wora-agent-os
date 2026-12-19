/**
 * WORA Personal — persistent native substrate kernel (v0).
 *
 * A versioned store of learned structures (concepts, relations,
 * fragments, macros, causal graphs/mechanisms, schemas, policies)
 * with provenance, evidence status, a SHA-256 hash chain over the
 * ordered sequence of write operations, a sequence-level commitment
 * (entry count + operation count + ordered chain head + commitment
 * hash, verified on deserialize), indexed tag retrieval, and
 * resource accounting. Durable file persistence
 * (atomic write, checksum + integrity verify on load) lives in
 * substrate-persistence.ts. The planner queries it in shadow mode only:
 * a shadow report is attached to the planner outcome and never
 * alters tasks, prompts, provider choice, or execution.
 *
 * Scientific boundary (momen, 2026-12-19): storage, retrieval,
 * acquisition, and native learning are four distinct capabilities.
 * This module implements storage and retrieval, plus a mechanical
 * acquisition interface (experience record -> candidate entry).
 * It does not learn concepts or relationships, construct reusable
 * representations, discover relationships beyond stored data,
 * transfer across domains, or change behaviour. Those remain
 * NOT VERIFIED until experiments demonstrate them; a hit-rate here
 * measures retrieval, not learning.
 */
import { createHash } from 'node:crypto';

export type SubstrateEntryKind =
  | 'concept' | 'relation' | 'fragment' | 'macro' | 'causal' | 'schema' | 'policy';

export type SubstrateEvidenceStatus =
  | 'candidate' | 'supported' | 'verified' | 'demoted' | 'revoked';

export interface SubstrateProvenance {
  /** Where the entry came from, e.g. 'experience', 'lab', 'operator'. */
  source: string;
  /** Reference into that source (experience id, run id, file, PR). */
  sourceRef: string;
  createdBy: string;
}

export interface SubstrateEntryVersion {
  version: number;
  payload: unknown;
  hash: string;
  updatedAt: string;
}

export interface SubstrateEntry {
  id: string;
  key: string;
  kind: SubstrateEntryKind;
  tags: string[];
  payload: unknown;
  provenance: SubstrateProvenance;
  evidenceStatus: SubstrateEvidenceStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  hash: string;
  prevHash: string;
  history: SubstrateEntryVersion[];
}

export interface SubstratePutInput {
  key: string;
  kind: SubstrateEntryKind;
  tags?: string[];
  payload: unknown;
  provenance: SubstrateProvenance;
  evidenceStatus?: SubstrateEvidenceStatus;
}

/**
 * One unit of experience offered to the substrate. Acquisition turns
 * this into a candidate entry mechanically; it does not interpret,
 * generalise, or learn from it. Future learning mechanisms consume
 * the same record shape and must prove transfer/behaviour change
 * beyond retrieval-only controls before any learning claim.
 */
export interface ExperienceRecord {
  id: string;
  key: string;
  kind?: SubstrateEntryKind;
  tags?: string[];
  outcome: string;
  payload?: unknown;
  observedAt?: string;
}

export interface SubstrateQueryResult {
  entries: SubstrateEntry[];
  /** Serialized bytes of every entry examined to answer the query. */
  bytesScanned: number;
  entriesScanned: number;
}

export interface SubstrateShadowReport {
  mode: 'shadow';
  queried: boolean;
  hitCount: number;
  hits: Array<{ key: string; kind: SubstrateEntryKind; version: number; evidenceStatus: SubstrateEvidenceStatus }>;
  bytesScanned: number;
  storeEntries: number;
  /** Always false in this increment: shadow mode changes nothing. */
  behaviourChanged: false;
}

/**
 * One write operation in the store's ordered sequence. The chain is
 * over operations (every put/acquire/setEvidenceStatus), not over the
 * current-entries list: updating an existing key appends a record
 * whose prevHash is the previous operation's hash, wherever that key
 * sits in insertion order. Per-entry hashes alone do not establish
 * completeness (a deleted middle entry leaves every surviving entry
 * self-consistent); the contiguous sequence records plus the
 * commitment below are what make a missing, reordered, or truncated
 * record detectable on load.
 */
export interface SubstrateSequenceRecord {
  seq: number;
  key: string;
  version: number;
  hash: string;
  prevHash: string;
}

/** Sequence-level commitment over the whole serialized store. */
export interface SubstrateSequenceCommitment {
  entryCount: number;
  operationCount: number;
  /** Hash of the last operation in the sequence (genesis if empty). */
  chainHead: string;
  /**
   * SHA-256 over the canonical form of {format, entryCount,
   * operationCount, chainHead, entries (in order), records (in
   * order)}. Unkeyed: it detects deletion/reorder/modification/
   * truncation that does not also rewrite the chain consistently;
   * it is tamper-evidence, not authenticity (no secret or external
   * anchor), so a full consistent rewrite is out of scope.
   */
  commitment: string;
}

export interface SubstrateStats {
  entries: number;
  serializedBytes: number;
  queries: number;
  queryHits: number;
  totalBytesScanned: number;
  acquisitions: number;
  headHash: string;
}

const GENESIS_HASH = '0'.repeat(64);
export const SUBSTRATE_FORMAT = 'wora-substrate-v1';

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((k) => `${JSON.stringify(k)}:${canonical(record[k])}`).join(',')}}`;
}

function entryHash(prevHash: string, core: Record<string, unknown>): string {
  return createHash('sha256').update(prevHash).update(canonical(core)).digest('hex');
}

function entryBytes(entry: SubstrateEntry): number {
  return Buffer.byteLength(canonical(entry), 'utf8');
}

export class SubstrateStore {
  private byKey = new Map<string, SubstrateEntry>();
  private order: string[] = [];
  /** Inverted tag index: lowercased tag -> keys carrying it. */
  private tagIndex = new Map<string, Set<string>>();
  private headHash = GENESIS_HASH;
  /** Ordered write-operation sequence; see SubstrateSequenceRecord. */
  private sequence: SubstrateSequenceRecord[] = [];
  private queries = 0;
  private queryHits = 0;
  private totalBytesScanned = 0;
  private acquisitions = 0;

  put(input: SubstratePutInput, now: string = new Date().toISOString()): SubstrateEntry {
    if (!input.key) throw new Error('substrate entry requires a key');
    if (!input.provenance?.source || !input.provenance?.sourceRef || !input.provenance?.createdBy) {
      throw new Error('substrate entry requires full provenance (source, sourceRef, createdBy)');
    }
    const existing = this.byKey.get(input.key);
    const version = existing ? existing.version + 1 : 1;
    const core = {
      key: input.key, kind: input.kind, tags: [...(input.tags ?? [])].sort(),
      payload: input.payload, provenance: input.provenance,
      evidenceStatus: input.evidenceStatus ?? existing?.evidenceStatus ?? 'candidate',
      version,
    };
    const hash = entryHash(this.headHash, core);
    const entry: SubstrateEntry = {
      id: existing?.id ?? `sub-${createHash('sha256').update(input.key).digest('hex').slice(0, 16)}`,
      key: input.key,
      kind: input.kind,
      tags: core.tags,
      payload: input.payload,
      provenance: input.provenance,
      evidenceStatus: core.evidenceStatus,
      version,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      hash,
      prevHash: this.headHash,
      history: existing
        ? [...existing.history, { version: existing.version, payload: existing.payload, hash: existing.hash, updatedAt: existing.updatedAt }]
        : [],
    };
    this.sequence.push({ seq: this.sequence.length, key: input.key, version, hash, prevHash: this.headHash });
    if (!existing) this.order.push(input.key);
    if (existing) this.indexRemove(existing);
    this.byKey.set(input.key, entry);
    this.indexAdd(entry);
    this.headHash = hash;
    return entry;
  }

  private indexAdd(entry: SubstrateEntry): void {
    for (const tag of entry.tags) {
      const normalized = tag.toLowerCase();
      let posting = this.tagIndex.get(normalized);
      if (!posting) {
        posting = new Set<string>();
        this.tagIndex.set(normalized, posting);
      }
      posting.add(entry.key);
    }
  }

  private indexRemove(entry: SubstrateEntry): void {
    for (const tag of entry.tags) {
      const normalized = tag.toLowerCase();
      const posting = this.tagIndex.get(normalized);
      if (!posting) continue;
      posting.delete(entry.key);
      if (posting.size === 0) this.tagIndex.delete(normalized);
    }
  }

  /** Mechanical acquisition: experience record -> candidate entry. Not learning. */
  acquire(record: ExperienceRecord, now: string = new Date().toISOString()): SubstrateEntry {
    if (!record.id || !record.key) throw new Error('experience record requires id and key');
    this.acquisitions += 1;
    return this.put({
      key: record.key,
      kind: record.kind ?? 'schema',
      tags: record.tags ?? [],
      payload: record.payload ?? { outcome: record.outcome },
      provenance: { source: 'experience', sourceRef: record.id, createdBy: 'substrate-acquire' },
      evidenceStatus: 'candidate',
    }, now);
  }

  setEvidenceStatus(key: string, status: SubstrateEvidenceStatus, now: string = new Date().toISOString()): SubstrateEntry {
    const existing = this.byKey.get(key);
    if (!existing) throw new Error(`no substrate entry for key ${key}`);
    return this.put({
      key, kind: existing.kind, tags: existing.tags, payload: existing.payload,
      provenance: existing.provenance, evidenceStatus: status,
    }, now);
  }

  getByKey(key: string): SubstrateEntry | null {
    this.queries += 1;
    const entry = this.byKey.get(key) ?? null;
    const scanned = entry ? entryBytes(entry) : 0;
    this.totalBytesScanned += scanned;
    if (entry) this.queryHits += 1;
    return entry;
  }

  /**
   * Indexed tag retrieval: candidates come from the inverted index
   * posting lists, not a scan of every entry. Accounting (frozen in
   * docs/SUBSTRATE_DURABLE_PREREG.md): entriesScanned is the candidate
   * count examined; bytesScanned is the canonical serialized bytes of
   * candidate entries plus, per queried tag, the tag bytes and its
   * posting-list key bytes.
   */
  queryTags(tags: string[], limit = 10): SubstrateQueryResult {
    this.queries += 1;
    const wanted = new Set(tags.map((t) => t.toLowerCase()));
    let bytesScanned = 0;
    const candidateKeys = new Set<string>();
    for (const tag of wanted) {
      bytesScanned += Buffer.byteLength(tag, 'utf8');
      const posting = this.tagIndex.get(tag);
      if (!posting) continue;
      for (const key of posting) {
        bytesScanned += Buffer.byteLength(key, 'utf8');
        candidateKeys.add(key);
      }
    }
    const matched: Array<{ entry: SubstrateEntry; overlap: number }> = [];
    for (const key of candidateKeys) {
      const entry = this.byKey.get(key);
      if (!entry) continue;
      bytesScanned += entryBytes(entry);
      const overlap = entry.tags.filter((t) => wanted.has(t.toLowerCase())).length;
      if (overlap > 0 && entry.evidenceStatus !== 'revoked') matched.push({ entry, overlap });
    }
    matched.sort((a, b) => b.overlap - a.overlap || a.entry.key.localeCompare(b.entry.key));
    const entries = matched.slice(0, limit).map((m) => m.entry);
    this.totalBytesScanned += bytesScanned;
    this.queryHits += entries.length;
    return { entries, bytesScanned, entriesScanned: candidateKeys.size };
  }

  /** Shadow-mode query for the planner. Read-only; changes no behaviour. */
  shadowQuery(objective: string): SubstrateShadowReport {
    const tokens = [...new Set(objective.toLowerCase().split(/[^a-z0-9_-]+/).filter((t) => t.length >= 3))];
    const result = this.queryTags(tokens, 5);
    return {
      mode: 'shadow',
      queried: true,
      hitCount: result.entries.length,
      hits: result.entries.map((e) => ({ key: e.key, kind: e.kind, version: e.version, evidenceStatus: e.evidenceStatus })),
      bytesScanned: result.bytesScanned,
      storeEntries: this.order.length,
      behaviourChanged: false,
    };
  }

  entries(): SubstrateEntry[] {
    return this.order.map((key) => this.byKey.get(key)!);
  }

  /** Sequence-level commitment for the current state; see interface. */
  sequenceCommitment(): SubstrateSequenceCommitment {
    const entries = this.entries();
    const base = {
      entryCount: entries.length,
      operationCount: this.sequence.length,
      chainHead: this.headHash,
    };
    const commitment = createHash('sha256')
      .update(canonical({ format: SUBSTRATE_FORMAT, ...base, entries, records: this.sequence }))
      .digest('hex');
    return { ...base, commitment };
  }

  serialize(): string {
    return JSON.stringify({
      format: SUBSTRATE_FORMAT,
      headHash: this.headHash,
      entries: this.entries(),
      sequence: { ...this.sequenceCommitment(), records: this.sequence },
    });
  }

  /**
   * Full integrity check. Per-entry hashes recomputing from each
   * entry's own stored prevHash is NOT sufficient (that is what let
   * a deleted middle record pass before this fix): this also checks
   * the operation sequence is contiguous from genesis, every
   * record's prevHash links to the previous record's hash, the head
   * is exactly the last record's hash, every entry is accounted for
   * by the records for its key (current version and history hashes,
   * in order), no record's key is missing from the entries, and
   * entry order matches first-write order. Single-writer only: the
   * sequence is maintained by this process; concurrent writers are
   * not supported and no concurrent-write safety is claimed.
   */
  verifyIntegrity(): boolean {
    if (new Set(this.order).size !== this.order.length) return false;
    if (this.byKey.size !== this.order.length) return false;
    let prev = GENESIS_HASH;
    const recordsByKey = new Map<string, SubstrateSequenceRecord[]>();
    const firstWriteOrder: string[] = [];
    for (let i = 0; i < this.sequence.length; i += 1) {
      const record = this.sequence[i]!;
      if (record.seq !== i || record.prevHash !== prev) return false;
      if (!recordsByKey.has(record.key)) {
        recordsByKey.set(record.key, []);
        firstWriteOrder.push(record.key);
      }
      const keyRecords = recordsByKey.get(record.key)!;
      if (record.version !== keyRecords.length + 1) return false;
      keyRecords.push(record);
      prev = record.hash;
    }
    if (this.headHash !== prev) return false;
    if (firstWriteOrder.length !== this.order.length) return false;
    if (!firstWriteOrder.every((key, i) => key === this.order[i])) return false;
    for (const entry of this.entries()) {
      const core = {
        key: entry.key, kind: entry.kind, tags: [...entry.tags].sort(),
        payload: entry.payload, provenance: entry.provenance,
        evidenceStatus: entry.evidenceStatus, version: entry.version,
      };
      if (entryHash(entry.prevHash, core) !== entry.hash) return false;
      const keyRecords = recordsByKey.get(entry.key);
      if (!keyRecords || keyRecords.length !== entry.version) return false;
      const last = keyRecords[keyRecords.length - 1]!;
      if (last.hash !== entry.hash || last.prevHash !== entry.prevHash) return false;
      if (entry.history.length !== entry.version - 1) return false;
      for (let v = 0; v < entry.history.length; v += 1) {
        if (entry.history[v]!.version !== v + 1) return false;
        if (entry.history[v]!.hash !== keyRecords[v]!.hash) return false;
      }
    }
    return true;
  }

  static deserialize(json: string): SubstrateStore {
    let parsed: {
      format?: string;
      headHash?: string;
      entries?: SubstrateEntry[];
      sequence?: SubstrateSequenceCommitment & { records?: SubstrateSequenceRecord[] };
    };
    try {
      parsed = JSON.parse(json) as typeof parsed;
    } catch {
      throw new Error('substrate integrity verification failed: not valid JSON (corrupt or truncated)');
    }
    if (parsed.format !== SUBSTRATE_FORMAT || !Array.isArray(parsed.entries) || typeof parsed.headHash !== 'string') {
      throw new Error(`not a ${SUBSTRATE_FORMAT} store (pre-sequence-commitment formats are rejected, not silently accepted)`);
    }
    const seq = parsed.sequence;
    if (!seq || !Array.isArray(seq.records)
      || typeof seq.entryCount !== 'number' || typeof seq.operationCount !== 'number'
      || typeof seq.chainHead !== 'string' || typeof seq.commitment !== 'string') {
      throw new Error('substrate integrity verification failed: missing sequence commitment');
    }
    if (seq.entryCount !== parsed.entries.length || seq.operationCount !== seq.records.length
      || seq.chainHead !== parsed.headHash) {
      throw new Error('substrate integrity verification failed: sequence count/head mismatch (missing or truncated records)');
    }
    const store = new SubstrateStore();
    for (const entry of parsed.entries) {
      if (store.byKey.has(entry.key)) {
        throw new Error('substrate integrity verification failed: duplicate entry key');
      }
      store.byKey.set(entry.key, entry);
      store.order.push(entry.key);
      store.indexAdd(entry);
    }
    store.headHash = parsed.headHash;
    store.sequence = seq.records;
    if (store.sequenceCommitment().commitment !== seq.commitment) {
      throw new Error('substrate integrity verification failed: sequence commitment mismatch (missing, reordered, modified, or truncated records)');
    }
    if (!store.verifyIntegrity()) throw new Error('substrate integrity verification failed: sequence chain verification failed');
    return store;
  }

  stats(): SubstrateStats {
    return {
      entries: this.order.length,
      serializedBytes: Buffer.byteLength(this.serialize(), 'utf8'),
      queries: this.queries,
      queryHits: this.queryHits,
      totalBytesScanned: this.totalBytesScanned,
      acquisitions: this.acquisitions,
      headHash: this.headHash,
    };
  }
}

export function emptyShadowReport(): SubstrateShadowReport {
  return { mode: 'shadow', queried: false, hitCount: 0, hits: [], bytesScanned: 0, storeEntries: 0, behaviourChanged: false };
}
