/**
 * WORA OS — the owner's outbound line.
 *
 * Anything that needs the owner while he is not looking at the app leaves
 * through here: an approval waiting for a decision, a request that expired
 * before he answered. The transport is a Telegram bot message, because it needs
 * no public webhook, no telephony number and no inbound port — the same reason
 * the daily digest uses it.
 *
 * Delivery is best-effort by contract. Nothing in this module throws: a missing
 * token or a refused request comes back as a result that says what happened, so
 * a worker cycle is never taken down by a notification. `delivered: true` means
 * Telegram accepted the message and returned a message id; anything else is not
 * proof of delivery.
 */
import { PACER_POLL_SLICE_SECONDS } from './block-pacer.js';

const DEFAULT_API_BASE = 'https://api.telegram.org';
const MAX_TEXT = 4_000;

/**
 * The one switch in front of every outbound owner message.
 *
 * It is here, in the transport, rather than at each caller, because a flag per
 * caller is a flag the next caller forgets: two callers already reached Telegram
 * without one. Unset is off, so the safe state is the state nothing has to
 * remember to set.
 */
export const SEND_FLAG = 'WORA_TELEGRAM_SEND';

/**
 * How often the inbound line is actually read, in minutes. It lives beside the
 * channel because the notice makes a promise about it: "I check every N" is a
 * claim about the schedule, and a hardcoded number in the text is a number that
 * goes wrong the first time the schedule moves.
 *
 * The number is the cadence a reply is actually read at, and that is the pacer's
 * slice: the pacer dispatches the poll after each slice while it waits for the
 * boundary (WORA_PACER_POLL_SLICE_SECONDS, 900). Reading it from the same variable
 * the pacer uses is what keeps the sentence in the notice from drifting away from
 * the mechanism that keeps it. WORA_NOTICE_CHECK_MINUTES overrides, for the day the
 * poll runs on a schedule of its own.
 */
export const CHECK_INTERVAL_MINUTES = ((): number => {
  const explicit = Number((process.env['WORA_NOTICE_CHECK_MINUTES'] ?? '').trim());
  if (Number.isFinite(explicit) && explicit > 0) return Math.round(explicit);
  const sliceSeconds = Number((process.env['WORA_PACER_POLL_SLICE_SECONDS'] ?? '').trim());
  return Math.round((Number.isFinite(sliceSeconds) && sliceSeconds > 0 ? sliceSeconds : PACER_POLL_SLICE_SECONDS) / 60);
})();

/** True only when the flag is exactly 1. Unset, empty and every other value are off. */
export function ownerSendEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env[SEND_FLAG] ?? '').trim() === '1';
}

export interface NotificationStatus {
  configured: boolean;
  provider: 'telegram' | null;
  missing: string[];
  note: string;
}

export interface NotifyResult {
  delivered: boolean;
  provider: 'telegram' | null;
  messageId: string | null;
  error: string | null;
  /** True when nothing was sent because the channel is not configured or the text was empty. */
  skipped: boolean;
}

export function notificationStatus(env: NodeJS.ProcessEnv = process.env): NotificationStatus {
  const token = env['TELEGRAM_BOT_TOKEN']?.trim() ?? '';
  const chatId = env['TELEGRAM_CHAT_ID']?.trim() ?? '';
  const missing: string[] = [];
  if (!token) missing.push('TELEGRAM_BOT_TOKEN');
  if (!chatId) missing.push('TELEGRAM_CHAT_ID');
  return {
    configured: missing.length === 0,
    provider: token ? 'telegram' : null,
    missing,
    note: missing.length === 0
      ? 'Owner notifications are sent as Telegram messages from the configured bot.'
      : `Owner notifications are off until ${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} set. Attempts report skipped, never delivered.`,
  };
}

/** Send one plain-text message to the owner. Never throws. */
export async function sendOwnerMessage(
  text: string,
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; caller?: string } = {},
): Promise<NotifyResult> {
  const env = options.env ?? process.env;
  const status = notificationStatus(env);
  const body = text.trim().slice(0, MAX_TEXT);
  if (!status.configured) {
    return { delivered: false, provider: status.provider, messageId: null, error: `not configured: ${status.missing.join(', ')}`, skipped: true };
  }
  if (!body) {
    return { delivered: false, provider: 'telegram', messageId: null, error: 'empty message', skipped: true };
  }
  if (!ownerSendEnabled(env)) {
    // Suppressed, and said so, once per message and naming who tried: a silently
    // suppressed notification cannot be told apart from a broken one.
    console.log(`NOTIFY_SUPPRESSED ${JSON.stringify({ caller: options.caller ?? 'unspecified', reason: `send flag is off (${SEND_FLAG}=1 turns it on)`, bytes: Buffer.byteLength(body) })}`);
    return { delivered: false, provider: 'telegram', messageId: null, error: `send flag is off (${SEND_FLAG}=1 turns it on)`, skipped: true };
  }
  const base = (env['WORA_TELEGRAM_API_BASE']?.trim().replace(/\/$/u, '') || DEFAULT_API_BASE);
  const token = env['TELEGRAM_BOT_TOKEN']!.trim();
  const chatId = env['TELEGRAM_CHAT_ID']!.trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${base}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: body, disable_web_page_preview: true }),
    });
    const data = await response.json().catch(() => ({})) as { ok?: boolean; result?: { message_id?: number | string }; description?: string };
    if (!response.ok || data.ok !== true) {
      const detail = String(data.description ?? 'send failed').slice(0, 200);
      return { delivered: false, provider: 'telegram', messageId: null, error: `Telegram HTTP ${response.status}: ${detail}`, skipped: false };
    }
    const messageId = data.result?.message_id === undefined || data.result?.message_id === null ? null : String(data.result.message_id);
    return { delivered: true, provider: 'telegram', messageId, error: null, skipped: false };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { delivered: false, provider: 'telegram', messageId: null, error: detail.slice(0, 200), skipped: false };
  }
}
