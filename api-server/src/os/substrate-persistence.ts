/**
 * WORA Personal — durable substrate persistence (shadow/lab use).
 *
 * File-backed save/load for SubstrateStore: JSON envelope with a
 * SHA-256 checksum over the serialized store, atomic write via a
 * unique temp file in the same directory + fsync + rename, and
 * integrity verification on load (checksum first, then the store's
 * own hash-chain verification in deserialize).
 *
 * Honest limits (docs/SUBSTRATE_DURABLE_PREREG.md): single-process,
 * single-writer; no locking, no WAL, no power-loss guarantee beyond
 * fsync best-effort. Nothing in the runtime calls save/load yet, so
 * this changes no behaviour. Persistence/retrieval is infrastructure,
 * not native learning (storage, retrieval, acquisition, and native
 * learning are four distinct capabilities; learning NOT VERIFIED).
 */
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { SubstrateStore } from './substrate.js';

export const SUBSTRATE_FILE_FORMAT = 'wora-substrate-file-v1';

export interface SubstrateFileEnvelope {
  format: typeof SUBSTRATE_FILE_FORMAT;
  savedAt: string;
  /** SHA-256 hex of payload. */
  sha256: string;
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
  const envelope: SubstrateFileEnvelope = {
    format: SUBSTRATE_FILE_FORMAT,
    savedAt: now,
    sha256: checksum(payload),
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
 * error propagates unchanged. Corrupt, truncated, wrong-format, or
 * checksum-mismatch content throws; the store's hash chain is then
 * verified by SubstrateStore.deserialize.
 */
export function loadSubstrateStore(path: string): SubstrateStore {
  const raw = readFileSync(path, 'utf8');
  let parsed: Partial<SubstrateFileEnvelope>;
  try {
    parsed = JSON.parse(raw) as Partial<SubstrateFileEnvelope>;
  } catch {
    throw new Error(`substrate file ${path} is not valid JSON (corrupt or truncated)`);
  }
  if (parsed.format !== SUBSTRATE_FILE_FORMAT || typeof parsed.payload !== 'string' || typeof parsed.sha256 !== 'string') {
    throw new Error(`substrate file ${path} is not a ${SUBSTRATE_FILE_FORMAT} envelope`);
  }
  if (checksum(parsed.payload) !== parsed.sha256) {
    throw new Error(`substrate file ${path} checksum mismatch (integrity verification failed)`);
  }
  return SubstrateStore.deserialize(parsed.payload);
}
