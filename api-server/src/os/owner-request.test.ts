/**
 * A request he writes becomes a queue item, his words become the objective, and a
 * greeting or a question about the system becomes nothing at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdirSync } from 'node:fs';

process.env['WORA_OS_DB'] = ':memory:';
const TEST_WORKSPACE = path.join(os.tmpdir(), `wora-owner-request-${process.pid}`);
process.env['WORA_WORKSPACE'] = TEST_WORKSPACE;
mkdirSync(TEST_WORKSPACE, { recursive: true });

const { classifyOwnerMessage, enqueueOwnerRequest, requestEchoLine, GREETING_LINE } = await import('./owner-request.js');
const { listBacklog, getActiveMasterMission } = await import('./mission-runtime.js');

const WS = 'wora-owner-request';

test('a request keeps his words as the objective and names a target when it names one', () => {
  const request = classifyOwnerMessage('صلح parseCount في src/os/parse.mjs');
  assert.equal(request.kind, 'request');
  assert.equal(request.objective, 'صلح parseCount في src/os/parse.mjs');
  assert.equal(request.target, 'src/os/parse.mjs');
});

test('a greeting, a question about the system, and a decision word are not requests', () => {
  assert.equal(classifyOwnerMessage('صباح الخير').kind, 'greeting');
  assert.equal(classifyOwnerMessage('hi').kind, 'greeting');
  assert.equal(classifyOwnerMessage('إيه أخبارك').kind, 'question');
  assert.equal(classifyOwnerMessage('ماشي').kind, 'decision-like');
  assert.equal(classifyOwnerMessage('1 تمام').kind, 'decision-like');
  assert.equal(classifyOwnerMessage('   ').kind, 'empty');
});

test('a request becomes one backlog item, ready, with his text as the objective', () => {
  const result = enqueueOwnerRequest({ workspaceId: WS, text: 'شوف الفشل في fixture-parse واكتب السبب', actor: 'owner:telegram' });
  assert.equal(result.queued, true);
  assert.ok(result.backlogId);
  const master = getActiveMasterMission(WS);
  assert.ok(master, 'a master mission exists for the queue');
  const items = listBacklog(WS, master!.id);
  const item = items.find((entry) => entry.id === result.backlogId);
  assert.ok(item, 'the item is in the queue');
  assert.equal(item!.objective, 'شوف الفشل في fixture-parse واكتب السبب');
  assert.equal(item!.status, 'ready');
  assert.equal(item!.requiresModel, true);
});

test('the same request twice is one item, because a replayed update is not a second request', () => {
  const first = enqueueOwnerRequest({ workspaceId: WS, text: 'اكتب تقرير عن آخر بلوك', actor: 'owner:telegram' });
  const second = enqueueOwnerRequest({ workspaceId: WS, text: 'اكتب تقرير عن آخر بلوك', actor: 'owner:telegram' });
  assert.equal(first.queued, true);
  assert.equal(second.queued, true);
  assert.equal(second.backlogId, first.backlogId, 'the replay must land on the item the first attempt made');
});

test('a greeting queues nothing', () => {
  const before = listBacklog(WS, getActiveMasterMission(WS)!.id).length;
  const result = enqueueOwnerRequest({ workspaceId: WS, text: 'ازيك', actor: 'owner:telegram' });
  assert.equal(result.queued, false);
  assert.equal(result.reason, 'not a request: greeting');
  assert.equal(listBacklog(WS, getActiveMasterMission(WS)!.id).length, before);
});

test('the echo says what was understood and that it is queued, never that it is done', () => {
  const request = classifyOwnerMessage('صلح parseCount في src/os/parse.mjs');
  const line = requestEchoLine(request, true, null);
  assert.match(line, /فهمت إنك عايز/u);
  assert.match(line, /src\/os\/parse\.mjs/u);
  assert.match(line, /حطيته في الطابور/u);
  // No line may open with a completion claim; the only use of "done" is the
  // promise not to claim it early.
  assert.doesNotMatch(line, /^(?:تم|خلص|اتنفذ)/mu);
  assert.match(line, /مش هقولك/u);
  const failed = requestEchoLine(request, false, 'the store could not be restored');
  assert.match(failed, /مقدرتش/u);
  assert.match(GREETING_LINE, /الطلب/u);
});
