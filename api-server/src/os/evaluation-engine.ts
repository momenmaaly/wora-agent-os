/**
 * WORA Personal — reproducible mission and system evaluation.
 *
 * Scores are derived from persisted execution evidence, never from the model's
 * self-report. Failures are classified and written to the knowledge ledger so a
 * later mission can avoid repeating a known failed approach.
 */
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { getMissionDetail } from './orchestrator.js';
import { listResearchDossiers, getResearchDossier } from './research-engine.js';
import { listExperiments } from './experiment.js';
import { listEngineeringCycles } from './engineering.js';
import { getAiUsageSummary } from './usage.js';
import { listStagingPromotions } from './staging.js';
import { listBenchmarkRuns } from './benchmarks.js';
import { knowledgeSnapshot, recordKnowledge } from './knowledge.js';
import { redactSecrets } from './secrets.js';

export const EVALUATION_SCHEMA_VERSION = '1.0';

export type FailureClass = 'model' | 'infrastructure' | 'tool' | 'verification' | 'policy' | 'unknown';
export interface EvaluationDimension { score: number; evidence: string }
export interface ClassifiedFailure {
  taskId: string | null;
  runId: string | null;
  classification: FailureClass;
  message: string;
  lesson: string;
}
export interface MissionEvaluation {
  schemaVersion: typeof EVALUATION_SCHEMA_VERSION;
  id: string;
  version: number;
  workspaceId: string;
  missionId: string;
  objective: string;
  missionStatus: string;
  outcomeStatus: string;
  dimensions: Record<'completion' | 'toolExecution' | 'verification' | 'evidence' | 'runtime', EvaluationDimension>;
  overall: number;
  failures: ClassifiedFailure[];
  artifacts: Array<{ id: string; kind: string; name: string }>;
  limitations: string[];
  createdAt: string;
}

export interface SystemEvaluation {
  schemaVersion: typeof EVALUATION_SCHEMA_VERSION;
  id: string;
  version: number;
  workspaceId: string;
  dimensions: Record<'research' | 'engineering' | 'missions' | 'knowledge' | 'benchmarks', EvaluationDimension>;
  overall: number;
  counts: Record<string, number>;
  evidence: Record<string, unknown>;
  limitations: string[];
  createdAt: string;
}

function bounded(value: number): number { return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)); }
function average(values: number[]): number { return values.length ? bounded(values.reduce((sum, value) => sum + value, 0) / values.length) : 0; }

export function classifyFailure(message: string): { classification: FailureClass; lesson: string } {
  const text = message.toLowerCase();
  if (/provider|model|completion|json|schema|token|prompt|reasoning/u.test(text)) {
    return { classification: 'model', lesson: 'Model output or provider behavior failed; validate structured output and retry with a bounded fallback.' };
  }
  if (/timeout|timed out|econn|enotfound|dns|network|http 5|socket|browser|chromium|nav|tls/u.test(text)) {
    return { classification: 'infrastructure', lesson: 'Infrastructure or network dependency failed; retry with a reachable source or record the external blocker.' };
  }
  if (/approval|permission|forbidden|policy|governance|blocked/u.test(text)) {
    return { classification: 'policy', lesson: 'Execution was blocked by a policy or approval boundary; do not bypass it.' };
  }
  if (/verif|outcome|evidence|acceptance/u.test(text)) {
    return { classification: 'verification', lesson: 'The task ran but its outcome was not independently verified; strengthen the acceptance evidence.' };
  }
  if (/tool|fetch|read|parse|extract|argument|input/u.test(text)) {
    return { classification: 'tool', lesson: 'Tool invocation or input handling failed; correct the tool input before retrying.' };
  }
  return { classification: 'unknown', lesson: 'Failure cause is not established from the persisted evidence; inspect the run before retrying.' };
}

function persistArtifact(workspaceId: string, missionId: string | null, name: string, kind: string, value: unknown): string {
  const id = newId('eva');
  getOsDb().prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, missionId, workspaceId, name, kind, JSON.stringify(redactSecrets(value).value), nowIso());
  return id;
}

