/**
 * WORA OS — repo checkouts the sandbox can write to.
 *
 * The worker never holds a credential. It reads only the local mirror at
 * repos/.cache/<owner>/<repo>.git; a host step outside the sandbox fetches that
 * mirror immediately before a checkout is acquired, and again right before a
 * patch is read for the push step. So a compromised mission cannot reach the
 * remote, and the staleness window is minutes rather than hours.
 *
 * A lease, not a lock: one primary checkout per workspace and repo. A second
 * mission gets an ephemeral clone from the mirror instead of waiting, and only
 * the primary may hand back a patch for push.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getOsDb, newId } from './db.js';
import { workspacePath } from './workspace.js';

export const MAX_CHECKOUTS_PER_WORKSPACE = 4;
export const CHECKOUT_LEASE_MS = 30 * 60_000;

export type CheckoutKind = 'primary' | 'ephemeral';
export type CheckoutStatus = 'idle' | 'busy' | 'orphaned';

export interface CheckoutRecord {
  id: string;
  workspaceId: string;
  repo: string;
  path: string;
  kind: CheckoutKind;
  missionId: string;
  baseSha: string;
  headSha: string | null;
  status: CheckoutStatus;
  leaseExpiresAt: string;
  createdAt: string;
  updatedAt: string;
}

/** The non-sandboxed step. Never provided inside the sandbox. */
export type MirrorSync = (repo: string) => void;

export interface AcquireInput {
  workspaceId: string;
  repo: string;
  missionId: string;
  baseSha?: string;
  syncMirror?: MirrorSync | null;
  now?: number;
}

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function assertRepo(repo: string): string {
  if (!REPO_PATTERN.test(repo) || repo.includes('..') || repo.startsWith('/') || repo.endsWith('/')) {
    throw new Error(`Invalid repository name: ${repo}`);
  }
  return repo;
}

export function checkoutRoot(workspaceId: string): string {
  return path.join(workspacePath(workspaceId), 'repos');
}

export function mirrorPath(workspaceId: string, repo: string): string {
  return path.join(checkoutRoot(workspaceId), '.cache', `${assertRepo(repo)}.git`);
}

export function primaryCheckoutPath(workspaceId: string, repo: string): string {
  return path.join(checkoutRoot(workspaceId), assertRepo(repo));
}

export function ephemeralCheckoutPath(workspaceId: string, repo: string, missionId: string): string {
  const suffix = missionId.replace(/[^A-Za-z0-9]/g, '').slice(-8) || 'mission';
  return path.join(checkoutRoot(workspaceId), `${assertRepo(repo)}.m${suffix}`);
}

export function patchDir(workspaceId: string): string {
  return path.join(checkoutRoot(workspaceId), '.patches');
}

function git(args: string[], cwd: string): { ok: boolean; out: string } {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: 120_000,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_ASKPASS: '',
    },
  });
  return { ok: result.status === 0, out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
}

export function mirrorAvailable(workspaceId: string, repo: string): boolean {
  const mirror = mirrorPath(workspaceId, repo);
  if (!existsSync(path.join(mirror, 'HEAD'))) return false;
  return git(['rev-parse', '--verify', 'HEAD'], mirror).ok;
}

/**
 * The only place a network fetch would happen, and it does not happen here:
 * a checkout may be acquired only from a mirror the host step has already
 * refreshed. `syncMirror` is supplied by that step, never by the sandbox.
 */
export function ensureMirror(workspaceId: string, repo: string, syncMirror?: MirrorSync | null): string {
  const mirror = mirrorPath(workspaceId, repo);
  if (syncMirror) syncMirror(assertRepo(repo));
  if (!mirrorAvailable(workspaceId, repo)) {
    throw new Error(`No local mirror for ${repo}; the host sync step must fetch it before a checkout is acquired`);
  }
  return mirror;
}

