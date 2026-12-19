// Run-provenance envelope for substrate experiment artifacts
// (docs/NATIVE_LEARNING_ABLATION_PREREG.md). Future runners wrap
// their result payload with createProvenanceArtifact() so every
// artifact records, and is hash-linked to: the preregistration file
// hash, the implementation commit, a run ID, the environment, the
// seeds, and execution timestamps. Any later edit to the payload or
// to the provenance record breaks verification.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** Deterministic JSON: object keys sorted at every depth. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function fileSha256(path) {
  return sha256Hex(readFileSync(path));
}

const COMMIT_RE = /^[0-9a-f]{40}$/;

/**
 * Build { provenance, payload }. Required: preregPath (repo-relative,
 * recorded), preregFile (filesystem path hashed at run time),
 * implementationCommit (full 40-hex SHA of the committed code that
 * produced the run; the runner must refuse to run without it, since
 * an artifact cannot name the commit that later contains itself),
 * seeds, startedAt, finishedAt (ISO 8601), implementationFiles
 * (repo-relative path -> filesystem path, hashed at run time).
 */
export function createProvenanceArtifact({
  preregPath, preregFile, implementationCommit, seeds,
  startedAt, finishedAt, implementationFiles = {}, command = process.argv.slice(1),
  payload,
}) {
  if (!COMMIT_RE.test(implementationCommit ?? '')) {
    throw new Error('implementationCommit must be a full 40-hex commit SHA');
  }
  if (!preregPath || !preregFile) throw new Error('preregPath and preregFile are required');
  if (!Array.isArray(seeds) || seeds.length === 0) throw new Error('seeds are required');
  if (!startedAt || !finishedAt) throw new Error('startedAt and finishedAt are required');
  const implementationFileSha256 = {};
  for (const [repoPath, file] of Object.entries(implementationFiles)) {
    implementationFileSha256[repoPath] = fileSha256(file);
  }
  const provenance = {
    format: 'wora-run-provenance-v1',
    runId: randomUUID(),
    preregPath,
    preregSha256: fileSha256(preregFile),
    implementationCommit,
    seeds,
    startedAt,
    finishedAt,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    command,
    implementationFileSha256,
    payloadSha256: sha256Hex(canonicalJson(payload)),
  };
  provenance.envelopeSha256 = sha256Hex(canonicalJson(provenance));
  return { provenance, payload };
}

/** Recompute both hashes; true only if payload and provenance are intact. */
export function verifyProvenanceArtifact(artifact) {
  const provenance = artifact?.provenance;
  if (!provenance || provenance.format !== 'wora-run-provenance-v1') return false;
  if (sha256Hex(canonicalJson(artifact.payload)) !== provenance.payloadSha256) return false;
  const { envelopeSha256, ...rest } = provenance;
  return sha256Hex(canonicalJson(rest)) === envelopeSha256;
}
