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
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const api = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/u, '');
const uploads = api === 'https://api.github.com' ? 'https://uploads.github.com' : api.replace('://api.', '://uploads.');
const repo = process.env.GITHUB_REPOSITORY || '';
const token = process.env.GITHUB_TOKEN || '';
const tag = process.env.WORA_STATE_TAG || 'wora-state';
const MANAGED = /^(wora-os\.db|block-state\.json)$/u;

function fail(message, code = 1) {
  console.error(`checkpoint-store: ${message}`);
  process.exit(code);
}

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
  const assets = (rel.assets || []).filter((asset) => MANAGED.test(asset.name));
  if (!assets.length) { console.log('state release holds no managed asset; the block starts fresh'); process.exit(2); }
  mkdirSync(dir, { recursive: true });
  for (const asset of assets) {
    const response = await fetch(`${api}/repos/${repo}/releases/assets/${asset.id}`, { headers: headers({ accept: 'application/octet-stream' }) });
    if (!response.ok) fail(`downloading ${asset.name} failed: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    writeFileSync(path.join(dir, asset.name), bytes);
    console.log(`restored ${asset.name} (${bytes.length} bytes, updated ${asset.updated_at})`);
  }
  console.log(`restored-from=release:${tag}@${assets.map((a) => `${a.name}:${a.updated_at}`).join(',')}`);
}

async function upload(files) {
  if (!token || !repo) fail('GITHUB_TOKEN and GITHUB_REPOSITORY are required');
  const rel = await ensureRelease();
  for (const file of files) {
    // The database does not exist until the block's first mission has written
    // it, so an early checkpoint legitimately has only the state file.
    if (!existsSync(file)) { console.log(`skipping ${path.basename(file)}: not written yet`); continue; }
    const name = path.basename(file);
    for (const asset of (rel.assets || []).filter((candidate) => candidate.name === name)) {
      const gone = await fetch(`${api}/repos/${repo}/releases/assets/${asset.id}`, { method: 'DELETE', headers: headers() });
      if (!gone.ok && gone.status !== 404) fail(`replacing ${name} failed: HTTP ${gone.status}`);
    }
    const size = statSync(file).size;
    const response = await fetch(`${uploads}/repos/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: headers({ 'content-type': 'application/octet-stream', 'content-length': String(size) }),
      body: createReadStream(file),
      duplex: 'half',
    });
    if (!response.ok) fail(`uploading ${name} failed: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
    console.log(`checkpointed ${name} (${size} bytes)`);
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'download' && rest[0]) await download(rest[0]);
else if (command === 'upload' && rest.length) await upload(rest);
else fail('usage: checkpoint-store.mjs download <dir> | upload <file>...');
