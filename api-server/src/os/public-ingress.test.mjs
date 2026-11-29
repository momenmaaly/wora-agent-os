import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

test('public owner ingress keeps health, API and magic-link contracts', () => {
  const compose = readFileSync(join(ROOT, 'docker-compose.prod.yml'), 'utf8');
  assert.match(compose, /WORA_PUBLIC_BIND/);
  assert.match(compose, /WORA_PUBLIC_HTTP_PORT/);

  const nginx = readFileSync(join(ROOT, 'nginx', 'nginx.conf'), 'utf8');
  assert.match(nginx, /Public platform proxy/);
  assert.match(nginx, /location = \/health/);
  assert.match(nginx, /location \/api\//);
  assert.doesNotMatch(nginx, /server_name _;\n    return 301 https/);

  const session = readFileSync(join(ROOT, 'client', 'src', 'lib', 'session.ts'), 'utf8');
  assert.match(session, /consumeSessionLink/);
  assert.match(session, /#wora-session=/);
});
