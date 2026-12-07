/**
 * WORA OS — repo checkouts: lease not lock, and nothing lost on cleanup.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-checkout-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const {
  acquireCheckout, releaseCheckout, sweepCheckouts, renewLease, listCheckouts,
  mirrorPath, primaryCheckoutPath, ephemeralCheckoutPath, capturePatch, patchDir, CHECKOUT_LEASE_MS,
} = await import('./repo-checkout.js');

const REPO = 'momenmaaly/wora-agent-os';
const seeded = new Set<string>();

/** One workspace per test, so a cap hit in one test cannot fail another. */
function wsFor(name: string): string {
  const id = `checkout-ws-${name}`;
  if (!seeded.has(id)) {
    seedMirror(id);
    seeded.add(id);
  }
  return id;
}

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function seedMirror(workspaceId: string, repo = REPO): string {
  const source = path.join(TMP, `source-${workspaceId}`);
  mkdirSync(source, { recursive: true });
  git(['init', '--quiet'], source);
  git(['config', 'user.email', 'test@example.com'], source);
  git(['config', 'user.name', 'Test'], source);
  writeFileSync(path.join(source, 'README.md'), '# base\n');
  git(['add', '.'], source);
  git(['commit', '--quiet', '-m', 'base'], source);
  const mirror = mirrorPath(workspaceId, repo);
  mkdirSync(path.dirname(mirror), { recursive: true });
  execFileSync('git', ['clone', '--quiet', '--bare', source, mirror]);
  return mirror;
}

after(() => { rmSync(TMP, { recursive: true, force: true }); });

test('two missions on one repo get a primary and an ephemeral, and the primary is untouched', () => {
  const first = acquireCheckout({ workspaceId: wsFor('two'), repo: REPO, missionId: 'msn_aaaa1111' });
  assert.equal(first.kind, 'primary');
  assert.equal(first.path, primaryCheckoutPath(wsFor('two'), REPO));
  const branchBefore = git(['rev-parse', '--abbrev-ref', 'HEAD'], first.path).trim();

  const second = acquireCheckout({ workspaceId: wsFor('two'), repo: REPO, missionId: 'msn_bbbb2222' });
  assert.equal(second.kind, 'ephemeral');
  assert.equal(second.path, ephemeralCheckoutPath(wsFor('two'), REPO, 'msn_bbbb2222'));
  assert.ok(existsSync(path.join(second.path, '.git')), 'the ephemeral checkout exists on disk');

  const branchAfter = git(['rev-parse', '--abbrev-ref', 'HEAD'], first.path).trim();
  assert.equal(branchAfter, branchBefore, 'the second mission does not move the primary branch');
  assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD'], second.path).trim(), 'wora/msn_bbbb2222');
});

test('a live lease is not stolen and an expired one is reclaimed', () => {
  const live = acquireCheckout({ workspaceId: wsFor('live'), repo: REPO, missionId: 'msn_cccc3333' });
  const contended = acquireCheckout({ workspaceId: wsFor('live'), repo: REPO, missionId: 'msn_dddd4444' });
  assert.equal(contended.kind, 'ephemeral', 'a live lease is honoured');
  assert.equal(listCheckouts(wsFor('live')).find((entry) => entry.kind === 'primary')!.missionId, live.missionId);

  const later = Date.now() + CHECKOUT_LEASE_MS + 60_000;
  const reclaimed = acquireCheckout({ workspaceId: wsFor('live'), repo: REPO, missionId: 'msn_eeee5555', now: later });
  assert.equal(reclaimed.kind, 'primary', 'the expired lease is reclaimed instead of waiting');
  assert.equal(reclaimed.missionId, 'msn_eeee5555');
});

test('the reaper captures a dead mission diff before resetting its checkout', () => {
  const held = acquireCheckout({ workspaceId: wsFor('reaper'), repo: REPO, missionId: 'msn_ffff6666' });
  writeFileSync(path.join(held.path, 'work.txt'), 'uncommitted work\n');
  const later = Date.now() + CHECKOUT_LEASE_MS + 60_000;
  const swept = sweepCheckouts(wsFor('reaper'), later);
  assert.ok(swept.some((entry) => entry.id === held.id), 'the expired checkout is swept');

  const patchFile = path.join(patchDir(wsFor('reaper')), `${held.id}.patch`);
  assert.ok(existsSync(patchFile), 'the patch artifact exists');
  assert.match(readFileSync(patchFile, 'utf8'), /uncommitted work/, 'the patch holds the work');
  assert.equal(existsSync(path.join(held.path, 'work.txt')), false, 'the checkout is reset after the patch is written');
  assert.equal(listCheckouts(wsFor('reaper')).find((entry) => entry.id === held.id)!.status, 'idle');
});

test('an interrupted clone is deleted and never returned as a checkout', () => {
  const half = path.join(path.dirname(primaryCheckoutPath(wsFor('interrupted'), REPO)), 'momenmaaly/wora-agent-os.tmp-999');
  mkdirSync(half, { recursive: true });
  writeFileSync(path.join(half, 'half-cloned.txt'), 'x');
  sweepCheckouts(wsFor('interrupted'), Date.now());
  assert.equal(existsSync(half), false, 'the temp clone is removed');
  const paths = listCheckouts(wsFor('interrupted')).map((entry) => entry.path);
  assert.equal(paths.includes(half), false);
});

test('an ephemeral checkout is never deleted before its patch is on disk', () => {
  acquireCheckout({ workspaceId: wsFor('ephemeral'), repo: REPO, missionId: 'msn_holder01' });
  const ephemeral = acquireCheckout({ workspaceId: wsFor('ephemeral'), repo: REPO, missionId: 'msn_gggg7777' });
  assert.equal(ephemeral.kind, 'ephemeral');
  writeFileSync(path.join(ephemeral.path, 'proposal.txt'), 'a real change\n');
  const captured = capturePatch(wsFor('ephemeral'), ephemeral.id);
  releaseCheckout(wsFor('ephemeral'), ephemeral.id);
  assert.ok(existsSync(captured.artifactPath), 'the artifact survives the delete');
  assert.match(readFileSync(captured.artifactPath, 'utf8'), /a real change/);
  assert.equal(existsSync(ephemeral.path), false, 'the directory is gone');
  assert.equal(listCheckouts(wsFor('ephemeral')).some((entry) => entry.id === ephemeral.id), false);
});

test('a repo name that tries to leave the workspace is rejected', () => {
  for (const bad of ['../../etc', '/abs/path', 'owner/../../escape', 'noslash', 'owner/name/extra']) {
    assert.throws(() => acquireCheckout({ workspaceId: wsFor('path'), repo: bad, missionId: 'msn_hhhh8888' }), /Invalid repository name/);
  }
  assert.equal(listCheckouts(wsFor('path')).some((entry) => entry.repo === 'owner/name/extra'), false);
});
