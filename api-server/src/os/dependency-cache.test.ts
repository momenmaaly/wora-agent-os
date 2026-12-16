/**
 * A run in a copy must not write into the dependencies it shares with the parent.
 *
 * The mission's copy links api-server/node_modules to the parent's real directory, and a
 * symlink to a directory is not read-only. Anything a tool writes inside node_modules - a
 * package cache, a lock file - lands in a directory every concurrent mission is using. The
 * variables below move those caches into the copy, and this test proves it by writing one:
 * the parent's directory must be untouched afterwards.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { dependencyCacheEnv } = await import('./dependency-cache.js');

test('a cache written by a run lands in the copy, and the shared dependency directory is unchanged', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'wora-dep-cache-'));
  const parentModules = path.join(tmp, 'parent', 'node_modules');
  const copy = path.join(tmp, 'copy');
  mkdirSync(parentModules, { recursive: true });
  mkdirSync(path.join(copy, 'api-server'), { recursive: true });
  // The same shape the mission copy has: a link, not a copy.
  symlinkSync(parentModules, path.join(copy, 'api-server', 'node_modules'), 'dir');
  const before = readdirSync(parentModules);
  try {
    const env = { ...process.env, ...dependencyCacheEnv(copy) };
    assert.ok(env['npm_config_cache']?.startsWith(path.join(tmp, '.caches')), 'the cache is per copy');
    assert.ok(!String(env['npm_config_cache']).startsWith(copy), 'and never inside the tree the repair diffs');
    assert.ok(env['NODE_COMPILE_CACHE']?.startsWith(path.join(tmp, '.caches')));
    // Something that writes where the variables point, the way a package manager would.
    execFileSync(process.execPath, ['-e', 'require("fs").mkdirSync(require("path").join(process.env["npm_config_cache"], "written"), { recursive: true });'], { env, cwd: copy });
    assert.ok(existsSync(path.join(tmp, '.caches', 'copy', 'npm', 'written')), 'the cache is in the per-copy cache directory');
    assert.deepEqual(readdirSync(parentModules), before, 'the shared dependency directory is untouched');
    // And a run that ignores the variables writes through the link, which is the fault this
    // protects against - proved here so the test cannot pass for the wrong reason.
    writeFileSync(path.join(copy, 'api-server', 'node_modules', 'through-the-link.txt'), 'x');
    assert.notDeepEqual(readdirSync(parentModules), before, 'writing through the link does reach the parent');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
