/**
 * WORA OS — the host-side mirror and push step, and the boundary that keeps
 * the token out of the sandbox.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-sync-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { syncMirror, pushPatch } = await import('./repo-sync.js');
const { acquireCheckout, listCheckouts, mirrorPath } = await import('./repo-checkout.js');
const { executeLocalShell } = await import('./local-executor.js');

const REPO = 'momenmaaly/wora-agent-os';
const REMOTE = path.join(TMP, 'remote');

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function seedRemote(): void {
  const source = path.join(TMP, 'source');
  mkdirSync(source, { recursive: true });
  git(['init', '--quiet'], source);
  git(['config', 'user.email', 'test@example.com'], source);
  git(['config', 'user.name', 'Test'], source);
  writeFileSync(path.join(source, 'README.md'), '# base\n');
  git(['add', '.'], source);
  git(['commit', '--quiet', '-m', 'base'], source);
  mkdirSync(path.join(REMOTE, 'momenmaaly'), { recursive: true });
  execFileSync('git', ['clone', '--quiet', '--bare', source, path.join(REMOTE, `${REPO}.git`)]);
}

process.env['WORA_GIT_REMOTE_BASE'] = `file://${REMOTE}`;

after(() => { rmSync(TMP, { recursive: true, force: true }); });

test('mirror sync refuses without a host token instead of serving a stale mirror', () => {
  delete process.env['WORA_GIT_TOKEN'];
  assert.throws(() => syncMirror('sync-ws', REPO), /needs WORA_GIT_TOKEN/);
  assert.equal(existsSync(mirrorPath('sync-ws', REPO)), false, 'nothing is created without a token');
});

test('mirror sync creates then refreshes the mirror', () => {
  seedRemote();
  process.env['WORA_GIT_TOKEN'] = 'test-token';
  const first = syncMirror('sync-ws', REPO);
  assert.equal(first.created, true);
  assert.equal(first.fetched, true);
  assert.ok(first.head.length >= 7);
  const second = syncMirror('sync-ws', REPO);
  assert.equal(second.created, false, 'the second sync refreshes rather than re-cloning');
});

test('the sandbox shell cannot read the host token', async () => {
  process.env['WORA_GIT_TOKEN'] = 'test-token';
  const out = await executeLocalShell(path.join(TMP, 'workspace'), { command: 'printenv WORA_GIT_TOKEN || echo ABSENT' });
  assert.equal(out.stdout.trim(), 'ABSENT');
  assert.equal(out.stderr.trim(), '');
});

test('push requires explicit approval', () => {
  process.env['WORA_GIT_TOKEN'] = 'test-token';
  syncMirror('sync-ws', REPO);
  const checkout = acquireCheckout({ workspaceId: 'sync-ws', repo: REPO, missionId: 'msn_push0001' });
  assert.throws(() => pushPatch({ workspaceId: 'sync-ws', checkoutId: checkout.id, approved: false }), /requires explicit approval/);
  assert.equal(listCheckouts('sync-ws').length >= 1, true);
});
