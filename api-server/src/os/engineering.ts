/**
 * WORA Personal — controlled engineering improvement executor.
 *
 * Candidate work is copied into an isolated workspace, patched, tested and
 * committed on a non-protected branch. A pull request is opened only when an
 * owner supplies a repository and a GitHub token is already configured in the
 * process environment. Nothing is merged or deployed by this module.
 */
import { execFile } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { resolveInWorkspace, workspacePath } from './workspace.js';
import { runBenchmarkSuite, type BenchmarkRun } from './benchmarks.js';
import { redactSecrets } from './secrets.js';
import { recordEngineeringKnowledge } from './knowledge.js';

export const ENGINEERING_SCHEMA_VERSION = '1.0';
const MAX_PATCH_BYTES = 256_000;
const MAX_PATCH_FILES = 12;
const PROTECTED = [/^\.git(?:\/|$)/u, /^node_modules(?:\/|$)/u, /(?:^|\/)\.env(?:\.|$)/u, /\.(?:pem|key|p12|pfx)$/iu];
const PROTECTED_BRANCH = /^(?:main|master|production|release)(?:\/|$)/iu;
const MAX_TEST_OUTPUT = 8_000;

export interface EngineeringBenchmarkSpec {
  /** Repository-relative Node script. It must print one JSON object containing the metric. */
  script: string;
  metric: string;
  direction?: 'increase' | 'decrease';
  minDelta?: number;
  args?: string[];
  runtime?: 'node' | 'tsx';
}

export interface EngineeringBenchmarkComparison {
  spec: EngineeringBenchmarkSpec;
  baseline: number | null;
  candidate: number | null;
  delta: number | null;
  passed: boolean;
  evidence: string;
}

export interface EngineeringInput {
  workspaceId: string;
  objective: string;
  hypothesis: string;
  repoPath: string;
  patch: string;
  testPath: string;
  regressionPath?: string;
  testRuntime?: 'node' | 'tsx';
  actor: string;
  runBaselineBenchmark?: boolean;
  benchmark?: EngineeringBenchmarkSpec;
  openPr?: { repo: string; baseBranch: string; title: string; body: string; apiBase?: string };
}

export interface EngineeringCheck { id: string; status: 'passed' | 'failed'; evidence: string }

