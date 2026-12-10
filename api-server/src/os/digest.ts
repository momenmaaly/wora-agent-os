import { getOsDb } from './db.js';
import { ownerInboxHealth } from './owner-inbox.js';

/**
 * The daily digest, read from the store as it is now.
 *
 * Everything here comes from the store: the item's own status word, its mission's
 * status and outcome, the approval it is waiting on and the artifact it produced.
 * Nothing is inferred from what a run intended to do, and anything the store
 * cannot answer is named at the bottom rather than left out.
 */
export interface DigestResult {
  text: string;
  counts: {
    items: number; completed: number; failed: number; awaiting: number; other: number; unknown: number;
    decided: number; expired: number; missing: number; denied: number;
    /** Missions in the store, split by where their work came from. Never summed. */
    runs: number; queuedRuns: number; fixtureRuns: number;
  };
}

const oneLine = (value: unknown, max = 220): string => String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, max);

export function renderDigest(workspaceId: string, now = new Date()): DigestResult {
  const db = getOsDb();
  const stamp = now.toISOString().replace('T', ' ').slice(0, 16);
  const items = db.prepare(`
    SELECT b.id, b.title, b.status, b.attempts, b.max_attempts, b.blocker_reason, b.mission_id,
           m.status AS mission_status, m.outcome_status, m.summary AS mission_summary
    FROM os_master_mission_backlog b
    LEFT JOIN os_missions m ON m.id = b.mission_id
    WHERE b.workspace_id = ?
    ORDER BY b.created_at
  `).all(workspaceId) as Array<Record<string, unknown>>;
  const pendingApprovals = db.prepare(
    "SELECT id, mission_id, tool_id, action_class FROM os_approvals WHERE workspace_id = ? AND status = 'pending' ORDER BY created_at",
  ).all(workspaceId) as Array<Record<string, unknown>>;

  if (!items.length && !pendingApprovals.length) {
    throw new Error('the store has no backlog items and no approvals: refusing to render an empty digest');
  }

  /* Every mission in the store, labelled by where its work came from: a mission a
     backlog item names is queued work, and a mission no backlog item names is a
     fixture the block ran to prove the runtime works. The label is the store's own
     fact rather than a run's claim, and the two are counted apart so a self-test
     can never inflate the queue's figures. */
  const runs = db.prepare(`
    SELECT m.id, m.status, m.outcome_status, m.created_at, b.id AS backlog_id
    FROM os_missions m
    LEFT JOIN os_master_mission_backlog b ON b.mission_id = m.id AND b.workspace_id = m.workspace_id
    WHERE m.workspace_id = ?
    ORDER BY m.created_at DESC
    LIMIT 50
  `).all(workspaceId) as Array<Record<string, unknown>>;
  const queuedRuns = runs.filter((run) => run['backlog_id']);
  const fixtureRuns = runs.filter((run) => !run['backlog_id']);

  const approvalOf = (missionId: unknown) => db.prepare(
    'SELECT id, status, tool_id, action_class, expires_at, decided_at, decided_by FROM os_approvals WHERE workspace_id = ? AND mission_id = ? ORDER BY created_at DESC LIMIT 1',
  ).get(workspaceId, String(missionId)) as Record<string, unknown> | undefined;
  /* os_artifacts has no size column, so the size is measured from the content the
     store holds: a number the digest states has to come from something real. */
  const artifactOf = (missionId: unknown) => {
    const row = db.prepare(
      'SELECT id, name, content FROM os_artifacts WHERE mission_id = ? ORDER BY created_at DESC LIMIT 1',
    ).get(String(missionId)) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return { id: row['id'], name: row['name'], bytes: Buffer.byteLength(String(row['content'] ?? '')) };
  };

  /* The word comes from the approval row, not from the mission status.
     Deriving it from the mission alone is how this digest told him two things were
     waiting for his yes when both rows had been dead for a day: the mission status
     says nothing about the window, so it cannot tell waiting from expired. */
  const statusWord = (item: Record<string, unknown>): string => {
    if (item['status'] !== 'running' || item['mission_status'] !== 'awaiting_approval') return String(item['status'] ?? 'unknown');
    const approval = item['mission_id'] ? approvalOf(item['mission_id']) : undefined;
    if (!approval) return 'approval_missing';
    const status = String(approval['status'] ?? '');
    const expires = approval['expires_at'] ? Date.parse(String(approval['expires_at'])) : Number.NaN;
    const closed = !Number.isFinite(expires) || expires <= Date.now();
    if (status === 'pending') return closed ? 'approval_expired' : 'awaiting_approval';
    if (status === 'approved') return closed ? 'approval_expired' : 'approval_decided';
    if (status === 'expired') return 'approval_expired';
    return 'approval_denied';
  };

  const bucket = {
    awaiting_approval: [] as Array<Record<string, unknown>>,
    approval_decided: [] as Array<Record<string, unknown>>,
    approval_expired: [] as Array<Record<string, unknown>>,
    approval_missing: [] as Array<Record<string, unknown>>,
    approval_denied: [] as Array<Record<string, unknown>>,
    failed: [] as Array<Record<string, unknown>>,
    completed: [] as Array<Record<string, unknown>>,
    other: [] as Array<Record<string, unknown>>,
  };
  const unknown: string[] = [];
  for (const item of items) {
    const word = statusWord(item);
    if (word === 'awaiting_approval') bucket.awaiting_approval.push(item);
    else if (word === 'approval_decided') bucket.approval_decided.push(item);
    else if (word === 'approval_expired') bucket.approval_expired.push(item);
    else if (word === 'approval_missing') bucket.approval_missing.push(item);
    else if (word === 'approval_denied') bucket.approval_denied.push(item);
    else if (word === 'failed') bucket.failed.push(item);
    else if (word === 'completed') bucket.completed.push(item);
    else bucket.other.push({ ...item, word });
    if (!item['mission_id']) unknown.push(`\`${String(item['id'])}\` never ran: it has no mission, so its outcome is unknown`);
    else if (!item['mission_status']) unknown.push(`\`${String(item['id'])}\` names mission \`${String(item['mission_id'])}\` and that mission is not in the store`);
    else if (String(item['outcome_status'] ?? '') === 'unverified' && item['status'] !== 'running') unknown.push(`\`${String(item['id'])}\` finished without a verified outcome`);
  }
  for (const approval of pendingApprovals) {
    if (!approval['mission_id']) unknown.push(`approval \`${String(approval['id'])}\` has no mission attached, so nothing will resume on a decision`);
  }

  /* When the store was last written, from the store itself. A digest that cannot
     say how fresh its own source is cannot tell a quiet day from a day nothing ran. */
  const lastWrite = [
    ['os_master_mission_backlog', 'updated_at'],
    ['os_missions', 'updated_at'],
    ['os_approvals', 'created_at'],
  ]
    .map(([table, column]) => (db.prepare(`SELECT MAX(${column}) AS at FROM ${table} WHERE workspace_id = ?`).get(workspaceId) as { at?: string | null } | undefined)?.at ?? null)
    .filter((value): value is string => Boolean(value))
    .sort()
    .pop() ?? null;
  /* Freshness, said out loud rather than left for the reader to work out. The store is
     only written when a block runs, and between 8 and 10 December 2026 the gap between
     block starts was 9h34m, 15h51m, 13h43m and 14h32m, so an untouched store is the
     normal case rather than an edge case. The threshold is 18 hours: the longest gap
     this repository has recorded, 15h51m, plus margin. */
  const STALE_STORE_HOURS = 18;
  const NO_BLOCK_HOURS = 8;
  const ageHours = (iso: string): number | null => {
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) return null;
    return Math.max(0, Math.round(((now.getTime() - at) / 3_600_000) * 10) / 10);
  };
  const freshness: string[] = [];
  const storeAge = lastWrite ? ageHours(lastWrite) : null;
  if (lastWrite && storeAge !== null) {
    freshness.push(`the store was last written ${storeAge} hours ago (${lastWrite})`);
    if (storeAge >= STALE_STORE_HOURS) {
      freshness.push(`that is older than ${STALE_STORE_HOURS} hours, and the longest gap this repository has recorded between block starts is 15h51m, so no run has touched the store for longer than any expected cadence`);
    }
  }

  /* A missing block and a stale store are different failures, so they get different
     lines. The block starts come from the pacer's own table, which exists only once a
     gated block has run; before that there is nothing to say and nothing is claimed. */
  let lastBlockStartAt: string | null = null;
  try {
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'os_block_starts'").get() as { name: string } | undefined;
    if (table) {
      const row = db.prepare('SELECT MAX(block_start_at) AS at FROM os_block_starts').get() as { at: string | null } | undefined;
      lastBlockStartAt = row?.at ?? null;
    }
  } catch {
    lastBlockStartAt = null;
  }
  const blockAge = lastBlockStartAt ? ageHours(lastBlockStartAt) : null;
  if (lastBlockStartAt && blockAge !== null) {
    freshness.push(`the last block started ${blockAge} hours ago (${lastBlockStartAt})`);
    if (blockAge >= NO_BLOCK_HOURS) {
      freshness.push(`no block has started in more than ${NO_BLOCK_HOURS} hours, so nothing is driving the queue: this is a missing block, not merely a quiet one`);
    }
  }

  const lines: string[] = [];
  lines.push(`# Wora digest - ${stamp} UTC`, '');
  const storeLine = lastWrite
    ? `Store: last written ${lastWrite} (${storeAge} hours ago).`
    : 'Store: last written at a time the store does not record.';
  lines.push(storeLine, '');
  /* The inbound line is a job, not a process. When it stops running, the only
     thing that says so is the heartbeat it leaves behind, so a reader that hears
     nothing from it says that rather than assuming it is fine. */
  const inbox = ownerInboxHealth({ workspaceId, now });
  if (inbox.stale) {
    lines.push(inbox.lastPollAt
      ? `Inbound: no poll since ${inbox.lastPollAt} (${inbox.minutesSince} minutes ago), so a reply to a notice is not being read.`
      : 'Inbound: no poll has ever run, so a reply to a notice is not being read.', '');
  }
  if (inbox.deadLetters) {
    lines.push(`Inbound: ${inbox.deadLetters} message(s) could not be handled and were recorded instead of retried.`, '');
  }
  const stuckOnApproval = bucket.approval_expired.length + bucket.approval_missing.length + bucket.approval_denied.length;
  lines.push(`Missions: ${items.length} in the queue - ${bucket.completed.length} completed, ${bucket.failed.length} failed, ${bucket.awaiting_approval.length} awaiting your approval, ${bucket.approval_decided.length} decided and not yet resumed, ${stuckOnApproval} parked on an approval that cannot be answered, ${bucket.other.length} in progress or pending.`, '');

  /* Fixtures are named here rather than folded in: "1 fixture, 0 queued" is the
     truth on a block that only ran its self-test, and a total that hid the
     difference would read as a day of queued work that never happened. */
  if (runs.length) {
    lines.push(`Runs: ${runs.length} missions in the store - ${queuedRuns.length} from the queue, ${fixtureRuns.length} fixtures (self-tests that prove the runtime works, not queued work).`, '');
    lines.push('## Runs');
    for (const run of runs) {
      const source = run['backlog_id'] ? 'queued' : 'fixture';
      lines.push(`- \`${String(run['id'])}\` [${source}] ${String(run['status'] ?? 'unknown')} (${String(run['outcome_status'] ?? 'unverified')})`);
    }
    lines.push('');
  }

  if (bucket.awaiting_approval.length) {
    lines.push('## Waiting on you');
    for (const item of bucket.awaiting_approval) {
      const approval = item['mission_id'] ? approvalOf(item['mission_id']) : undefined;
      const what = approval
        ? `approval \`${String(approval['id'])}\` for \`${String(approval['tool_id'])}\` (class ${String(approval['action_class'])})`
        : 'no approval row found for it';
      lines.push(`- \`${String(item['id'])}\` ${oneLine(item['title'], 90)} - awaiting your approval: ${what}`);
    }
    lines.push('');
  }
  if (bucket.approval_expired.length || bucket.approval_missing.length || bucket.approval_denied.length) {
    /* These were printed as "awaiting your approval" until the word came from the
       approval row. They are not waiting on him: they are stuck, and the digest
       says which kind of stuck so it cannot be mistaken for a live question. */
    lines.push('## Parked on an approval that cannot be answered');
    for (const item of bucket.approval_expired) {
      const approval = item['mission_id'] ? approvalOf(item['mission_id']) : undefined;
      const cause = String(approval?.['decided_by'] ?? '') === 'system:approval-expiry-migration'
        ? 'a schema change expired it while it was still pending'
        : 'the approval expired before a decision';
      lines.push(`- \`${String(item['id'])}\` ${oneLine(item['title'], 90)} - ${cause}, so the work is stopped`);
    }
    for (const item of bucket.approval_denied) {
      lines.push(`- \`${String(item['id'])}\` ${oneLine(item['title'], 90)} - the approval was denied`);
    }
    for (const item of bucket.approval_missing) {
      lines.push(`- \`${String(item['id'])}\` ${oneLine(item['title'], 90)} - the mission is parked and no approval row exists for it`);
    }
    lines.push('');
  }
  if (bucket.approval_decided.length) {
    lines.push('## Decided, waiting for the next job to resume them');
    for (const item of bucket.approval_decided) {
      lines.push(`- \`${String(item['id'])}\` ${oneLine(item['title'], 90)}`);
    }
    lines.push('');
  }
  if (bucket.failed.length) {
    lines.push('## Failed');
    for (const item of bucket.failed) {
      const reason = oneLine(item['blocker_reason'] || item['mission_summary'] || 'no reason recorded');
      lines.push(`- \`${String(item['id'])}\` ${oneLine(item['title'], 90)} - failed after ${String(item['attempts'])} of ${String(item['max_attempts'])} attempts: ${reason}`);
    }
    lines.push('');
  }
  if (bucket.completed.length) {
    lines.push('## Completed');
    for (const item of bucket.completed) {
      const artifact = item['mission_id'] ? artifactOf(item['mission_id']) : undefined;
      const what = artifact ? `artifact \`${String(artifact['id'])}\` (${String(artifact['bytes'])} bytes)` : 'no artifact recorded';
      lines.push(`- \`${String(item['id'])}\` ${oneLine(item['title'], 90)} - completed with ${what}`);
    }
    lines.push('');
  }
  if (bucket.other.length) {
    lines.push('## In progress or pending');
    for (const item of bucket.other) {
      const reason = item['blocker_reason'] ? `: ${oneLine(item['blocker_reason'])}` : '';
      lines.push(`- \`${String(item['id'])}\` ${oneLine(item['title'], 90)} - ${String(item['word'])}${reason}`);
    }
    lines.push('');
  }

  /* What the digest cannot see, in plain words. A digest that silently drops what
     it could not read lies by omission. */
  if (freshness.length) {
    lines.push('## Freshness');
    for (const line of freshness) lines.push(`- ${line}`);
    lines.push('');
  }

  lines.push('## What this digest cannot see');
  if (unknown.length) for (const line of unknown) lines.push(`- ${line}`);
  else lines.push('- Nothing known to be missing: every item has a mission, every mission has a status, and every pending approval names its mission.');

  return {
    text: `${lines.join('\n')}\n`,
    counts: {
      items: items.length, completed: bucket.completed.length, failed: bucket.failed.length,
      awaiting: bucket.awaiting_approval.length, other: bucket.other.length, unknown: unknown.length,
      decided: bucket.approval_decided.length,
      expired: bucket.approval_expired.length, missing: bucket.approval_missing.length, denied: bucket.approval_denied.length,
      runs: runs.length, queuedRuns: queuedRuns.length, fixtureRuns: fixtureRuns.length,
    },
  };
}
