/**
 * WORA Personal — bounded engineering candidate proof.
 *
 * Uses the existing isolated engineering cycle to compare the old one-source-
 * per-provider selection rule with the accepted host/provider-capped rule. The
 * harness only runs JavaScript fixtures, so the candidate is an exact
 * reproduction of the TypeScript selection algorithm; the accepted change was
 * then ported to `search-provider.ts` and covered by its real tests.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-engineering-proof-'));
const WORKSPACE = path.join(TMP, 'workspace');
process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';
process.env['WORA_WORKSPACE'] = WORKSPACE;
mkdirSync(WORKSPACE, { recursive: true });

const repo = path.join(WORKSPACE, 'wora-engineering-proof', 'candidate-repo');
mkdirSync(repo, { recursive: true });

writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'wora-selection-candidate', type: 'module', private: true }));

const fixture = `export const results = [
  { providerId: 'crossref', url: 'https://doi.org/10.1/high-a', title: 'High A', score: 0.95 },
  { providerId: 'openalex', url: 'https://arxiv.org/abs/2601.00001', title: 'High B', score: 0.94 },
  { providerId: 'crossref', url: 'https://doi.org/10.1/high-c', title: 'High C', score: 0.93 },
  { providerId: 'openalex', url: 'https://arxiv.org/abs/2601.00002', title: 'High D', score: 0.92 },
  { providerId: 'arxiv', url: 'https://arxiv.org/abs/2601.00003', title: 'High E', score: 0.91 },
  { providerId: 'github', url: 'https://github.com/wora/high-f', title: 'High F', score: 0.90 },
  { providerId: 'patents', url: 'https://patents.google.com/patent/US1/en', title: 'Low G', score: 0.10 },
  { providerId: 'datacite', url: 'https://example.org/dataset', title: 'Low H', score: 0.05 },
];
`;

const oldSelection = `export function selectSources(results, maxSources) {
  const selected = [];
  const hosts = new Set();
  const add = (hit) => {
    if (selected.length >= maxSources) return false;
    const host = new URL(hit.url).hostname;
    if (hosts.has(host)) return false;
    hosts.add(host);
    selected.push(hit);
    return true;
  };
  const byProvider = new Map();
  for (const hit of results) {
    const list = byProvider.get(hit.providerId) ?? [];
    list.push(hit);
    byProvider.set(hit.providerId, list);
  }
  for (const hits of byProvider.values()) add(hits[0]);
  for (const hit of results) add(hit);
  return selected;
}
`;

const newSelection = `export function selectSources(results, maxSources) {
  const selected = [];
  const hostCounts = new Map();
  const providerCounts = new Map();
  const add = (hit) => {
    if (selected.length >= maxSources) return false;
    if (selected.some((entry) => entry.url === hit.url)) return false;
    const host = new URL(hit.url).hostname;
    if ((hostCounts.get(host) ?? 0) >= 2) return false;
    if ((providerCounts.get(hit.providerId) ?? 0) >= 2) return false;
    hostCounts.set(host, (hostCounts.get(host) ?? 0) + 1);
    providerCounts.set(hit.providerId, (providerCounts.get(hit.providerId) ?? 0) + 1);
    selected.push(hit);
    return true;
  };
  const byProvider = new Map();
  for (const hit of results) {
    const list = byProvider.get(hit.providerId) ?? [];
    list.push(hit);
    byProvider.set(hit.providerId, list);
  }
  const reserved = Math.min(byProvider.size, Math.ceil(maxSources / 2));
  for (const hits of byProvider.values()) {
    if (selected.length >= reserved) break;
    add(hits[0]);
  }
  for (const hit of results) add(hit);
  return selected;
}
`;

writeFileSync(path.join(repo, 'selection.mjs'), oldSelection);
writeFileSync(path.join(repo, 'fixture.mjs'), fixture);
writeFileSync(path.join(repo, 'bench.mjs'), `import { results } from './fixture.mjs';
import { selectSources } from './selection.mjs';
const selected = selectSources(results, 5);
console.log(JSON.stringify({ selectedRelevance: Number(selected.reduce((sum, hit) => sum + hit.score, 0).toFixed(4)), selected: selected.map((hit) => hit.url) }));
`);
writeFileSync(path.join(repo, 'selection.test.mjs'), `import test from 'node:test';
import assert from 'node:assert/strict';
import { results } from './fixture.mjs';
import { selectSources } from './selection.mjs';
test('keeps the strongest distinct sources and caps each host and provider', () => {
  const selected = selectSources(results, 5);
  assert.equal(selected.length, 5);
  assert.ok(selected.every((hit) => hit.score >= 0.90), JSON.stringify(selected));
  assert.equal(selected.filter((hit) => hit.url.includes('doi.org')).length, 2);
  assert.equal(selected.filter((hit) => hit.url.includes('arxiv.org')).length, 2);
});
`);
writeFileSync(path.join(repo, 'regression.test.mjs'), `import test from 'node:test';
import assert from 'node:assert/strict';
import { results } from './fixture.mjs';
import { selectSources } from './selection.mjs';
test('never duplicates a URL or exceeds the requested limit', () => {
  for (const limit of [1, 2, 3, 5, 8]) {
    const selected = selectSources(results, limit);
    assert.ok(selected.length <= limit);
    assert.equal(new Set(selected.map((hit) => hit.url)).size, selected.length);
  }
});
`);

const oldDir = path.join(TMP, 'old');
const newDir = path.join(TMP, 'new');
mkdirSync(oldDir, { recursive: true });
mkdirSync(newDir, { recursive: true });
writeFileSync(path.join(oldDir, 'selection.mjs'), oldSelection);
writeFileSync(path.join(newDir, 'selection.mjs'), newSelection);
let rawDiff = '';
try {
  rawDiff = execFileSync('diff', ['-u', path.join(oldDir, 'selection.mjs'), path.join(newDir, 'selection.mjs')], { encoding: 'utf8' });
} catch (error) {
  rawDiff = String((error as { stdout?: string }).stdout ?? '');
}
if (!rawDiff.trim()) throw new Error('The candidate diff is empty');
const patch = rawDiff
  .replace(/^--- .*/mu, '--- a/selection.mjs')
  .replace(/^\+\+\+ .*/mu, '+++ b/selection.mjs');

