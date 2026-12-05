import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-tools-fetch-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['WORA_ALLOW_PRIVATE_OUTBOUND_FOR_TESTS'] = '1';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { runTool } = await import('./tools.js');
const server: Server = createServer((req, res) => {
  if (req.url === '/large') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<html><head><title>Large fixture</title></head><body>${'evidence '.repeat(180_000)}</body></html>`);
    return;
  }
  if (req.url === '/oversized') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<html><body>${'x'.repeat(5 * 1024 * 1024)}</body></html>`);
    return;
  }
  res.writeHead(200, { 'content-type': 'image/png' });
  res.end(Buffer.from('not-readable-as-text'));
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert.ok(address && typeof address === 'object');
const PORT = address.port;
process.env['WORA_TEST_ALLOWED_PORTS'] = String(PORT);

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(TMP, { recursive: true, force: true });
});

function fetchRead(pathname: string) {
  return runTool('web.fetch_read', { url: `http://127.0.0.1:${PORT}${pathname}` }, {
    workspaceId: 'wora-tools-fetch-test', actor: 'test', permissions: new Set(['web:read']),
  });
}

test('web.fetch_read accepts a 1.4+ MiB textual source with the 2 MiB default', async () => {
  delete process.env['WORA_WEB_FETCH_MAX_BYTES'];
  const result = await fetchRead('/large');
  assert.equal(result.ok, true, result.error);
  const output = result.output as { title?: string; text?: string; truncated?: boolean };
  assert.equal(output.title, 'Large fixture');
  assert.match(output.text ?? '', /evidence/u);
  assert.equal(output.truncated, true);
});

test('web.fetch_read clamps an oversized environment limit and rejects responses above 4 MiB', async () => {
  process.env['WORA_WEB_FETCH_MAX_BYTES'] = String(8 * 1024 * 1024);
  const result = await fetchRead('/oversized');
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /RESPONSE_TOO_LARGE/u);
});

test('web.fetch_read preserves the readable content-type check', async () => {
  const result = await fetchRead('/binary');
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /Unsupported content type/u);
});
