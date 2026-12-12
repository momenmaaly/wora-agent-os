import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets } from './secrets.js';

test('known credential signatures and secret-named env values are redacted recursively', () => {
  const token = 'ghp_abcdefghijklmnopqrstuvwxyz123456';
  const envToken = 'env-secret-value-12345';
  const result = redactSecrets({
    nested: { text: `Authorization: Bearer ${token}` },
    list: [`sk-${'a'.repeat(32)}`, 'ordinary prose'],
    env: `value=${envToken}`,
  }, { env: { TEST_SECRET_TOKEN: envToken, SAFE_VALUE: 'ordinary' } });
  const text = JSON.stringify(result.value);
  assert.ok(!text.includes(token));
  assert.ok(!text.includes('sk-' + 'a'.repeat(32)));
  assert.ok(!text.includes(envToken));
  assert.match(text, /\[REDACTED:github-token\]/);
  assert.match(text, /\[REDACTED:env:TEST_SECRET_TOKEN\]/);
  assert.ok(result.redactions.includes('github-token'));
  assert.ok(result.redactions.includes('env:TEST_SECRET_TOKEN'));
});

test('redaction does not mutate the source object or ordinary text', () => {
  const source = { value: 'nothing secret here', nested: { keep: 42 } };
  const result = redactSecrets(source);
  assert.equal(result.value.value, 'nothing secret here');
  assert.equal(result.value.nested.keep, 42);
  assert.equal(source.value, 'nothing secret here');
});

// Made-up values with the real shapes; none of these is a real credential.
const OLD_SHAPE = `AIza${'Zq3Lm9Xv'.repeat(4)}Zq3`;
const NEW_SHAPE = `AQ.${'Zq3Lm9Xv'.repeat(6)}Zq`;

test('the older Google key shape is redacted by signature', () => {
  assert.equal(OLD_SHAPE.length, 39);
  const result = redactSecrets({ detail: `key ${OLD_SHAPE} was used` }, { env: {} });
  assert.ok(!JSON.stringify(result.value).includes(OLD_SHAPE));
  assert.ok(result.redactions.includes('google-api-key'));
});

test('the new Google key shape is redacted by signature, in a task input and in prose, with no env involved', () => {
  assert.equal(NEW_SHAPE.length, 53);
  const input = { repoPath: 'fixture-repo', command: `curl -H 'x-goog-api-key: ${NEW_SHAPE}' https://example.test`, nested: { note: `pasted ${NEW_SHAPE}.` }, list: [NEW_SHAPE] };
  const result = redactSecrets(input, { env: {} });
  const text = JSON.stringify(result.value);
  assert.ok(!text.includes(NEW_SHAPE), 'the new-shape key must not survive anywhere in the object');
  assert.ok(!text.includes(NEW_SHAPE.slice(3, 30)), 'no usable part of it survives either');
  assert.ok(result.redactions.includes('google-api-key-aq'));
  assert.equal(input.list[0], NEW_SHAPE, 'the source object is not mutated');
});

test('the new-shape signature leaves ordinary text alone', () => {
  const prose = 'See AQ. Section 3, and the table AQ.1 and AQ.report_final.pdf for details';
  assert.equal(redactSecrets(prose, { env: {} }).value, prose);
  assert.equal(redactSecrets(`prefixAQ.${'a'.repeat(45)}`, { env: {} }).value, `prefixAQ.${'a'.repeat(45)}`, 'inside a longer word it is not a key');
});
