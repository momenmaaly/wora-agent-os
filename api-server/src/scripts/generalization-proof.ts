/**
 * WORA Personal — procedural generalization and autonomous continuation proof.
 *
 * Registers an active master mission with a research objective, starts the real
 * durable worker, and verifies that the worker seeds and evaluates the first
 * procedural-generalization candidate. It then restarts the worker once with a
 * normal clock (the follow-up must stay cooled down) and once with an injected
 * future clock (the follow-up must run automatically). No model or paid provider.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = process.env['WORA_GENERALIZATION_PROOF_OUT']
  ?? path.resolve(process.cwd(), '..', 'docs', 'evidence', 'generalization-phase2-proof-2026-12-01.json');
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-generalization-proof-'));
const DB = path.join(TMP, 'wora-os.db');
const WORKSPACE_ROOT = path.join(TMP, 'workspace');
const WORKSPACE_ID = 'wora-generalization-proof';
const TSX = process.env['WORA_TSX_CLI'] ?? path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
const gitCommit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: path.resolve(process.cwd(), '..'), encoding: 'utf8' }).trim(); } catch { return 'unrecorded'; } })();

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = DB;
process.env['WORA_WORKSPACE'] = WORKSPACE_ROOT;
process.env['WORA_OS_WORKSPACE_ID'] = WORKSPACE_ID;
process.env['WORA_TZ'] = 'UTC';
mkdirSync(WORKSPACE_ROOT, { recursive: true });

const { GENERALIZATION_OBJECTIVE_TITLE, GENERALIZATION_MILESTONE_TITLE, generalizationSnapshot } = await import('../os/generalization-lab.js');
const { registerMasterMission, getMasterMission, missionRuntimeSnapshot } = await import('../os/mission-runtime.js');
const { selfImprovementSnapshot } = await import('../os/self-improvement.js');
const { getOsDb } = await import('../os/db.js');
const { redactSecrets } = await import('../os/secrets.js');

const master = registerMasterMission(WORKSPACE_ID, {
  key: 'wora-generalization-proof', title: 'WORA Personal — Generalization and Self-Discovered Intelligence',
  status: 'active', phase: 'generalization and self-discovered intelligence',
  objective: 'Discover reusable representations and learning mechanisms that transfer across procedurally generated problem families.',
  objectives: [{
    title: GENERALIZATION_OBJECTIVE_TITLE,
    description: 'Procedural cross-domain generalization, continual learning, retention and independent evaluation.',
    priority: 220,
    milestones: [{ title: GENERALIZATION_MILESTONE_TITLE, acceptance: ['Procedural hidden tasks are generated independently', 'The candidate beats fixed search', 'Cross-domain reuse and retention are measured'] }],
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
const add = (id: string, passed: boolean, evidence: string) => assertions.push({ id, passed, evidence: evidence.slice(0, 1_400) });

let worker = startWorker();
const firstPid = worker.pid;
const firstLog = worker.log;
let restarts: Array<{ pid: number; nowMs: number | null; at: string }> = [];
let firstCycleAt = 0;
let cyclesAfterFirst = 0;
let cyclesAfterCooldownAttempt = 0;
try {
  await waitFor(() => {
    const candidates = snapshot()['candidates'] as Array<{ key: string; status: string }>;
    return candidates.some((candidate) => candidate.key === 'generalization.phase2.v1' && terminal.has(candidate.status));
  }, 'the first procedural generalization cycle', 10 * 60_000);
  firstCycleAt = Date.now();
  const first = snapshot();
  add('worker-seeded-from-master', (first['candidates'] as Array<{ key: string; status: string }>).some((candidate) => candidate.key === 'generalization.phase2.v1'), 'the worker created the initial candidate from the active master objective; the proof did not register it');
  cyclesAfterFirst = (first['cycles'] as unknown[]).length;
  add('first-cycle-ran', cyclesAfterFirst === 1, `cycles=${cyclesAfterFirst}`);
  await stopWorker(worker);

  // A normal-clock restart must not execute the cooled-down follow-up.
  const normal = startWorker();
  worker = normal;
  restarts.push({ pid: normal.pid, nowMs: null, at: new Date().toISOString() });
  await new Promise((resolve) => setTimeout(resolve, 4_000));
  cyclesAfterCooldownAttempt = (snapshot()['cycles'] as unknown[]).length;
  add('no-second-cycle-before-cooldown', cyclesAfterCooldownAttempt === 1, `cycles=${cyclesAfterCooldownAttempt}`);
  await stopWorker(worker);

  // The injected clock makes the persisted follow-up available without waiting an hour.
  const future = startWorker(firstCycleAt + 2 * 60 * 60_000);
  worker = future;
  restarts.push({ pid: future.pid, nowMs: firstCycleAt + 2 * 60 * 60_000, at: new Date().toISOString() });
  await waitFor(() => (snapshot()['cycles'] as unknown[]).length >= 2, 'the automatic follow-up after the injected clock', 10 * 60_000);
  add('continued-automatically-after-cooldown', (snapshot()['cycles'] as unknown[]).length === 2, `cycles=${(snapshot()['cycles'] as unknown[]).length}`);
} finally {
  await stopWorker(worker);
}

const finalSnapshot = snapshot();
const candidates = finalSnapshot['candidates'] as Array<{
  key: string; status: string; focus?: string; availableAt: string;
  result?: { status: string; metrics: { baseline: Record<string, number>; candidate: Record<string, number> }; checks: Array<{ id: string; status: string; evidence: string }>; verification: { status: string } } | null;
}>;
const cycles = finalSnapshot['cycles'] as Array<Record<string, unknown>>;
const firstCycle = cycles.find((item) => String(item['candidateKey'] ?? '') === 'generalization.phase2.v1') ?? cycles[0] ?? {};
const secondCycle = cycles.find((item) => String(item['candidateKey'] ?? '').startsWith('generalization.continual-adaptation')) ?? cycles[1] ?? {};
const evidence = (firstCycle['evidence'] ?? {}) as Record<string, unknown>;
const metrics = (firstCycle['metrics'] as { candidate?: Record<string, number>; baseline?: Record<string, number> } | undefined) ?? {};
const candidate = metrics.candidate ?? {};
const baseline = metrics.baseline ?? {};
const checks = (firstCycle['checks'] ?? []) as Array<{ id: string; status: string; evidence: string }>;
const check = (id: string) => checks.find((item) => item.id === id);
const discovered = (evidence['discovered'] ?? {}) as { representations?: Array<{ label: string; support: number; domains: string[] }> };
const followUp = candidates.find((item) => item.status === 'pending' && item.key.startsWith('generalization.continual-adaptation'));

add('first-cycle-accepted', firstCycle['status'] === 'accepted', String(firstCycle['status']));
add('candidate-beats-fixed', (candidate['hiddenSolved'] ?? 0) > (baseline['hiddenSolved'] ?? 0), `candidate=${candidate['hiddenSolved']} fixed=${baseline['hiddenSolved']}`);
add('deep-transfer-beats-fixed', (candidate['deepSolved'] ?? 0) > (baseline['deepSolved'] ?? 0), `candidate=${candidate['deepSolved']} fixed=${baseline['deepSolved']}`);
add('cross-domain-transfer', (candidate['crossDomainTransferSolved'] ?? 0) > 0, `correct=${candidate['crossDomainTransferSolved']} uses=${candidate['crossDomainTransfers']}`);
add('abstention', check('abstention')?.status === 'passed', check('abstention')?.evidence ?? 'missing');
add('retention', check('retention')?.status === 'passed', check('retention')?.evidence ?? 'missing');
add('reproducible', check('reproducible')?.status === 'passed', check('reproducible')?.evidence ?? 'missing');
add('procedural-seeds', check('procedural-seeds')?.status === 'passed', check('procedural-seeds')?.evidence ?? 'missing');
add('no-test-leakage', check('no-test-leakage')?.status === 'passed', check('no-test-leakage')?.evidence ?? 'missing');
add('independent-verification', (firstCycle['verification'] as { status?: string } | undefined)?.status === 'passed', String((firstCycle['verification'] as { status?: string } | undefined)?.status));
add('representations-discovered', (discovered.representations ?? []).length > 0, (discovered.representations ?? []).map((item) => `${item.label}:${item.support}`).join('; '));
add('second-cycle-accepted', secondCycle['status'] === 'accepted', String(secondCycle['status']));
add('two-cycles', cycles.length === 2, `cycles=${cycles.length}`);
add('follow-up-scheduled', Boolean(followUp && Date.parse(followUp.availableAt) > Date.now()), followUp ? `${followUp.key} at ${followUp.availableAt}` : 'missing');
add('worker-restarted-twice', restarts.length === 2 && restarts.every((restart) => restart.pid !== firstPid), JSON.stringify(restarts));

const runtime = missionRuntimeSnapshot(WORKSPACE_ID, master.id);
const objective = runtime.objectives.find((item) => item.title === GENERALIZATION_OBJECTIVE_TITLE);
const milestone = runtime.milestones.find((item) => item.title === GENERALIZATION_MILESTONE_TITLE);
add('master-active', getMasterMission(WORKSPACE_ID, master.id)?.status === 'active', `status=${getMasterMission(WORKSPACE_ID, master.id)?.status}`);
add('master-objective-active', objective?.status === 'active', `status=${objective?.status}`);
add('master-milestone-completed', milestone?.status === 'completed', `status=${milestone?.status}`);
add('master-event-recorded', runtime.events.some((event) => event.event === 'generalization.evaluated'), 'generalization.evaluated event');

const integrity = String((getOsDb().prepare('PRAGMA integrity_check').get() as Record<string, unknown>)['integrity_check'] ?? '');
add('database-integrity', integrity === 'ok', integrity);
const dirty = (() => { try { return execFileSync('git', ['status', '--porcelain'], { cwd: path.resolve(process.cwd(), '..'), encoding: 'utf8' }).trim().length > 0; } catch { return true; } })();
const serialized = JSON.stringify({ finalSnapshot, runtime, generalization: generalizationSnapshot(WORKSPACE_ID), log: `${firstLog.join('')}${worker.log.join('')}` });
add('no-secret-patterns', !/gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{20,}/u.test(serialized), 'no credential signatures in evidence');

const report = {
  schemaVersion: '1.0', kind: 'wora-generalization-phase2-proof', generatedAt: new Date().toISOString(), commit: gitCommit, dirty,
  workspaceId: WORKSPACE_ID, database: DB, worker: { firstPid, restarts, intervalMs: 1_000, injectedClock: firstCycleAt + 2 * 60 * 60_000 },
  master: { id: master.id, status: getMasterMission(WORKSPACE_ID, master.id)?.status, objective, milestone },
  firstCycle, secondCycle, candidates, cycles, followUp: followUp ?? null,
  failedHypotheses: [
    { id: 'spurious-macro-library', status: 'revised', description: 'An early schema library learned spurious fragments from small development sets and underperformed fixed search.', resolution: 'Development tasks now use five examples plus a held-out validation split; library fragments are learned only when they pass validation. The fixed-search baseline was not weakened.' },
    { id: 'ambiguous-equal-inputs', status: 'handled', description: 'Tasks whose development inputs are all identical cannot distinguish competing programs.', resolution: 'The learner abstains instead of guessing; the ambiguous task expects abstention and is counted separately.' },
    { id: 'negative-transfer', status: 'measured', description: 'One cross-domain fragment use was wrong across the five procedural seeds.', resolution: 'The failure is recorded, bounded in the acceptance check, and reported in metrics rather than hidden.' },
  ],
  assertions, allPassed: assertions.every((assertion) => assertion.passed),
  limitations: [
    'Two worker cycles are a bounded proof, not sustained autonomy.',
    'Domains share a numeric feature interface; this is feature-schema transfer, not full natural-language or perceptual transfer.',
    'The operator library is supplied; the reusable fragments and parameters are discovered.',
    'The follow-up is persisted with a one-hour cooldown; the proof injects a future clock instead of waiting.',
    'No model, paid provider, deployment or production database was used.',
  ],
  logTail: redactSecrets(`${firstLog.join('')}${worker.log.join('')}`).value.slice(-20_000),
};
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ out: OUT, allPassed: report.allPassed, commit: gitCommit, assertions, metrics: { candidate, baseline }, followUp: report.followUp }, null, 2));
if (!report.allPassed) process.exitCode = 1;