function cloneInto(workspaceId: string, repo: string, dest: string, branch: string, baseSha?: string): string {
  const mirror = mirrorPath(workspaceId, repo);
  const tmp = `${dest}.tmp-${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(path.dirname(dest), { recursive: true });
  const clone = git(['clone', '--quiet', '--no-hardlinks', mirror, tmp], path.dirname(dest));
  if (!clone.ok) throw new Error(`git clone failed for ${repo}: ${clone.out.slice(0, 400)}`);
  const checkout = baseSha
    ? git(['checkout', '--quiet', '-b', branch, baseSha], tmp)
    : git(['checkout', '--quiet', '-b', branch], tmp);
  if (!checkout.ok) {
    rmSync(tmp, { recursive: true, force: true });
    throw new Error(`git checkout failed for ${repo}: ${checkout.out.slice(0, 400)}`);
  }
  const head = git(['rev-parse', 'HEAD'], tmp);
  if (!head.ok) {
    rmSync(tmp, { recursive: true, force: true });
    throw new Error(`clone produced no HEAD for ${repo}`);
  }
  renameSync(tmp, dest);
  return head.out;
}

function rowToRecord(row: Record<string, unknown>): CheckoutRecord {
  return {
    id: String(row['id']),
    workspaceId: String(row['workspace_id']),
    repo: String(row['repo']),
    path: String(row['path']),
    kind: String(row['kind']) as CheckoutKind,
    missionId: String(row['mission_id']),
    baseSha: String(row['base_sha']),
    headSha: row['head_sha'] === null ? null : String(row['head_sha']),
    status: String(row['status']) as CheckoutStatus,
    leaseExpiresAt: String(row['lease_expires_at']),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
  };
}

export function listCheckouts(workspaceId: string): CheckoutRecord[] {
  const rows = getOsDb()
    .prepare('SELECT * FROM os_repo_checkouts WHERE workspace_id = ? ORDER BY created_at ASC')
    .all(workspaceId) as Record<string, unknown>[];
  return rows.map(rowToRecord);
}

function patchFor(record: CheckoutRecord): { patch: string; files: number } {
  if (!existsSync(path.join(record.path, '.git'))) return { patch: '', files: 0 };
  // Intent-to-add so new files show up in the diff; without it an untracked
  // file is silently absent from a patch that is about to outlive the checkout.
  git(['add', '-N', '.'], record.path);
  const diff = git(['diff', 'HEAD'], record.path);
  const staged = git(['diff', '--cached'], record.path);
  const patch = `${diff.out}\n${staged.out}`.trim();
  const files = patch ? new Set(patch.split('\n').filter((line) => line.startsWith('diff --git')).map((line) => line.split(' ')[2] ?? '')).size : 0;
  return { patch, files };
}

/** Capture uncommitted work as an artifact before any reset or delete. */
export function capturePatch(workspaceId: string, checkoutId: string): { artifactPath: string; files: number } {
  const record = listCheckouts(workspaceId).find((entry) => entry.id === checkoutId);
  if (!record) throw new Error(`Unknown checkout ${checkoutId}`);
  const { patch, files } = patchFor(record);
  const dir = patchDir(workspaceId);
  mkdirSync(dir, { recursive: true });
  const artifactPath = path.join(dir, `${record.id}.patch`);
  writeFileSync(artifactPath, patch, { mode: 0o600 });
  return { artifactPath, files };
}

function checkoutSize(dir: string): number {
  let total = 0;
  const walk = (target: string): void => {
    let entries: string[];
    try { entries = readdirSync(target); } catch { return; }
    for (const entry of entries) {
      const full = path.join(target, entry);
      try {
        const stats = statSync(full);
        if (stats.isDirectory()) walk(full);
        else total += stats.size;
      } catch { /* vanished */ }
    }
  };
  walk(dir);
  return total;
}

/**
 * Reclaim checkouts that nobody is using: expired leases, and clone temp
 * directories that never became a checkout.
 */
export function sweepCheckouts(workspaceId: string, now = Date.now()): CheckoutRecord[] {
  const db = getOsDb();
  const swept: CheckoutRecord[] = [];
  for (const record of listCheckouts(workspaceId)) {
    if (record.status === 'busy' && Date.parse(record.leaseExpiresAt) > now) continue;
    if (record.status === 'idle' && existsSync(path.join(record.path, '.git'))) continue;
    if (existsSync(path.join(record.path, '.git'))) {
      if (record.status === 'busy') capturePatch(workspaceId, record.id);
      if (record.kind === 'ephemeral') {
        rmSync(record.path, { recursive: true, force: true });
        db.prepare('DELETE FROM os_repo_checkouts WHERE id = ?').run(record.id);
        continue;
      }
      git(['reset', '--hard', record.baseSha], record.path);
      git(['clean', '-xdf'], record.path);
      const head = git(['rev-parse', 'HEAD'], record.path);
      db.prepare("UPDATE os_repo_checkouts SET status = 'idle', mission_id = '', head_sha = ?, lease_expires_at = '', updated_at = ? WHERE id = ?")
        .run(head.ok ? head.out : record.baseSha, new Date(now).toISOString(), record.id);
    } else {
      rmSync(record.path, { recursive: true, force: true });
      db.prepare('DELETE FROM os_repo_checkouts WHERE id = ?').run(record.id);
    }
    swept.push(record);
  }
  const root = checkoutRoot(workspaceId);
  const removeHalfClones = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      let isDir = false;
      try { isDir = statSync(full).isDirectory(); } catch { continue; }
      if (!isDir) continue;
      if (entry.includes('.tmp-')) {
        if (!existsSync(path.join(full, '.git'))) rmSync(full, { recursive: true, force: true });
        continue;
      }
      if (entry === '.patches') continue;
      removeHalfClones(full);
    }
  };
  removeHalfClones(root);
  return swept;
}

export function acquireCheckout(input: AcquireInput): CheckoutRecord {
  const now = input.now ?? Date.now();
  const repo = assertRepo(input.repo);
  const db = getOsDb();
  sweepCheckouts(input.workspaceId, now);
  ensureMirror(input.workspaceId, repo, input.syncMirror ?? null);

  const existing = listCheckouts(input.workspaceId).filter((record) => record.repo === repo);
  const primary = existing.find((record) => record.kind === 'primary');
  const primaryBusy = primary && primary.status === 'busy' && primary.missionId && primary.missionId !== input.missionId
    && Date.parse(primary.leaseExpiresAt) > now;

  const kind: CheckoutKind = primaryBusy ? 'ephemeral' : 'primary';
  if (!primaryBusy && existing.length >= MAX_CHECKOUTS_PER_WORKSPACE) {
    const reclaimable = existing.find((record) => record.kind === 'ephemeral' && record.status === 'idle');
    if (!reclaimable) {
      throw new Error(`Checkout limit reached for ${input.workspaceId} (${existing.length}/${MAX_CHECKOUTS_PER_WORKSPACE})`);
    }
    rmSync(reclaimable.path, { recursive: true, force: true });
    db.prepare('DELETE FROM os_repo_checkouts WHERE id = ?').run(reclaimable.id);
  }
  if (kind === 'ephemeral' && existing.length >= MAX_CHECKOUTS_PER_WORKSPACE) {
    throw new Error(`Checkout limit reached for ${input.workspaceId} (${existing.length}/${MAX_CHECKOUTS_PER_WORKSPACE})`);
  }

  const baseSha = input.baseSha ?? git(['rev-parse', 'HEAD'], mirrorPath(input.workspaceId, repo)).out;
  const branch = `wora/${input.missionId}`;
  const targetPath = kind === 'primary'
    ? primaryCheckoutPath(input.workspaceId, repo)
    : ephemeralCheckoutPath(input.workspaceId, repo, input.missionId);

  let headSha: string;
  const reusable = kind === 'primary' && primary && existsSync(path.join(targetPath, '.git'));
  if (reusable) {
    git(['checkout', '--quiet', '-B', branch, baseSha], targetPath);
    const head = git(['rev-parse', 'HEAD'], targetPath);
    headSha = head.ok ? head.out : baseSha;
  } else {
    rmSync(targetPath, { recursive: true, force: true });
    headSha = cloneInto(input.workspaceId, repo, targetPath, branch, baseSha);
  }

  const timestamp = new Date(now).toISOString();
  const lease = new Date(now + CHECKOUT_LEASE_MS).toISOString();
  const id = reusable && primary ? primary.id : newId('chk');
  if (reusable && primary) {
    db.prepare("UPDATE os_repo_checkouts SET status = 'busy', mission_id = ?, base_sha = ?, head_sha = ?, lease_expires_at = ?, updated_at = ? WHERE id = ?")
      .run(input.missionId, baseSha, headSha, lease, timestamp, primary.id);
  } else {
    db.prepare(`INSERT INTO os_repo_checkouts (id, workspace_id, repo, path, kind, mission_id, base_sha, head_sha, status, lease_expires_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'busy', ?, ?, ?)`)
      .run(id, input.workspaceId, repo, targetPath, kind, input.missionId, baseSha, headSha, lease, timestamp, timestamp);
  }
  return listCheckouts(input.workspaceId).find((record) => record.id === id)!;
}

export function renewLease(workspaceId: string, checkoutId: string, now = Date.now()): CheckoutRecord {
  const db = getOsDb();
  db.prepare("UPDATE os_repo_checkouts SET lease_expires_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?")
    .run(new Date(now + CHECKOUT_LEASE_MS).toISOString(), new Date(now).toISOString(), checkoutId, workspaceId);
  const record = listCheckouts(workspaceId).find((entry) => entry.id === checkoutId);
  if (!record) throw new Error(`Unknown checkout ${checkoutId}`);
  return record;
}

/** The push step reads the patch here, after the host has refreshed the mirror. */
export function readPatchForPush(workspaceId: string, checkoutId: string, syncMirror?: MirrorSync | null): { patch: string; files: number; artifactPath: string; headSha: string | null } {
  const record = listCheckouts(workspaceId).find((entry) => entry.id === checkoutId);
  if (!record) throw new Error(`Unknown checkout ${checkoutId}`);
  if (record.kind !== 'primary') throw new Error('Only the primary checkout can hand back a patch for push');
  if (syncMirror) syncMirror(record.repo);
  const { patch, files } = patchFor(record);
  const dir = patchDir(workspaceId);
  mkdirSync(dir, { recursive: true });
  const artifactPath = path.join(dir, `${record.id}.patch`);
  writeFileSync(artifactPath, patch, { mode: 0o600 });
  return { patch, files, artifactPath, headSha: record.headSha };
}

export function releaseCheckout(workspaceId: string, checkoutId: string, now = Date.now()): void {
  const db = getOsDb();
  const record = listCheckouts(workspaceId).find((entry) => entry.id === checkoutId);
  if (!record) return;
  if (record.kind === 'ephemeral') {
    // Never delete uncommitted work before its patch is on disk.
    capturePatch(workspaceId, record.id);
    rmSync(record.path, { recursive: true, force: true });
    db.prepare('DELETE FROM os_repo_checkouts WHERE id = ?').run(record.id);
    return;
  }
  const head = git(['rev-parse', 'HEAD'], record.path);
  db.prepare("UPDATE os_repo_checkouts SET status = 'idle', mission_id = '', head_sha = ?, lease_expires_at = '', updated_at = ? WHERE id = ?")
    .run(head.ok ? head.out : record.baseSha, new Date(now).toISOString(), record.id);
}

export function checkoutFootprint(workspaceId: string): { checkouts: number; bytes: number } {
  const records = listCheckouts(workspaceId);
  return {
    checkouts: records.length,
    bytes: records.reduce((total, record) => total + (existsSync(record.path) ? checkoutSize(record.path) : 0), 0),
  };
}

/**
 * Acquire a checkout, hand it to `fn`, and always release it.
 *
 * The release is in a finally block on purpose: a mission that throws mid-task
 * must not leave a busy checkout behind for the reaper to find hours later.
 */
export async function withCheckout<T>(
  input: AcquireInput,
  fn: (checkout: CheckoutRecord) => Promise<T> | T,
): Promise<T> {
  const checkout = acquireCheckout(input);
  try {
    return await fn(checkout);
  } finally {
    releaseCheckout(input.workspaceId, checkout.id);
  }
}
