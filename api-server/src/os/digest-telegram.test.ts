/**
 * The digest must reach him once a day, lead with what he can act on, and stay
 * quiet when there is nothing to say.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdirSync } from 'node:fs';

process.env['WORA_OS_DB'] = ':memory:';
const TEST_WORKSPACE = path.join(os.tmpdir(), `wora-digest-tg-${process.pid}`);
process.env['WORA_WORKSPACE'] = TEST_WORKSPACE;
mkdirSync(TEST_WORKSPACE, { recursive: true });

const { getOsDb } = await import('./db.js');
const { cairoStamp, digestDue, partitionApprovals, recordDigestSent, renderTelegramDigest, statusPhrase } = await import('./digest-telegram.js');

const WS = 'wora-digest-tg';
/* The store's CHECK refuses a pending approval whose expiry is not in the future,
   and "future" is measured against the real clock, so the fixture uses it too. A
   fixed date made this test pass in the morning and fail in the afternoon. */
const now = new Date();

function seedQueue(): void {
  const db = getOsDb();
  const at = now.toISOString();
  db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run('msn_dg_1', WS, 'a mission', 'awaiting_approval', at, at);
  db.prepare('INSERT INTO os_master_missions (id, workspace_id, mission_key, title, objective, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
    .run('mmn_dg', WS, 'dg-key', 'Queue', 'Objective of the queue', at, at);
  db.prepare('INSERT INTO os_master_mission_backlog (id, master_id, workspace_id, title, objective, kind, priority, status, mission_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run('bkl_dg_1', 'mmn_dg', WS, 'Push a patch that needs approval', 'objective', 'operations', 100, 'running', 'msn_dg_1', at, at);
  db.prepare("INSERT INTO os_approvals (id, workspace_id, mission_id, tool_id, action_class, action_summary, status, requested_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run('apr_dg_1', WS, 'msn_dg_1', 'code.push', 'C', 'Push a patch', 'pending', 'agent', at, new Date(now.getTime() + 3_600_000).toISOString());
  void at;
}

test('nothing to say means no message', () => {
  const digest = renderTelegramDigest('wora-empty-ws', now);
  assert.equal(digest.hasContent, false);
});

test('the message leads with what is waiting on him and names the approval', () => {
  seedQueue();
  const digest = renderTelegramDigest(WS, now);
  assert.equal(digest.hasContent, true);
  assert.equal(digest.waiting, 1);
  const firstLines = digest.text.split('\n').slice(0, 4).join('\n');
  assert.match(firstLines, /مستني موافقتك/u, 'the waiting section comes before the counts');
  assert.match(digest.text, /apr_dg_1/u);
});

test('an approval past its expiry is not something he can act on', () => {
  // The store's CHECK keeps a pending approval's expiry in the future, so this is
  // the rule tested where it lives rather than through a row the schema forbids.
  const rows = [
    { id: 'apr_future', expires_at: new Date(now.getTime() + 3_600_000).toISOString() },
    { id: 'apr_past', expires_at: new Date(now.getTime() - 3_600_000).toISOString() },
  ];
  const { actionable, expired } = partitionApprovals(rows, now);
  assert.deepEqual(actionable.map((row) => row['id']), ['apr_future']);
  assert.deepEqual(expired.map((row) => row['id']), ['apr_past']);
});

test('times are Cairo time and the queue says what the state means', () => {
  assert.equal(cairoStamp(new Date('2026-12-12T07:54:37.000Z')), '2026-12-12 09:54');
  assert.equal(statusPhrase('running', 'awaiting_approval'), 'واقف على موافقة', 'an item at the gate is not "running" to a reader');
  assert.equal(statusPhrase('running', 'running'), 'شغال');
  assert.equal(statusPhrase('ready', null), 'مستني دوره');
  assert.equal(statusPhrase('some_new_word', null), 'some_new_word', 'an unknown status is printed as the store spells it');
});

test('once a day: due again only after twenty hours', () => {
  assert.equal(digestDue(WS, now), true);
  recordDigestSent(WS, '42', now);
  assert.equal(digestDue(WS, new Date(now.getTime() + 3_600_000)), false, 'a second block an hour later must not send again');
  assert.equal(digestDue(WS, new Date(now.getTime() + 21 * 3_600_000)), true);
});
