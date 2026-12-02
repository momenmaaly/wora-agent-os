import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-briefing-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['AUTH_SECRET'] = 'test-only-briefing-secret';
let server: Server;
let base = '';
let lastBody = '';

before(async () => {
  server = createServer((req, res) => {
    if (req.url?.includes('/Calls.json')) {
      let body = '';
      req.on('data', (chunk) => { body += String(chunk); });
      req.on('end', () => {
        lastBody = body;
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ sid: 'CA_test_call_123', status: 'queued' }));
      });
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(TMP, { recursive: true, force: true });
});

test('Africa/Cairo 22:00 schedule is timezone-correct and a missed slot is recoverable', async () => {
  const briefing = await import('./briefing.js');
  const next = briefing.nextBriefingAt(new Date('2026-11-28T18:00:00Z'));
  assert.equal(next.iso, '2026-11-28T20:00:00.000Z');
  assert.match(next.local, /22:00 Africa\/Cairo/);
  assert.equal(briefing.dueBriefingSlot(new Date('2026-11-28T18:00:00Z')), null);
  assert.equal(briefing.dueBriefingSlot(new Date('2026-11-28T20:05:00Z')), '2026-11-28T20:00:00.000Z');
});

test('briefing records real persisted state and reports blocked delivery without a provider', async () => {
  const briefing = await import('./briefing.js');
  const record = briefing.generateBriefing({ workspaceId: 'wora-briefing-test', actor: 'test', now: new Date('2026-11-28T20:05:00Z') });
  assert.equal(record.status, 'ready');
  assert.ok(record.sections.ownerActions.some((line) => /telephony|Twilio|TWILIO|WORA_PUBLIC_BASE_URL/u.test(line)));
  const blocked = await briefing.briefingTick({ workspaceId: 'wora-briefing-test', env: {}, now: new Date('2026-11-28T20:06:00Z') });
  assert.equal(blocked.acted, true);
  assert.equal(blocked.briefing?.status, 'delivery_blocked');
});

test('configured Twilio call is actually posted and recorded, not simulated', async () => {
  const briefing = await import('./briefing.js');
  const env = {
    ...process.env,
    TWILIO_ACCOUNT_SID: 'AC_test_account',
    TWILIO_AUTH_TOKEN: 'test-token',
    TWILIO_FROM_NUMBER: '+10000000000',
    WORA_OWNER_PHONE: '+201234567890',
    WORA_PUBLIC_BASE_URL: 'https://wora.example.test',
    WORA_TWILIO_API_BASE: base,
  };
  const status = briefing.voiceStatus(env);
  assert.equal(status.configured, true);
  assert.equal(status.delivery, 'ready');
  const record = briefing.generateBriefing({ workspaceId: 'wora-voice-test', actor: 'test', now: new Date('2026-11-28T20:10:00Z') });
  const result = await briefing.placeBriefingCall({ workspaceId: 'wora-voice-test', briefing: record, env });
  assert.equal(result.status, 'initiated');
  assert.equal(result.providerCallId, 'CA_test_call_123');
  assert.match(lastBody, /To=%2B201234567890/u);
  assert.match(lastBody, /api%2Fos%2Fvoice%2Ftwiml/u);
  const initiated = briefing.getBriefing('wora-voice-test', record.id);
  assert.equal(initiated?.deliveryStatus, 'initiated');
  const callback = briefing.recordVoiceCallStatus({ workspaceId: 'wora-voice-test', providerCallId: 'CA_test_call_123', callStatus: 'completed' });
  assert.equal(callback.deliveryStatus, 'delivered');
  const updated = briefing.getBriefing('wora-voice-test', record.id);
  assert.equal(updated?.deliveryStatus, 'delivered');
});
