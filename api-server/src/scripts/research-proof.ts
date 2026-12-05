/**
 * WORA Personal — real autonomous research proof.
 *
 * Runs three public-source research cycles through the real os-worker process,
 * kills and restarts the worker after the first experiment, and records the
 * dossiers, experiments, independent verification, follow-up selection and
 * measured quality report. It does not call a paid provider or deploy anything.
 */
import { createHash } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface Options {
  cycles: number;
  out: string;
  keep: boolean;
  disableProviders: string;
  timeoutMs: number;
}

function parseArgs(argv: string[]): Options {
  const value = (name: string, fallback: string): string => {
    const index = argv.indexOf(name);
    return index >= 0 && argv[index + 1] ? argv[index + 1]! : fallback;
  };
  return {
    cycles: Math.max(1, Math.min(5, Number(value('--cycles', '3')) || 3)),
    out: value('--out', path.resolve(process.cwd(), '..', 'docs', 'evidence', `research-proof-${new Date().toISOString().slice(0, 10)}.json`)),
    keep: argv.includes('--keep'),
    disableProviders: value('--disable-providers', 'datacite,patents,stackexchange,hackernews'),
    timeoutMs: Math.max(60_000, Number(value('--timeout-ms', '900000')) || 900_000),
  };
}

const options = parseArgs(process.argv.slice(2));
const TMP = mkdtempSync(path.join(os.tmpdir(), 'wora-research-proof-'));
const DB_PATH = path.join(TMP, 'wora.db');
const WORKSPACE = path.join(TMP, 'workspace');
const LOG_DIR = path.join(TMP, 'logs');
const WORKSPACE_ID = 'wora-research-proof';
const startedAt = new Date().toISOString();
const startedMs = Date.now();
mkdirSync(WORKSPACE, { recursive: true });
mkdirSync(LOG_DIR, { recursive: true });
mkdirSync(path.dirname(options.out), { recursive: true });

process.env['NODE_ENV'] = 'production';
process.env['WORA_OS_DB'] = DB_PATH;
process.env['WORA_WORKSPACE'] = WORKSPACE;
process.env['WORA_RUNTIME_ROOT'] = path.join(TMP, 'runtime');
process.env['AUTH_SECRET'] = 'research-proof-secret-0123456789abcdef0123456789abcdef';
process.env['WORA_OS_WORKSPACE_ID'] = WORKSPACE_ID;
process.env['WORA_SEARCH_DISABLED'] = options.disableProviders;

const tsx = path.join(process.cwd(), 'node_modules', '.bin', 'tsx');
const workerStarts: Array<{ pid: number; at: string; reason: string }> = [];
const workerRestarts: Array<{ oldPid: number; newPid: number; at: string }> = [];
let worker: ChildProcess | null = null;
let workerLog = '';

