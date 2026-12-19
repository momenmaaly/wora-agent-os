/**
 * WORA Personal — durable substrate persistence (shadow/lab use).
 *
 * File-backed save/load for SubstrateStore: JSON envelope with a
 * SHA-256 checksum over the serialized store plus the store's
 * sequence-level commitment (entry count, operation count, ordered
 * chain head, commitment hash) duplicated in the envelope, atomic
 * write via a unique temp file in the same directory + fsync +
 * rename, and integrity verification on load (envelope fields and
 * checksum first, then the store's sequence-chain verification in
 * deserialize, then envelope-vs-payload commitment cross-check).
 * Per-record hashes and the unkeyed payload checksum alone do not
 * establish completeness: a deleted middle record previously passed
 * deserialize, and passed load if the checksum was recomputed. The
 * sequence commitment is what detects missing/reordered/modified/
 * truncated records; it is unkeyed tamper-evidence, not authenticity
 * against a full consistent rewrite (no secret/external anchor).
 *
 * Honest limits (docs/SUBSTRATE_DURABLE_PREREG.md): SINGLE-WRITER
 * ONLY, single-process; no locking, no WAL, no power-loss guarantee
 * beyond fsync best-effort. Concurrent writers to the same path are
 * unsupported and no concurrent-write safety is claimed: two writers
 * can interleave temp/rename and silently lose one another's save. Nothing in the runtime calls save/load yet, so
 * this changes no behaviour. Persistence/retrieval is infrastructure,
 * not native learning (storage, retrieval, acquisition, and native
 * learning are four distinct capabilities; learning NOT VERIFIED).
 */
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { SubstrateStore } from './substrate.js';

export const SUBSTRATE_FILE_FORMAT = 'wora-substrate-file-v2';

export interface SubstrateFileEnvelope {
  format: typeof SUBSTRATE_FILE_FORMAT;
  savedAt: string;
  /** SHA-256 hex of payload. */
  sha256: string;
  /** Sequence-level commitment, cross-checked against the payload on load. */
  entryCount: number;
  operationCount: number;
  chainHead: string;
  sequenceCommitment: string;
  /** SubstrateStore.serialize() output. */
  payload: string;
}

function checksum(payload: string): string {
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

/**
 * Atomically persist the store to `path`: write a unique temp file in
 * the same directory, fsync it, rename over the target, then fsync
 * the directory best-effort. A crash before the rename leaves the
 * previous file intact; a leftover temp file never affects load.
 * Returns the envelope written.
 */
export function saveSubstrateStore(
  store: SubstrateStore,
  path: string,
  now: string = new Date().toISOString(),
): SubstrateFileEnvelope {
  const payload = store.serialize();
  const commitment = store.sequenceCommitment();
  const envelope: SubstrateFileEnvelope = {
    format: SUBSTRATE_FILE_FORMAT,
    savedAt: now,
    sha256: checksum(payload),
    entryCount: commitment.entryCount,
    operationCount: commitment.operationCount,
    chainHead: commitment.chainHead,
    sequenceCommitment: commitment.commitment,
    payload,
  };
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${path}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  try {
    writeFileSync(tmpPath, JSON.stringify(envelope), 'utf8');
    const fd = openSync(tmpPath, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmpPath, path);
  } catch (error) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // Temp file may not exist; the original error is the signal.
    }
    throw error;
  }
  try {
    const dirFd = openSync(dir, 'r');
    try {
      fsyncSync(dirFd);
    } finally {
      closeSync(dirFd);
    }
  } catch {
    // Directory fsync is best-effort (unsupported on some platforms).
  }
  return envelope;
}

/**
 * Load a store saved by saveSubstrateStore. Missing file: the ENOENT
 * error propagates unchanged (a leftover temp file is never loaded
 * as a substitute). Corrupt, truncated, wrong-format, checksum- or
 * sequence-commitment-mismatch content throws; a torn or partial
 * file is never silently accepted as a complete store. The store's
 * operation-sequence chain is verified by SubstrateStore.deserialize
 * and cross-checked against the envelope commitment.
 */
export function loadSubstrateStore(path: string): SubstrateStore {
  const raw = readFileSync(path, 'utf8');
  let parsed: Partial<SubstrateFileEnvelope>;
  try {
    parsed = JSON.parse(raw) as Partial<SubstrateFileEnvelope>;
  } catch {
    throw new Error(`substrate file ${path} is not valid JSON (corrupt or truncated)`);
  }
  if (parsed.format !== SUBSTRATE_FILE_FORMAT || typeof parsed.payload !== 'string' || typeof parsed.sha256 !== 'string'
    || typeof parsed.entryCount !== 'number' || typeof parsed.operationCount !== 'number'
    || typeof parsed.chainHead !== 'string' || typeof parsed.sequenceCommitment !== 'string') {
    throw new Error(`substrate file ${path} is not a ${SUBSTRATE_FILE_FORMAT} envelope (missing sequence commitment fields are rejected, not silently accepted)`);
  }
  if (checksum(parsed.payload) !== parsed.sha256) {
    throw new Error(`substrate file ${path} checksum mismatch (integrity verification failed)`);
  }
  const store = SubstrateStore.deserialize(parsed.payload);
  const commitment = store.sequenceCommitment();
  if (commitment.entryCount !== parsed.entryCount || commitment.operationCount !== parsed.operationCount
    || commitment.chainHead !== parsed.chainHead || commitment.commitment !== parsed.sequenceCommitment) {
    throw new Error(`substrate file ${path} sequence commitment mismatch (integrity verification failed: missing, reordered, modified, or truncated records)`);
  }
  return store;
}
