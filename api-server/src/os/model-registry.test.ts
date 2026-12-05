import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-models-'));
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
let server: Server;
let base = '';

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'qwen2.5-coder-7b' }, { id: 'nomic-embed-text' }, { id: 'llama3.2-vision' }] }));
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/v1`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(TMP, { recursive: true, force: true });
});

test('model discovery proves reachability from a real local provider response and selects by capability', async () => {
  const models = await import('./model-registry.js');
  const env = { ...process.env, WORA_LOCAL_MODEL_BASE_URL: base };
  const snapshot = await models.probeModelProviders({ workspaceId: 'wora-model-test', env });
  const local = snapshot.providers.find((provider) => provider.id === 'local-openai');
  assert.equal(local?.reachable, true, JSON.stringify(snapshot.providers));
  assert.ok(snapshot.models.some((model) => model.label === 'qwen2.5-coder-7b' && model.status === 'verified'));
  assert.ok(snapshot.models.some((model) => model.capabilities.includes('embedding')));
  const selection = models.selectModelForTask({ task: 'implement a TypeScript bug fix', required: ['coding'], models: snapshot.models });
  assert.equal(selection.selected?.label, 'qwen2.5-coder-7b');
  assert.equal(selection.fallback, 'deterministic');
  const missing = models.modelRegistrySnapshot({ env: {} });
  assert.equal(missing.deterministicFallback, true);
  assert.equal(missing.models.every((model) => model.status === 'not_configured'), true);
  assert.equal(missing.providers.find((provider) => provider.id === 'ollama')?.configured, false);
  assert.equal(missing.providers.find((provider) => provider.id === 'local-openai')?.configured, false);
  assert.equal(missing.providers.every((provider) => provider.configured === false), true);
  const ollama = models.modelRegistrySnapshot({ env: { WORA_OLLAMA_URL: 'http://127.0.0.1:11434' } });
  assert.equal(ollama.providers.find((provider) => provider.id === 'ollama')?.configured, true, 'a local Ollama endpoint needs no API key');
});
