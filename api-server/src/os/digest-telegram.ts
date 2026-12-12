/**
 * The daily digest as a message he reads on his phone.
 *
 * The rendered digest in digest.ts is a report: it is uploaded as an artifact and
 * pasted into a step summary, and it has never reached him. This is the delivery
 * half - the same store, a shorter message, sent through the path the owner notices
 * already use (notify.ts), which is gated by WORA_TELEGRAM_SEND and the chat id.
 *
 * Three rules, all of them about not becoming noise:
 *   - once a day at most, recorded in the store so a block that runs every five
 *     hours cannot send five;
 *   - only when there is something real to say: a queued item or a pending
 *     approval. An empty digest is not a daily ping;
 *   - it leads with what is waiting on him, because that is the only part he can act
 *     on, and it names artifacts by id and size rather than carrying their text.
 */
import { getOsDb } from './db.js';

export interface TelegramDigest {
  text: string;
  /** False when the store has nothing a person needs to read today. */
  hasContent: boolean;
  waiting: number;
  completed: number;
  failed: number;
}

const DAY_MS = 24 * 3_600_000;
const LAST_SENT_KEY = 'digest.lastSentAt';

function setting(workspaceId: string, key: string): string | null {
  const row = getOsDb().prepare('SELECT value FROM os_settings WHERE workspace_id = ? AND key = ?').get(workspaceId, key) as { value?: string } | undefined;
  return row?.value ?? null;
}

/** True when no digest was delivered in the last `hours`. */
export function digestDue(workspaceId: string, now: Date = new Date(), hours = 20): boolean {
  const last = setting(workspaceId, LAST_SENT_KEY);
  if (!last) return true;
  const at = Date.parse(last);
  if (!Number.isFinite(at)) return true;
  return now.getTime() - at >= hours * 3_600_000;
}

