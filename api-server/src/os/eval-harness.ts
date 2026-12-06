/**
 * Frozen evaluation harness.
 *
 * The point of this file is that a score can only be produced by a run that
 * somebody else can reproduce. A suite is frozen (every file hashed, tree hash
 * recorded), a run executes the frozen commands, and the result is written to
 * os_benchmark_runs with the suite hash, the commit, the harness version and a
 * verdict. Nothing here trusts a number the agent reports about itself.
 */
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { audit, getOsDb, nowIso } from './db.js';

export const EVAL_HARNESS_VERSION = '1.0.0';

export interface EvalSuiteItem {
  /** Stable id. Two runs are compared item by item, so ids must not change. */
  id: string;
  /** Shell command, run with the repo root as cwd. */
  command: string;
  /** Exit code that counts as a pass. Default 0. */
  expectExit?: number;
  /** Kill the command after this many seconds. Default 120. */
  timeoutSeconds?: number;
}

export interface EvalSuiteDefinition {
  name: string;
  version: number;
  items: EvalSuiteItem[];
}

export interface EvalSuiteManifest extends EvalSuiteDefinition {
  treeHash: string;
  frozenAt: string;
  files: Record<string, string>;
}

export interface EvalItemResult {
  id: string;
  status: 'passed' | 'failed' | 'error';
  exitCode: number | null;
  seconds: number;
  output: string;
}

export interface EvalRunSummary {
  harnessVersion: string;
  kind: 'capability' | 'selfimprove' | 'regression' | 'smoke';
  commit: string;
  seeds: number[];
  suite: string;
  suiteHash: string;
  total: number;
  passed: number;
  failed: number;
  score: number;
  verdict: 'pass' | 'fail' | 'inconclusive';
  startedAt: string;
  finishedAt: string;
  seconds: number;
}

export interface EvalRunRecord {
  id: string;
  workspaceId: string;
  suiteVersion: string;
  summary: EvalRunSummary;
  results: EvalItemResult[];
  createdAt: string;
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function listFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, base));
    else out.push(relative(base, full));
  }
  return out.sort();
}

