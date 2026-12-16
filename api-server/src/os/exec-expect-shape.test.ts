/**
 * The expectation is folded from the shapes a model writes into the one the executor reads.
 *
 * On 16 December a plan died with "expect: Invalid input: expected object, received string"
 * after its mission had been created, so the code.repair behind it never ran. A declared shape
 * is applied, not asserted - but only these shapes: anything else is still refused.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { RUNTIME_TOOLS } = await import('../runtime/tools.js');
const cloudExec = RUNTIME_TOOLS.find((tool) => tool.id === 'cloud.exec') as { schema?: { safeParse: (input: unknown) => { success: boolean; data?: unknown; error?: { message: string } } } };

function parse(expect: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const result = cloudExec.schema!.safeParse({ command: 'node --test test/x.test.mjs', expect });
  if (result.success) return { ok: true, value: result.data as Record<string, unknown> };
  return { ok: false, error: String(result.error?.message ?? 'invalid') };
}

/** The parsed expectation, or a failure that names itself. */
function expectOf(parsed: { ok: true; value: Record<string, unknown> } | { ok: false; error: string }): unknown {
  if (!parsed.ok) throw new Error(`the expectation was refused: ${parsed.error}`);
  return (parsed.value as { expect: unknown }).expect;
}

test('the canonical object is unchanged', () => {
  const parsed = parse({ exitCode: 1, outputIncludes: 'WINDOW-DEFECT' });
  assert.deepEqual(parsed, { ok: true, value: { command: 'node --test test/x.test.mjs', expect: { exitCode: 1, outputIncludes: 'WINDOW-DEFECT' } } });
});

test('a bare exit code, as a number or as a string, is folded into the canonical object', () => {
  assert.deepEqual(expectOf(parse(1)), { exitCode: 1 });
  assert.deepEqual(expectOf(parse('1')), { exitCode: 1 });
});

test('a bare non-numeric string is read as output to look for, with the failing exit code', () => {
  assert.deepEqual(expectOf(parse('WINDOW-DEFECT-add')), { exitCode: 1, outputIncludes: 'WINDOW-DEFECT-add' });
});

test('a list of strings uses its first line', () => {
  assert.deepEqual(expectOf(parse(['WINDOW-DEFECT-add', 'other'])), { exitCode: 1, outputIncludes: 'WINDOW-DEFECT-add' });
});

test('a shape that is none of these is still refused, so the normaliser cannot hide a malformed plan', () => {
  assert.equal(parse({ exitCode: 'one' }).ok, false, 'a non-numeric exit code is not folded');
  assert.equal(parse({ exitCode: 1, surprise: true }).ok, false, 'an unknown key is still strict');
  assert.equal(parse({}).ok, false, 'an empty object names no exit code');
  assert.equal(parse(['']).ok, false, 'an empty string is not an expectation');
});