export function evaluateMission(input: { workspaceId: string; missionId: string; actor?: string }): MissionEvaluation {
  const detail = getMissionDetail(input.workspaceId, input.missionId);
  if (!detail) throw new Error('Mission not found');
  const tasks = detail.tasks as Array<{
    id: string; status: string; startedAt?: string | null; finishedAt?: string | null;
    runs: Array<{ id: string; status: string; startedAt?: string | null; finishedAt?: string | null; evidence?: unknown; issues?: string[]; summary?: string | null }>;
  }>;
  const runs = tasks.flatMap((task) => task.runs.map((run) => ({ taskId: task.id, ...run })));
  const completedTasks = tasks.filter((task) => task.status === 'completed').length;
  const successfulRuns = runs.filter((run) => run.status === 'completed' || run.status === 'succeeded').length;
  const evidenceEntries = runs.reduce((sum, run) => sum + (Array.isArray(run.evidence) ? run.evidence.length : 0), 0);
  const failures: ClassifiedFailure[] = [];
  for (const task of tasks) {
    for (const run of task.runs) {
      const issues = Array.isArray(run.issues) ? run.issues.filter((issue) => typeof issue === 'string' && issue.trim()) : [];
      if (run.status === 'completed' || run.status === 'succeeded') continue;
      const message = (issues.join('; ') || run.summary || `run status ${run.status}`).slice(0, 800);
      const { classification, lesson } = classifyFailure(message);
      failures.push({ taskId: task.id, runId: run.id, classification, message, lesson });
    }
  }
  const started = tasks.map((task) => task.startedAt).filter(Boolean).map((value) => Date.parse(String(value))).filter(Number.isFinite);
  const finished = tasks.map((task) => task.finishedAt).filter(Boolean).map((value) => Date.parse(String(value))).filter(Number.isFinite);
  const durationMs = started.length && finished.length ? Math.max(0, Math.max(...finished) - Math.min(...started)) : null;
  const verificationScore = detail.outcomeStatus === 'verified' ? 1 : detail.outcomeStatus === 'unverified' ? 0.35 : 0.1;
  const dimensions: MissionEvaluation['dimensions'] = {
    completion: { score: tasks.length ? completedTasks / tasks.length : 0, evidence: `${completedTasks}/${tasks.length} tasks completed` },
    toolExecution: { score: runs.length ? successfulRuns / runs.length : 0, evidence: `${successfulRuns}/${runs.length} runs completed` },
    verification: { score: verificationScore, evidence: `outcomeStatus=${detail.outcomeStatus}` },
    evidence: { score: bounded(Math.min(1, evidenceEntries / Math.max(1, tasks.length * 2))), evidence: `${evidenceEntries} evidence entries across ${tasks.length} tasks` },
    runtime: { score: durationMs === null ? 0.3 : bounded(1 - Math.min(1, durationMs / (30 * 60_000))), evidence: durationMs === null ? 'duration unavailable' : `${durationMs} ms end-to-end` },
  };
  const overall = average(Object.values(dimensions).map((dimension) => dimension.score));
  const versionRow = getOsDb().prepare("SELECT COUNT(*) AS n FROM os_artifacts WHERE workspace_id = ? AND kind = 'mission-evaluation' AND name LIKE ?").get(input.workspaceId, `evaluation:${input.missionId}:v%`) as { n: number };
  const version = Number(versionRow.n) + 1;
  const id = newId('mev');
  const evaluation: MissionEvaluation = {
    schemaVersion: EVALUATION_SCHEMA_VERSION, id, version, workspaceId: input.workspaceId,
    missionId: input.missionId, objective: detail.objective, missionStatus: detail.status, outcomeStatus: detail.outcomeStatus,
    dimensions, overall: Number(overall.toFixed(4)), failures, artifacts: detail.artifacts.map((artifact) => ({ id: String(artifact.id), kind: String(artifact.kind), name: String(artifact.name) })),
    limitations: [
      'Scores measure persisted execution evidence, not scientific truth or product value.',
      'A verified mission can still contain an incorrect premise; verification is bounded to the stated acceptance criteria.',
      'Duration is a simple wall-clock signal and is not a cost or efficiency benchmark.',
    ], createdAt: nowIso(),
  };
  persistArtifact(input.workspaceId, input.missionId, `evaluation:${input.missionId}:v${version}`, 'mission-evaluation', evaluation);
  for (const failure of failures) {
    try {
      recordKnowledge({
        workspaceId: input.workspaceId, kind: 'failed_approach',
        title: `mission-failure:${input.missionId}:${failure.taskId ?? 'task'}:${failure.classification}`,
        content: `Mission ${input.missionId} failed a ${failure.classification} path: ${failure.message}. Lesson: ${failure.lesson}`,
        provenance: `evaluation-engine:${input.missionId}`, relatedType: 'mission-failure',
        relatedId: `${input.missionId}:${failure.runId ?? failure.taskId ?? 'unknown'}`,
        confidence: 0.6, evidence: { missionId: input.missionId, taskId: failure.taskId, runId: failure.runId, classification: failure.classification, message: failure.message },
        actor: input.actor ?? 'evaluation',
      });
    } catch { /* failure learning is additive; evaluation remains valid */ }
  }
  audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor ?? 'evaluation', action: 'evaluation.mission', subject: input.missionId, detail: { overall: evaluation.overall, failures: failures.length, version } });
  return evaluation;
}

