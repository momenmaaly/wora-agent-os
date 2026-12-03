import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

let server: Server;
let base = '';
let reply = '';
let nextReplies: string[] = [];
let calls = 0;

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/v1/chat/completions') {
      calls += 1;
      const content = nextReplies.shift() ?? reply;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }));
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  base = `http://127.0.0.1:${address.port}/v1`;
});

after(async () => {
  server?.closeAllConnections();
  await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
});

const sources = [
  { citation: 'S1', title: 'Reliability study', url: 'https://example.org/a', sourceType: 'scholarly', authors: ['Ada'], publishedAt: '2026-01-01', credibility: 'high', excerpt: 'Agents failed in 12 percent of trials.' },
  { citation: 'S2', title: 'Benchmark report', url: 'https://example.org/b', sourceType: 'repository', authors: ['Grace'], publishedAt: '2026-02-01', credibility: 'medium', excerpt: 'A second benchmark found 20 percent failures.' },
];

test('research analyst accepts only cited model findings', async () => {
  calls = 0; nextReplies = [];
  reply = JSON.stringify({
    researchQuestion: 'How reliable are autonomous agents?',
    methodology: 'Compare two independent public benchmark reports.',
    findings: [
      { statement: 'Both reports observed non-zero agent failure rates.', citations: ['S1', 'S2'], kind: 'fact', confidence: 0.8, uncertainty: 'Different task suites limit direct comparison.' },
      { statement: 'Reliability may depend on task suite composition.', citations: ['S1'], kind: 'hypothesis', confidence: 0.5, uncertainty: 'Not directly tested.' },
    ],
    conflictingEvidence: [{ statement: 'Failure rates differ: 12 percent vs 20 percent.', citations: ['S1', 'S2'], review: 'Requires task-level comparison.' }],
    knowledgeGaps: ['No shared task suite across the two reports.'],
    nextExperiments: [{ question: 'Do both systems fail on the same tasks?', method: 'Run both on a shared held-out suite.', successMetric: 'Per-task failure agreement above 0.8.' }],
    recommendations: ['Do not compare headline rates without task-level alignment.'],
  });
  const { analyzeResearch } = await import('./research-analysis.js');
  const result = await analyzeResearch({
    objective: 'How reliable are autonomous agents?',
    questions: [{ id: 'q1', question: 'What failure rates are reported?' }],
    sources, claims: [{ citation: 'S1', statement: 'Agents failed in 12 percent of trials.', confidence: 0.7 }],
    contradictions: [{ citationIds: ['S1', 'S2'], note: 'Different numeric rates.' }], unansweredQuestions: [],
    env: { WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: base, WORA_PLANNER_MODEL: 'mock', WORA_PLANNER_TIMEOUT_MS: '5000', WORA_PLANNER_MAX_TOKENS: '1000' },
  });
  assert.equal(result.source, 'model', JSON.stringify(result));
  assert.equal(result.validationErrors.length, 0);
  assert.equal(result.findings.length, 2);
  assert.equal(result.findings[0]?.citations.join(','), 'S1,S2');
  assert.ok(result.usage?.inputTokens);
});

test('research analyst rejects a fabricated citation and labels deterministic fallback', async () => {
  calls = 0; nextReplies = [];
  reply = JSON.stringify({
    researchQuestion: 'How reliable are autonomous agents?',
    methodology: 'Compare the supplied evidence.',
    findings: [{ statement: 'A fabricated result.', citations: ['S9'], kind: 'fact', confidence: 0.9, uncertainty: 'none' }],
    knowledgeGaps: [], nextExperiments: [], recommendations: [],
  });
  const { analyzeResearch } = await import('./research-analysis.js');
  const result = await analyzeResearch({
    objective: 'How reliable are autonomous agents?',
    questions: [], sources, claims: [{ citation: 'S1', statement: 'Agents failed in 12 percent of trials.', confidence: 0.7 }],
    contradictions: [], unansweredQuestions: [],
    env: { WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: base, WORA_PLANNER_MODEL: 'mock', WORA_PLANNER_TIMEOUT_MS: '5000' },
  });
  assert.equal(result.source, 'deterministic');
  assert.equal(result.fallbackReason, 'unsafe_analysis_rejected');
  assert.match(result.validationErrors.join(' '), /unknown citation/i);
  assert.equal(result.findings[0]?.citations[0], 'S1');
});

test('research analyst retries once after an invalid citation and accepts corrected output', async () => {
  calls = 0;
  nextReplies = [
    JSON.stringify({ researchQuestion: 'How reliable are autonomous agents?', methodology: 'Bad citation.', findings: [{ statement: 'Bad.', citations: ['S9'], kind: 'fact', confidence: 0.9, uncertainty: 'none' }], knowledgeGaps: [], nextExperiments: [], recommendations: [] }),
    JSON.stringify({ researchQuestion: 'How reliable are autonomous agents?', methodology: 'Corrected citation after the retry correction.', findings: [{ statement: 'Agents failed in 12 percent of trials.', citations: ['S1'], kind: 'fact', confidence: 0.8, uncertainty: 'One benchmark only.' }], knowledgeGaps: [], nextExperiments: [], recommendations: [] }),
  ];
  const { analyzeResearch } = await import('./research-analysis.js');
  const result = await analyzeResearch({
    objective: 'How reliable are autonomous agents?', questions: [], sources,
    claims: [{ citation: 'S1', statement: 'Agents failed in 12 percent of trials.', confidence: 0.7 }], contradictions: [], unansweredQuestions: [],
    env: { WORA_PLANNER_PROVIDER: 'openai-compatible', WORA_PLANNER_BASE_URL: base, WORA_PLANNER_MODEL: 'mock', WORA_PLANNER_TIMEOUT_MS: '5000' },
  });
  assert.equal(calls, 2);
  assert.equal(result.source, 'model', JSON.stringify(result));
  assert.equal(result.findings[0]?.citations[0], 'S1');
});