export interface EngineeringCycle {
  id: string;
  workspaceId: string;
  objective: string;
  hypothesis: string;
  status: 'verified-candidate' | 'pr-opened' | 'failed';
  branch: string | null;
  candidatePath: string | null;
  prUrl: string | null;
  diff: string;
  changedFiles: string[];
  checks: EngineeringCheck[];
  benchmark: { before: BenchmarkRun | null; after: BenchmarkRun | null; comparison?: EngineeringBenchmarkComparison | null } | null;
  evidence: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface CandidateResult {
  ok: boolean;
  sourcePath: string;
  branch: string;
  candidatePath: string;
  diff: string;
  changedFiles: string[];
  checks: EngineeringCheck[];
  output: Record<string, unknown>;
  tsxCli: string | null;
  error?: string;
}

function validatePatch(patch: string): { files: string[]; issues: string[] } {
  const issues: string[] = [];
  if (Buffer.byteLength(patch, 'utf8') > MAX_PATCH_BYTES) issues.push('patch is too large');
  const files = new Set<string>();
  for (const line of patch.split(/\r?\n/u)) {
    if (line.startsWith('+++ ') || line.startsWith('--- ')) {
      const raw = line.slice(4).trim().split(/\s+/u)[0] ?? '';
      if (!raw || raw === '/dev/null') continue;
      const normalized = raw.replace(/^[ab]\//u, '');
      if (path.isAbsolute(normalized) || normalized.split('/').includes('..') || !normalized) {
        issues.push(`unsafe patch path: ${raw.slice(0, 100)}`);
        continue;
      }
      files.add(normalized);
      if (PROTECTED.some((pattern) => pattern.test(normalized))) issues.push(`protected path: ${normalized}`);
    }
    if (line.startsWith('Binary files ')) issues.push('binary patches are not accepted');
  }
  if (!files.size) issues.push('patch has no file headers');
  if (files.size > MAX_PATCH_FILES) issues.push(`patch touches ${files.size} files (limit ${MAX_PATCH_FILES})`);
  return { files: [...files], issues: [...new Set(issues)] };
}

function run(command: string, args: string[], cwd: string, timeout = 60_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(command, args, { cwd, timeout, maxBuffer: 2 * 1024 * 1024, env: { PATH: process.env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin', NODE_ENV: 'test', HOME: process.env['HOME'] ?? '/tmp' } }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as NodeJS.ErrnoException).code === 'number' ? Number((error as NodeJS.ErrnoException).code) : 1) : 0;
      resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

function resolveTsxCli(sourcePath: string): string | null {
  const candidates = [
    process.env['WORA_TSX_CLI'] ?? '',
    path.join(sourcePath, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'tsx', 'dist', 'cli.mjs'),
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

async function runTests(cwd: string, testPath: string, runtime: 'node' | 'tsx', tsxCli: string | null): Promise<{ code: number; output: string }> {
  const relative = testPath.replace(/\\/gu, '/');
  if (path.isAbsolute(relative) || relative.split('/').includes('..')) throw new Error('testPath must be relative to the candidate repository');
  const target = path.join(cwd, relative);
  const testArgs = existsSync(target) && statSync(target).isDirectory() ? ['--test'] : ['--test', relative];
  if (runtime === 'tsx') {
    if (!tsxCli) throw new Error('TypeScript test runtime requested but tsx is not available');
    const result = await run(process.execPath, [tsxCli, ...testArgs], cwd);
    return { code: result.code, output: `${result.stdout}${result.stderr}`.slice(-MAX_TEST_OUTPUT) };
  }
  const result = await run(process.execPath, testArgs, cwd);
  return { code: result.code, output: `${result.stdout}${result.stderr}`.slice(-MAX_TEST_OUTPUT) };
}

async function candidate(input: EngineeringInput, id: string): Promise<CandidateResult> {
  const source = resolveInWorkspace(input.workspaceId, input.repoPath);
  if (!existsSync(source) || !statSync(source).isDirectory()) throw new Error('Engineering repoPath is not a workspace directory');
  const validation = validatePatch(input.patch);
  const checks: EngineeringCheck[] = [
    { id: 'patch-safety', status: validation.issues.length ? 'failed' : 'passed', evidence: validation.issues.join('; ') || 'bounded relative patch' },
  ];
  if (validation.issues.length) throw new Error(`Patch rejected: ${validation.issues.join('; ')}`);
  const branch = `wora/improvement-${id.replace(/[^a-z0-9]/giu, '-').slice(-24)}`;
  if (PROTECTED_BRANCH.test(branch)) throw new Error('Candidate branch name is protected');
  const needsTsx = input.testRuntime === 'tsx' || input.benchmark?.runtime === 'tsx';
  const tsxCli = needsTsx ? resolveTsxCli(source) : null;
  if (needsTsx) checks.push({ id: 'typescript-runtime', status: tsxCli ? 'passed' : 'failed', evidence: tsxCli ? `tsx available at ${tsxCli}` : 'tsx is not available on this host' });
  if (needsTsx && !tsxCli) throw new Error('TypeScript candidate requested but tsx is not available');
  const relative = path.join('.engineering', id);
  const root = path.join(workspacePath(input.workspaceId), relative);
  const candidatePath = path.join(root, 'repo');
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync(source, candidatePath, {
    recursive: true,
    filter: (file) => !/(?:^|\/)(?:node_modules|\.git|\.repairs|\.engineering)(?:\/|$)/u.test(file.slice(source.length)),
  });
  checks.push({ id: 'isolated-copy', status: 'passed', evidence: 'source repository was copied without .git, node_modules or existing candidate data' });
  const symlinks: string[] = [];
  const scan = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      const info = lstatSync(full);
      if (info.isSymbolicLink()) symlinks.push(path.relative(candidatePath, full));
      else if (info.isDirectory()) scan(full);
    }
  };
  scan(candidatePath);
  if (symlinks.length) {
    checks.push({ id: 'symlink-safety', status: 'failed', evidence: `candidate contains symlink(s): ${symlinks.slice(0, 10).join(', ')}` });
    throw new Error(`Candidate repository contains symlink(s) and cannot be patched safely: ${symlinks.slice(0, 10).join(', ')}`);
  }
  checks.push({ id: 'symlink-safety', status: 'passed', evidence: 'candidate contains no symlinks' });
  const patchFile = path.join(root, 'candidate.patch');
  writeFileSync(patchFile, input.patch, { encoding: 'utf8', mode: 0o600 });
  const applied = await run('patch', ['-p1', '--batch', '--forward', '-i', patchFile], candidatePath);
  checks.push({ id: 'patch-applied', status: applied.code === 0 ? 'passed' : 'failed', evidence: applied.code === 0 ? 'patch applied cleanly' : applied.stderr.slice(0, 500) });
  if (applied.code !== 0) throw new Error('Patch did not apply cleanly');
  const after = await runTests(candidatePath, input.testPath, input.testRuntime ?? 'node', tsxCli);
  checks.push({ id: 'targeted-tests', status: after.code === 0 ? 'passed' : 'failed', evidence: after.code === 0 ? 'targeted tests passed after the candidate patch' : after.output.slice(0, 800) });
  if (after.code !== 0) throw new Error('Candidate tests failed; candidate was discarded');
  if (input.regressionPath) {
    const regression = await runTests(candidatePath, input.regressionPath, input.testRuntime ?? 'node', tsxCli);
    checks.push({ id: 'regression-tests', status: regression.code === 0 ? 'passed' : 'failed', evidence: regression.code === 0 ? `regression tests passed at ${input.regressionPath}` : regression.output.slice(0, 800) });
    if (regression.code !== 0) throw new Error('Candidate regression tests failed; candidate was discarded');
  }
  const diffRun = await run('diff', ['-ruN', '--exclude=.git', '--exclude=node_modules', '--exclude=.engineering', source, candidatePath], workspacePath(input.workspaceId));
  const diff = `${diffRun.stdout}${diffRun.stderr}`.replaceAll(candidatePath, '').replaceAll(source, '').split(/\r?\n/u)
    .filter((line) => !line.startsWith('diff -ruN')).join('\n')
    .replace(/^--- \/(.+?)(?:\t.*)?$/gmu, '--- a/$1')
    .replace(/^\+\+\+ \/(.+?)(?:\t.*)?$/gmu, '+++ b/$1');
  const redaction = redactSecrets(diff);
  checks.push({ id: 'diff-secret-scan', status: redaction.redactions.length ? 'failed' : 'passed', evidence: redaction.redactions.length ? `redacted: ${redaction.redactions.join(', ')}` : 'no credential signatures' });
  if (!diff.trim() || redaction.redactions.length) throw new Error('Candidate diff failed independent verification');
  const init = await run('git', ['init', '-b', branch], candidatePath);
  const add = init.code === 0 ? await run('git', ['add', '-A'], candidatePath) : init;
  const commit = add.code === 0 ? await run('git', ['-c', 'user.name=WORA Engineering', '-c', 'user.email=wora@localhost', 'commit', '-m', `candidate: ${input.hypothesis.slice(0, 120)}`], candidatePath) : add;
  checks.push({ id: 'isolated-branch', status: commit.code === 0 ? 'passed' : 'failed', evidence: commit.code === 0 ? `candidate committed on ${branch}` : `${init.stderr}${add.stderr}${commit.stderr}`.slice(0, 500) });
  if (commit.code !== 0) throw new Error('Unable to create the isolated candidate branch');
  return {
    ok: true, sourcePath: source, branch, candidatePath: path.relative(workspacePath(input.workspaceId), candidatePath), diff: redaction.value,
    changedFiles: validation.files, checks, output: { testOutput: after.output, branch }, tsxCli,
  };
}

function parseMetric(stdout: string, metric: string): number | null {
  const lines = stdout.trim().split(/\r?\n/u).reverse();
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      const metrics = parsed['metrics'] && typeof parsed['metrics'] === 'object' ? parsed['metrics'] as Record<string, unknown> : null;
      const value = parsed[metric] ?? metrics?.[metric];
      const number = Number(value);
      if (Number.isFinite(number)) return number;
    } catch { /* non-JSON output is not a benchmark result */ }
  }
  return null;
}

async function runBenchmarkScript(cwd: string, spec: EngineeringBenchmarkSpec, tsxCli: string | null): Promise<{ value: number | null; output: string }> {
  const script = spec.script.replace(/\\/gu, '/');
  if (path.isAbsolute(script) || script.split('/').includes('..') || PROTECTED.some((pattern) => pattern.test(script))) throw new Error(`Unsafe benchmark script path: ${spec.script}`);
  const args = (spec.args ?? []).map(String).slice(0, 20);
  if (spec.runtime === 'tsx' && !tsxCli) throw new Error('TypeScript benchmark requested but tsx is not available');
  const result = spec.runtime === 'tsx'
    ? await run(process.execPath, [tsxCli!, script, ...args], cwd, 120_000)
    : await run(process.execPath, [script, ...args], cwd, 120_000);
  const output = `${result.stdout}${result.stderr}`.slice(-MAX_TEST_OUTPUT);
  if (result.code !== 0) throw new Error(`Benchmark script failed (exit ${result.code}): ${output.slice(0, 500)}`);
  return { value: parseMetric(result.stdout, spec.metric), output };
}

async function compareBenchmark(input: { sourcePath: string; candidatePath: string; spec: EngineeringBenchmarkSpec; tsxCli: string | null }): Promise<{ comparison: EngineeringBenchmarkComparison; checks: EngineeringCheck[] }> {
  const baseline = await runBenchmarkScript(input.sourcePath, input.spec, input.tsxCli);
  const candidate = await runBenchmarkScript(input.candidatePath, input.spec, input.tsxCli);
  const direction = input.spec.direction ?? 'increase';
  const delta = baseline.value !== null && candidate.value !== null
    ? direction === 'increase' ? candidate.value - baseline.value : baseline.value - candidate.value
    : null;
  const minDelta = Number.isFinite(input.spec.minDelta) ? Number(input.spec.minDelta) : 0;
  const passed = delta !== null && delta >= minDelta;
  const checks: EngineeringCheck[] = [
    { id: 'benchmark-baseline', status: baseline.value !== null ? 'passed' : 'failed', evidence: baseline.value !== null ? `${input.spec.metric}=${baseline.value}` : `no numeric ${input.spec.metric} in baseline output` },
    { id: 'benchmark-candidate', status: candidate.value !== null ? 'passed' : 'failed', evidence: candidate.value !== null ? `${input.spec.metric}=${candidate.value}` : `no numeric ${input.spec.metric} in candidate output` },
    { id: 'benchmark-delta', status: passed ? 'passed' : 'failed', evidence: delta === null ? 'benchmark values unavailable' : `${direction} delta=${delta} (required >= ${minDelta})` },
  ];
  if (!passed) throw new Error(`Benchmark did not meet the required ${direction} delta: ${checks[2]?.evidence}`);
  return {
    comparison: { spec: input.spec, baseline: baseline.value, candidate: candidate.value, delta, passed, evidence: `baseline=${baseline.value}, candidate=${candidate.value}, delta=${delta}, direction=${direction}` },
    checks,
  };
}

function githubToken(): string | null {
  return (process.env['WORA_GITHUB_TOKEN'] ?? process.env['GITHUB_TOKEN'] ?? '').trim() || null;
}

async function github(repo: string, apiBase: string, token: string, method: string, endpoint: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${apiBase.replace(/\/$/u, '')}/repos/${repo}${endpoint}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'WORA-Personal' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(`GitHub ${method} ${endpoint}: ${response.status} ${String(data['message'] ?? 'request failed').slice(0, 300)}`);
  return data;
}

/** Open a draft PR using GitHub's Git Data API; never merge or deploy. */
export async function openDraftPr(input: { repo: string; baseBranch: string; branch: string; title: string; body: string; files: Array<{ path: string; content: string }>; apiBase?: string }): Promise<{ url: string; headSha: string }> {
  if (!/^[\w.-]+\/[\w.-]+$/u.test(input.repo)) throw new Error('repo must be owner/name');
  if (PROTECTED_BRANCH.test(input.branch) || PROTECTED_BRANCH.test(input.baseBranch)) throw new Error('PR branches must not be protected');
  const token = githubToken();
  if (!token) throw new Error('A GitHub token is not configured; no PR was opened');
  const apiBase = input.apiBase ?? process.env['WORA_GITHUB_API_URL'] ?? 'https://api.github.com';
  const baseRef = await github(input.repo, apiBase, token, 'GET', `/git/ref/heads/${encodeURIComponent(input.baseBranch)}`);
  const baseSha = String((baseRef['object'] as Record<string, unknown> | undefined)?.['sha'] ?? '');
  if (!baseSha) throw new Error('GitHub did not return the base branch SHA');
  const blobs = await Promise.all(input.files.map(async (file) => {
    if (!file.path || path.isAbsolute(file.path) || file.path.split('/').includes('..') || PROTECTED.some((pattern) => pattern.test(file.path))) throw new Error(`Unsafe PR path: ${file.path}`);
    const blob = await github(input.repo, apiBase, token, 'POST', '/git/blobs', { content: Buffer.from(file.content, 'utf8').toString('base64'), encoding: 'base64' });
    return { path: file.path, mode: '100644', type: 'blob', sha: String(blob['sha']) };
  }));
  const tree = await github(input.repo, apiBase, token, 'POST', '/git/trees', { base_tree: baseSha, tree: blobs });
  const commit = await github(input.repo, apiBase, token, 'POST', '/git/commits', { message: `WORA candidate: ${input.title}`.slice(0, 200), tree: tree['sha'], parents: [baseSha] });
  const headSha = String(commit['sha']);
  await github(input.repo, apiBase, token, 'POST', '/git/refs', { ref: `refs/heads/${input.branch}`, sha: headSha });
  const pr = await github(input.repo, apiBase, token, 'POST', '/pulls', { title: input.title.slice(0, 200), body: input.body.slice(0, 20_000), head: input.branch, base: input.baseBranch, draft: true });
  return { url: String(pr['html_url']), headSha };
}

export async function runEngineeringCycle(input: EngineeringInput): Promise<EngineeringCycle> {
  const id = newId('imp');
  const now = nowIso();
  const checks: EngineeringCheck[] = [];
  let benchmark: EngineeringCycle['benchmark'] = null;
  let candidateResult: CandidateResult | null = null;
  let prUrl: string | null = null;
  let error: string | undefined;
  try {
    if (input.runBaselineBenchmark) {
      const before = await runBenchmarkSuite(input.workspaceId);
      benchmark = { before, after: before };
      checks.push({ id: 'baseline-benchmark', status: before.summary.failed === 0 ? 'passed' : 'failed', evidence: `${before.summary.passed}/${before.summary.total} fixtures passed` });
      if (before.summary.failed) throw new Error('Baseline benchmark has failures; refusing to compare a candidate against a broken baseline');
    }
    candidateResult = await candidate(input, id);
    checks.push(...candidateResult.checks);
    if (input.benchmark) {
      const candidateAbsolute = path.join(workspacePath(input.workspaceId), candidateResult.candidatePath);
      const comparison = await compareBenchmark({ sourcePath: candidateResult.sourcePath, candidatePath: candidateAbsolute, spec: input.benchmark, tsxCli: candidateResult.tsxCli });
      checks.push(...comparison.checks);
      benchmark = { ...(benchmark ?? { before: null, after: null }), comparison: comparison.comparison };
    }
    if (input.openPr) {
      const root = path.join(workspacePath(input.workspaceId), candidateResult.candidatePath);
      const files = candidateResult.changedFiles.map((file) => ({ path: file, content: readFileSync(path.join(root, file), 'utf8') }));
      const pr = await openDraftPr({
        ...input.openPr, branch: candidateResult.branch,
        files, apiBase: input.openPr.apiBase,
      });
      prUrl = pr.url;
      checks.push({ id: 'draft-pr', status: 'passed', evidence: `draft PR opened: ${pr.url}` });
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    checks.push({ id: 'candidate-rejected', status: 'failed', evidence: error.slice(0, 1_000) });
  }
  const status: EngineeringCycle['status'] = error ? 'failed' : prUrl ? 'pr-opened' : 'verified-candidate';
  const cycle: EngineeringCycle = {
    id, workspaceId: input.workspaceId, objective: input.objective.slice(0, 2_000), hypothesis: input.hypothesis.slice(0, 2_000),
    status, branch: candidateResult?.branch ?? null, candidatePath: candidateResult?.candidatePath ?? null,
    prUrl, diff: candidateResult?.diff ?? '', changedFiles: candidateResult?.changedFiles ?? [], checks,
    benchmark, evidence: { error: error ? redactSecrets(error).value.slice(0, 1_000) : null, candidate: { ...(candidateResult?.output ?? {}), candidatePath: candidateResult?.candidatePath ?? null, branch: candidateResult?.branch ?? null }, benchmark: benchmark?.comparison ?? null, pr: input.openPr ? { repo: input.openPr.repo, baseBranch: input.openPr.baseBranch } : null },
    createdAt: now, updatedAt: nowIso(),
  };
  const db = getOsDb();
  db.prepare(`INSERT INTO os_improvement_cycles (id, workspace_id, objective, hypothesis, status, branch, pr_url, baseline, candidate, evidence, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, cycle.workspaceId, cycle.objective, cycle.hypothesis, cycle.status, cycle.branch, cycle.prUrl,
      JSON.stringify(benchmark?.before ?? {}).slice(0, 100_000), JSON.stringify({ diff: cycle.diff, changedFiles: cycle.changedFiles, checks, candidatePath: cycle.candidatePath, branch: cycle.branch, benchmark: cycle.benchmark }).slice(0, 100_000),
      JSON.stringify(cycle.evidence).slice(0, 20_000), cycle.createdAt, cycle.updatedAt);
  audit(db, { workspaceId: input.workspaceId, actor: input.actor, action: 'engineering.cycle', subject: id, detail: { status, branch: cycle.branch, prUrl, checks: checks.map((check) => `${check.id}:${check.status}`) } });
  try {
    recordEngineeringKnowledge({
      workspaceId: input.workspaceId, cycleId: id, status, objective: input.objective, hypothesis: input.hypothesis,
      checks: checks.map((check) => ({ id: check.id, status: check.status })), benchmark: benchmark?.comparison ?? null, actor: input.actor,
    });
  } catch { /* knowledge persistence must not invalidate an engineering cycle */ }
  return cycle;
}

export function listEngineeringCycles(workspaceId: string, limit = 20): EngineeringCycle[] {
  const rows = getOsDb().prepare('SELECT * FROM os_improvement_cycles WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?').all(workspaceId, Math.min(Math.max(limit, 1), 100)) as Array<Record<string, unknown>>;
  return rows.map((row) => {
    const candidate = parseJson<Record<string, unknown>>(String(row['candidate'] ?? '{}'), {});
    return {
      id: String(row['id']), workspaceId: String(row['workspace_id']), objective: String(row['objective']), hypothesis: String(row['hypothesis']),
      status: String(row['status']) as EngineeringCycle['status'], branch: row['branch'] ? String(row['branch']) : null,
      candidatePath: typeof candidate['candidatePath'] === 'string' ? candidate['candidatePath'] : null,
      prUrl: row['pr_url'] ? String(row['pr_url']) : null,
      diff: typeof candidate['diff'] === 'string' ? candidate['diff'] : '',
      changedFiles: Array.isArray(candidate['changedFiles']) ? candidate['changedFiles'].filter((value): value is string => typeof value === 'string') : [],
      checks: Array.isArray(candidate['checks']) ? candidate['checks'] as EngineeringCheck[] : [],
      benchmark: (candidate['benchmark'] ?? null) as EngineeringCycle['benchmark'],
      evidence: parseJson<Record<string, unknown>>(String(row['evidence'] ?? '{}'), {}),
      createdAt: String(row['created_at']), updatedAt: String(row['updated_at']),
    };
  });
}
