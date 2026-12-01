/**
 * WORA Personal — continual adaptation and knowledge-revision proof.
 *
 * Registers an active master objective, starts the real durable worker, lets it
 * seed and evaluate the persisted continual mission without manual candidate
 * registration, restarts once with a normal clock to verify the cooled-down
 * follow-up does not run early, then restarts with an injected future clock so
 * the next research mission runs automatically. No model or paid provider.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = process.env['WORA_CONTINUAL_PROOF_OUT']
  ?? path.resolve(process.cwd(), '..', 'docs', 'evidence', 'continual-adaptation-proof-2026-12-01.json');
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-continual-proof-'));
const DB = path.join(TMP, 'wora-os.db');
const WORKSPACE_ROOT = path.join(TMP, 'workspace');
const WORKSPACE_ID = 'wora-continual-proof';
const TSX = process.env['WORA_TSX_CLI'] ?? path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: path.resolve(process.cwd(), '..'), encoding: 'utf8' }).trim(); } catch { return 'unrecorded'; } })();

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = DB;
process.env['WORA_WORKSPACE'] = WORKSPACE_ROOT;
process.env['WORA_OS_WORKSPACE_ID'] = WORKSPACE_ID;
process.env['WORA_TZ'] = 'UTC';
mkdirSync(WORKSPACE_ROOT, { recursive: true });

const { CONTINUAL_OBJECTIVE_TITLE, CONTINUAL_MILESTONE_TITLE, continualSnapshot } = await import('../os/continual-lab.js');
const { registerMasterMission, getMasterMission, missionRuntimeSnapshot } = await import('../os/mission-runtime.js');
const { selfImprovementSnapshot } = await import('../os/self-improvement.js');
const { getOsDb } = await import('../os/db.js');
const { redactSecrets } = await import('../os/secrets.js');

const master = registerMasterMission(WORKSPACE_ID, {
  key: 'wora-continual-proof', title: 'WORA Personal — Continual Adaptation and Knowledge Revision',
  status: 'active', phase: 'continual adaptation and knowledge revision',
  objective: 'Acquire, revise, retain and reuse knowledge across changing procedural distributions without catastrophic forgetting.',
  objectives: [{
    title: CONTINUAL_OBJECTIVE_TITLE,
    description: 'Distribution shift, knowledge revision, retention, negative transfer and independent evaluation.',
    priority: 220,
    milestones: [{ title: CONTINUAL_MILESTONE_TITLE, acceptance: ['Sequential distribution shifts are evaluated on hidden holdouts', 'Retention and negative transfer are measured', 'Knowledge revisions preserve history'] }],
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
    await new Promise((resolve) => setTimeout(resolve, 1_000));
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
    return candidates.some((candidate) => candidate.key === 'generalization.continual-adaptation' && terminal.has(candidate.status));
  }, 'the continual adaptation cycle', 20 * 60_000);
  firstCycleAt = Date.now();
  const first = snapshot();
  add('worker-seeded-from-master', (first['candidates'] as Array<{ key: string; status: string }>).some((candidate) => candidate.key === 'generalization.continual-adaptation'), 'the worker created the persisted continual candidate from the active master objective; the proof did not register it');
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
const candidates = finalSnapshot['candidates'] as Array<{
  key: string; status: string; evaluator: string; focus?: string; availableAt: string;
  result?: { status: string; metrics: { baseline: Record<string, number>; candidate: Record<string, number> }; checks: Array<{ id: string; status: string; evidence: string }>; evidence?: Record<string, unknown>; verification: { status: string } } | null;
}>;
const cycles = finalSnapshot['cycles'] as Array<Record<string, unknown>>;
const firstCycle = cycles.find((item) => String(item['candidateKey'] ?? '') === 'generalization.continual-adaptation') ?? cycles[0] ?? {};
const secondCycle = cycles.find((item) => String(item['candidateKey'] ?? '') !== 'generalization.continual-adaptation') ?? cycles[1] ?? {};
const evidence = (firstCycle['evidence'] ?? {}) as Record<string, unknown>;
const metrics = (firstCycle['metrics'] as { candidate?: Record<string, number>; baseline?: Record<string, number> } | undefined) ?? {};
const candidate = metrics.candidate ?? {};
const baseline = metrics.baseline ?? {};
const checks = (firstCycle['checks'] ?? []) as Array<{ id: string; status: string; evidence: string }>;
const check = (id: string) => checks.find((item) => item.id === id);
const followUp = candidates.find((item) => item.status === 'pending');

add('first-cycle-accepted', firstCycle['status'] === 'accepted', String(firstCycle['status']));
add('candidate-beats-fixed', (candidate['postShiftSolved'] ?? 0) > (baseline['postShiftSolved'] ?? 0), `candidate=${candidate['postShiftSolved']} baseline=${baseline['postShiftSolved']}`);
add('candidate-beats-strongest', check('candidate-beats-strongest')?.status === 'passed', check('candidate-beats-strongest')?.evidence ?? 'missing');
add('retention', check('retention')?.status === 'passed', check('retention')?.evidence ?? 'missing');
add('negative-transfer', check('negative-transfer')?.status === 'passed', check('negative-transfer')?.evidence ?? 'missing');
add('calibration', check('calibration')?.status === 'passed', check('calibration')?.evidence ?? 'missing');
add('abstention', check('abstention')?.status === 'passed', check('abstention')?.evidence ?? 'missing');
add('revision-history', check('revision-history')?.status === 'passed', check('revision-history')?.evidence ?? 'missing');
add('reproducible', check('reproducible')?.status === 'passed', check('reproducible')?.evidence ?? 'missing');
add('no-holdout-leakage', check('no-holdout-leakage')?.status === 'passed', check('no-holdout-leakage')?.evidence ?? 'missing');
add('independent-verification', (firstCycle['verification'] as { status?: string } | undefined)?.status === 'passed', String((firstCycle['verification'] as { status?: string } | undefined)?.status));
add('second-cycle-accepted', secondCycle['status'] === 'accepted', String(secondCycle['status']));
add('two-cycles', cycles.length === 2, `cycles=${cycles.length}`);
add('follow-up-scheduled', Boolean(followUp && Date.parse(followUp.availableAt) > Date.now()), followUp ? `${followUp.key} at ${followUp.availableAt}` : 'missing');
add('worker-restarted-twice', restarts.length === 2 && restarts.every((restart) => restart.pid !== firstPid), JSON.stringify(restarts));

const runtime = missionRuntimeSnapshot(WORKSPACE_ID, master.id);
const objective = runtime.objectives.find((item) => item.title === CONTINUAL_OBJECTIVE_TITLE);
const milestone = runtime.milestones.find((item) => item.title === CONTINUAL_MILESTONE_TITLE);
add('master-active', getMasterMission(WORKSPACE_ID, master.id)?.status === 'active', `status=${getMasterMission(WORKSPACE_ID, master.id)?.status}`);
add('master-objective-active', objective?.status === 'active', `status=${objective?.status}`);
add('master-milestone-completed', milestone?.status === 'completed', `status=${milestone?.status}`);
add('master-event-recorded', runtime.events.some((event) => event.event === 'continual.evaluated'), 'continual.evaluated event');

const integrity = String((getOsDb().prepare('PRAGMA integrity_check').get() as Record<string, unknown>)['integrity_check'] ?? '');
add('database-integrity', integrity === 'ok', integrity);
const dirty = (() => { try { return execFileSync('git', ['status', '--porcelain'], { cwd: path.resolve(process.cwd(), '..'), encoding: 'utf8' }).trim().length > 0; } catch { return true; } })();
const serialized = JSON.stringify({ finalSnapshot, runtime, continual: continualSnapshot(WORKSPACE_ID), log: `${firstLog.join('')}${worker.log.join('')}` });
add('no-secret-patterns', !/gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{20,}/u.test(serialized), 'no credential signatures in evidence');

const report = {
  schemaVersion: '1.0', kind: 'wora-continual-adaptation-proof', generatedAt: new Date().toISOString(), commit: gitCommit, dirty,
  workspaceId: WORKSPACE_ID, database: DB, worker: { firstPid, restarts, intervalMs: 1_000, injectedClock: firstCycleAt + 2 * 60 * 60_000 },
  master: { id: master.id, status: getMasterMission(WORKSPACE_ID, master.id)?.status, objective, milestone },
  firstCycle, secondCycle, candidates, cycles, followUp: followUp ?? null,
  failedHypotheses: [
    { id: 'global-schema-pollution', status: 'revised', description: 'A single global library learned shifted and reversed programs into the same context and lost 6 retained tasks with 6 negative transfers.', resolution: 'Context libraries isolate stages; the hybrid retains context-specific knowledge and uses a guarded global fallback only for current-stage prediction.' },
    { id: 'unguarded-overwrite', status: 'revised', description: 'Replacing a validated program with a new one could reduce performance on a shifted stage.', resolution: 'A guarded update keeps a prior solution when it still validates on development evidence; only the remaining tasks use the new solution.' },
    { id: 'episodic-only', status: 'rejected', description: 'Retrieval and episodic memory alone solved 14/150 shifted tasks and had 8 retained-task regressions.', resolution: 'It is retained as a reported baseline, not the candidate architecture.' },
  ],
  assertions, allPassed: assertions.every((assertion) => assertion.passed),
  limitations: [
    'Two worker cycles are a bounded proof, not sustained autonomy.',
    'Domains share a numeric feature interface; this is feature-schema transfer, not natural-language or perceptual transfer.',
    'The operator library is supplied; fragments, parameters, context selection, revisions and guarded updates are learned.',
    'Distribution shifts and holdouts are synthetic and generated locally.',
    'The hybrid has near-zero pre-to-post gain because guarded prior knowledge already solves part of each shifted stage.',
    'Two retained-task regressions and two negative transfers remain in the five-seed aggregate.',
    'The proof uses an injected future clock for the cooldown; real elapsed-time operation was not waited out.',
    'No model, paid provider, deployment or production database was used.',
  ],
  logTail: redactSecrets(`${firstLog.join('')}${worker.log.join('')}`).value.slice(-20_000),
};
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ out: OUT, allPassed: report.allPassed, commit: gitCommit, assertions, metrics: { candidate, baseline }, followUp: report.followUp }, null, 2));
if (!report.allPassed) process.exitCode = 1;