/** A frozen suite is a directory with suite.json plus whatever fixtures the items read. */
export function freezeEvalSuite(suiteDir: string, actor = 'eval-harness'): EvalSuiteManifest {
  const definitionPath = join(suiteDir, 'suite.json');
  if (!existsSync(definitionPath)) throw new Error(`suite.json missing in ${suiteDir}`);
  const definition = JSON.parse(readFileSync(definitionPath, 'utf8')) as EvalSuiteDefinition;
  if (!definition.name || !Array.isArray(definition.items) || !definition.items.length) {
    throw new Error('suite.json needs a name and at least one item');
  }
  const ids = new Set<string>();
  for (const item of definition.items) {
    if (!item.id || !item.command) throw new Error('every item needs an id and a command');
    if (ids.has(item.id)) throw new Error(`duplicate item id: ${item.id}`);
    ids.add(item.id);
  }
  const files: Record<string, string> = {};
  for (const file of listFiles(suiteDir)) {
    if (file === 'frozen.json') continue;
    files[file] = sha256(readFileSync(join(suiteDir, file)));
  }
  const treeHash = sha256(Object.entries(files).map(([file, hash]) => `${file}:${hash}`).join('\n'));
  const manifest: EvalSuiteManifest = { ...definition, treeHash, frozenAt: nowIso(), files };
  writeFileSync(join(suiteDir, 'frozen.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  audit(getOsDb(), { workspaceId: 'eval', actor, action: 'eval.suite.frozen', subject: definition.name, detail: { treeHash, items: definition.items.length } });
  return manifest;
}

/**
 * Load a frozen suite and refuse to run it if anything changed since the freeze.
 * Editing an item is how a benchmark stops measuring what it measured, so a
 * mismatch is an error rather than a warning.
 */
export function loadFrozenSuite(suiteDir: string): EvalSuiteManifest {
  const frozenPath = join(suiteDir, 'frozen.json');
  if (!existsSync(frozenPath)) throw new Error(`suite is not frozen: ${frozenPath} missing (run freeze first)`);
  const manifest = JSON.parse(readFileSync(frozenPath, 'utf8')) as EvalSuiteManifest;
  const files: Record<string, string> = {};
  for (const file of listFiles(suiteDir)) {
    if (file === 'frozen.json') continue;
    files[file] = sha256(readFileSync(join(suiteDir, file)));
  }
  const treeHash = sha256(Object.entries(files).map(([file, hash]) => `${file}:${hash}`).join('\n'));
  if (treeHash !== manifest.treeHash) {
    const changed = Object.keys({ ...files, ...manifest.files }).filter((file) => files[file] !== manifest.files[file]);
    throw new Error(`frozen suite changed since ${manifest.frozenAt}: ${changed.join(', ') || 'tree hash differs'}`);
  }
  return manifest;
}

/**
 * Run a frozen suite. Every item's raw output is kept; the aggregate is computed
 * here from those rows and nowhere else.
 */
export function runEvalSuite(input: {
  workspaceId: string;
  suiteDir: string;
  kind?: EvalRunSummary['kind'];
  repoRoot?: string;
  commit?: string;
  seeds?: number[];
  actor?: string;
}): EvalRunRecord {
  const manifest = loadFrozenSuite(input.suiteDir);
  const repoRoot = resolve(input.repoRoot ?? process.cwd());
  const startedAt = nowIso();
  const started = Date.now();
  const results: EvalItemResult[] = [];
  for (const item of manifest.items) {
    const itemStart = Date.now();
    const child = spawnSync(item.command, {
      cwd: repoRoot,
      shell: true,
      encoding: 'utf8',
      timeout: (item.timeoutSeconds ?? 120) * 1000,
    });
    const seconds = Math.round((Date.now() - itemStart) / 100) / 10;
    const exitCode = typeof child.status === 'number' ? child.status : null;
    const output = `${child.stdout ?? ''}${child.stderr ?? ''}`.trim().slice(-4000);
    const expected = item.expectExit ?? 0;
    const status: EvalItemResult['status'] = exitCode === expected ? 'passed' : child.error ? 'error' : 'failed';
    results.push({ id: item.id, status, exitCode, seconds, output });
  }
  const passed = results.filter((row) => row.status === 'passed').length;
  const failed = results.length - passed;
  const errored = results.filter((row) => row.status === 'error').length;
  const finishedAt = nowIso();
  const summary: EvalRunSummary = {
    harnessVersion: EVAL_HARNESS_VERSION,
    kind: input.kind ?? 'smoke',
    commit: input.commit ?? process.env['WORA_EVAL_COMMIT'] ?? '',
    seeds: input.seeds ?? [],
    suite: manifest.name,
    suiteHash: manifest.treeHash,
    total: results.length,
    passed,
    failed,
    score: results.length ? Math.round((passed / results.length) * 10000) / 10000 : 0,
    verdict: failed === 0 ? 'pass' : errored === results.length ? 'inconclusive' : 'fail',
    startedAt,
    finishedAt,
    seconds: Math.round((Date.now() - started) / 100) / 10,
  };
  const id = `eval-${randomUUID()}`;
  const suiteVersion = `${manifest.name}@${manifest.treeHash.slice(0, 16)}`;
  getOsDb().prepare('INSERT INTO os_benchmark_runs (id, workspace_id, suite_version, results, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, input.workspaceId, suiteVersion, JSON.stringify(results), JSON.stringify(summary), finishedAt);
  audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor ?? 'eval-harness', action: 'eval.run.recorded', subject: id, detail: { suiteVersion, verdict: summary.verdict, score: summary.score } });
  return { id, workspaceId: input.workspaceId, suiteVersion, summary, results, createdAt: finishedAt };
}

export interface EvalComparison {
  verdict: 'pass' | 'fail' | 'inconclusive';
  baselineScores: number[];
  candidateScores: number[];
  noiseBand: number;
  delta: number;
  regressions: string[];
  reason: string;
}

/**
 * Compare two or more baseline runs against one or more candidate runs.
 * A win is: the worst candidate beats the best baseline, and no item that passed
 * in every baseline fails in any candidate. Anything inside the noise band is
 * inconclusive, not a win.
 */
export function compareEvalRuns(baselineRunIds: string[], candidateRunIds: string[]): EvalComparison {
  const db = getOsDb();
  const load = (id: string): EvalRunRecord | null => {
    const row = db.prepare('SELECT id, workspace_id, suite_version, results, summary, created_at FROM os_benchmark_runs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row['id']),
      workspaceId: String(row['workspace_id']),
      suiteVersion: String(row['suite_version']),
      results: JSON.parse(String(row['results'])) as EvalItemResult[],
      summary: JSON.parse(String(row['summary'])) as EvalRunSummary,
      createdAt: String(row['created_at']),
    };
  };
  const baselines = baselineRunIds.map(load);
  const candidates = candidateRunIds.map(load);
  if (baselines.some((run) => !run) || candidates.some((run) => !run)) throw new Error('unknown eval run id');
  const base = baselines as EvalRunRecord[];
  const cand = candidates as EvalRunRecord[];
  const baseScores = base.map((run) => run.summary.score);
  const candScores = cand.map((run) => run.summary.score);
  const noiseBand = Math.round((Math.max(...baseScores) - Math.min(...baseScores)) * 10000) / 10000;
  const regressions: string[] = [];
  for (const run of cand) {
    for (const row of run.results) {
      if (row.status === 'passed') continue;
      const passedEverywhere = base.every((b) => b.results.find((r) => r.id === row.id)?.status === 'passed');
      if (passedEverywhere && !regressions.includes(row.id)) regressions.push(row.id);
    }
  }
  const worstCandidate = Math.min(...candScores);
  const bestBaseline = Math.max(...baseScores);
  const delta = Math.round((worstCandidate - bestBaseline) * 10000) / 10000;
  let verdict: EvalComparison['verdict'];
  let reason: string;
  if (regressions.length) {
    verdict = 'fail';
    reason = `regression on ${regressions.join(', ')}`;
  } else if (worstCandidate > bestBaseline) {
    verdict = 'pass';
    reason = `worst candidate ${worstCandidate} beats best baseline ${bestBaseline}`;
  } else if (worstCandidate >= bestBaseline - noiseBand) {
    verdict = 'inconclusive';
    reason = `delta ${delta} is inside the noise band ${noiseBand}`;
  } else {
    verdict = 'fail';
    reason = `candidate ${worstCandidate} below baseline ${bestBaseline}`;
  }
  return { verdict, baselineScores: baseScores, candidateScores: candScores, noiseBand, delta, regressions, reason };
}

export function listEvalRuns(workspaceId: string, limit = 20): Array<{ id: string; suiteVersion: string; verdict: string; score: number; createdAt: string }> {
  const rows = getOsDb().prepare('SELECT id, suite_version, summary, created_at FROM os_benchmark_runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, limit) as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const summary = JSON.parse(String(row['summary'])) as Partial<EvalRunSummary>;
    return { id: String(row['id']), suiteVersion: String(row['suite_version']), verdict: String(summary.verdict ?? 'unknown'), score: Number(summary.score ?? 0), createdAt: String(row['created_at']) };
  });
}

