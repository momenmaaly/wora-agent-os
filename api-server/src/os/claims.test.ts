/**
 * WORA OS — claims registry rules.
 *
 * The registry is only worth having if a conclusion cannot be stored without
 * the evidence that produced it, so these tests attack that rule directly.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-claims-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
mkdirSync(process.env['WORA_WORKSPACE']!, { recursive: true });

const { recordClaim, getClaim, listClaims, ClaimError } = await import('./claims.js');

const base = {
  statement: 'The approval gate refuses a replayed approval',
  hypothesis: 'A consumed approval can be reused to run a high-risk tool twice',
  falsifier: 'A second run of the same high-risk tool with the same approval id succeeds',
};

test('a claim with a verdict and no evidence is refused, and nothing is written', () => {
  for (const verdict of ['supported', 'refuted'] as const) {
    assert.throws(
      () => recordClaim({ ...base, verdict }),
      (error: unknown) => error instanceof ClaimError && /no evidence/.test((error as Error).message),
      `${verdict} without evidence must be refused`,
    );
  }
  assert.equal(listClaims().length, 0);
});

test('a claim with no falsifier is refused: it could never be wrong', () => {
  assert.throws(
    () => recordClaim({ ...base, falsifier: '   ' }),
    (error: unknown) => error instanceof ClaimError && /falsifier is required/.test((error as Error).message),
  );
  assert.equal(listClaims().length, 0);
});

test('evidence with no verdict is allowed and stays undetermined', () => {
  const claim = recordClaim({
    ...base,
    evidence: [{ kind: 'test', ref: 'src/os/approval-gate.test.ts', note: 'replay test passes' }],
  });
  assert.equal(claim.verdict, 'undetermined');
  assert.equal(claim.decidedAt, null);
  assert.equal(claim.evidence.length, 1);
});

test('a refuted claim keeps its falsifier and the evidence that refuted it', () => {
  const claim = recordClaim({
    ...base,
    verdict: 'refuted',
    evidence: [{ kind: 'output', ref: 'second run returned ok, approval id reused', note: 'the falsifier happened' }],
  });
  assert.equal(claim.verdict, 'refuted');
  assert.equal(claim.falsifier, base.falsifier);
  assert.ok(claim.decidedAt);
  const back = getClaim(claim.id)!;
  assert.deepEqual(back, claim);
});

test('the record reads back intact, including evidence order and notes', () => {
  const evidence = [
    { kind: 'test' as const, ref: 'src/os/claims.test.ts', note: 'first' },
    { kind: 'run' as const, ref: 'run_abc123' },
    { kind: 'artifact' as const, ref: 'art_9f8e7d', note: 'diff attached' },
  ];
  const claim = recordClaim({ ...base, statement: 'round trip', verdict: 'supported', evidence, missionId: 'msn_1', workspaceId: 'ws-1' });
  const back = getClaim(claim.id)!;
  assert.deepEqual(back, claim);
  assert.deepEqual(back.evidence, evidence);
  assert.equal(back.missionId, 'msn_1');
  assert.equal(back.workspaceId, 'ws-1');
  assert.equal(listClaims({ verdict: 'supported' }).length, 1);
  assert.equal(listClaims({ workspaceId: 'ws-other' }).length, 0);
});

test('a malformed evidence reference is refused rather than stored', () => {
  assert.throws(
    () => recordClaim({ ...base, evidence: [{ kind: 'vibes' as never, ref: 'x' }] }),
    (error: unknown) => error instanceof ClaimError && /kind must be one of/.test((error as Error).message),
  );
  assert.throws(
    () => recordClaim({ ...base, evidence: [{ kind: 'test', ref: '  ' }] }),
    (error: unknown) => error instanceof ClaimError && /has to point at something/.test((error as Error).message),
  );
});
