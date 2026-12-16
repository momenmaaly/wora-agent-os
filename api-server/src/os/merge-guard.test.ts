/**
 * The merge rule, applied rather than asserted.
 *
 * It was a sentence in a working agreement and it was broken by a deadline inside an hour.
 * These tests are the mechanical form: a run in flight blocks the merge, and the refusal names
 * the run it waited on, so the next attempt knows what to wait for instead of arguing with it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dockerRuntimeExcuse, mergeDecision, mergeGate } from './merge-guard.js';

const done = { name: 'WORA CI', status: 'completed', head_sha: 'abc1234' };

test('a merge is allowed only when neither main workflow is running', () => {
  assert.equal(mergeDecision([done, { name: 'WORA os tests', status: 'completed', head_sha: 'abc1234' }]).allowed, true);
  const queued = mergeDecision([done, { name: 'WORA os tests', status: 'queued', head_sha: 'abc1234' }]);
  assert.equal(queued.allowed, false);
  assert.match(queued.reason, /WORA os tests queued on abc1234/u, 'the refusal names what it waited on');
  const running = mergeDecision([{ name: 'WORA CI', status: 'in_progress', head_sha: 'def5678' }]);
  assert.equal(running.allowed, false);
  assert.match(running.reason, /WORA CI in_progress on def5678/u);
});

test('other workflows and older commits do not block a merge', () => {
  // A pacer or an owner-poll is not a check on the tree.
  assert.equal(mergeDecision([{ name: 'Wora pacer', status: 'in_progress', head_sha: 'abc1234' }]).allowed, true);
  // A run on an older commit has already been superseded by the tree being merged into.
  assert.equal(mergeDecision([{ name: 'WORA CI', status: 'in_progress', head_sha: 'old9999' }], 'abc1234').allowed, true);
});

/* ─── The one named red a merge may go past ─── */
const green = [{ name: 'api (22)', conclusion: 'success' }, { name: 'api (24)', conclusion: 'success' }, { name: 'client (22)', conclusion: 'success' }, { name: 'client (24)', conclusion: 'success' }];
const registryLine = '2026-12-16T20:46:44.2990763Z #3 ERROR: failed to authorize: failed to fetch oauth token: unexpected status from GET request to https://auth.docker.io/token: 401 Unauthorized: incorrect username or password';
const rateLimitLine = '2026-12-16T21:00:14.7095588Z #3 ERROR: failed to authorize: failed to fetch oauth token: unexpected status from POST request to https://auth.docker.io/token: 429 Too Many Requests: too many failed login attempts for username or IP address';

test('the docker red is excused only when it is the one failing job and no project code ran in it', () => {
  const jobs = [...green, { name: 'docker-runtime', conclusion: 'failure' }];
  const ok = dockerRuntimeExcuse(jobs, `npm ci\n${registryLine}`);
  assert.equal(ok.excused, true, ok.why);
  assert.match(ok.line, /incorrect username or password/u, 'the exact log line travels with the exception');
  assert.equal(dockerRuntimeExcuse(jobs, rateLimitLine).excused, true, 'the rate-limit lockout is the same cause');
});

test('a second failing job, another job, or a log without the signature is not excused', () => {
  const jobs = [...green, { name: 'docker-runtime', conclusion: 'failure' }];
  const twoFailures = dockerRuntimeExcuse([...jobs, { name: 'api (24)', conclusion: 'failure' }], registryLine);
  assert.equal(twoFailures.excused, false);
  assert.match(twoFailures.why, /exactly one/u);
  const otherJob = dockerRuntimeExcuse([...green, { name: 'api (24)', conclusion: 'failure' }], registryLine);
  assert.equal(otherJob.excused, false);
  assert.match(otherJob.why, /names only docker-runtime/u);
  const noSignature = dockerRuntimeExcuse(jobs, 'npm ci\nsome other failure');
  assert.equal(noSignature.excused, false);
  assert.match(noSignature.why, /no Docker Hub token-endpoint/u);
});

test('a test step in that job means our code was measured, so the red stands', () => {
  const jobs = [...green, { name: 'docker-runtime', conclusion: 'failure' }];
  const ranTests = dockerRuntimeExcuse(jobs, `${registryLine}\nnpx tsx --test src/runtime/runtime-docker.test.ts`);
  assert.equal(ranTests.excused, false);
  assert.match(ranTests.why, /ran a test step/u);
});

test('a build before the pull does not block the excuse, and the signature must be at the image fetch', () => {
  // The docker job compiles before it pulls, so a condition forbidding that could never be met
  // by the one failure it exists for. A build compiles our code; the test step would measure it.
  const jobs = [...green, { name: 'docker-runtime', conclusion: 'failure' }];
  const withBuild = dockerRuntimeExcuse(jobs, `##[group]Run npm run build\ndist/alpha.mjs 1.4mb\n${registryLine}`);
  assert.equal(withBuild.excused, true, withBuild.why);
  const elsewhere = dockerRuntimeExcuse(jobs, 'failed to authorize: incorrect username or password while logging in to a private registry');
  assert.equal(elsewhere.excused, false, 'a signature that is not at the image fetch is not this case');
  assert.match(elsewhere.why, /not an image-fetch refusal/u);
});

test('the gate never excuses a red in the os tests workflow, whatever the job log says', () => {
  const runs = [
    { name: 'WORA CI', status: 'completed', head_sha: 'abc1234' },
    { name: 'WORA os tests', status: 'completed', head_sha: 'abc1234' },
  ];
  const jobs = [...green, { name: 'docker-runtime', conclusion: 'failure' }];
  const gate = mergeGate({ runs, headSha: 'abc1234', jobs, jobLog: registryLine });
  assert.equal(gate.allowed, false, 'a red os-tests workflow blocks the merge even with a docker signature in hand');
  assert.equal(gate.excuse, null);
});
