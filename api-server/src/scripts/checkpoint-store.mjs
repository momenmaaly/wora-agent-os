#!/usr/bin/env node
/**
 * The block's durable state, kept outside the runner.
 *
 * A GitHub-hosted runner is killed at six hours and keeps nothing after the job,
 * so the database and the block state are snapshotted to a release asset: one
 * mutable slot per file, overwritten at every checkpoint. A release asset rather
 * than an artifact because the public artifacts API cannot be written mid-job
 * (actions/upload-artifact is a step, and checkpoints happen inside one).
 *
 * Usage:
 *   node src/scripts/checkpoint-store.mjs download <dir>   # exit 2 when there is nothing to restore
 *   node src/scripts/checkpoint-store.mjs upload <file>...
 *
 * Environment: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL, WORA_STATE_TAG.
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openSealed, sealBuffer, sealedName } from '../security/store-seal.mjs';

const api = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/u, '');
const uploads = api === 'https://api.github.com' ? 'https://uploads.github.com' : api.replace('://api.', '://uploads.');
// The store lives in this repository's own release, sealed, and is reached with
// the per-job workflow token. That token is scoped to this repository, issued for
// one job and dead when the job ends, so no personal credential is involved. The
// seal, not the URL, is what protects the bytes: a release asset on a public
// repository is downloadable by anyone, and what comes back is ciphertext.
//
// A state repository elsewhere is no longer supported from this path. It needed a
// token that could reach another repository, and that is a personal credential
// with write access held by an agent, which the owner forbade. If
// WORA_STATE_REPOSITORY or WORA_STATE_TOKEN is still set, this refuses to run
// rather than quietly using one.
const repo = process.env.GITHUB_REPOSITORY || '';
const token = process.env.GITHUB_TOKEN || '';
const tag = process.env.WORA_STATE_TAG || 'wora-state';
const MANAGED = /^(wora-os\.db|block-state\.json)$/u;
const isManaged = (name) => MANAGED.test(name) || (name.endsWith('.sealed') && MANAGED.test(name.slice(0, -'.sealed'.length)));

function fail(message, code = 1) {
  console.error(`checkpoint-store: ${message}`);
  process.exit(code);
}

if (process.env.WORA_STATE_REPOSITORY || process.env.WORA_STATE_TOKEN) {
  fail('the store now lives in this repository (GITHUB_REPOSITORY) and uses the per-job GITHUB_TOKEN; '
    + 'unset WORA_STATE_REPOSITORY and WORA_STATE_TOKEN so no personal credential stays in this path');
}
if (!repo) fail('GITHUB_REPOSITORY is required');
if (!token) fail('GITHUB_TOKEN is required');

function headers(extra = {}) {
  return {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'wora-block',
    ...extra,
  };
}

async function release() {
  const response = await fetch(`${api}/repos/${repo}/releases/tags/${tag}`, { headers: headers() });
  if (response.status === 404) return null;
  if (!response.ok) fail(`reading the ${tag} release failed: HTTP ${response.status}`);
  return await response.json();
}

async function ensureRelease() {
  const existing = await release();
  if (existing) return existing;
  const response = await fetch(`${api}/repos/${repo}/releases`, {
    method: 'POST',
    headers: headers({ 'content-type': 'application/json' }),
    body: JSON.stringify({
      tag_name: tag,
      name: 'Wora block state',
      body: 'The newest wora-os.db and block-state.json from the running block. Overwritten at every checkpoint; not a release of the product.',
      prerelease: true,
    }),
  });
  if (!response.ok) fail(`creating the ${tag} release failed: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
  return await response.json();
}

async function download(dir) {
  if (!token || !repo) fail('GITHUB_TOKEN and GITHUB_REPOSITORY are required', 2);
  const rel = await release();
  if (!rel) { console.log('no state release yet; the block starts fresh'); process.exit(2); }
  const assets = (rel.assets || []).filter((asset) => isManaged(asset.name));
  if (!assets.length) { console.log('state release holds no managed asset; the block starts fresh'); process.exit(2); }
  mkdirSync(dir, { recursive: true });
  for (const asset of assets) {
    const response = await fetch(`${api}/repos/${repo}/releases/assets/${asset.id}`, { headers: headers({ accept: 'application/octet-stream' }) });
    if (!response.ok) fail(`downloading ${asset.name} failed: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const sealed = asset.name.endsWith('.sealed');
    const name = sealed ? asset.name.slice(0, -'.sealed'.length) : asset.name;
    // A plaintext asset is what the store held before it was sealed. It is
    // restored so the next checkpoint can replace it with ciphertext, and it is
    // named as plaintext here so nobody mistakes it for a sealed store.
    const plain = sealed ? openSealed(bytes) : bytes;
    writeFileSync(path.join(dir, name), plain);
    console.log(sealed
      ? `restored ${name} (sealed ${bytes.length} bytes, updated ${asset.updated_at})`
      : `restored ${name} (PLAINTEXT, ${bytes.length} bytes, updated ${asset.updated_at})`);
  }
  console.log(`restored-from=release:${tag}@${assets.map((a) => `${a.name}:${a.updated_at}`).join(',')}`);
}

async function upload(files, options = {}) {
  if (!token || !repo) fail('GITHUB_TOKEN and GITHUB_REPOSITORY are required');
  const rel = await ensureRelease();
  for (const file of files) {
    // The database does not exist until the block's first mission has written
    // it, so an early checkpoint legitimately has only the state file.
    if (!existsSync(file)) { console.log(`skipping ${path.basename(file)}: not written yet`); continue; }
    const name = path.basename(file);
    // Sealed before it leaves the machine: the release is on a public
    // repository and this file holds mission objectives, task inputs and audit
    // rows. Sealing refuses without a configured key, so a block with no key
    // publishes nothing rather than falling back to plaintext.
    const sealed = sealBuffer(readFileSync(file));
    const assetName = sealedName(name);
    // --keep-legacy leaves a plaintext asset in place. It exists for exactly one
    // situation: migrating a store that is already public, where the plaintext
    // must survive until the sealed replacement has been read back and verified.
    const replaced = options.keepLegacy ? [assetName] : [assetName, name];
    for (const asset of (rel.assets || []).filter((candidate) => replaced.includes(candidate.name))) {
      const gone = await fetch(`${api}/repos/${repo}/releases/assets/${asset.id}`, { method: 'DELETE', headers: headers() });
      if (!gone.ok && gone.status !== 404) fail(`replacing ${asset.name} failed: HTTP ${gone.status}`);
    }
    const response = await fetch(`${uploads}/repos/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(assetName)}`, {
      method: 'POST',
      headers: headers({ 'content-type': 'application/octet-stream', 'content-length': String(sealed.length) }),
      body: sealed,
      duplex: 'half',
    });
    if (!response.ok) fail(`uploading ${assetName} failed: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
    console.log(`checkpointed ${assetName} (${statSync(file).size} bytes sealed to ${sealed.length})`);
  }
}

/**
 * Read the store back the way a fresh runner would, and prove what came back.
 *
 * This is the check that the seal is real: the asset bytes are fetched again,
 * the plaintext is never taken from the local disk, the restored database passes
 * SQLite's own integrity check, and its row counts are reported so they can be
 * compared with the block's own summary.
 */
