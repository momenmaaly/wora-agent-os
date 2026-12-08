/**
 * Seal the block's state before it leaves the runner.
 *
 * The state store is a release asset on a public repository: anyone with the
 * URL can download it. It holds mission objectives, task inputs and the audit
 * log, so the bytes on the asset are AES-256-GCM ciphertext and the plaintext
 * database never leaves the machine.
 *
 * The key comes from the deployment keyring (WORA_SECRET_KEYS, or
 * WORA_SECRET_KEY). There is deliberately no generated fallback here: a key
 * generated on the runner would be new on the next run, so every restore would
 * fail and every sealed task field would be unreadable - the bug this replaces.
 *
 * Frame: "WORA1" | u8 keyIdLen | keyId | 12-byte IV | 16-byte tag | ciphertext
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const MAGIC = Buffer.from('WORA1', 'utf8');
const IV_BYTES = 12;
const TAG_BYTES = 16;

function decodeKey(raw) {
  const trimmed = String(raw).trim();
  const bytes = /^[0-9a-f]{64}$/iu.test(trimmed) ? Buffer.from(trimmed, 'hex') : Buffer.from(trimmed, 'base64');
  if (bytes.byteLength !== 32) throw new Error('Secret keys must decode to exactly 32 bytes');
  return bytes;
}

/** The active sealing key, or a refusal. Never a generated key. */
export function sealingKey(env = process.env) {
  const json = (env.WORA_SECRET_KEYS || '').trim();
  if (json) {
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed.active !== 'string' || !parsed.keys || typeof parsed.keys !== 'object') {
      throw new Error('WORA_SECRET_KEYS must contain an active key id and a keys object');
    }
    const raw = parsed.keys[parsed.active];
    if (typeof raw !== 'string') throw new Error(`WORA_SECRET_KEYS has no key named ${parsed.active}`);
    return { id: parsed.active, key: decodeKey(raw) };
  }
  const single = (env.WORA_SECRET_KEY || '').trim();
  if (single) return { id: 'env-v1', key: decodeKey(single) };
  throw new Error('No sealing key is configured: set WORA_SECRET_KEYS or WORA_SECRET_KEY. State is not published unsealed.');
}

export function sealBuffer(plain, env = process.env) {
  if (!Buffer.isBuffer(plain)) throw new Error('sealBuffer needs a Buffer');
  const { id, key } = sealingKey(env);
  const keyId = Buffer.from(id, 'utf8');
  if (keyId.length > 255) throw new Error('Secret key id is too long');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, Buffer.from([keyId.length]), keyId, iv, tag, ciphertext]);
}

export function isSealed(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length > MAGIC.length && buffer.subarray(0, MAGIC.length).equals(MAGIC);
}

export function openSealed(sealed, env = process.env) {
  if (!isSealed(sealed)) throw new Error('Not a sealed state file');
  let offset = MAGIC.length;
  const keyIdLength = sealed[offset];
  offset += 1;
  const keyId = sealed.subarray(offset, offset + keyIdLength).toString('utf8');
  offset += keyIdLength;
  const iv = sealed.subarray(offset, offset + IV_BYTES);
  offset += IV_BYTES;
  const tag = sealed.subarray(offset, offset + TAG_BYTES);
  offset += TAG_BYTES;
  const ciphertext = sealed.subarray(offset);
  const configured = (env.WORA_SECRET_KEYS || '').trim();
  let key;
  if (configured) {
    const parsed = JSON.parse(configured);
    const raw = parsed?.keys?.[keyId];
    if (typeof raw !== 'string') throw new Error(`The sealing key ${keyId} is not in this deployment's keyring`);
    key = decodeKey(raw);
  } else if (keyId === 'env-v1' && (env.WORA_SECRET_KEY || '').trim()) {
    key = decodeKey(env.WORA_SECRET_KEY);
  } else {
    throw new Error(`The sealing key ${keyId} is not configured here`);
  }
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function sealedName(name) {
  return `${name}.sealed`;
}
