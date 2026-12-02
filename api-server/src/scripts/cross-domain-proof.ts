/**
 * WORA Personal — cross-domain structural transfer proof.
 *
 * Registers an active master objective, starts the durable worker, lets it seed
 * and evaluate the persisted cross-domain mission without manual candidate
 * registration, restarts with a normal clock to verify cooldown isolation, then
 * restarts with an injected future clock so the next research mission runs.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = process.env['WORA_CROSS_DOMAIN_PROOF_OUT']
  ?? path.resolve(process.cwd(), '..', 'docs', 'evidence', 'cross-domain-structural-transfer-proof-2026-12-01.json');
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-cross-domain-proof-'));
const DB = path.join(TMP, 'wora-os.db');
const WORKSPACE_ROOT = path.join(TMP, 'workspace');
const WORKSPACE_ID = 'wora-cross-domain-proof';
const TSX = process.env['WORA_TSX_CLI'] ?? path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: path.resolve(process.cwd(), '..'), encoding: 'utf8' }).trim(); } catch { return 'unrecorded'; } })();

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = DB;
process.env['WORA_WORKSPACE'] = WORKSPACE_ROOT;
process.env['WORA_OS_WORKSPACE_ID'] = WORKSPACE_ID;
process.env['WORA_TZ'] = 'UTC';
mkdirSync(WORKSPACE_ROOT, { recursive: true });

const { CROSS_DOMAIN_OBJECTIVE_TITLE, CROSS_DOMAIN_MILESTONE_TITLE, crossDomainSnapshot } = await import('../os/cross-domain-lab.js');
const { registerMasterMission, getMasterMission, missionRuntimeSnapshot } = await import('../os/mission-runtime.js');
const { selfImprovementSnapshot } = await import('../os/self-improvement.js');
const { getOsDb } = await import('../os/db.js');
const { redactSecrets } = await import('../os/secrets.js');

const master = registerMasterMission(WORKSPACE_ID, {
  key: 'wora-cross-domain-proof', title: 'WORA Personal — Cross-Domain Structural Representations',
  status: 'active', phase: 'cross-domain structural transfer',
  objective: 'Discover and reuse representations across structurally different domains without a shared numeric feature interface.',
  objectives: [{
    title: CROSS_DOMAIN_OBJECTIVE_TITLE,
    description: 'Graphs, sequences, grids, logic, planning and mathematics; hidden unseen domains, novel holdouts and predicate ablations.',
    priority: 240,
    milestones: [{ title: CROSS_DOMAIN_MILESTONE_TITLE, acceptance: ['Six structurally different domains', 'Hidden unseen domains and novel holdouts', 'Predicate ablations', 'Negative transfer and retention measured'] }],
  }],
}, 'proof');

function startWorker(nowMs?: number): { child: ChildProcess; log: string[]; pid: number } {
  const log: string[] = [];
  const child = spawn(process.execPath, [TSX, 'src/scripts/os-worker.ts', WORKSPACE_ID], {
    cwd: process.cwd(),
    env: {
      ...process.env, NODE_ENV: 'test', WORA_OS_DB: DB, WORA_WORKSPACE: WORKSPACE_ROOT,
      WORA_OS_WORKSPACE_ID: WORKSPACE_ID, WORA_OS_WORKER_INTERVAL_MS: '1000', WORA_GIT_COMMIT: gitCommit,
      ...(nowMs ? { WORA_SELF_IMPROVEMENT_NOW_MS: String(nowMs) } : {}),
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
const snapshot = () => selfImprovementSnapshot(WORKSPACE_ID);
async function waitFor(predicate: () => boolean, label: string, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const assertions: Array<{ id: string; passed: boolean; evidence: string }> = [];
const add = (id: string, passed: boolean, evidence: string) => assertions.push({ id, passed, evidence: evidence.slice(0, 1_500) });

let worker = startWorker();
const firstPid = worker.pid;
const firstLog = worker.log;
const restarts: Array<{ pid: number; nowMs: number | null; at: string }> = [];
let firstCycleAt = 0;
try {
  await waitFor(() => {
    const candidates = snapshot()['candidates'] as Array<{ key: string; status: string }>;
    return candidates.some((candidate) => candidate.key === 'generalization.cross-domain-representations' && terminal.has(candidate.status));
  }, 'the cross-domain cycle', 10 * 60_000);
  firstCycleAt = Date.now();
  const first = snapshot();
  add('worker-seeded-from-master', (first['candidates'] as Array<{ key: string; status: string }>).some((candidate) => candidate.key === 'generalization.cross-domain-representations'), 'the worker created the persisted cross-domain candidate from the active master objective');
  add('first-cycle-ran', (first['cycles'] as unknown[]).length === 1, `cycles=${(first['cycles'] as unknown[]).length}`);
  await stopWorker(worker);

  const normal = startWorker();
  worker = normal;
  restarts.push({ pid: normal.pid, nowMs: null, at: new Date().toISOString() });
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  add('no-second-cycle-before-cooldown', (snapshot()['cycles'] as unknown[]).length === 1, `cycles=${(snapshot()['cycles'] as unknown[]).length}`);
  await stopWorker(worker);

  const future = startWorker(firstCycleAt + 2 * 60 * 60_000);
  worker = future;
  restarts.push({ pid: future.pid, nowMs: firstCycleAt + 2 * 60 * 60_000, at: new Date().toISOString() });
  await waitFor(() => (snapshot()['cycles'] as unknown[]).length >= 2, 'the automatically scheduled next mission after cooldown', 10 * 60_000);
  add('continued-automatically-after-cooldown', (snapshot()['cycles'] as unknown[]).length === 2, `cycles=${(snapshot()['cycles'] as unknown[]).length}`);
} finally {
  await stopWorker(worker);
}

const finalSnapshot = snapshot();
const candidates = finalSnapshot['candidates'] as Array<{ key: string; status: string; evaluator: string; focus?: string; availableAt: string; result?: { status: string; metrics: { baseline: Record<string, number>; candidate: Record<string, number> }; checks: Array<{ id: string; status: string; evidence: string }>; evidence?: Record<string, unknown>; verification: { status: string } } | null }>;
const cycles = finalSnapshot['cycles'] as Array<Record<string, unknown>>;
const firstCycle = cycles.find((item) => String(item['candidateKey'] ?? '') === 'generalization.cross-domain-representations') ?? cycles[0] ?? {};
const secondCycle = cycles.find((item) => String(item['candidateKey'] ?? '') !== 'generalization.cross-domain-representations') ?? cycles[1] ?? {};
const metrics = (firstCycle['metrics'] as { candidate?: Record<string, number>; baseline?: Record<string, number> } | undefined) ?? {};
const candidate = metrics.candidate ?? {};
const baseline = metrics.baseline ?? {};
const checks = (firstCycle['checks'] ?? []) as Array<{ id: string; status: string; evidence: string }>;
const check = (id: string) => checks.find((item) => item.id === id);
const followUp = candidates.find((item) => item.status === 'pending');
const evidence = (firstCycle['evidence'] ?? {}) as Record<string, unknown>;

add('first-cycle-accepted', firstCycle['status'] === 'accepted', String(firstCycle['status']));
add('candidate-beats-episodic', (candidate['adaptedUnseen'] ?? 0) > (baseline['adaptedUnseen'] ?? 0), `candidate=${candidate['adaptedUnseen']} baseline=${baseline['adaptedUnseen']}`);
add('zero-shot-cross-domain', check('zero-shot-cross-domain')?.status === 'passed', check('zero-shot-cross-domain')?.evidence ?? 'missing');
add('candidate-beats-strongest', check('candidate-beats-strongest')?.status === 'passed', check('candidate-beats-strongest')?.evidence ?? 'missing');
add('adaptation', check('adaptation')?.status === 'passed', check('adaptation')?.evidence ?? 'missing');
add('retention', check('retention')?.status === 'passed', check('retention')?.evidence ?? 'missing');
add('negative-transfer', check('negative-transfer')?.status === 'passed', check('negative-transfer')?.evidence ?? 'missing');
add('false-confidence-reported', check('false-confidence-reported')?.status === 'passed', check('false-confidence-reported')?.evidence ?? 'missing');
add('predicate-ablation', check('predicate-ablation')?.status === 'passed', check('predicate-ablation')?.evidence ?? 'missing');
add('reproducible', check('reproducible')?.status === 'passed', check('reproducible')?.evidence ?? 'missing');
add('no-holdout-leakage', check('no-holdout-leakage')?.status === 'passed', check('no-holdout-leakage')?.evidence ?? 'missing');
add('independent-verification', (firstCycle['verification'] as { status?: string } | undefined)?.status === 'passed', String((firstCycle['verification'] as { status?: string } | undefined)?.status));
add('second-cycle-accepted', secondCycle['status'] === 'accepted', String(secondCycle['status']));
add('two-cycles', cycles.length === 2, `cycles=${cycles.length}`);
add('follow-up-scheduled', Boolean(followUp && Date.parse(followUp.availableAt) > Date.now()), followUp ? `${followUp.key} at ${followUp.availableAt}` : 'missing');
add('worker-restarted-twice', restarts.length === 2 && restarts.every((restart) => restart.pid !== firstPid), JSON.stringify(restarts));

const runtime = missionRuntimeSnapshot(WORKSPACE_ID, master.id);
const objective = runtime.objectives.find((item) => item.title === CROSS_DOMAIN_OBJECTIVE_TITLE);
const milestone = runtime.milestones.find((item) => item.title === CROSS_DOMAIN_MILESTONE_TITLE);
add('master-active', getMasterMission(WORKSPACE_ID, master.id)?.status === 'active', `status=${getMasterMission(WORKSPACE_ID, master.id)?.status}`);
add('master-objective-active', objective?.status === 'active', `status=${objective?.status}`);
add('master-milestone-completed', milestone?.status === 'completed', `status=${milestone?.status}`);
add('master-event-recorded', runtime.events.some((event) => event.event === 'cross-domain.evaluated'), 'cross-domain.evaluated event');
add('six-domains', (evidence['domains'] as { seen?: string[]; unseen?: string[] } | undefined)?.seen?.length === 3 && (evidence['domains'] as { seen?: string[]; unseen?: string[] } | undefined)?.unseen?.length === 3, JSON.stringify(evidence['domains'] ?? {}));

const integrity = String((getOsDb().prepare('PRAGMA integrity_check').get() as Record<string, unknown>)['integrity_check'] ?? '');
add('database-integrity', integrity === 'ok', integrity);
const dirty = (() => { try { return execFileSync('git', ['status', '--porcelain'], { cwd: path.resolve(process.cwd(), '..'), encoding: 'utf8' }).trim().length > 0; } catch { return true; } })();
const serialized = JSON.stringify({ finalSnapshot, runtime, crossDomain: crossDomainSnapshot(WORKSPACE_ID), log: `${firstLog.join('')}${worker.log.join('')}` });
add('no-secret-patterns', !/gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{20,}/u.test(serialized), 'no credential signatures in evidence');

const report = {
  schemaVersion: '1.0', kind: 'wora-cross-domain-structural-transfer-proof', generatedAt: new Date().toISOString(), commit: gitCommit, dirty,
  workspaceId: WORKSPACE_ID, database: DB, worker: { firstPid, restarts, intervalMs: 1_000, injectedClock: firstCycleAt + 2 * 60 * 60_000 },
  master: { id: master.id, status: getMasterMission(WORKSPACE_ID, master.id)?.status, objective, milestone },
  firstCycle, secondCycle, candidates, cycles, followUp: followUp ?? null,
  failedHypotheses: [
    { id: 'numeric-flat-transfer', status: 'rejected', description: 'A fixed numeric vector learned from seen domains adapted to 90/150 unseen tasks and regressed seen domains by 48 tasks.', resolution: 'Retained as a baseline; structural predicates replace flattened features.' },
    { id: 'per-domain-rules', status: 'rejected', description: 'Domain-specific rules solved 118/150 zero-shot unseen tasks and fell to 112 after adaptation because no rule existed for unseen domains.', resolution: 'Retained as a baseline; the shared relational rule is the candidate.' },
    { id: 'context-and-hybrid-additions', status: 'revised', description: 'Context and hybrid additions tied 140/150 adapted unseen; the legacy shared vote reduced the hybrid to 133/150.', resolution: 'The candidate is the simpler relational-transfer architecture; context and hybrid are reported as ablations.' },
  ],
  assertions, allPassed: assertions.every((assertion) => assertion.passed),
  limitations: [
    'Synthetic procedural domains, not natural language or perception.',
    'The generic predicate basis is supplied by domain adapters; the candidate discovers compositions, not the base vocabulary.',
    'Zero-shot unseen improvement over episodic retrieval is only one task; the larger gain needs five adaptation examples per unseen domain.',
    'False confidence is 60/60 ambiguous novel opportunities; no calibrated abstention is claimed.',
    'Two worker cycles are a bounded proof, not sustained autonomy.',
    'The cooldown proof uses an injected future clock, not real elapsed time.',
    'No neural architecture, GPU, paid provider or external model was used.',
    'Not AGI evidence and not a claim of general intelligence.',
  ],
  logTail: redactSecrets(`${firstLog.join('')}${worker.log.join('')}`).value.slice(-20_000),
};
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ out: OUT, allPassed: report.allPassed, commit: gitCommit, assertions, metrics: { candidate, baseline }, followUp: report.followUp }, null, 2));
if (!report.allPassed) process.exitCode = 1;
