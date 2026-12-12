import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { censusDirectory, censusLine } from './mount-census.js';

test('counts files and bytes, separates node_modules, does not follow symlinks', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'census-'));
  try {
    mkdirSync(path.join(root, 'repo', 'node_modules', 'dep'), { recursive: true });
    writeFileSync(path.join(root, 'repo', 'a.txt'), '12345');
    writeFileSync(path.join(root, 'repo', 'node_modules', 'dep', 'i.js'), '123');
    writeFileSync(path.join(root, 'repo', 'node_modules', 'b.js'), '1');
    symlinkSync(root, path.join(root, 'loop'));
    const c = censusDirectory(root);
    assert.equal(c.files, 4, 'three regular files and the symlink itself');
    assert.equal(c.nodeModulesFiles, 2);
    assert.ok(c.bytes >= 9);
    assert.equal(c.truncated, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('an empty directory is 0 files, and a capped walk says so in the line', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'census-'));
  try {
    assert.match(censusLine({ sessionId: 'rt_1', provider: 'docker', workspaceId: 'w', census: censusDirectory(root) }), /files=0 bytes=0 nodeModulesFiles=0$/u);
    for (let i = 0; i < 5; i += 1) writeFileSync(path.join(root, `f${i}`), 'x');
    const capped = censusDirectory(root, 3);
    assert.equal(capped.truncated, true);
    assert.match(censusLine({ sessionId: 'rt_1', provider: 'docker', workspaceId: 'w', census: capped }), /files=\d+\+.*\(count capped\)/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
