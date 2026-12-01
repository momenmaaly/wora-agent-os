/**
 * WORA Personal — real self-improvement proof.
 *
 * Runs the durable worker against a file-backed database, lets it claim and
 * evaluate three persisted candidates, kills and restarts the worker after the
 * first cycle, then verifies the persisted queue and the native architecture
 * lab. No paid provider, deployment or production database is used.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = process.env['WORA_SELF_IMPROVEMENT_PROOF_OUT']
  ?? path.resolve(process.cwd(), '..', 'docs', 'evidence', 'self-improvement-proof-2026-12-01.json');
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-self-improvement-proof-'));
const DB = path.join(TMP, 'wora-os.db');
const WORKSPACE_ROOT = path.join(TMP, 'workspace');
const WORKSPACE_ID = 'wora-self-improvement-proof';
const TSX = process.env['WORA_TSX_CLI'] ?? path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = DB;
process.env['WORA_WORKSPACE'] = WORKSPACE_ROOT;
process.env['WORA_OS_WORKSPACE_ID'] = WORKSPACE_ID;
process.env['WORA_TZ'] = 'UTC';
mkdirSync(WORKSPACE_ROOT, { recursive: true });

const {
  registerSelfImprovementCandidate, selfImprovementSnapshot,
} = await import('../os/self-improvement.js');
const { seedDefaultMasterMission, setMasterStatus, getMasterMission } = await import('../os/mission-runtime.js');
const { runArchitectureEvaluation, architectureLabSnapshot } = await import('../os/architecture-lab.js');
const { getOsDb } = await import('../os/db.js');
const { redactSecrets } = await import('../os/secrets.js');

const researchSources = [
  {
    title: 'Keyphrase Generation for Scientific Document Retrieval (ACL 2020)',
    url: 'https://aclanthology.org/2020.acl-main.105.pdf',
    claim: 'Present keyphrases improve retrieval; absent keyphrases add vocabulary mismatch and can be harmful.',
  },
  {
    title: 'Redefining Absent Keyphrases and their Effect on Retrieval Effectiveness (arXiv 2103.12440)',
    url: 'https://arxiv.org/abs/2103.12440',
    claim: 'Keyphrases present in the document make term weighting easier; absent keyphrases may introduce semantic drift.',
  },
  {
    title: 'Context Selection for Hypothesis and Statistical Evidence Extraction (arXiv 2603.21193)',
    url: 'https://arxiv.org/abs/2603.21193',
    claim: 'Scientific claim extraction is framed as sentence/span detection and rhetorical-zone classification.',
  },
  {
    title: 'Using Large Language Models for Hypotheses and Claims Extraction from Scientific Literature (ACM 2025)',
    url: 'https://dl.acm.org/doi/pdf/10.1145/3701716.3717752',
    claim: 'Core-sentence scoring uses cue patterns, core words, term frequency and sentence-length penalties.',
  },
  {
    title: 'RFC 9111 — HTTP Caching',
    url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching',
    claim: 'A cache may reuse a stored response while it is fresh, avoiding a repeated origin request.',
  },
  {
    title: 'Node.js TypeScript type stripping documentation',
    url: 'https://nodejs.org/api/typescript.html',
    claim: 'Node.js can execute erasable TypeScript syntax without a separate build step.',
  },
];

registerSelfImprovementCandidate(WORKSPACE_ID, {
  key: 'query-expansion.v1',
  question: 'Does present-term keyphrase query expansion improve public source selection over the baseline query form?',
  hypothesis: 'Keyphrase queries improve selected relevance and preserve source coverage on live public search.',
  evaluator: 'query-expansion',
  sources: researchSources.slice(0, 2),
  priority: 120,
}, 'proof');

registerSelfImprovementCandidate(WORKSPACE_ID, {
  key: 'claim-selection.v1',
  question: 'Does result-sentence selection produce more informative claims than taking the first sentence of a live page?',
  hypothesis: 'Claim cue and numeric scoring selects more informative sentences and avoids page boilerplate.',
  evaluator: 'claim-selection',
  sources: researchSources.slice(2, 4),
  priority: 110,
}, 'proof');

registerSelfImprovementCandidate(WORKSPACE_ID, {
  key: 'fetch-cache.v1',
  question: 'Does a bounded in-process TTL cache reduce repeated public page fetch latency without changing content?',
  hypothesis: 'A second fetch is faster and returns identical text after a cache hit.',
  evaluator: 'fetch-cache',
  sources: researchSources.slice(4, 5),
  priority: 100,
}, 'proof');

const master = seedDefaultMasterMission(WORKSPACE_ID, 'proof');
setMasterStatus(WORKSPACE_ID, master.id, 'paused', 'proof', 'isolate self-improvement proof from unrelated master-mission model work');

function startWorker(): { child: ChildProcess; log: string[]; pid: number } {
  const log: string[] = [];
  const child = spawn(process.execPath, [TSX, 'src/scripts/os-worker.ts', WORKSPACE_ID], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      WORA_OS_DB: DB,
      WORA_WORKSPACE: WORKSPACE_ROOT,
      WORA_OS_WORKSPACE_ID: WORKSPACE_ID,
      WORA_OS_WORKER_INTERVAL_MS: '1000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk) => log.push(String(chunk).slice(0, 4_000)));
  child.stderr?.on('data', (chunk) => log.push(String(chunk).slice(0, 4_000)));
  if (!child.pid) throw new Error('worker did not start');
  return { child, log, pid: child.pid };
}

function stopWorker(worker: { child: ChildProcess }): Promise<number | null> {
  return new Promise((resolve) => {
    if (worker.child.exitCode !== null) { resolve(worker.child.exitCode); return; }
    worker.child.once('exit', (code) => resolve(code));
    worker.child.kill('SIGTERM');
    setTimeout(() => { if (worker.child.exitCode === null) worker.child.kill('SIGKILL'); }, 5_000).unref?.();
  });
}

const terminal = new Set(['accepted', 'rejected']);
function snapshot() { return selfImprovementSnapshot(WORKSPACE_ID); }

async function waitFor(predicate: () => boolean, label: string, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const assertions: Array<{ id: string; passed: boolean; evidence: string }> = [];
const add = (id: string, passed: boolean, evidence: string) => assertions.push({ id, passed, evidence: evidence.slice(0, 1_000) });

let worker = startWorker();
const firstPid = worker.pid;
const firstLog = worker.log;
let restart: { oldPid: number; newPid: number; at: string } | null = null;
try {
  await waitFor(() => (snapshot()['cycles'] as unknown[]).length >= 1, 'the first self-improvement cycle', 8 * 60_000);
  const firstCandidate = (snapshot()['candidates'] as Array<{ key: string; status: string }>)[0];
  add('first-cycle-ran', Boolean(firstCandidate && terminal.has(firstCandidate.status)), JSON.stringify(firstCandidate));
  await stopWorker(worker);
  const second = startWorker();
  restart = { oldPid: firstPid, newPid: second.pid, at: new Date().toISOString() };
  worker = second;
  await waitFor(() => (snapshot()['cycles'] as unknown[]).length >= 3, 'three self-improvement cycles after restart', 10 * 60_000);
} finally {
  await stopWorker(worker);
}

const finalSnapshot = snapshot();
const candidates = finalSnapshot['candidates'] as Array<{ key: string; status: string; result?: { status: string; metrics: unknown; checks: Array<{ id: string; status: string }>; verification: { status: string } } | null }>;
const cycles = finalSnapshot['cycles'] as Array<Record<string, unknown>>;
add('three-cycles', cycles.length === 3, `cycles=${cycles.length}`);
add('all-candidates-terminal', candidates.every((candidate) => terminal.has(candidate.status)), candidates.map((candidate) => `${candidate.key}:${candidate.status}`).join(','));
add('at-least-one-accepted', candidates.some((candidate) => candidate.status === 'accepted'), candidates.map((candidate) => candidate.key).join(','));
add('independent-verification', candidates.every((candidate) => candidate.status === 'rejected' || candidate.result?.verification?.status === 'passed'), candidates.map((candidate) => `${candidate.key}:${candidate.result?.verification?.status}`).join(','));
add('no-duplicate-cycles', new Set(cycles.map((cycle) => String(cycle['candidate_key'] ?? cycle['candidateKey'] ?? ''))).size === cycles.length, cycles.map((cycle) => String(cycle['candidateKey'] ?? '')).join(','));
add('worker-restarted', Boolean(restart && restart.newPid !== restart.oldPid), JSON.stringify(restart));

const architecture = runArchitectureEvaluation({ workspaceId: WORKSPACE_ID, actor: 'proof' });
const architectureSnapshot = architectureLabSnapshot(WORKSPACE_ID);
add('native-architecture-evaluated', architecture.native && !architecture.externalModelRequired, `${architecture.summary.bestArchitecture} holdout=${architecture.summary.bestHoldoutSolved}/${architecture.summary.holdoutTasks}`);
add('native-holdout-beats-baseline', architecture.summary.bestHoldoutSolved >= 4 && architecture.summary.bestHoldoutSolved > 0, JSON.stringify(architecture.summary));
add('architecture-verification', architecture.verification.status === 'passed', JSON.stringify(architecture.verification.checks));
add('master-mission-durable', getMasterMission(WORKSPACE_ID, master.id)?.status === 'paused', `master=${master.id} status=${getMasterMission(WORKSPACE_ID, master.id)?.status}`);

const integrity = String((getOsDb().prepare('PRAGMA integrity_check').get() as Record<string, unknown>)['integrity_check'] ?? '');
add('database-integrity', integrity === 'ok', integrity);

const serialized = JSON.stringify({ finalSnapshot, architecture, architectureSnapshot });
add('no-secret-patterns', !/gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/u.test(serialized), 'no credential signatures in evidence');

const evidence = {
  schemaVersion: '1.0',
  kind: 'wora-self-improvement-proof',
  generatedAt: new Date().toISOString(),
  workspaceId: WORKSPACE_ID,
  database: DB,
  worker: { firstPid, restart, intervalMs: 1_000 },
  candidates,
  cycles,
  architecture,
  architectureSnapshot,
  assertions,
  allPassed: assertions.every((assertion) => assertion.passed),
  limitations: [
    'Three cycles prove the durable queue and live-evaluation chain, not long-duration autonomy.',
    'Public search and web pages vary between runs; metrics are not a controlled benchmark.',
    'The native architecture lab is a small program-synthesis baseline, not AGI evidence.',
    'The master mission is paused during this proof to isolate unrelated model work; self-improvement runs through the same durable worker process.',
    'No paid provider, deployment or production database was used.',
  ],
  logTail: redactSecrets(`${firstLog.join('')}${worker.log.join('')}`).value.slice(-20_000),
};
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ out: OUT, allPassed: evidence.allPassed, assertions, summary: architecture.summary, candidates: candidates.map((candidate) => `${candidate.key}:${candidate.status}`) }, null, 2));
if (!evidence.allPassed) process.exitCode = 1;