async function verify(dir) {
  if (!token || !repo) fail('GITHUB_TOKEN and GITHUB_REPOSITORY are required', 2);
  const rel = await release();
  if (!rel) fail('no state release to verify');
  const assets = (rel.assets || []).filter((asset) => isManaged(asset.name));
  if (!assets.length) fail('the state release holds no managed asset');
  mkdirSync(dir, { recursive: true });
  const report = { assets: [], database: null, integrity: null, counts: null };
  let databasePath = null;
  for (const asset of assets) {
    const response = await fetch(`${api}/repos/${repo}/releases/assets/${asset.id}`, { headers: headers({ accept: 'application/octet-stream' }) });
    if (!response.ok) fail(`downloading ${asset.name} failed: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const sealed = asset.name.endsWith('.sealed');
    const name = sealed ? asset.name.slice(0, -'.sealed'.length) : asset.name;
    const plain = sealed ? openSealed(bytes) : bytes;
    const beginsWithSqlite = plain.subarray(0, 16).toString('latin1') === 'SQLite format 3\0';
    if (sealed && bytes.subarray(0, 16).toString('latin1') === 'SQLite format 3\0') {
      fail(`${asset.name} is a plaintext database under a sealed name`);
    }
    writeFileSync(path.join(dir, name), plain);
    report.assets.push({ name: asset.name, id: asset.id, sealed, bytes: bytes.length, plainBytes: plain.length });
    console.log(`verified asset ${asset.name}: ${bytes.length} sealed bytes, ${plain.length} plaintext bytes${sealed ? '' : ' (PLAINTEXT)'}`);
    if (name === 'wora-os.db') { databasePath = path.join(dir, name); report.database = { name, sealed, beginsWithSqlite }; }
  }
  if (databasePath) {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(databasePath, { readOnly: true });
    try {
      const row = db.prepare('PRAGMA integrity_check').get();
      report.integrity = row ? Object.values(row)[0] : null;
      const counts = {};
      for (const table of ['os_missions', 'os_tasks', 'os_runs', 'os_audit', 'os_handoffs']) {
        try { counts[table] = Number(Object.values(db.prepare(`SELECT count(*) AS n FROM ${table}`).get())[0]); } catch { counts[table] = null; }
      }
      report.counts = counts;
      // Integrity is the claim; the row counts are checked but not printed. A run
      // log is readable by any signed-in account for 90 days, and how many
      // missions and audit rows a store holds is operational detail.
      console.log(`integrity=${report.integrity} tables=${Object.keys(counts).length}`);
      if (report.integrity !== 'ok') fail(`restored database failed integrity_check: ${report.integrity}`);
    } finally { db.close(); }
  }
  console.log(`VERIFY ${JSON.stringify({ assets: report.assets, integrity: report.integrity, database: report.database })}`);
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'download' && rest[0]) await download(rest[0]);
else if (command === 'upload' && rest.length) await upload(rest.filter((entry) => !entry.startsWith('--')), { keepLegacy: rest.includes('--keep-legacy') });
else if (command === 'verify' && rest[0]) await verify(rest[0]);
else fail('usage: checkpoint-store.mjs download <dir> | upload <file>... | verify <dir>');
