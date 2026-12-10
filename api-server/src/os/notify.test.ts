/**
 * WORA OS — outbound notification tests.
 *
 * The contract that matters: unconfigured is reported as skipped, a refused
 * request is reported as failed with the provider's reason, and only an accepted
 * message counts as delivered. Nothing throws.
 *
 * And one more, because it is the switch that decides whether he is ever
 * messaged: with the send flag off nothing is posted at all, and the suppression
 * says so out loud, naming the caller. A quiet suppression and a broken channel
 * look identical from the outside, which is the failure this repository spent a
 * day on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { notificationStatus, sendOwnerMessage, ownerSendEnabled } from './notify.js';

const CHANNEL = { TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_CHAT_ID: '4242' } as NodeJS.ProcessEnv;
const ENV = { ...CHANNEL, WORA_TELEGRAM_SEND: '1' } as NodeJS.ProcessEnv;

test('an unconfigured channel reports what is missing instead of failing', async () => {
  const status = notificationStatus({} as NodeJS.ProcessEnv);
  assert.equal(status.configured, false);
  assert.deepEqual(status.missing, ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']);
  const result = await sendOwnerMessage('hello', {
    env: {} as NodeJS.ProcessEnv,
    fetchImpl: (() => { throw new Error('must not be called'); }) as unknown as typeof fetch,
  });
  assert.equal(result.delivered, false);
  assert.equal(result.skipped, true);
  assert.match(result.error ?? '', /not configured/u);
});

test('the send flag is off unless it is exactly 1', () => {
  assert.equal(ownerSendEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(ownerSendEnabled({ WORA_TELEGRAM_SEND: '' } as NodeJS.ProcessEnv), false);
  assert.equal(ownerSendEnabled({ WORA_TELEGRAM_SEND: '0' } as NodeJS.ProcessEnv), false);
  assert.equal(ownerSendEnabled({ WORA_TELEGRAM_SEND: 'true' } as NodeJS.ProcessEnv), false);
  assert.equal(ownerSendEnabled({ WORA_TELEGRAM_SEND: '1' } as NodeJS.ProcessEnv), true);
});

test('with sending enabled, a configured channel posts to the bot endpoint and reports the message id', async () => {
  const calls: Array<{ url: string; body: unknown }> = [];
  const result = await sendOwnerMessage('  needs a decision  ', {
    env: { ...ENV, WORA_TELEGRAM_API_BASE: 'http://local.test/' } as NodeJS.ProcessEnv,
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), { status: 200 });
    }) as unknown as typeof fetch,
  });
  assert.equal(result.delivered, true);
  assert.equal(result.messageId, '77');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, 'http://local.test/bot123:abc/sendMessage');
  assert.deepEqual(calls[0]!.body, { chat_id: '4242', text: 'needs a decision', disable_web_page_preview: true });
});

test('with sending disabled, a configured channel posts nothing and the suppression names the caller', async () => {
  const calls: string[] = [];
  const printed: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => { printed.push(args.map(String).join(' ')); };
  let result;
  try {
    result = await sendOwnerMessage('needs a decision', {
      env: CHANNEL,
      caller: 'approval-attention',
      fetchImpl: (async (url: string) => {
        calls.push(String(url));
        return new Response(JSON.stringify({ ok: true, result: { message_id: 78 } }), { status: 200 });
      }) as unknown as typeof fetch,
    });
  } finally {
    console.log = original;
  }
  assert.equal(result.delivered, false);
  assert.equal(result.skipped, true);
  assert.match(result.error ?? '', /send flag is off/u);
  assert.equal(calls.length, 0, 'nothing may be posted with the flag off');
  const lines = printed.filter((line) => line.startsWith('NOTIFY_SUPPRESSED'));
  assert.equal(lines.length, 1, 'one line per suppressed send, not none and not a stream');
  assert.match(lines[0] ?? '', /"caller":"approval-attention"/u);
  assert.ok(!(lines[0] ?? '').includes('needs a decision'), 'the message text is not a log line');
});

test('a refused request is a failure carrying the provider reason, not a delivery', async () => {
  const result = await sendOwnerMessage('hello', {
    env: ENV,
    fetchImpl: (async () => new Response(JSON.stringify({ ok: false, description: 'chat not found' }), { status: 400 })) as unknown as typeof fetch,
  });
  assert.equal(result.delivered, false);
  assert.equal(result.skipped, false);
  assert.match(result.error ?? '', /chat not found/u);
});

test('a network error is caught and reported', async () => {
  const result = await sendOwnerMessage('hello', {
    env: ENV,
    fetchImpl: (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch,
  });
  assert.equal(result.delivered, false);
  assert.match(result.error ?? '', /ECONNREFUSED/u);
});
