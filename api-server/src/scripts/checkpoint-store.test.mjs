/**
 * The seal has to hold at the boundary that matters: what actually leaves the
 * machine. These tests run the real script against a local HTTP server standing
 * in for the GitHub API, so the bytes it uploads are the bytes asserted on, and
 * the verify path reads them back the way a fresh runner would.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openSealed } from '../security/store-seal.mjs';

const KEY = randomBytes(32).toString('base64');
const ENV_KEYS = JSON.stringify({ active: 'v1', keys: { v1: KEY } });
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-store-'));
const SCRIPT = path.join(import.meta.dirname, 'checkpoint-store.mjs');

/** A fake GitHub releases API that keeps what was uploaded. */
function fakeApi() {
  const state = { assets: [], uploads: [] };
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(request.url, 'http://localhost');
      const json = (value, code = 200) => { response.writeHead(code, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
      if (request.method === 'GET' && /^\/repos\/[^/]+\/[^/]+\/releases\/tags\/wora-state$/u.test(url.pathname)) {
        return json({ id: 7, tag_name: 'wora-state', assets: state.assets });
      }
      if (request.method === 'POST' && /^\/repos\/[^/]+\/[^/]+\/releases$/u.test(url.pathname)) return json({ id: 7, assets: [] });
      if (request.method === 'POST' && /^\/repos\/[^/]+\/[^/]+\/releases\/7\/assets$/u.test(url.pathname)) {
        const name = url.searchParams.get('name');
        state.uploads.push(name);
        state.assets.push({ id: state.assets.length + 1, name, size: body.length, updated_at: '2026-12-08T00:00:00Z', body });
        return json({ id: state.assets.length, name });
      }
      if (request.method === 'DELETE' && /^\/repos\/[^/]+\/[^/]+\/releases\/assets\//u.test(url.pathname)) {
        const id = Number(url.pathname.split('/').pop());
        state.assets = state.assets.filter((asset) => asset.id !== id);
        response.writeHead(204); return response.end();
      }
      const download = /^\/repos\/[^/]+\/[^/]+\/releases\/assets\/(\d+)$/u.exec(url.pathname);
      if (request.method === 'GET' && download) {
        const asset = state.assets.find((candidate) => candidate.id === Number(download[1]));
        if (!asset) { response.writeHead(404); return response.end(); }
        response.writeHead(200, { 'content-type': 'application/octet-stream' });
        return response.end(asset.body);
      }
      json({ message: 'not found' }, 404);
    });
  });
  return { server, state };
}

