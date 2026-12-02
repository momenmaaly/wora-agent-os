/**
 * WORA Personal — evidence-backed self-inspection.
 *
 * The system inspects its own authorized repository and persisted scorecard,
 * then names specific weaknesses. A weakness is not an improvement until an
 * isolated change passes tests and a benchmark; this module only prioritises.
 */
import { getOsDb, newId, nowIso, audit } from './db.js';
import { inspectRepository, type RepositoryInspection } from './engineering-agent.js';
import { evaluateSystem, type SystemEvaluation } from './evaluation-engine.js';

export const SELF_INSPECTION_SCHEMA_VERSION = '1.0';

export interface Weakness {
  id: string;
  dimension: 'research' | 'engineering' | 'missions' | 'knowledge' | 'benchmarks' | 'repository';
  title: string;
  evidence: string[];
  severity: number;
  proposedObjective: string;
  successMetric: string;
}

export interface SelfInspection {
  schemaVersion: typeof SELF_INSPECTION_SCHEMA_VERSION;
  id: string;
  workspaceId: string;
  repoPath: string;
  inspection: Pick<RepositoryInspection, 'files' | 'sourceFiles' | 'testFiles' | 'docFiles' | 'languages' | 'testCommands' | 'todos' | 'largestFiles' | 'git' | 'limitations'>;
  evaluation: SystemEvaluation;
  weaknesses: Weakness[];
  strengths: string[];
  limitations: string[];
  createdAt: string;
}

function bounded(value: number): number { return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)); }

export async function inspectSelf(input: { workspaceId: string; repoPath: string; actor?: string }): Promise<SelfInspection> {
  const inspection = await inspectRepository(input);
  const evaluation = evaluateSystem(input.workspaceId, input.actor ?? 'self-inspection');
  const weaknesses: Weakness[] = [];
  const add = (weakness: Omit<Weakness, 'id'>) => weaknesses.push({ id: `weak_${newId('x').slice(-8)}`, ...weakness });
  const testRatio = inspection.sourceFiles ? inspection.testFiles / inspection.sourceFiles : 0;
  if (inspection.testFiles === 0 || testRatio < 0.15) add({ dimension: 'repository', title: 'Test coverage signal is weak', severity: bounded(1 - testRatio), evidence: [`${inspection.testFiles} test files for ${inspection.sourceFiles} source files`, `Detected commands: ${inspection.testCommands.join(', ') || 'none'}`], proposedObjective: 'Add targeted regression tests around the highest-risk untested module.', successMetric: 'At least one new executable regression test passes and covers the changed path.' });
  if (inspection.todos.length) add({ dimension: 'repository', title: 'Unresolved engineering markers exist', severity: bounded(Math.min(0.8, 0.2 + inspection.todos.length * 0.05)), evidence: inspection.todos.slice(0, 5).map((todo) => `${todo.path}:${todo.line} ${todo.text}`), proposedObjective: `Resolve the highest-risk engineering marker: ${inspection.todos[0]!.text.slice(0, 160)}`, successMetric: 'The marker is removed and a targeted regression test proves the changed behavior.' });
  if (evaluation.dimensions.research.score < 0.6) add({ dimension: 'research', title: 'Research evidence score is below the operating threshold', severity: bounded(1 - evaluation.dimensions.research.score), evidence: [evaluation.dimensions.research.evidence], proposedObjective: 'Run a multi-source research mission and accept only cited model analysis with source provenance.', successMetric: 'A new dossier has at least two readable sources, cited findings, and no fabricated citation.' });
  if (evaluation.dimensions.engineering.score < 0.6) add({ dimension: 'engineering', title: 'Engineering evidence is incomplete', severity: bounded(1 - evaluation.dimensions.engineering.score), evidence: [evaluation.dimensions.engineering.evidence], proposedObjective: 'Produce one benchmarked engineering candidate with a real baseline, tests and regression analysis.', successMetric: 'A candidate passes targeted tests and a pre-declared benchmark delta against the baseline.' });
  if (evaluation.dimensions.missions.score < 0.6) add({ dimension: 'missions', title: 'Mission completion or verification is weak', severity: bounded(1 - evaluation.dimensions.missions.score), evidence: [evaluation.dimensions.missions.evidence], proposedObjective: 'Diagnose failed mission paths and create a different approach with stronger acceptance evidence.', successMetric: 'A new mission reaches completed status with an independently verified outcome.' });
  if (evaluation.dimensions.benchmarks.score < 0.8) add({ dimension: 'benchmarks', title: 'Benchmark suite is not fully green or has not run', severity: bounded(1 - evaluation.dimensions.benchmarks.score), evidence: [evaluation.dimensions.benchmarks.evidence], proposedObjective: 'Run the versioned benchmark suite and fix regressions before claiming improvement.', successMetric: 'The suite passes with a recorded version and no failed fixtures.' });
  weaknesses.sort((left, right) => right.severity - left.severity);
  const strengths: string[] = [];
  if (testRatio >= 0.15) strengths.push(`Test-file ratio is ${testRatio.toFixed(2)}.`);
  if (evaluation.dimensions.benchmarks.score >= 0.8) strengths.push('Benchmark suite is green.');
  if (evaluation.dimensions.research.score >= 0.6) strengths.push('Research evidence score meets the operating threshold.');
  if (evaluation.dimensions.engineering.score >= 0.6) strengths.push('At least one engineering candidate has verified evidence.');
  const result: SelfInspection = {
    schemaVersion: SELF_INSPECTION_SCHEMA_VERSION, id: newId('sin'), workspaceId: input.workspaceId, repoPath: input.repoPath,
    inspection: { files: inspection.files, sourceFiles: inspection.sourceFiles, testFiles: inspection.testFiles, docFiles: inspection.docFiles, languages: inspection.languages, testCommands: inspection.testCommands, todos: inspection.todos, largestFiles: inspection.largestFiles, git: inspection.git, limitations: inspection.limitations },
    evaluation, weaknesses, strengths,
    limitations: ['Self-inspection is based on repository structure and persisted scores; it cannot prove product value.', 'A weakness is a prioritisation signal, not a validated root cause.', 'No change is applied by inspection; execution requires the isolated engineering cycle.'],
    createdAt: nowIso(),
  };
  getOsDb().prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at) VALUES (?, NULL, ?, ?, 'self-inspection', ?, ?)`)
    .run(result.id, input.workspaceId, `self-inspection:${result.id}`, JSON.stringify(result), result.createdAt);
  audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor ?? 'self-inspection', action: 'self.inspect', subject: result.id, detail: { weaknesses: weaknesses.length, repoPath: input.repoPath } });
  return result;
}
