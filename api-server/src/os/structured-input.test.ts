/**
 * WORA OS — a complete JSON object is still extracted when the prose before it
 * has an unbalanced closing brace.
 *
 * Reproduced on main 393413f, before any change: the scanner decrements a depth
 * counter for every `}` it meets outside a string, so one stray `}` in the prose
 * drives the counter below zero and every later object is skipped. A model reply
 * that quotes half an object, or a sentence that closes a brace it never opened,
 * therefore yields no structured input at all - silently, with no error.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractStructuredJsonBlocks, extractStructuredJson } from './structured-input.js';

test('a stray closing brace in the prose does not swallow the object after it', () => {
  assert.deepEqual(extractStructuredJsonBlocks('prose } then {"a":1} end'), [{ a: 1 }]);
});

test('a stray closing brace does not swallow any of several objects', () => {
  assert.deepEqual(extractStructuredJsonBlocks('} {"a":1} and {"b":2}'), [{ a: 1 }, { b: 2 }]);
});

test('the single-object reader still finds the object after a stray brace', () => {
  assert.deepEqual(extractStructuredJson('x } {"a":1}'), { a: 1 });
});

test('braces inside strings stay content, not structure', () => {
  assert.deepEqual(extractStructuredJsonBlocks('{"a":"}"}'), [{ a: '}' }]);
  assert.deepEqual(extractStructuredJsonBlocks('{"a":"he said \\"}\\" ok"}'), [{ a: 'he said "}" ok' }]);
});

test('plain, fenced and trailing-prose objects are unchanged', () => {
  assert.deepEqual(extractStructuredJsonBlocks('here {"a":1} done'), [{ a: 1 }]);
  assert.deepEqual(extractStructuredJsonBlocks('```json\n{"a":1}\n```'), [{ a: 1 }]);
  assert.deepEqual(extractStructuredJsonBlocks('{"a":1} more prose'), [{ a: 1 }]);
});
