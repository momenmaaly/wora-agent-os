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
  /** True when a scan bound stopped the query before every candidate was examined. */
  scanTruncated: boolean;
}

/**
 * Hard bounds for one planner shadow query (Instinct RETURN item 3).
 * The hit limit alone did not bound work: a common tag made the scan
 * linear in store size. A shadow query now examines at most this many
 * candidate entries and accounts at most this many scanned bytes
 * (tag bytes + posting-list key bytes + canonical entry bytes),
 * whichever bound is reached first, and reports scanTruncated when a
 * bound bites. Bounds apply to shadowQuery only; direct queryTags
 * callers (sealed evaluation) keep their previous unbounded scan
 * unless they pass explicit bounds.
 */
export const SUBSTRATE_SHADOW_MAX_TOKENS = 32;
export const SUBSTRATE_SHADOW_MAX_ENTRIES_SCANNED = 128;
export const SUBSTRATE_SHADOW_MAX_BYTES_SCANNED = 65_536;

export interface SubstrateScanBounds {
  maxEntriesScanned: number;
  maxBytesScanned: number;
}

export interface SubstrateShadowReport {
  mode: 'shadow';
  queried: boolean;
  hitCount: number;
  hits: Array<{ key: string; kind: SubstrateEntryKind; version: number; evidenceStatus: SubstrateEvidenceStatus }>;
  bytesScanned: number;
  /** Candidate entries actually examined (bounded; see scan bounds above). */
  entriesScanned: number;
  /** True when a scan bound stopped the query early; hits are then partial. */
  scanTruncated: boolean;
  storeEntries: number;
  /** Always false in this increment: shadow mode changes nothing. */
  behaviourChanged: false;
  /** Set only when the shadow query itself failed and was isolated by the planner. */
  error?: 'shadow_query_failed';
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
  /**
   * Canonical serialized size per key, computed once at put/deserialize.
   * Query-time accounting reads this cache instead of re-serializing
   * every candidate, so a single huge entry cannot force unbounded
   * serialization work inside a bounded shadow query: its cached size
   * is checked against the byte bound before it is examined.
   */
  private entryByteSizes = new Map<string, number>();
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
    this.entryByteSizes.set(input.key, entryBytes(entry));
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
    const scanned = entry ? (this.entryByteSizes.get(entry.key) ?? entryBytes(entry)) : 0;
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
  queryTags(tags: string[], limit = 10, bounds?: SubstrateScanBounds): SubstrateQueryResult {
    this.queries += 1;
    const wanted = new Set(tags.map((t) => t.toLowerCase()));
    const maxEntries = bounds ? Math.max(0, Math.floor(bounds.maxEntriesScanned)) : Number.POSITIVE_INFINITY;
    const maxBytes = bounds ? Math.max(0, Math.floor(bounds.maxBytesScanned)) : Number.POSITIVE_INFINITY;
    let bytesScanned = 0;
    let scanTruncated = false;
    const candidateKeys: string[] = [];
    const seenCandidates = new Set<string>();
    // Posting-list walk is itself bounded: collection stops at the
    // entry bound or when the next key's bytes would cross the byte
    // bound, instead of materialising the whole posting list first.
    outer: for (const tag of wanted) {
      const tagBytes = Buffer.byteLength(tag, 'utf8');
      if (bytesScanned + tagBytes > maxBytes) { scanTruncated = true; break; }
      bytesScanned += tagBytes;
      const posting = this.tagIndex.get(tag);
      if (!posting) continue;
      for (const key of posting) {
        const isNewCandidate = !seenCandidates.has(key);
        if (isNewCandidate && candidateKeys.length >= maxEntries) { scanTruncated = true; break outer; }
        // Key bytes are counted per posting-list occurrence, exactly
        // as before bounds existed, so untruncated queries report
        // byte-identical accounting to the unbounded implementation.
        const keyBytes = Buffer.byteLength(key, 'utf8');
        if (bytesScanned + keyBytes > maxBytes) { scanTruncated = true; break outer; }
        bytesScanned += keyBytes;
        if (isNewCandidate) {
          seenCandidates.add(key);
          candidateKeys.push(key);
        }
      }
    }
    const matched: Array<{ entry: SubstrateEntry; overlap: number }> = [];
    let entriesScanned = 0;
    for (const key of candidateKeys) {
      const entry = this.byKey.get(key);
      if (!entry) continue;
      // Cached size is checked before examining the entry, so an
      // entry larger than the remaining byte budget is never
      // serialized or inspected inside a bounded query.
      const size = this.entryByteSizes.get(key) ?? entryBytes(entry);
      if (bytesScanned + size > maxBytes) { scanTruncated = true; break; }
      bytesScanned += size;
      entriesScanned += 1;
      const overlap = entry.tags.filter((t) => wanted.has(t.toLowerCase())).length;
      if (overlap > 0 && entry.evidenceStatus !== 'revoked') matched.push({ entry, overlap });
    }
    matched.sort((a, b) => b.overlap - a.overlap || a.entry.key.localeCompare(b.entry.key));
    const entries = matched.slice(0, limit).map((m) => m.entry);
    this.totalBytesScanned += bytesScanned;
    this.queryHits += entries.length;
    return { entries, bytesScanned, entriesScanned, scanTruncated };
  }

  /**
   * Shadow-mode query for the planner. Read-only; changes no behaviour.
   * Work is hard-bounded (SUBSTRATE_SHADOW_MAX_*): at most 32 unique
   * objective tokens, 128 candidate entries examined, and 65,536
   * accounted scanned bytes per query, regardless of store size.
   * scanTruncated reports when a bound stopped the scan, so partial
   * hits are never presented as a complete search.
   */
  shadowQuery(objective: string): SubstrateShadowReport {
    const allTokens = [...new Set(objective.toLowerCase().split(/[^a-z0-9_-]+/).filter((t) => t.length >= 3))];
    const tokens = allTokens.slice(0, SUBSTRATE_SHADOW_MAX_TOKENS);
    const result = this.queryTags(tokens, 5, {
      maxEntriesScanned: SUBSTRATE_SHADOW_MAX_ENTRIES_SCANNED,
      maxBytesScanned: SUBSTRATE_SHADOW_MAX_BYTES_SCANNED,
    });
    return {
      mode: 'shadow',
      queried: true,
      hitCount: result.entries.length,
      hits: result.entries.map((e) => ({ key: e.key, kind: e.kind, version: e.version, evidenceStatus: e.evidenceStatus })),
      bytesScanned: result.bytesScanned,
      entriesScanned: result.entriesScanned,
      scanTruncated: result.scanTruncated || allTokens.length > tokens.length,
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
      store.entryByteSizes.set(entry.key, entryBytes(entry));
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
  return {
    mode: 'shadow', queried: false, hitCount: 0, hits: [], bytesScanned: 0,
    entriesScanned: 0, scanTruncated: false, storeEntries: 0, behaviourChanged: false,
  };
}
