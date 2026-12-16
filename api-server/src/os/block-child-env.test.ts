/**
 * A child of the block inherits nothing that points at the live store unless it asks.
 *
 * On 16 December the block exported WORA_OS_DB and the health producer's suite inherited it, so
 * tests opened the live database and took writer leases on it. Fifteen "reproduced" failures
 * came out of that, three of them naming the block as the lease holder.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { childEnv, STORE_ENV_KEYS } = await import('./child-env.js');

test('the store path is not inherited by a child that does not ask for it', () => {
  const env = childEnv({}, {
    PATH: '/usr/bin', WORA_OS_DB: '/home/runner/work/_temp/wora-block/wora-os.db',
    WORA_OS_ROLE: 'worker', WORA_WORKSPACE: '/w', WORA_WORKSPACE_ID: 'window', WORA_OS_WORKSPACE_ID: 'window',
    OTHER: 'kept',
  });
  for (const key of STORE_ENV_KEYS) assert.equal(env[key], undefined, `${key} is not passed down`);
  assert.equal(env['PATH'], '/usr/bin');
  assert.equal(env['OTHER'], 'kept', 'everything else is left alone');
});

test('a child that asks for the store gets exactly what it asked for', () => {
  const env = childEnv({ WORA_OS_DB: '/tmp/its-own.db' }, { WORA_OS_DB: '/home/runner/work/_temp/wora-block/wora-os.db' });
  assert.equal(env['WORA_OS_DB'], '/tmp/its-own.db', 'the explicit value wins');
});