const { runEngineeringCycle } = await import('../os/engineering.js');
const { redactSecrets } = await import('../os/secrets.js');

const cycle = await runEngineeringCycle({
  workspaceId: 'wora-engineering-proof',
  objective: 'Select more than one relevant scholarly source without letting a single host or provider fill the source set',
  hypothesis: 'A two-phase, host-capped and provider-capped selection rule keeps the strongest distinct sources and raises the selected relevance score.',
  repoPath: 'candidate-repo',
  patch,
  testPath: 'selection.test.mjs',
  regressionPath: 'regression.test.mjs',
  actor: 'engineering-proof',
  benchmark: { script: 'bench.mjs', metric: 'selectedRelevance', direction: 'increase', minDelta: 1 },
});

const evidence = {
  schemaVersion: '1.0',
  kind: 'wora-engineering-candidate-proof',
  createdAt: new Date().toISOString(),
  workspaceId: 'wora-engineering-proof',
  objective: cycle.objective,
  hypothesis: cycle.hypothesis,
  status: cycle.status,
  baseline: cycle.benchmark?.comparison?.baseline ?? null,
  candidate: cycle.benchmark?.comparison?.candidate ?? null,
  delta: cycle.benchmark?.comparison?.delta ?? null,
  checks: cycle.checks,
  changedFiles: cycle.changedFiles,
  branch: cycle.branch,
  diff: cycle.diff,
  limitations: [
    'The engineering harness runs JavaScript fixtures, so this candidate reproduces the TypeScript selection rule in an isolated repository. The accepted change was ported to search-provider.ts and covered by its real tests.',
    'The benchmark is a deterministic fixture, not a sample of production search traffic.',
    'No pull request, merge or deployment was performed.',
  ],
};
const redacted = redactSecrets(evidence).value;
const out = path.resolve(process.cwd(), '..', 'docs', 'evidence', 'engineering-candidate-2026-11-23.json');
writeFileSync(out, `${JSON.stringify(redacted, null, 2)}\n`);
console.log(JSON.stringify({ out, status: cycle.status, baseline: evidence.baseline, candidate: evidence.candidate, delta: evidence.delta, checks: cycle.checks.map((check) => `${check.id}:${check.status}`) }, null, 2));
rmSync(TMP, { recursive: true, force: true });
if (cycle.status !== 'verified-candidate') process.exitCode = 1;
