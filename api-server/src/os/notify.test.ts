/**
 * WORA OS — outbound notification tests.
 *
 * The contract that matters: unconfigured is reported as skipped, a refused
 * request is reported as failed with the provider's reason, and only an accepted
 * message counts as delivered. Nothing throws.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { notificationStatus, sendOwnerMessage } from './notify.js';

const ENV = { TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_CHAT_ID: '4242' } as NodeJS.ProcessEnv;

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

test('a configured channel posts to the bot endpoint and reports the message id', async () => {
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
