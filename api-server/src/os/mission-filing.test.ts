/**
 * A filing is only a filing if the store can read it back, and a priority only means
 * something if the queue orders by it. Both are checked here against the real
 * backlog table, not a stub.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdirSync } from 'node:fs';

process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(os.tmpdir(), `wora-mission-filing-${process.pid}`);
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { fileMission } = await import('./mission-filing.js');
const { listBacklog, registerMasterMission } = await import('./mission-runtime.js');

const WS = 'wora-mission-filing';

test('a filing with no master mission is refused rather than given an invented parent', () => {
  assert.throws(() => fileMission({ workspaceId: 'wora-no-such-workspace', title: 't', objective: 'o' }), /no active master mission/u);
});

test('the filed item is readable from the store with its objective intact, above the generic priority', () => {
  const master = registerMasterMission(WS, {
    key: 'filing', title: 'Filing', objective: 'Hold filed items',
    objectives: [{ title: 'Filed work', priority: 100, milestones: [], backlog: [] }],
  }, 'test');
  const objective = 'Propose the thing.\n1. One\n2. Two\n3. Three\n4. Four\n5. Five\n6. Six';
  const filed = fileMission({ workspaceId: WS, title: 'A filed mission', objective, priority: 200, kind: 'research', track: 'product', requiresModel: true, status: 'ready' });

  assert.equal(filed.persisted.id, filed.item.id);
  assert.equal(filed.persisted.objectiveChars, objective.length);
  assert.equal(filed.persisted.priority, 200);
  assert.equal(filed.persisted.status, 'ready');

  // A generic item at the queue's own priority, then the order the drain will see.
  fileMission({ workspaceId: WS, title: 'A generic one', objective: 'generic', priority: 100, kind: 'engineering', requiresModel: true, status: 'ready' });
  const order = listBacklog(WS, master.id).map((item) => item.title);
  assert.equal(order[0], 'A filed mission', `expected the filed mission first, got ${order.join(' | ')}`);
});
