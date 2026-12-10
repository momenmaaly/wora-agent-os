import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-digest-'));
const WS = 'digest-ws';
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');

const { getOsDb } = await import('./db.js');
const { renderDigest } = await import('./digest.js');
const { registerMasterMission, addBacklogItem } = await import('./mission-runtime.js');
process.on('exit', () => rmSync(TMP, { recursive: true, force: true }));

test('an empty store is refused rather than rendered as an empty digest', () => {
  assert.throws(() => renderDigest(WS), /refusing to render an empty digest/);
});

test('the digest shows the parked gate item, the failure with its reason, the completed mission, and what it cannot see', () => {
  const db = getOsDb();
  const now = new Date().toISOString();
  const master = registerMasterMission(WS, {
    key: 'digest', title: 'Digest', objective: 'Render a digest from the store.',
    objectives: [{ title: 'Objective', priority: 100, milestones: [{ title: 'Milestone', acceptance: ['Evidence recorded'] }], backlog: [] }],
  } as never, 'test');
  const add = (title: string, status: string, extra: Record<string, unknown> = {}) => addBacklogItem(WS, master.id, {
    title, objective: title, kind: 'verification', priority: 100, status, maxAttempts: 2, requiresModel: false, ...extra,
  } as never, 'test');

  const mission = db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, outcome_status, summary, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)');
  mission.run('msn_gate', WS, 'push a patch', 'awaiting_approval', 'requires_human_review', 'waiting', now, now);
  mission.run('msn_failed', WS, 'fetch', 'failed', 'failed', 'no source could be read', now, now);
  mission.run('msn_done', WS, 'summarize', 'completed', 'partially_verified', 'done', now, now);
  db.prepare('INSERT INTO os_approvals (id, workspace_id, mission_id, tool_id, action_class, action_summary, status, payload_digest, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run('apr_gate', WS, 'msn_gate', 'code.push', 'C', 'push a patch', 'pending', 'digest-x', now, new Date(Date.now() + 86_400_000).toISOString());
  db.prepare('INSERT INTO os_artifacts (id, workspace_id, mission_id, name, kind, content, created_at) VALUES (?,?,?,?,?,?,?)')
    .run('art_done', WS, 'msn_done', 'summary.md', 'text', 'hello world', now);

  const gate = add('Push a patch that needs owner approval', 'running');
  const failed = add('Fetch a source that is not there', 'failed', { blockerReason: 'UNSAFE_PORT: Only approved ports are allowed' });
  const done = add('Summarize the page', 'completed');
  const never = add('An item nothing ever picked up', 'ready');
  const link = db.prepare('UPDATE os_master_mission_backlog SET mission_id = ? WHERE id = ?');
  link.run('msn_gate', gate.id);
  link.run('msn_failed', failed.id);
  link.run('msn_done', done.id);
  db.prepare('UPDATE os_master_mission_backlog SET attempts = 2 WHERE id = ?').run(failed.id);

  const { text, counts } = renderDigest(WS);
  assert.ok(text.includes('## Waiting on you'), 'no waiting section');
  assert.ok(text.includes(`- \`${gate.id}\` Push a patch that needs owner approval - awaiting your approval: approval \`apr_gate\` for \`code.push\` (class C)`), `gate line wrong: ${text}`);
  assert.ok(text.includes('## Failed'), 'no failed section');
  assert.ok(text.includes(`- \`${failed.id}\` Fetch a source that is not there - failed after 2 of 2 attempts: UNSAFE_PORT: Only approved ports are allowed`), `failed line wrong: ${text}`);
  assert.ok(text.includes('## Completed'), 'no completed section');
  assert.ok(text.includes(`- \`${done.id}\` Summarize the page - completed with artifact \`art_done\` (11 bytes)`), `completed line wrong: ${text}`);
  assert.ok(text.includes('## What this digest cannot see'), 'no cannot-see section');
  assert.ok(text.includes(`- \`${never.id}\` never ran: it has no mission, so its outcome is unknown`), `unknown line wrong: ${text}`);
  // Both sets are pinned: the approval buckets come from the approval rows, and
  // the run counts stay the queue's own figures, never summed into one number.
  assert.deepEqual(counts, {
    items: 4, completed: 1, failed: 1, awaiting: 1, other: 1, unknown: 1,
    decided: 0, expired: 0, missing: 0, denied: 0,
    runs: 3, queuedRuns: 3, fixtureRuns: 0,
  });
});

