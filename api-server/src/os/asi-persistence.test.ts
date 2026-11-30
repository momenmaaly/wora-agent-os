import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';

const { getOsDb, resetOsDbForTests } = await import('./db.js');
const { bootstrapAsiProgram, getAsiProgram } = await import('./asi-program.js');

test('ASI program state survives a database close and reopen', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wora-asi-persist-'));
  const file = path.join(dir, 'os.db');
  const previous = process.env['WORA_OS_DB'];
  try {
    process.env['WORA_OS_DB'] = file;
    resetOsDbForTests();
    const created = bootstrapAsiProgram({ workspaceId: 'wora-asi-persist', actor: 'test' });
    assert.equal(created.workstreams.length, 12);
    resetOsDbForTests();
    const reopened = getAsiProgram('wora-asi-persist');
    assert.equal(reopened?.id, created.id);
    assert.equal(reopened?.version, created.version);
    assert.equal(reopened?.workstreams.length, 12);
    const state = getOsDb().prepare('SELECT program_id FROM os_asi_program_state WHERE workspace_id = ?').get('wora-asi-persist') as { program_id: string };
    assert.equal(state.program_id, created.id);
  } finally {
    resetOsDbForTests();
    process.env['WORA_OS_DB'] = previous ?? ':memory:';
    rmSync(dir, { recursive: true, force: true });
  }
});
