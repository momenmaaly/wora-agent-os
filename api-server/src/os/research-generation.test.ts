/**
 * What counts as a research candidate, and what makes two of them the same idea.
 * Both are gates that must hold before the generator runs at scale: a proposal that
 * cannot be judged must not reach promotion, and a re-derived idea must not become a
 * second row just because it came from a different program id or criterion index.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-research-'));
process.env['WORA_OS_DB'] = ':memory:';
process.env['NODE_ENV'] = 'test';
const { parseProposals, missionObjectiveFor, MAX_FILED_PER_BLOCK } = await import('./research-generation.js');
const { insertResearchCandidate, semanticFingerprint, listResearchBacklog } = await import('./research-loop.js');
const { resetOsDbForTests } = await import('./db.js');

after(() => { resetOsDbForTests(); rmSync(TMP, { recursive: true, force: true }); });

const good = {
  title: 'Does a learned representation beat JSON on held-out plans',
  question: 'Do two candidate encodings preserve held-out plan accuracy while shrinking encoding size against a JSON baseline?',
  hypothesis: 'A learned encoding preserves accuracy at a smaller size.',
  kind: 'language_roundtrip',
  successCriteria: ['Held-out accuracy within one point of the baseline', 'Encoding size smaller than JSON'],
  failureCriteria: ['Held-out accuracy drops more than one point', 'A malformed input executes'],
  holdoutCases: ['heldout-plan-a', 'heldout-plan-b'],
  expectedInformationGain: 0.8, feasibility: 0.9, relevance: 0.9,
};

test('a proposal with no criteria or no holdout is refused before promotion', () => {
  const reply = JSON.stringify([good, { ...good, title: 'Vague idea', successCriteria: [], holdoutCases: [] }, { ...good, title: 'No falsifier', failureCriteria: [] }]);
  const verdict = parseProposals(`Here you go:\n\`\`\`json\n${reply}\n\`\`\``);
  assert.equal(verdict.accepted.length, 1);
  assert.equal(verdict.rejected.length, 2);
  assert.match(verdict.rejected[0]?.reason ?? '', /success criterion/u);
  assert.match(verdict.rejected[1]?.reason ?? '', /failure criterion/u);
});

test('an unknown kind is mapped to one the loop has a kernel for, not trusted', () => {
  const verdict = parseProposals(JSON.stringify([{ ...good, kind: 'invented_kind' }]));
  assert.equal(verdict.accepted[0]?.kind, 'routing_holdout');
});

test('a reply that is not an array of candidates is refused, not guessed at', () => {
  assert.equal(parseProposals('I cannot help with that.').accepted.length, 0);
  assert.equal(parseProposals('{"title":"x"}').accepted.length, 0);
  assert.equal(parseProposals('[not json').accepted.length, 0);
});

test('the mission is told an item id and a kind, never the proposal prose', () => {
  const objective = missionObjectiveFor({ id: 'rbl_1', suggestedKind: 'routing_holdout', sourceKind: 'objective' });
  assert.match(objective, /rbl_1/u);
  assert.doesNotMatch(objective, /held-out plan accuracy/u, 'the model\'s question does not become an instruction');
});

test('the same idea from a new provenance is not a second row', () => {
  const base = {
    title: 'Same idea', question: 'Does the same question, re-derived, become a second row?',
    sourceKind: 'objective', suggestedKind: 'routing_holdout' as never,
    expectedInformationGain: 0.6, feasibility: 0.6, relevance: 0.6, costTier: 'free-local' as const,
    successCriteria: ['s'], failureCriteria: ['f'],
  };
  const first = insertResearchCandidate('ws', 'test', { ...base, provenance: 'lab-objective:mmn_1:v1' });
  const second = insertResearchCandidate('ws', 'test', { ...base, provenance: 'research-program:prg_9:workstream:ws_1:criterion:0' });
  assert.ok(first);
  assert.equal(second, null, 'provenance no longer makes an old idea new');
  assert.equal(listResearchBacklog('ws').length, 1);
  assert.notEqual(
    semanticFingerprint({ title: 'a', question: 'first question', suggestedKind: 'routing_holdout' }),
    semanticFingerprint({ title: 'a', question: 'second question', suggestedKind: 'routing_holdout' }),
  );
  assert.equal(MAX_FILED_PER_BLOCK <= 3, true, 'the per-block cap stays small enough for one drain');
});

test('the owner question is seeded with criteria the store can judge, and a negative result counts', async () => {
  const { SEED_QUESTION } = await import('./lab-seed-question.js');
  assert.ok(SEED_QUESTION.successCriteria.length >= 3);
  assert.ok(SEED_QUESTION.failureCriteria.length >= 3);
  assert.deepEqual([...SEED_QUESTION.holdoutCases], ['assignment-side-constraint', 'tsp', 'vrp', 'bayes']);
  assert.ok(SEED_QUESTION.successCriteria.some((line) => /negative result is recorded/u.test(line)), 'a negative result is a finding');
  assert.ok(SEED_QUESTION.failureCriteria.some((line) => /negative result is dropped/u.test(line)), 'and dropping one fails the claim');
  assert.ok(SEED_QUESTION.failureCriteria.some((line) => /next-token prediction/u.test(line)), 'the arm must not be a prompt');
  assert.match(SEED_QUESTION.missingMeasure, /per-case cost/u, 'the measure the claim still needs is written down');
});
