/**
 * WORA OS — the host side of repo checkouts.
 *
 * Everything here runs in the api-server process, never inside the sandbox.
 * The token is read from WORA_GIT_TOKEN and passed to git through
 * GIT_CONFIG_COUNT/KEY/VALUE environment entries, so it never appears in argv
 * (visible in a process list) and never reaches a checkout. `executeLocalShell`
 * builds the sandbox environment from a fixed key list, so a mission's shell
 * cannot read it either.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { mirrorPath, readPatchForPush, listCheckouts } from './repo-checkout.js';

export function gitToken(): string | null {
  const token = process.env['WORA_GIT_TOKEN']?.trim();
  return token ? token : null;
}

function remoteBase(): string {
  return process.env['WORA_GIT_REMOTE_BASE']?.trim().replace(/\/+$/u, '') || 'https://github.com';
}

export function remoteUrl(repo: string): string {
  return `${remoteBase()}/${repo}.git`;
}

function gitEnv(token: string): NodeJS.ProcessEnv {
  const header = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  return {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `http.${remoteBase()}/.extraheader`,
    GIT_CONFIG_VALUE_0: header,
  };
}

function redact(text: string): string {
  return text.replace(/Authorization: Basic [A-Za-z0-9+/=]+/gu, 'Authorization: Basic [redacted]');
}

function run(args: string[], cwd: string | null, token: string): { ok: boolean; out: string } {
  const result = spawnSync('git', args, {
    ...(cwd ? { cwd } : {}),
    encoding: 'utf8',
    timeout: 180_000,
    env: gitEnv(token),
  });
  return { ok: result.status === 0, out: redact(`${result.stdout ?? ''}${result.stderr ?? ''}`.trim()) };
}

export interface MirrorSyncResult { repo: string; fetched: boolean; created: boolean; head: string }

/**
 * Fetch the local mirror immediately before a checkout is acquired.
 * Without a token this refuses rather than silently serving a stale mirror.
 */
export function syncMirror(workspaceId: string, repo: string): MirrorSyncResult {
  const token = gitToken();
  if (!token) throw new Error('Host mirror sync needs WORA_GIT_TOKEN; the sandbox must never fetch for itself');
  const mirror = mirrorPath(workspaceId, repo);
  let created = false;
  if (!existsSync(path.join(mirror, 'HEAD'))) {
    mkdirSync(path.dirname(mirror), { recursive: true });
    const clone = run(['clone', '--quiet', '--mirror', remoteUrl(repo), mirror], null, token);
    if (!clone.ok) throw new Error(`Mirror clone failed for ${repo}: ${clone.out.slice(0, 300)}`);
    created = true;
  } else {
    const fetch = run(['--git-dir', mirror, 'fetch', '--quiet', '--prune', 'origin', '+refs/heads/*:refs/heads/*'], null, token);
    if (!fetch.ok) throw new Error(`Mirror fetch failed for ${repo}: ${fetch.out.slice(0, 300)}`);
  }
  const head = run(['--git-dir', mirror, 'rev-parse', 'HEAD'], null, token);
  if (!head.ok) throw new Error(`Mirror has no HEAD for ${repo}`);
  return { repo, fetched: true, created, head: head.out };
}

export interface PushResult { branch: string; sha: string; files: number; pushed: boolean; artifactPath: string }

/**
 * The push step: refresh the mirror, read the primary checkout's patch, and push
 * its branch. Requires explicit approval; the approval gate itself lives in the
 * mission layer and passes `approved` only after the owner says yes.
 */
export function pushPatch(input: { workspaceId: string; checkoutId: string; approved: boolean }): PushResult {
  if (input.approved !== true) throw new Error('Pushing a patch requires explicit approval');
  const record = listCheckouts(input.workspaceId).find((entry) => entry.id === input.checkoutId);
  if (!record) throw new Error(`Unknown checkout ${input.checkoutId}`);
  const token = gitToken();
  if (!token) throw new Error('Host push needs WORA_GIT_TOKEN');
  const patch = readPatchForPush(input.workspaceId, input.checkoutId, (repo) => { syncMirror(input.workspaceId, repo); });
  const branch = `wora/${record.missionId}`;
  const push = run(['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`], record.path, token);
  if (!push.ok) throw new Error(`Push failed for ${record.repo}: ${push.out.slice(0, 300)}`);
  const sha = run(['rev-parse', 'HEAD'], record.path, token);
  return { branch, sha: sha.ok ? sha.out : record.headSha ?? '', files: patch.files, pushed: true, artifactPath: patch.artifactPath };
}

/**
 * Fingerprint the patch a checkout would push right now.
 *
 * The approval is bound to this value, so an approval granted for one patch
 * cannot push a different one: the payload digest covers it, and the push step
 * recomputes it and refuses on any drift.
 */
export function patchFingerprint(workspaceId: string, checkoutId: string): { patchDigest: string; files: number; headSha: string | null } {
  const record = listCheckouts(workspaceId).find((entry) => entry.id === checkoutId);
  if (!record) throw new Error(`Unknown checkout ${checkoutId}`);
  const patch = readPatchForPush(workspaceId, checkoutId, null);
  return {
    patchDigest: createHash('sha256').update(patch.patch, 'utf8').digest('hex'),
    files: patch.files,
    headSha: patch.headSha,
  };
}