function startWorker(reason: string): void {
  const logPath = path.join(LOG_DIR, `worker-${workerStarts.length + 1}.log`);
  const stream = createWriteStream(logPath, { flags: 'a' });
  worker = spawn(tsx, ['src/scripts/os-worker.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, WORA_OS_WORKER_INTERVAL_MS: '5000', WORA_OS_WORKSPACE_ID: WORKSPACE_ID },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  worker.stdout?.pipe(stream);
  worker.stderr?.pipe(stream);
  workerStarts.push({ pid: worker.pid ?? 0, at: new Date().toISOString(), reason });
  worker.once('exit', (code, signal) => {
    workerLog += `worker pid=${worker?.pid ?? 0} exited code=${code ?? 'null'} signal=${signal ?? 'null'}\n`;
  });
}

async function stopWorker(): Promise<void> {
  const current = worker;
  if (!current || current.exitCode !== null) return;
  const pid = current.pid ?? 0;
  try { process.kill(-(current.pid ?? 0), 'SIGKILL'); } catch { current.kill('SIGKILL'); }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 5_000);
    current.once('exit', () => { clearTimeout(timer); resolve(); });
  });
  workerLog += `worker pid=${pid} killed with SIGKILL\n`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fileDigest(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

async function main(): Promise<void> {
  const dbModule = await import('../os/db.js');
  const autonomy = await import('../os/autonomy.js');
  const { listResearchDossiers, getResearchDossier } = await import('../os/research-engine.js');
  const { listExperiments } = await import('../os/experiment.js');
  const { buildResearchQualityReport } = await import('../os/research-quality.js');
  const { getOsDb } = dbModule;

  const db = getOsDb();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO os_master_missions
    (id, workspace_id, mission_key, title, objective, version, status, phase, budget_usd_month, created_by, created_at, updated_at)
    VALUES (?, ?, 'research-proof', ?, ?, 1, 'active', 'research', 0, 'proof', ?, ?)`)
    .run('mm_research_proof', WORKSPACE_ID, 'Autonomous research proof',
      'autonomous research agents source verification reproducibility evaluation',
      now, now);
  autonomy.setAutonomyEnabled(WORKSPACE_ID, true, 'proof', 'research proof enable', { maxDaily: 6, cooldownMs: 60_000, maxActive: 1 });

  startWorker('initial');
  let restarted = false;
  const deadline = Date.now() + options.timeoutMs;
  while (Date.now() < deadline) {
    await sleep(3_000);
    const experiments = listExperiments(WORKSPACE_ID, 100);
    if (!restarted && experiments.length >= 1) {
      const oldPid = worker?.pid ?? 0;
      await stopWorker();
      await sleep(2_000);
      startWorker('after first completed experiment');
      workerRestarts.push({ oldPid, newPid: worker?.pid ?? 0, at: new Date().toISOString() });
      restarted = true;
    }
    if (experiments.length >= options.cycles) break;
    console.log(JSON.stringify({ event: 'proof.progress', experiments: experiments.length, dossiers: listResearchDossiers(WORKSPACE_ID, 100).length, nextTickAt: autonomy.getAutonomyState(WORKSPACE_ID).nextTickAt }));
  }
  await stopWorker();

  const dossiers = listResearchDossiers(WORKSPACE_ID, 100)
    .map((summary) => getResearchDossier(WORKSPACE_ID, summary.id))
    .filter((dossier): dossier is NonNullable<typeof dossier> => Boolean(dossier));
  const experiments = listExperiments(WORKSPACE_ID, 100);
  const discoveries = autonomy.listDiscoveries(WORKSPACE_ID, 100);
  const followUps = discoveries.filter((discovery) => discovery.createdBy === 'research-follow-up');
  const quality = buildResearchQualityReport(WORKSPACE_ID);
  const integrity = (db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined)?.integrity_check ?? 'unknown';

  const assertions = [
    { id: 'three-research-cycles', passed: experiments.length >= options.cycles, evidence: `${experiments.length} experiment(s)` },
    { id: 'multiple-public-sources', passed: dossiers.length > 0 && dossiers.every((dossier) => dossier.sources.length >= 2), evidence: dossiers.map((dossier) => dossier.sources.length).join(', ') },
    { id: 'traceable-claims', passed: quality.claims.total > 0 && quality.claims.traceabilityRate === 1, evidence: `${quality.claims.traceable}/${quality.claims.total}` },
    { id: 'independent-verification', passed: experiments.length > 0 && experiments.every((experiment) => experiment.verification?.status === 'passed'), evidence: experiments.map((experiment) => experiment.verification?.status ?? 'missing').join(', ') },
    { id: 'follow-up-proposed', passed: followUps.length >= 1, evidence: `${followUps.length} follow-up discovery(ies)` },
    { id: 'follow-up-selected', passed: quality.followUp.selected >= 1, evidence: `${quality.followUp.selected}/${quality.followUp.proposed}` },
    { id: 'worker-restarted', passed: workerRestarts.length >= 1, evidence: JSON.stringify(workerRestarts) },
    { id: 'database-integrity', passed: integrity === 'ok', evidence: integrity },
    { id: 'quality-report-verified', passed: quality.status === 'verified', evidence: quality.status },
  ];

  const evidence = {
    schemaVersion: '1.0',
    kind: 'wora-autonomous-research-proof',
    startedAt,
    completedAt: new Date().toISOString(),
    elapsedMs: Date.now() - startedMs,
    workspaceId: WORKSPACE_ID,
    options,
    runtime: { node: process.version, platform: process.platform, pid: process.pid, provider: 'public-search-apis', paidProviderCalls: 0 },
    worker: { starts: workerStarts, restarts: workerRestarts, logTail: workerLog.split('\n').slice(-20) },
    autonomy: autonomy.getAutonomyState(WORKSPACE_ID),
    counts: {
      dossiers: dossiers.length,
      experiments: experiments.length,
      followUps: followUps.length,
      discoveries: discoveries.length,
      missions: Number((db.prepare('SELECT COUNT(*) AS n FROM os_missions WHERE workspace_id = ?').get(WORKSPACE_ID) as { n?: number } | undefined)?.n ?? 0),
    },
    dossiers: dossiers.map((dossier) => ({
      id: dossier.id, objective: dossier.objective, status: dossier.status, missionId: dossier.missionId,
      questions: dossier.questions.map((question) => ({ id: question.id, question: question.question })),
      sources: dossier.sources.map((source) => ({
        citation: source.citation, title: source.title, url: source.url, host: source.host, status: source.status,
        digest: source.digest, credibility: source.credibility, sourceType: source.sourceType, publishedAt: source.publishedAt,
      })),
      claims: dossier.claims.map((claim) => ({ citation: claim.citation, statement: claim.statement, sourceUrl: claim.sourceUrl, stance: claim.stance, confidence: claim.confidence })),
      contradictions: dossier.contradictions,
      unansweredQuestionIds: dossier.unansweredQuestionIds,
      analysis: dossier.analysis ? { source: dossier.analysis.source, provider: dossier.analysis.provider, model: dossier.analysis.model, fallbackReason: dossier.analysis.fallbackReason, knowledgeGaps: dossier.analysis.knowledgeGaps, nextExperiments: dossier.analysis.nextExperiments } : null,
      sourceDiscovery: dossier.sourceDiscovery ? {
        queries: dossier.sourceDiscovery.queries,
        providers: dossier.sourceDiscovery.providers.map((provider) => ({ id: provider.id, configured: provider.configured, requiresKey: provider.requiresKey })),
        attempts: dossier.sourceDiscovery.attempts,
        selected: dossier.sourceDiscovery.selected.map((source) => source.url),
        limitations: dossier.sourceDiscovery.limitations,
      } : null,
      reportMarkdown: dossier.reportMarkdown,
    })),
    experiments: experiments.map((experiment) => ({
      id: experiment.id, dossierId: experiment.dossierId, missionId: experiment.missionId, result: experiment.result,
      question: experiment.question, hypothesis: experiment.hypothesis, design: experiment.design, metrics: experiment.metrics,
      verification: experiment.verification, followUp: experiment.followUp,
      reproducible: experiment.reproducible, limitations: experiment.limitations, evidence: experiment.evidence,
    })),
    followUpDiscoveries: followUps.map((discovery) => ({
      id: discovery.id, objective: discovery.objective, status: discovery.status, createdBy: discovery.createdBy,
      sourceCount: discovery.sources.length, missionId: discovery.missionId, rationale: discovery.rationale,
    })),
    quality,
    database: { path: DB_PATH, bytes: existsSync(DB_PATH) ? statSync(DB_PATH).size : 0, digest: existsSync(DB_PATH) ? fileDigest(DB_PATH) : null, integrity },
    assertions,
    limitations: [
      'The research question is selected from public search results and persisted capability gaps; it is not a human-curated protocol.',
      'Source retrieval and extraction are deterministic. No model was configured, so analysis falls back to labelled deterministic extraction.',
      'The citation-coverage ablation is post-hoc over captured evidence and has no holdout split; it is not a causal study.',
      'Three cycles are a bounded operational proof, not a long-duration reliability soak.',
      'No paid provider, GPU, purchase, deployment or private-account access was used.',
    ],
  };
  const redacted = (await import('../os/secrets.js')).redactSecrets(evidence).value;
  writeFileSync(options.out, `${JSON.stringify(redacted, null, 2)}\n`);
  console.log(JSON.stringify({ out: options.out, elapsedMs: evidence.elapsedMs, counts: evidence.counts, quality: { status: quality.status, sources: quality.sources, claims: quality.claims, experiments: quality.experiments, followUp: quality.followUp }, assertions }, null, 2));
  if (!options.keep) rmSync(TMP, { recursive: true, force: true });
  else console.log(`Kept temporary database: ${DB_PATH}`);
  if (assertions.some((assertion) => !assertion.passed)) process.exitCode = 1;
}

main().catch(async (error) => {
  await stopWorker();
  console.error(error);
  if (!options.keep) rmSync(TMP, { recursive: true, force: true });
  process.exit(1);
});
