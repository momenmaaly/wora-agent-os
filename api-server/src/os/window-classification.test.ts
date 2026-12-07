/**
 * The window's three numbers have to stay separate and honest.
 *
 * The case that forced this: Google returned HTTP 503 to every planner call,
 * the planner fell back to its deterministic plan, the mission ran two text
 * tasks that touched no code, and the window counted it as "stalled" - which
 * reads as Wora getting stuck. A provider failure is not the mission's failure,
 * and a window that cannot tell them apart produces zeros that say nothing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const FALLBACK = { provider: 'google', model: 'gemini-2.5-flash', reason: 'provider_error' };

test('a proven mission passes', async () => {
  const { classifyWindowRow } = await import('./window-classification.js');
  const verdict = classifyWindowRow({ status: 'verified', proof: true, plannerFallback: null }, 'no reason');
  assert.equal(verdict.verdict, 'passed');
  assert.equal(verdict.reason, 'proved');
});

test('a fallback plan is degraded and names the provider, even if it reads verified', async () => {
  const { classifyWindowRow } = await import('./window-classification.js');
  const unverified = classifyWindowRow({ status: 'unverified', proof: false, plannerFallback: FALLBACK }, 'convergence: no runnable artifact');
  assert.equal(unverified.verdict, 'degraded');
  assert.match(unverified.reason, /google gemini-2\.5-flash/u);
  assert.match(unverified.reason, /provider_error/u);
  assert.match(unverified.reason, /deterministic fallback/u);

  const accidental = classifyWindowRow({ status: 'verified', proof: true, plannerFallback: FALLBACK }, 'proved');
  assert.equal(accidental.verdict, 'degraded', 'a fallback plan cannot be counted as a pass');
});

test('a mission that failed is degraded, and only a stuck mission stalls', async () => {
  const { classifyWindowRow } = await import('./window-classification.js');
  const failed = classifyWindowRow({ status: 'failed', proof: false, plannerFallback: null }, 'task-completion: 0/3 completed');
  assert.equal(failed.verdict, 'degraded');
  assert.equal(failed.reason, 'task-completion: 0/3 completed');

  const stuck = classifyWindowRow({ status: 'unverified', proof: false, plannerFallback: null }, 'convergence: no runnable artifact');
  assert.equal(stuck.verdict, 'stalled', 'no failure and no provider loss is the one case that stalls');
});

test('planner provenance is read only when a fallback actually happened', async () => {
  const { readPlannerFallback } = await import('./window-classification.js');
  assert.deepEqual(readPlannerFallback({ source: 'deterministic', provider: 'google', model: 'gemini-2.5-flash', fallbackReason: 'provider_error' }), FALLBACK);
  assert.equal(readPlannerFallback({ source: 'model', provider: 'google', model: 'gemini-2.5-flash' }), null, 'a model plan is not a fallback');
  assert.equal(readPlannerFallback(null), null);
  assert.equal(readPlannerFallback('nonsense'), null);
});
