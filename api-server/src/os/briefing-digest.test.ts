/**
 * WORA OS — daily digest delivery tests.
 *
 * The digest used to have one path, a spoken Twilio call, which needs a public
 * webhook and a phone number. These tests cover the path an unattended instance
 * actually uses: one plain-text message, recorded honestly as delivered or
 * blocked.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-digest-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_EXT_KEY_FILE'] = path.join(TMP, 'ext.key');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { briefingMessage, briefingTick, generateBriefing, getBriefing, placeBriefingMessage } = await import('./briefing.js');

type Result = { delivered: boolean; provider: 'telegram' | null; messageId: string | null; error: string | null; skipped: boolean };
const ok = (sent: string[]) => async (text: string): Promise<Result> => {
  sent.push(text);
  return { delivered: true, provider: 'telegram', messageId: String(sent.length), error: null, skipped: false };
};
const TELEGRAM = { TELEGRAM_BOT_TOKEN: '1:x', TELEGRAM_CHAT_ID: '9' } as NodeJS.ProcessEnv;

/** A moment whose Cairo wall clock is 22:30, so today's slot is due. */
function cairoEvening(): Date {
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hour12: false });
  for (let i = 0; i < 48; i += 1) {
    const candidate = new Date(Date.now() + i * 3_600_000);
    if (fmt.format(candidate) === '22') {
      candidate.setUTCMinutes(30, 0, 0);
      return candidate;
    }
  }
  throw new Error('no 22:00 local slot found');
}

after(() => rmSync(TMP, { recursive: true, force: true }));

test('the digest is one plain-text message a phone can read', () => {
  const briefing = generateBriefing({ workspaceId: 'wora-digest-text', actor: 'test' });
  const text = briefingMessage(briefing);
  assert.match(text, /^WORA daily briefing/u);
  assert.ok(text.length < 3_900);
  assert.doesNotMatch(text, /<[a-z]/u);
});

test('a delivered digest is recorded as delivered, with the message id in the audit', async () => {
  const ws = 'wora-digest-delivered';
  const briefing = generateBriefing({ workspaceId: ws, actor: 'test' });
  const sent: string[] = [];
  const result = await placeBriefingMessage({ workspaceId: ws, briefing, notify: ok(sent) });
  assert.equal(result.status, 'delivered');
  assert.equal(sent.length, 1);
  const row = getBriefing(ws, briefing.id)!;
  assert.equal(row.status, 'delivered');
  assert.equal(row.deliveryStatus, 'delivered');
  assert.ok(row.deliveredAt);
  assert.equal(row.attempts, 1);
});

test('a refused send is recorded as failed, never as delivered', async () => {
  const ws = 'wora-digest-failed';
  const briefing = generateBriefing({ workspaceId: ws, actor: 'test' });
  const result = await placeBriefingMessage({
    workspaceId: ws,
    briefing,
    notify: async () => ({ delivered: false, provider: 'telegram', messageId: null, error: 'Telegram HTTP 401: Unauthorized', skipped: false }),
  });
  assert.equal(result.status, 'failed');
  const row = getBriefing(ws, briefing.id)!;
  assert.equal(row.status, 'failed');
  assert.match(row.deliveryError ?? '', /401/u);
});

test('the worker tick delivers the due digest once', async () => {
  const ws = 'wora-digest-tick';
  const now = cairoEvening();
  const sent: string[] = [];
  const first = await briefingTick({ workspaceId: ws, now, env: TELEGRAM, notify: ok(sent) });
  assert.equal(first.acted, true);
  assert.match(first.reason, /delivered as a message/u);
  assert.equal(sent.length, 1);
  const second = await briefingTick({ workspaceId: ws, now, env: TELEGRAM, notify: ok(sent) });
  assert.equal(second.acted, false);
  assert.equal(sent.length, 1);
});

test('a digest blocked for lack of a channel goes out once one is configured', async () => {
  const ws = 'wora-digest-retry';
  const now = cairoEvening();
  const blocked = await briefingTick({ workspaceId: ws, now, env: {} as NodeJS.ProcessEnv });
  assert.equal(blocked.acted, true);
  assert.equal(blocked.briefing?.status, 'delivery_blocked');
  assert.match(blocked.briefing?.deliveryError ?? '', /TELEGRAM_BOT_TOKEN/u);
  const sent: string[] = [];
  const delivered = await briefingTick({ workspaceId: ws, now, env: TELEGRAM, notify: ok(sent) });
  assert.equal(sent.length, 1);
  assert.equal(delivered.briefing?.status, 'delivered');
});