export function listMissionEvaluations(workspaceId: string, missionId?: string, limit = 50): MissionEvaluation[] {
  const rows = missionId
    ? getOsDb().prepare("SELECT content FROM os_artifacts WHERE workspace_id = ? AND kind = 'mission-evaluation' AND name LIKE ? ORDER BY created_at DESC LIMIT ?").all(workspaceId, `evaluation:${missionId}:v%`, limit)
    : getOsDb().prepare("SELECT content FROM os_artifacts WHERE workspace_id = ? AND kind = 'mission-evaluation' ORDER BY created_at DESC LIMIT ?").all(workspaceId, limit);
  return (rows as Array<{ content: string }>).map((row) => parseJson<MissionEvaluation | null>(row.content, null)).filter((item): item is MissionEvaluation => Boolean(item));
}

export function evaluateSystem(workspaceId: string, actor = 'evaluation'): SystemEvaluation {
  const db = getOsDb();
  const missionRows = db.prepare('SELECT status, outcome_status, COUNT(*) AS n FROM os_missions WHERE workspace_id = ? GROUP BY status, outcome_status').all(workspaceId) as Array<{ status: string; outcome_status: string | null; n: number }>;
  const missionTotal = missionRows.reduce((sum, row) => sum + Number(row.n), 0);
  const missionCompleted = missionRows.filter((row) => row.status === 'completed').reduce((sum, row) => sum + Number(row.n), 0);
  const missionVerified = missionRows.filter((row) => row.outcome_status === 'verified').reduce((sum, row) => sum + Number(row.n), 0);
  // A degraded mission finished on a plan no model chose. It is not a clean
  // completion and must never be counted as one in a summary.
  const missionDegraded = missionRows.filter((row) => row.outcome_status === 'degraded').reduce((sum, row) => sum + Number(row.n), 0);
  const missionCleanCompleted = missionRows.filter((row) => row.status === 'completed' && row.outcome_status !== 'degraded').reduce((sum, row) => sum + Number(row.n), 0);
  const dossiers = listResearchDossiers(workspaceId, 100);
  const dossierDetails = dossiers.slice(0, 20).map((dossier) => getResearchDossier(workspaceId, dossier.id)).filter((dossier): dossier is NonNullable<typeof dossier> => Boolean(dossier));
  const sourceScores = dossierDetails.flatMap((dossier) => dossier.sources.map((source) => source.credibility.score / 100));
  const researchScore = average([
    dossiers.length ? bounded(dossiers.filter((dossier) => dossier.status !== 'failed').length / dossiers.length) : 0,
    dossierDetails.length ? average(sourceScores) : 0,
    dossierDetails.length ? bounded(dossierDetails.filter((dossier) => dossier.analysis?.source === 'model').length / dossierDetails.length) : 0,
  ]);
  const experiments = listExperiments(workspaceId, 100);
  const cycles = listEngineeringCycles(workspaceId, 100);
  const benchmarkRuns = listBenchmarkRuns(workspaceId, 20);
  const engineeringScore = average([
    cycles.length ? bounded(cycles.filter((cycle) => cycle.status !== 'failed').length / cycles.length) : 0,
    cycles.filter((cycle) => cycle.benchmark?.comparison).length ? bounded(cycles.filter((cycle) => cycle.benchmark?.comparison?.passed).length / Math.max(1, cycles.filter((cycle) => cycle.benchmark?.comparison).length)) : 0,
  ]);
  const latestBenchmark = benchmarkRuns[0];
  const knowledge = knowledgeSnapshot(workspaceId);
  const usage = getAiUsageSummary(30, workspaceId);
  const staging = listStagingPromotions(workspaceId, 20);
  const dimensions: SystemEvaluation['dimensions'] = {
    research: { score: researchScore, evidence: `${dossiers.length} dossiers; ${experiments.length} experiments; ${dossierDetails.filter((dossier) => dossier.analysis?.source === 'model').length}/${dossierDetails.length} recent dossiers with accepted model analysis` },
    engineering: { score: engineeringScore, evidence: `${cycles.length} cycles; ${cycles.filter((cycle) => cycle.status === 'verified-candidate' || cycle.status === 'pr-opened').length} verified; ${cycles.filter((cycle) => cycle.benchmark?.comparison?.passed).length} benchmarked pass` },
    missions: { score: average([missionTotal ? missionCleanCompleted / missionTotal : 0, missionTotal ? missionVerified / missionTotal : 0]), evidence: `${missionCleanCompleted}/${missionTotal} completed cleanly; ${missionDegraded} degraded (fallback plan); ${missionVerified}/${missionTotal} verified` },
    knowledge: { score: bounded(Math.min(1, (Object.values(knowledge.counts).reduce((sum, count) => sum + count, 0)) / 50)), evidence: JSON.stringify(knowledge.counts) },
    benchmarks: { score: latestBenchmark ? (latestBenchmark.summary.failed === 0 ? 1 : bounded(latestBenchmark.summary.passed / Math.max(1, latestBenchmark.summary.total))) : 0, evidence: latestBenchmark ? `${latestBenchmark.summary.passed}/${latestBenchmark.summary.total} fixtures; suite ${latestBenchmark.suiteVersion}` : 'no benchmark run recorded' },
  };
  const overall = average(Object.values(dimensions).map((dimension) => dimension.score));
  const versionRow = db.prepare("SELECT COUNT(*) AS n FROM os_artifacts WHERE workspace_id = ? AND kind = 'system-evaluation'").get(workspaceId) as { n: number };
  const version = Number(versionRow.n) + 1;
  const evaluation: SystemEvaluation = {
    schemaVersion: EVALUATION_SCHEMA_VERSION, id: newId('sev'), version, workspaceId, dimensions, overall: Number(overall.toFixed(4)),
    counts: { missions: missionTotal, dossiers: dossiers.length, experiments: experiments.length, engineeringCycles: cycles.length, benchmarkRuns: benchmarkRuns.length, stagingPromotions: staging.length },
    evidence: { missionRows, knowledge: knowledge.counts, latestBenchmark: latestBenchmark ? { id: latestBenchmark.id, summary: latestBenchmark.summary, suiteVersion: latestBenchmark.suiteVersion, createdAt: latestBenchmark.createdAt } : null, costEffectiveness: usage.effectiveness, staging: staging.map((entry) => ({ id: entry.id, status: entry.status, cycleId: entry.cycleId })) },
    limitations: [
      'This is an operational scorecard, not proof of scientific or product superiority.',
      'Research source quality uses a deterministic host heuristic; it is not peer review.',
      'Engineering scores require a real benchmark comparison; an unbenchmarked code change is not counted as an improvement.',
      'Mission completion and verification are independent dimensions.',
      'Cost per verified mission is an estimate from text length and a static price catalog, not billing-grade.',
      'A staging promotion record proves canary and rollback control; it does not prove a live production deployment.',
    ], createdAt: nowIso(),
  };
  persistArtifact(workspaceId, null, `system-evaluation:v${version}`, 'system-evaluation', evaluation);
  audit(db, { workspaceId, actor, action: 'evaluation.system', subject: String(version), detail: { overall: evaluation.overall, dimensions: Object.fromEntries(Object.entries(dimensions).map(([key, value]) => [key, value.score])) } });
  return evaluation;
}

export function listSystemEvaluations(workspaceId: string, limit = 20): SystemEvaluation[] {
  const rows = getOsDb().prepare("SELECT content FROM os_artifacts WHERE workspace_id = ? AND kind = 'system-evaluation' ORDER BY created_at DESC LIMIT ?").all(workspaceId, limit) as Array<{ content: string }>;
  return rows.map((row) => parseJson<SystemEvaluation | null>(row.content, null)).filter((item): item is SystemEvaluation => Boolean(item));
}
