import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { openSealed, sealBuffer, sealingKey, sealedName } from './store-seal.mjs';

const KEY_A = randomBytes(32).toString('base64');
const KEY_B = randomBytes(32).toString('base64');
const ENV = { WORA_SECRET_KEYS: JSON.stringify({ active: 'v2', keys: { v1: KEY_A, v2: KEY_B } }) };

test('a sealed buffer is not the plaintext and opens with the same keyring', () => {
  const plain = Buffer.from('SQLite format 3\0' + 'x'.repeat(500));
  const sealed = sealBuffer(plain, ENV);
  assert.equal(sealed.subarray(0, 5).toString(), 'WORA1');
  assert.notEqual(sealed.subarray(0, 16).toString('latin1'), plain.subarray(0, 16).toString('latin1'));
  assert.equal(sealed.includes(Buffer.from('SQLite format 3')), false, 'the plaintext header must not survive');
  assert.deepEqual(openSealed(sealed, ENV), plain);
});

test('two seals of the same bytes differ, and both open', () => {
  const plain = Buffer.from('same bytes');
  const first = sealBuffer(plain, ENV);
  const second = sealBuffer(plain, ENV);
  assert.notDeepEqual(first, second, 'the IV must be fresh per seal');
  assert.deepEqual(openSealed(first, ENV), plain);
  assert.deepEqual(openSealed(second, ENV), plain);
});

test('a tampered byte fails authentication instead of returning wrong bytes', () => {
  const sealed = sealBuffer(Buffer.from('evidence'), ENV);
  const at = sealed.length - 1;
  sealed[at] ^= 0xff;
  assert.throws(() => openSealed(sealed, ENV), /authenticate|bad decrypt|Unsupported/i);
});

test('a keyring without the sealing key cannot open the file', () => {
  const sealed = sealBuffer(Buffer.from('evidence'), ENV);
  const other = { WORA_SECRET_KEYS: JSON.stringify({ active: 'v9', keys: { v9: randomBytes(32).toString('base64') } }) };
  assert.throws(() => openSealed(sealed, other), /v2 is not in this deployment's keyring/);
  assert.throws(() => openSealed(sealed, {}), /not configured/);
});

test('no key configured is a refusal, never a generated key', () => {
  assert.throws(() => sealingKey({}), /State is not published unsealed/);
  assert.throws(() => sealBuffer(Buffer.from('x'), {}), /State is not published unsealed/);
  const single = sealingKey({ WORA_SECRET_KEY: KEY_A });
  assert.deepEqual(single.id, 'env-v1');
  assert.equal(sealedName('wora-os.db'), 'wora-os.db.sealed');
});

test('the sealed asset is byte-identical after a round trip, so a restored database is the same database', () => {
  const database = Buffer.concat([Buffer.from('SQLite format 3\0'), randomBytes(200_000)]);
  const sealed = sealBuffer(database, ENV);
  const opened = openSealed(sealed, ENV);
  assert.equal(createHash('sha256').update(opened).digest('hex'), createHash('sha256').update(database).digest('hex'));
});
