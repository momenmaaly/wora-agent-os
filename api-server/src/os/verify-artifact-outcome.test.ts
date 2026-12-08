/**
 * The independent outcome check for cloud.verify_artifact has to read the pair.
 *
 * A mission can only be verified when the tool that proves the fix has its own
 * invariant here, and the invariant is the pair itself: the same command must
 * fail with the artifact moved aside and pass with it restored. Without this
 * case the check falls through to "no tool-specific independent outcome
 * invariant", and a mission whose verification actually passed was still
 * recorded as unverified.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-verify-outcome-'));
process.env['WORA_OS_DB'] = path.join(TMP, 'wora-os.db');
process.env['NODE_ENV'] = 'test';

const { toolOutcome } = await import('./outcome-verification.js');

after(() => { rmSync(TMP, { recursive: true, force: true }); });

const proof = (beforeExitCode: number, afterExitCode: number) => ({
  exitCode: 0,
  proof: { checkId: 'fail-then-pass', artifactPath: 'lib/index.js', cwd: 'mri', command: 'npm test', beforeExitCode, afterExitCode, beforeFailed: beforeExitCode !== 0, afterPassed: afterExitCode === 0 },
});

test('a verification whose command failed without the artifact and passed with it is independently verified', () => {
  const outcome = toolOutcome('cloud.verify_artifact', proof(1, 0), { path: 'lib/index.js' });
  assert.equal(outcome.status, 'passed', outcome.evidence);
  assert.match(outcome.evidence, /beforeExitCode=1; afterExitCode=0/u);
});

test('a verification whose command ignored the artifact is not', () => {
  const outcome = toolOutcome('cloud.verify_artifact', proof(0, 0), { path: 'lib/index.js' });
  assert.equal(outcome.status, 'failed', 'the same exit code on both sides means the command does not depend on the artifact');
});

const repair = (checks: Array<{ id: string; status: string }>, sourceUnchanged: boolean) => ({
  ok: true, stage: 'complete', sourceUnchanged, checks,
});

test('a repair that landed its proved diff in the repository is verified, even when it no longer reports the source untouched', () => {
  const outcome = toolOutcome('code.repair', repair([
    { id: 'defect-reproduced', status: 'passed' },
    { id: 'targeted-tests', status: 'passed' },
    { id: 'workspace-patched', status: 'passed' },
  ], false), { repoPath: 'repair-target' });
  assert.equal(outcome.status, 'passed', outcome.evidence);
});

test('a repair that never landed its diff anywhere is not verified, however green its own checks are', () => {
  const outcome = toolOutcome('code.repair', repair([
    { id: 'defect-reproduced', status: 'passed' },
    { id: 'targeted-tests', status: 'passed' },
    { id: 'source-untouched', status: 'failed' },
  ], true), { repoPath: 'repair-target' });
  assert.equal(outcome.status, 'failed', 'a patch that stayed in a copy is not a fix in the repository');
});

test('a repair that never reproduced the defect is not verified', () => {
  const outcome = toolOutcome('code.repair', repair([
    { id: 'targeted-tests', status: 'passed' },
    { id: 'workspace-patched', status: 'passed' },
  ], false), { repoPath: 'repair-target' });
  assert.equal(outcome.status, 'failed');
});

test('a verification with no recorded pair is not', () => {
  assert.equal(toolOutcome('cloud.verify_artifact', { exitCode: 0 }, { path: 'lib/index.js' }).status, 'failed');
});