/** One page, generated from the run row. Nothing here is typed in by hand. */
export function evalScorecard(record: EvalRunRecord, comparison?: EvalComparison): string {
  const lines: string[] = [];
  lines.push(`# Eval scorecard - ${record.summary.suite}`);
  lines.push('');
  lines.push(`- run: ${record.id}`);
  lines.push(`- suite version: ${record.suiteVersion}`);
  lines.push(`- harness: ${record.summary.harnessVersion}`);
  lines.push(`- kind: ${record.summary.kind}`);
  lines.push(`- commit: ${record.summary.commit || '(not recorded)'}`);
  lines.push(`- seeds: ${record.summary.seeds.length ? record.summary.seeds.join(', ') : '(none)'}`);
  lines.push(`- started: ${record.summary.startedAt}  finished: ${record.summary.finishedAt}  (${record.summary.seconds}s)`);
  lines.push(`- verdict: **${record.summary.verdict}**`);
  lines.push('');
  lines.push(`Score: ${record.summary.passed}/${record.summary.total} = ${record.summary.score}`);
  lines.push('');
  lines.push('| item | status | exit | seconds |');
  lines.push('| --- | --- | --- | --- |');
  for (const row of record.results) lines.push(`| ${row.id} | ${row.status} | ${row.exitCode ?? '-'} | ${row.seconds} |`);
  if (comparison) {
    lines.push('');
    lines.push(`Comparison: **${comparison.verdict}** - ${comparison.reason}`);
    lines.push(`- baseline scores: ${comparison.baselineScores.join(', ')}`);
    lines.push(`- candidate scores: ${comparison.candidateScores.join(', ')}`);
    lines.push(`- noise band: ${comparison.noiseBand}, delta: ${comparison.delta}`);
    if (comparison.regressions.length) lines.push(`- regressions: ${comparison.regressions.join(', ')}`);
  }
  const failed = record.results.filter((row) => row.status !== 'passed');
  lines.push('');
  lines.push(failed.length ? 'Unproven items:' : 'Unproven items: none');
  for (const row of failed) lines.push(`- ${row.id} (${row.status}, exit ${row.exitCode ?? '-'}): ${row.output.split('\n').slice(-3).join(' / ').slice(0, 300)}`);
  return `${lines.join('\n')}\n`;
}

export function writeScorecard(record: EvalRunRecord, outDir: string, comparison?: EvalComparison): string {
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, `scorecard-${record.id}.md`);
  writeFileSync(path, evalScorecard(record, comparison));
  return path;
}
