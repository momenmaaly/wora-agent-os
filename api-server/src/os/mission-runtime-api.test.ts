import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-mission-runtime-api-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_RESOURCE_MIN_FREE_DISK_MB'] = '0';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const express = (await import('express')).default;
const { createOsRouter } = await import('./router.js');
const { getOsDb } = await import('./db.js');
const WS = 'wora-preview';
let server: Server;
let base = '';

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/os', createOsRouter({ production: false }));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/api/os`;
});

after(() => {
  server?.close();
  rmSync(TMP, { recursive: true, force: true });
});

test('mission runtime API is stateful and enforces admin RBAC', async () => {
  const empty = await fetch(`${base}/mission-runtime`);
  assert.equal(empty.status, 200);
  const emptyBody = await empty.json() as Record<string, unknown>;
  assert.equal(emptyBody['master'], null);

  const seeded = await fetch(`${base}/mission-runtime/seed`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(seeded.status, 201);
  const snapshot = await seeded.json() as Record<string, unknown>;
  const master = snapshot['master'] as Record<string, unknown>;
  assert.equal(master['key'], 'wora-personal-private-alpha');
  assert.ok(Array.isArray(snapshot['backlog']));
  assert.ok((snapshot['backlog'] as Array<Record<string, unknown>>).some((item) => item['status'] === 'blocked'));

  const invalid = await fetch(`${base}/mission-runtime/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'x', title: '', objective: '' }) });
  assert.equal(invalid.status, 400);

  const created = await fetch(`${base}/mission-runtime/tick`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ masterId: master['id'], execute: false }) });
  assert.equal(created.status, 200);
  const createdBody = await created.json() as Record<string, unknown>;
  assert.ok(['created', 'blocked', 'none'].includes(String(createdBody['action'])));
  assert.ok(createdBody['budget']);

  const backlogResponse = await fetch(`${base}/mission-runtime/${master['id']}/backlog`);
  assert.equal(backlogResponse.status, 200);
  const backlogBody = await backlogResponse.json() as Record<string, unknown>;
  const items = backlogBody['backlog'] as Array<Record<string, unknown>>;
  assert.ok(items.length >= 3);

  const added = await fetch(`${base}/mission-runtime/backlog`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ masterId: master['id'], title: 'Operator-added verification', objective: 'Summarize an operator-added verification item for the durable mission runtime.', kind: 'verification', track: 'generic', priority: 1 }),
  });
  assert.equal(added.status, 201);
  const addedItem = await added.json() as Record<string, unknown>;
  assert.equal(addedItem['status'], 'pending');

  getOsDb().prepare("UPDATE os_workspace_roles SET role = 'viewer' WHERE workspace_id = ? AND user_id = 'preview'").run(WS);
  const denied = await fetch(`${base}/mission-runtime/tick`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ masterId: master['id'], execute: false }) });
  assert.equal(denied.status, 403);
  const readAllowed = await fetch(`${base}/mission-runtime`);
  assert.equal(readAllowed.status, 200);
  getOsDb().prepare("UPDATE os_workspace_roles SET role = 'owner' WHERE workspace_id = ? AND user_id = 'preview'").run(WS);

  const paused = await fetch(`${base}/mission-runtime/${master['id']}/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'paused', reason: 'owner pause' }) });
  assert.equal(paused.status, 200);
  assert.equal(((await paused.json()) as Record<string, unknown>)['status'], 'paused');
  const pausedTick = await fetch(`${base}/mission-runtime/tick`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ masterId: master['id'], execute: false }) });
  assert.equal(pausedTick.status, 200);
  assert.equal(((await pausedTick.json()) as Record<string, unknown>)['action'], 'none');

  const retried = await fetch(`${base}/mission-runtime/backlog/${addedItem['id']}/retry`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(retried.status, 200);
  assert.equal(((await retried.json()) as Record<string, unknown>)['status'], 'ready');
});