/** Record a delivery. Called only after the provider accepted the message. */
export function recordDigestSent(workspaceId: string, messageId: string | null, now: Date = new Date()): void {
  getOsDb().prepare('INSERT INTO os_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(workspaceId, LAST_SENT_KEY, now.toISOString(), now.toISOString());
  if (messageId) {
    getOsDb().prepare('INSERT INTO os_settings (workspace_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .run(workspaceId, 'digest.lastMessageId', String(messageId), now.toISOString());
  }
}

const line = (value: unknown, max = 120): string => String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, max);

/** He reads this in Mansurah, so every time in it is Cairo time and never a Z. */
export function cairoStamp(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(at);
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

/**
 * What an item's state means to a person, in his language. The store's word is used
 * when it says the right thing; where it would misdescribe the state — an item whose
 * mission stopped at the approval gate is not "running" to a reader — the meaning is
 * used instead, and a status with no honest short phrase is printed as the store
 * spells it rather than invented.
 */
export function statusPhrase(status: string, missionStatus: string | null): string {
  if (status === 'running') return missionStatus === 'awaiting_approval' ? 'واقف على موافقة' : 'شغال';
  if (status === 'ready' || status === 'pending') return 'مستني دوره';
  if (status === 'blocked') return 'متوقف';
  if (status === 'completed') return 'خلص';
  if (status === 'failed') return 'فشل';
  if (status === 'cancelled') return 'اتلغى';
  return status;
}

/** Split approvals into the ones he can still act on and the ones whose gate closed. */
export function partitionApprovals(
  approvals: Array<Record<string, unknown>>,
  now: Date,
): { actionable: Array<Record<string, unknown>>; expired: Array<Record<string, unknown>> } {
  const at = (row: Record<string, unknown>): number => {
    const parsed = Date.parse(String(row['expires_at'] ?? ''));
    return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
  };
  return {
    actionable: approvals.filter((row) => at(row) > now.getTime()),
    expired: approvals.filter((row) => at(row) <= now.getTime()),
  };
}

export function renderTelegramDigest(workspaceId: string, now: Date = new Date()): TelegramDigest {
  const db = getOsDb();
  const since = new Date(now.getTime() - DAY_MS).toISOString();
  const items = db.prepare(
    `SELECT b.id, b.title, b.status, m.status AS mission_status
       FROM os_master_mission_backlog b
       LEFT JOIN os_missions m ON m.id = b.mission_id
      WHERE b.workspace_id = ?
      ORDER BY b.created_at DESC`,
  ).all(workspaceId) as Array<Record<string, unknown>>;
  const waiting = db.prepare(
    "SELECT a.id, a.tool_id, a.action_class, a.expires_at, b.title FROM os_approvals a LEFT JOIN os_master_mission_backlog b ON b.mission_id = a.mission_id WHERE a.workspace_id = ? AND a.status = 'pending' ORDER BY a.created_at",
  ).all(workspaceId) as Array<Record<string, unknown>>;
  const completedRecently = db.prepare(
    "SELECT id, status FROM os_missions WHERE workspace_id = ? AND status = 'completed' AND updated_at >= ?",
  ).all(workspaceId, since) as Array<Record<string, unknown>>;
  const failedRecently = db.prepare(
    "SELECT id FROM os_missions WHERE workspace_id = ? AND status = 'failed' AND updated_at >= ?",
  ).all(workspaceId, since) as Array<Record<string, unknown>>;
  const artifacts = db.prepare(
    'SELECT id, name, length(content) AS size FROM os_artifacts WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 3',
  ).all(workspaceId) as Array<Record<string, unknown>>;

  /* An approval past its expiry is not something he can act on, so it must not be
     presented as waiting on him: he would read a call to action and find the gate
     already closed. The store's own CHECK keeps a pending approval's expiry in the
     future, so today this partition only protects against a reconcile that lags. */
  const { actionable, expired } = partitionApprovals(waiting, now);
  const hasContent = items.length > 0 || waiting.length > 0;
  const lines: string[] = [`ملخص Wora — ${cairoStamp(now)} (القاهرة)`];

  /* What is waiting on him comes first: it is the only part he can act on. */
  if (actionable.length) {
    lines.push('', `مستني موافقتك (${actionable.length}):`);
    for (const approval of actionable.slice(0, 3)) {
      const what = line(approval['title'] ?? approval['tool_id'] ?? 'شغل');
      const expiryAt = Date.parse(String(approval['expires_at'] ?? ''));
      const expiry = Number.isFinite(expiryAt) ? ` (لحد ${cairoStamp(new Date(expiryAt))} القاهرة)` : '';
      lines.push(`- ${what} — ${line(approval['id'])}${expiry}`);
    }
  }

  if (expired.length) {
    lines.push('', `${expired.length} موافقة فات وقتها ومش هينفع تتحسم — محتاجة طلب جديد، وWora هيطلب منك لما يحتاجها تاني.`);
  }

  lines.push('', `آخر 24 ساعة: خلص ${completedRecently.length}، فشل ${failedRecently.length}.`);
  if (artifacts.length) {
    lines.push(`الملفات الناتجة: ${artifacts.map((artifact) => `${line(artifact['id'])} (${Number(artifact['size'] ?? 0)} بايت)`).join('، ')}`);
  }
  const openItems = items.filter((item) => !['completed', 'failed', 'cancelled'].includes(String(item['status'] ?? '')));
  if (openItems.length) {
    lines.push('', `في الطابور (${openItems.length}):`);
    for (const item of openItems.slice(0, 3)) {
      const missionStatus = item['mission_status'] === undefined || item['mission_status'] === null ? null : String(item['mission_status']);
      lines.push(`- ${line(item['title'])} — ${statusPhrase(String(item['status'] ?? ''), missionStatus)}`);
    }
  }
  if (!actionable.length && !expired.length) lines.push('', 'مفيش حاجة مستنية منك.');

  return { text: lines.join('\n').slice(0, 3500), hasContent, waiting: actionable.length, completed: completedRecently.length, failed: failedRecently.length };
}