const WS_FRESH = 'digest-freshness';
const seedFreshnessStore = (): void => {
  const master = registerMasterMission(WS_FRESH, {
    key: 'freshness', title: 'Freshness', objective: 'Age the store.',
    objectives: [{ title: 'Objective', priority: 100, milestones: [{ title: 'Milestone', acceptance: ['Evidence recorded'] }], backlog: [] }],
  } as never, 'test');
  addBacklogItem(WS_FRESH, master.id, {
    title: 'Age me', objective: 'Age me', kind: 'verification', priority: 100, status: 'ready', maxAttempts: 2, requiresModel: false,
  } as never, 'test');
};

test('an item parked behind an expired approval is printed as stuck, not as waiting for him', () => {
  const db = getOsDb();
  const now = new Date().toISOString();
  const ws = 'digest-expired';
  const master = registerMasterMission(ws, {
    key: 'digest-expired', title: 'Digest expired', objective: 'Render a digest from the store.',
    objectives: [{ title: 'Objective', priority: 100, milestones: [{ title: 'Milestone', acceptance: ['Evidence recorded'] }], backlog: [] }],
  } as never, 'test');
  const item = addBacklogItem(ws, master.id, {
    title: 'Push a patch that needs owner approval', objective: 'push', kind: 'verification', priority: 100, status: 'running', maxAttempts: 2, requiresModel: false,
  } as never, 'test');
  db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, outcome_status, summary, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run('msn_expired', ws, 'push a patch', 'awaiting_approval', 'requires_human_review', 'waiting', now, now);
  db.prepare('INSERT INTO os_approvals (id, workspace_id, mission_id, tool_id, action_class, action_summary, status, payload_digest, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run('apr_expired', ws, 'msn_expired', 'code.push', 'C', 'push a patch', 'expired', 'digest-x', now, new Date(Date.now() - 60_000).toISOString());
  db.prepare('UPDATE os_master_mission_backlog SET mission_id = ? WHERE id = ?').run('msn_expired', item.id);

  const { text, counts } = renderDigest(ws);
  assert.equal(counts.awaiting, 0, 'a dead request is not a question waiting for him');
  assert.equal(counts.expired, 1);
  assert.ok(!text.includes('## Waiting on you'), 'it must not be listed as waiting on him');
  assert.ok(text.includes('## Parked on an approval that cannot be answered'), text);
  assert.ok(text.includes('the approval expired before a decision'), text);
});

test('the digest says how old the store is, and warns only past eighteen hours', () => {
  seedFreshnessStore();
  const db = getOsDb();
  const now = new Date('2026-12-10T12:00:00.000Z');
  const setAge = (hours: number): void => {
    const at = new Date(now.getTime() - hours * 3_600_000).toISOString();
    db.prepare('UPDATE os_master_mission_backlog SET updated_at = ? WHERE workspace_id = ?').run(at, WS_FRESH);
    db.prepare('UPDATE os_missions SET updated_at = ? WHERE workspace_id = ?').run(at, WS_FRESH);
  };

  setAge(8);
  const fresh = renderDigest(WS_FRESH, now).text;
  assert.match(fresh, /Store: last written \S+ \(8 hours ago\)\./u, `the age should be in the header: ${fresh}`);
  assert.ok(fresh.includes('## Freshness'), 'a freshness section is expected');
  assert.ok(!fresh.includes('older than 18 hours'), `eight hours is not stale: ${fresh}`);

  setAge(20);
  const stale = renderDigest(WS_FRESH, now).text;
  assert.match(stale, /Store: last written \S+ \(20 hours ago\)\./u, `the age should be in the header: ${stale}`);
  assert.ok(stale.includes('older than 18 hours'), `twenty hours is past the threshold: ${stale}`);
});

test('a missing block gets its own line, separate from the stale-store line', () => {
  const db = getOsDb();
  const now = new Date('2026-12-10T12:00:00.000Z');
  db.exec('CREATE TABLE IF NOT EXISTS os_block_starts (block_start_at TEXT PRIMARY KEY, recorded_at TEXT NOT NULL)');

  db.prepare('DELETE FROM os_block_starts').run();
  db.prepare('INSERT INTO os_block_starts (block_start_at, recorded_at) VALUES (?, ?)')
    .run(new Date(now.getTime() - 2 * 3_600_000).toISOString(), now.toISOString());
  const recent = renderDigest(WS_FRESH, now).text;
  assert.match(recent, /the last block started 2 hours ago/u, `the last block start should be named: ${recent}`);
  assert.ok(!recent.includes('no block has started in more than 8 hours'), `two hours is not a missing block: ${recent}`);

  db.prepare('DELETE FROM os_block_starts').run();
  db.prepare('INSERT INTO os_block_starts (block_start_at, recorded_at) VALUES (?, ?)')
    .run(new Date(now.getTime() - 9 * 3_600_000).toISOString(), now.toISOString());
  const missing = renderDigest(WS_FRESH, now).text;
  assert.ok(missing.includes('no block has started in more than 8 hours'), `nine hours with no block should warn: ${missing}`);
  assert.ok(missing.includes('this is a missing block, not merely a quiet one'), `the warning should say which failure it is: ${missing}`);
});

test('the digest says the inbound line has not run, and stops saying it once it has', () => {
  const db = getOsDb();
  const now = new Date();
  // Never polled: the digest must say replies are not being read, not stay quiet.
  const never = renderDigest(WS, now).text;
  assert.match(never, /no poll has ever run/u);
  // A heartbeat older than the staleness window is the same sentence as never,
  // because a poller that stopped is not healthier than one that never started.
  db.prepare('INSERT INTO os_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value')
    .run(WS, 'approval.telegram.heartbeat', JSON.stringify({ at: new Date(now.getTime() - 3 * 60 * 60_000).toISOString(), offset: 9, updates: 0, handled: 0, sent: 0, error: null }), now.toISOString());
  assert.match(renderDigest(WS, now).text, /no poll since/u);
  // A fresh heartbeat: the line goes away, so it can be trusted when it appears.
  db.prepare('UPDATE os_settings SET value = ? WHERE workspace_id = ? AND key = ?')
    .run(JSON.stringify({ at: now.toISOString(), offset: 9, updates: 0, handled: 0, sent: 0, error: null }), WS, 'approval.telegram.heartbeat');
  assert.doesNotMatch(renderDigest(WS, now).text, /no poll/u);
});

test('a fixture mission is labelled a fixture and never counted as queued work', () => {
  const db = getOsDb();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO os_missions (id, workspace_id, objective, status, outcome_status, summary, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run('msn_fixture', WS, 'fixture defect parse', 'completed', 'verified', 'fixture run', new Date(Date.now() + 60_000).toISOString(), now);
  const rendered = renderDigest(WS);
  assert.match(rendered.text, /Runs: \d+ missions in the store - \d+ from the queue, \d+ fixtures \(self-tests that prove the runtime works, not queued work\)\./u);
  assert.match(rendered.text, /`msn_fixture` \[fixture\] completed \(verified\)/u);
  const missionsLine = rendered.text.split('\n').find((line) => line.startsWith('Missions: '));
  assert.ok(missionsLine, 'the digest keeps its queue count line');
  const shown = Number(/(\d+) in the queue/u.exec(missionsLine ?? '')?.[1]);
  assert.equal(shown, rendered.counts.items, 'the queue count names queue items only, never fixtures');
  assert.ok(rendered.counts.fixtureRuns >= 1, 'the fixture mission is counted as a fixture');
  assert.ok(rendered.counts.queuedRuns >= 1, 'the queued missions keep their own count');
  // Scoped to the workspace the digest above rendered: an unscoped LIMIT 1 picked
  // whichever mission the shared test database happened to have first, so the
  // assertion could name a mission from another workspace's fixture.
  const queued = db.prepare('SELECT m.id AS id FROM os_missions m JOIN os_master_mission_backlog b ON b.mission_id = m.id AND b.workspace_id = m.workspace_id WHERE m.workspace_id = ? LIMIT 1').get(WS) as { id?: string } | undefined;
  assert.ok(queued?.id, 'the store has a mission a backlog item names');
  assert.match(rendered.text, new RegExp(`\`${String(queued?.id)}\` \\[queued\\]`, 'u'));
});