let api;
let base;
before(async () => {
  api = fakeApi();
  await new Promise((resolve) => api.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${api.server.address().port}`;
});
after(() => { api?.server.close(); rmSync(TMP, { recursive: true, force: true }); });

/** Async on purpose: spawnSync would block the event loop that serves the fake API. */
function run(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      cwd: path.join(import.meta.dirname, '..', '..'),
      env: { PATH: process.env.PATH, GITHUB_TOKEN: 'test-token', GITHUB_REPOSITORY: 'o/r', GITHUB_API_URL: base, WORA_STATE_TAG: 'wora-state', NODE_OPTIONS: process.env.NODE_OPTIONS || '', ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

function realDatabase(file) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE os_missions (id TEXT PRIMARY KEY, objective TEXT); CREATE TABLE os_audit (id TEXT);');
  db.prepare('INSERT INTO os_missions (id, objective) VALUES (?, ?)').run('msn_1', 'fix the clamp defect');
  db.prepare('INSERT INTO os_audit (id) VALUES (?)').run('aud_1');
  db.close();
}

test('the uploaded state is sealed, and what is served back verifies', async () => {
  const dbFile = path.join(TMP, 'wora-os.db');
  realDatabase(dbFile);
  const stateFile = path.join(TMP, 'block-state.json');
  writeFileSync(stateFile, JSON.stringify({ blocks: [{ index: 1 }], done: {} }));

  const upload = await run(['upload', dbFile, stateFile], { WORA_SECRET_KEYS: ENV_KEYS });
  assert.equal(upload.status, 0, upload.stderr || upload.stdout);
  assert.deepEqual([...api.state.uploads].sort(), ['block-state.json.sealed', 'wora-os.db.sealed']);
  for (const body of api.state.assets.map((asset) => asset.body)) {
    assert.equal(body.subarray(0, 5).toString(), 'WORA1', 'every uploaded body must be a sealed frame');
    assert.equal(body.includes(Buffer.from('SQLite format 3')), false);
  }
  const sealedDb = api.state.assets.find((asset) => asset.name === 'wora-os.db.sealed').body;
  assert.equal(openSealed(sealedDb, { WORA_SECRET_KEYS: ENV_KEYS }).subarray(0, 16).toString('latin1'), 'SQLite format 3\0');

  const verifyDir = path.join(TMP, 'verify');
  const verify = await run(['verify', verifyDir], { WORA_SECRET_KEYS: ENV_KEYS });
  assert.equal(verify.status, 0, verify.stderr || verify.stdout);
  const line = verify.stdout.split('\n').find((entry) => entry.startsWith('VERIFY '));
  assert.ok(line, 'verify must print its report');
  const report = JSON.parse(line.slice('VERIFY '.length));
  assert.equal(report.integrity, 'ok');
  assert.equal(report.assets.every((asset) => asset.sealed), true);
  // The counts are checked, not published: a run log is readable for 90 days.
  assert.equal('counts' in report, false, 'row counts must not be printed into the log');
  assert.doesNotMatch(verify.stdout, /counts=/u);
});

test('--keep-legacy leaves the plaintext asset until the sealed one is verified', async () => {
  // Start from a plaintext asset, the way a public store looked before the seal.
  const legacy = Buffer.from('SQLite format 3\0legacy');
  api.state.assets.push({ id: 90, name: 'wora-os.db', size: legacy.length, updated_at: '2026-12-07T18:18:07Z', body: legacy });
  const dbFile = path.join(TMP, 'migrate', 'wora-os.db');
  mkdirSync(path.dirname(dbFile), { recursive: true });
  realDatabase(dbFile);
  const kept = await run(['upload', dbFile, '--keep-legacy'], { WORA_SECRET_KEYS: ENV_KEYS });
  assert.equal(kept.status, 0, kept.stderr || kept.stdout);
  assert.ok(api.state.assets.some((asset) => asset.name === 'wora-os.db'), 'the plaintext asset must survive until verification');
  const replaced = await run(['upload', dbFile], { WORA_SECRET_KEYS: ENV_KEYS });
  assert.equal(replaced.status, 0, replaced.stderr || replaced.stdout);
  assert.equal(api.state.assets.some((asset) => asset.name === 'wora-os.db'), false, 'a normal checkpoint replaces the plaintext asset');
});

test('the store can live in its own repository, with its own token', async () => {
  const seen = [];
  const recorder = (request) => { seen.push(`${request.method} ${request.url}`); };
  api.server.on('request', recorder);
  const dbFile = path.join(TMP, 'own-repo', 'wora-os.db');
  mkdirSync(path.dirname(dbFile), { recursive: true });
  realDatabase(dbFile);
  const result = await run(['upload', dbFile], { WORA_SECRET_KEYS: ENV_KEYS, WORA_STATE_REPOSITORY: 'o/state', WORA_STATE_TOKEN: 'state-token' });
  api.server.off('request', recorder);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.ok(seen.some((line) => line.includes('/repos/o/state/releases')), `the store must be written to its own repository: ${seen.join(', ')}`);
});

test('a run with no key publishes nothing at all', async () => {
  const dbFile = path.join(TMP, 'second.db');
  realDatabase(dbFile);
  const before = api.state.uploads.length;
  const upload = await run(['upload', dbFile], {});
  assert.notEqual(upload.status, 0);
  assert.match(`${upload.stdout}${upload.stderr}`, /No sealing key is configured/);
  assert.equal(api.state.uploads.length, before, 'no asset may be uploaded without a key');
});

test('a store whose sealing key is missing here is refused, not silently skipped', async () => {
  const verifyDir = path.join(TMP, 'verify-wrong-key');
  const other = JSON.stringify({ active: 'v9', keys: { v9: randomBytes(32).toString('base64') } });
  const verify = await run(['verify', verifyDir], { WORA_SECRET_KEYS: other });
  assert.notEqual(verify.status, 0);
  assert.match(`${verify.stdout}${verify.stderr}`, /v1 is not in this deployment's keyring/);
});

/**
 * A store that is absent, a credential that is missing and a credential that was
 * rejected are three states. A run that cannot tell them apart starts from an
 * empty database and reports success, so each one is pinned here.
 */
async function statusOnly(code) {
  const server = createServer((request, response) => {
    response.writeHead(code, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ message: `status ${code}` }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test('a missing credential fails the run instead of passing for an empty store', async () => {
  const result = await run(['download', path.join(TMP, 'no-credential')], { GITHUB_TOKEN: '' });
  assert.equal(result.status, 3, result.stderr || result.stdout);
  assert.match(result.stderr, /credential/u);
  assert.doesNotMatch(result.stdout, /fresh/u, 'a missing credential must never read as a fresh start');
});

test('a rejected credential fails the run instead of passing for an empty store', async () => {
  const { server, url } = await statusOnly(401);
  try {
    const result = await run(['download', path.join(TMP, 'rejected')], { GITHUB_API_URL: url });
    assert.equal(result.status, 3, result.stderr || result.stdout);
    assert.match(result.stderr, /rejected: HTTP 401/u);
    assert.doesNotMatch(result.stdout, /fresh/u, 'a rejected credential must never read as a fresh start');
  } finally { server.close(); }
});

test('a store that has never been checkpointed is a fresh start, and says so', async () => {
  const { server, url } = await statusOnly(404);
  try {
    const result = await run(['download', path.join(TMP, 'never-checkpointed')], { GITHUB_API_URL: url });
    assert.equal(result.status, 2, result.stderr || result.stdout);
    assert.match(result.stdout, /absent: .*fresh/u, 'an absent store must say so in words');
  } finally { server.close(); }
});

test('a rejected credential fails the checkpoint instead of publishing nothing', async () => {
  const dbFile = path.join(TMP, 'checkpoint-rejected', 'wora-os.db');
  mkdirSync(path.dirname(dbFile), { recursive: true });
  realDatabase(dbFile);
  const { server, url } = await statusOnly(401);
  try {
    const result = await run(['upload', dbFile], { GITHUB_API_URL: url, WORA_SECRET_KEYS: ENV_KEYS });
    assert.equal(result.status, 3, result.stderr || result.stdout);
    assert.match(result.stderr, /credential/u);
  } finally { server.close(); }
});

/**
 * The OS database runs in WAL mode, so a run's committed rows live in <db>-wal
 * until a checkpoint folds them in. The seed run of 9 December 2026 uploaded the
 * .db alone, which held none of the run's writes, and every step still went green.
 */
test('a checkpoint folds the write-ahead log in, so the stored database holds the newest rows', async () => {
  const dir = path.join(TMP, 'wal');
  const dbFile = path.join(dir, 'wora-os.db');
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA wal_autocheckpoint = 0;');
  db.exec('CREATE TABLE os_missions (id TEXT PRIMARY KEY, objective TEXT);');
  db.prepare('INSERT INTO os_missions (id, objective) VALUES (?, ?)').run('msn_wal', 'only in the log');
  // Copy the files while the connection is open: this is what the runner's directory
  // looks like when the block exits without closing its handle.
  const snapshot = path.join(TMP, 'wal-snapshot');
  mkdirSync(snapshot, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(`${dbFile}${suffix}`)) copyFileSync(`${dbFile}${suffix}`, path.join(snapshot, `wora-os.db${suffix}`));
  }
  db.close();
  assert.ok(existsSync(path.join(snapshot, 'wora-os.db-wal')), 'the fixture needs a write-ahead log to fold');

  const upload = await run(['upload', path.join(snapshot, 'wora-os.db')], { WORA_SECRET_KEYS: ENV_KEYS });
  assert.equal(upload.status, 0, upload.stderr || upload.stdout);
  assert.match(upload.stdout, /folded \d+ bytes of write-ahead log/u);

  const asset = api.state.assets.find((candidate) => candidate.name === 'wora-os.db.sealed');
  assert.ok(asset, 'the checkpoint must have uploaded a sealed database');
  const restoredFile = path.join(TMP, 'wal-restored.db');
  writeFileSync(restoredFile, openSealed(asset.body, { WORA_SECRET_KEYS: ENV_KEYS }));
  const check = new DatabaseSync(restoredFile, { readOnly: true });
  const row = check.prepare('SELECT id FROM os_missions WHERE id = ?').get('msn_wal');
  check.close();
  assert.equal(row?.id, 'msn_wal', 'the stored database must contain the row that was only in the log');
});
