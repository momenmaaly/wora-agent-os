import { getOsDb } from './db.js';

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
  counts: { items: number; completed: number; failed: number; awaiting: number; other: number; unknown: number };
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

  const approvalOf = (missionId: unknown) => db.prepare(
    'SELECT id, status, tool_id, action_class FROM os_approvals WHERE workspace_id = ? AND mission_id = ? ORDER BY created_at DESC LIMIT 1',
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

  /* The stored status word. An item still running behind a mission that stopped at
     the gate is waiting on a person, and the digest says that rather than running. */
  const statusWord = (item: Record<string, unknown>): string => {
    if (item['status'] === 'running' && item['mission_status'] === 'awaiting_approval') return 'awaiting_approval';
    return String(item['status'] ?? 'unknown');
  };

  const bucket = { awaiting_approval: [] as Array<Record<string, unknown>>, failed: [] as Array<Record<string, unknown>>, completed: [] as Array<Record<string, unknown>>, other: [] as Array<Record<string, unknown>> };
  const unknown: string[] = [];
  for (const item of items) {
    const word = statusWord(item);
    if (word === 'awaiting_approval') bucket.awaiting_approval.push(item);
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
  if (lastWrite) {
    const hours = Math.max(0, Math.round((now.getTime() - new Date(lastWrite).getTime()) / 3_600_000));
    if (hours >= 24) {
      unknown.push(`the store itself was last written ${hours} hours ago (${lastWrite}), so if you expected work today, no run touched it`);
    }
  }

  const lines: string[] = [];
  lines.push(`# Wora digest - ${stamp} UTC`, '');
  lines.push(`Store: last written ${lastWrite ?? 'at a time the store does not record'}.`, '');
  lines.push(`Missions: ${items.length} in the queue - ${bucket.completed.length} completed, ${bucket.failed.length} failed, ${bucket.awaiting_approval.length} awaiting your approval, ${bucket.other.length} in progress or pending.`, '');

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
  lines.push('## What this digest cannot see');
  if (unknown.length) for (const line of unknown) lines.push(`- ${line}`);
  else lines.push('- Nothing known to be missing: every item has a mission, every mission has a status, and every pending approval names its mission.');

  return {
    text: `${lines.join('\n')}\n`,
    counts: { items: items.length, completed: bucket.completed.length, failed: bucket.failed.length, awaiting: bucket.awaiting_approval.length, other: bucket.other.length, unknown: unknown.length },
  };
}
