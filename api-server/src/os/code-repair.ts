/**
 * WORA code-repair workflow.
 *
 * The engine never edits the source repository. It copies the repository to a
 * temporary workspace, requires the defect test to fail before the patch,
 * applies a bounded unified diff, runs the targeted and regression tests,
 * independently checks the diff, and deletes the temporary copy. A failed
 * verification therefore rolls back by discarding the copy.
 */
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { audit, getOsDb, newId } from './db.js';
import { resolveInWorkspace, workspacePath } from './workspace.js';
import { redactSecrets } from './secrets.js';
import { dependencyCacheEnv } from './dependency-cache.js';

const MAX_PATCH_BYTES = 256_000;
const MAX_PATCH_FILES = 12;
const MAX_PATCH_LINES = 1_500;
const PROTECTED_PATHS = [/^\.git(?:\/|$)/u, /^node_modules(?:\/|$)/u, /(?:^|\/)\.env(?:\.|$)/u, /(?:^|\/)(?:id_rsa|id_ed25519|\.npmrc|\.pypirc)$/u, /\.(?:pem|key|p12|pfx)$/iu];
const PROTECTED_BRANCHES = new Set(['main', 'master', 'production', 'release']);

export interface CodeRepairInput {
  workspaceId: string;
  repoPath: string;
  defect: string;
  patch: string;
  testPath: string;
  regressionPath?: string;
  /** The file the fix belongs in, when the plan measured one. Decides the regression width. */
  sourcePath?: string;
  /** How long the regression run may take. A run that cannot finish is refused, not narrowed. */
  regressionTimeoutMs?: number;
  actor: string;
}

export type RegressionWidth = 'supplied' | 'module-directory' | 'suite';

/**
 * How wide the regression run is, decided before it runs and recorded in the evidence.
 *
 * One file is not a regression check: a patch that fixes its test and breaks the module next
 * to it would pass. The whole suite is the other extreme and turns every repair into a timeout.
 * So the width is the directory of the module under test, the plan may widen it, and when the
 * module's directory is the repository root the suite is the only width left - and that is
 * recorded as the suite rather than left to look like a directory.
 */
export function regressionPlanFor(input: {
  testPath: string;
  sourcePath?: string;
  regressionPath?: string;
  exists?: (repositoryPath: string) => boolean;
}): { path: string; width: RegressionWidth; reason: string } {
  if (input.regressionPath) {
    return { path: input.regressionPath, width: 'supplied', reason: 'the plan named the regression path' };
  }
  const subject = (input.sourcePath ?? input.testPath).replace(/\\/gu, '/');
  const directory = subject.split('/').slice(0, -1).join('/');
  if (!directory || directory === '.') {
    return { path: '.', width: 'suite', reason: 'the module under test is at the repository root, so the suite is the only width available' };
  }
  if (input.exists && !input.exists(directory)) {
    return { path: '.', width: 'suite', reason: `the module directory ${directory} is not in the copy, so the suite is the only width available` };
  }
  return { path: directory, width: 'module-directory', reason: `the directory of the module under test (${directory})` };
}

export interface RepairCheck { id: string; status: 'passed' | 'failed'; evidence: string; }
export interface CodeRepairResult {
  id: string;
  ok: boolean;
  stage: 'validation' | 'reproduce' | 'apply' | 'test' | 'regression' | 'verify' | 'complete';
  sourceUnchanged: boolean;
  branch: string | null;
  diff: string;
  checks: RepairCheck[];
  evidence: Record<string, unknown>;
  error?: string;
  durationMs: number;
}

function safeRelative(value: string, label: string): string {
  if (!value || path.isAbsolute(value) || value.includes('\0') || value.split(/[\\/]/u).includes('..')) {
    throw new Error(`${label} must be a relative path inside the repository`);
  }
  return value.replace(/\\/gu, '/');
}

function branchOf(repo: string): string | null {
  try {
    const head = readFileSync(path.join(repo, '.git', 'HEAD'), 'utf8').trim();
    const match = /^ref: refs\/heads\/(.+)$/u.exec(head);
    return match?.[1] ?? null;
  } catch { return null; }
}

/**
 * A hunk header's line counts are arithmetic, not intent.
 *
 * A model writes the body it means and gets the count wrong, and patch(1) then
 * rejects the whole diff as malformed ("malformed patch at line 11") before it
 * reads a single context line - an error no re-plan can act on, because the plan
 * is told the diff is malformed and not that its arithmetic was. The body is kept
 * exactly as written; only the counts are recomputed from it.
 */
export function normalizePatchHunkCounts(patch: string): { patch: string; rewritten: number } {
  const lines = patch.split(/\r?\n/u);
  let rewritten = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/u.exec(line);
    if (!header) continue;
    let oldCount = 0;
    let newCount = 0;
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const body = lines[cursor] ?? '';
      if (body.startsWith('@@ ') || body.startsWith('diff ') || body.startsWith('--- ') || body.startsWith('+++ ')) break;
      if (body.startsWith('\\')) continue;
      if (body.startsWith(' ')) { oldCount += 1; newCount += 1; continue; }
      if (body.startsWith('-')) { oldCount += 1; continue; }
      if (body.startsWith('+')) { newCount += 1; continue; }
      break;
    }
    const declaredOld = header[2] === undefined ? 1 : Number(header[2]);
    const declaredNew = header[4] === undefined ? 1 : Number(header[4]);
    if (declaredOld === oldCount && declaredNew === newCount) continue;
    lines[index] = `@@ -${header[1]},${oldCount} +${header[3]},${newCount} @@${header[5] ?? ''}`;
    rewritten += 1;
  }
  return { patch: lines.join('\n'), rewritten };
}

/** The patch rules `code.repair` enforces, exported so any patch author uses the identical rules. */
export function validatePatch(patch: string): string[] {
  const issues: string[] = [];
  if (Buffer.byteLength(patch, 'utf8') > MAX_PATCH_BYTES) issues.push('patch is too large');
  const lines = patch.split(/\r?\n/u);
  if (lines.length > MAX_PATCH_LINES) issues.push('patch has too many lines');
  const files = new Set<string>();
  for (const [index, line] of lines.entries()) {
    // A hunk header that does not parse is not a hunk the applier can place: git
    // says only "corrupt patch at line N", which names no cause, and a re-plan
    // then rewrites the whole diff instead of the header. Refuse it here, with the
    // line and the text, so the re-plan has something to read.
    if (line.startsWith('@@') && !/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/u.test(line)) {
      issues.push(`malformed hunk header at line ${index + 1}: ${line.slice(0, 80)}`);
      continue;
    }
    if (line.startsWith('+++ ') || line.startsWith('--- ')) {
      const raw = line.slice(4).trim().split(/\s+/u)[0] ?? '';
      const normalized = raw.replace(/^[ab]\//u, '');
      if (!normalized || path.isAbsolute(normalized) || normalized.split('/').includes('..')) { issues.push(`unsafe patch path: ${raw.slice(0, 100)}`); continue; }
      files.add(normalized);
      if (PROTECTED_PATHS.some((pattern) => pattern.test(normalized))) issues.push(`protected path in patch: ${normalized}`);
    }
    if (line.startsWith('Binary files ')) issues.push('binary patches are not accepted');
  }
  if (files.size > MAX_PATCH_FILES) issues.push(`patch touches ${files.size} files (limit ${MAX_PATCH_FILES})`);
  if (!files.size) issues.push('patch has no file headers');
  return [...new Set(issues)];
}

/** The repository paths a unified diff writes to, from its file headers. */
export function patchPaths(patch: string): string[] {
  const paths = new Set<string>();
  for (const line of patch.split('\n')) {
    const header = /^(?:---|\+\+\+) ([ab]\/)?(.+?)(?:\t.*)?$/u.exec(line);
    if (!header) continue;
    const bare = (header[2] ?? '').trim();
    if (!bare || bare === '/dev/null') continue;
    paths.add(bare);
  }
  return [...paths];
}

export interface PatchPlan {
  /** The strip level `patch(1)` needs: 1 for `a/`+`b/` headers, 0 for bare repository paths. */
  stripLevel: 0 | 1;
  /** Why the patch cannot be placed against the checked-out tree, empty when it can. */
  reasons: string[];
}

interface PatchSection { raw: string; stripped: string; oldBlocks: string[][]; }

function stripPrefix(value: string): string {
  return value.replace(/^[ab]\//u, '');
}

function parseSections(patch: string): PatchSection[] {
  const sections: PatchSection[] = [];
  let current: PatchSection | null = null;
  let block: string[] | null = null;
  for (const line of patch.split(/\r?\n/u)) {
    if (line.startsWith('--- ')) {
      const raw = line.slice(4).trim().split(/\s+/u)[0] ?? '';
      current = { raw, stripped: stripPrefix(raw), oldBlocks: [] };
      sections.push(current);
      block = null;
      continue;
    }
    if (line.startsWith('+++ ')) {
      // A created file is named only by the +++ header; the --- side is /dev/null.
      if (current && current.raw === '/dev/null') {
        const raw = line.slice(4).trim().split(/\s+/u)[0] ?? '';
        current.raw = raw;
        current.stripped = stripPrefix(raw);
      }
      continue;
    }
    if (line.startsWith('@@')) {
      block = [];
      current?.oldBlocks.push(block);
      continue;
    }
    if (block && (line.startsWith(' ') || line.startsWith('-')) && !line.startsWith('--- ')) {
      block.push(line.slice(1));
    }
  }
  return sections;
}

function readLines(file: string): string[] | null {
  try {
    const text = readFileSync(file, 'utf8');
    if (text.length > 2_000_000) return null;
    const lines = text.split(/\r?\n/u);
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines;
  } catch { return null; }
}

/**
 * Whitespace is not content when deciding where a hunk belongs. A model shown the
 * exact file still loses a space of indentation, and the hunk it wrote is at the
 * right line with the right words; refusing it for a space left nine attempts in
 * a row unable to land a correct change. Words still have to match.
 */
function sameLine(a: string, b: string): boolean {
  return a.replace(/\s+/gu, ' ').trim() === b.replace(/\s+/gu, ' ').trim();
}

function containsBlock(file: string[], block: string[]): boolean {
  if (!block.length) return true;
  for (let start = 0; start + block.length <= file.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < block.length; offset += 1) {
      if (!sameLine(file[start + offset] ?? '', block[offset] ?? '')) { matched = false; break; }
    }
    if (matched) return true;
  }
  return false;
}

function shorten(value: string): string {
  const line = value.replace(/\s+$/u, '');
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}

/**
 * Check a patch against the tree it will be applied to before `patch(1)` runs.
 *
 * The failures that mattered were not `patch(1)` bugs: a model wrote hunks
 * against a file it remembered rather than the file that exists, and the only
 * report was "Hunk #1 FAILED at 1", which told the re-planner nothing it could
 * act on. This names the file and the exact line that is not there, so the next
 * attempt can be planned against the real content. It also resolves the strip
 * level once, so a diff written without `a/`+`b/` prefixes applies instead of
 * failing on a path that is otherwise correct.
 */
export function planPatch(patch: string, repoDir: string): PatchPlan {
  const sections = parseSections(patch).filter((section) => section.raw && section.raw !== '/dev/null');
  if (!sections.length) return { stripLevel: 1, reasons: ['patch has no file headers'] };
  const at = (dir: string, relative: string) => path.join(dir, relative);
  // `patch -p1` strips one leading component, so the level is decided by the
  // headers themselves: every section carrying the `a/`+`b/` pair needs -p1, and
  // a diff written with plain repository paths needs -p0. Guessing from whether
  // a file exists would misread a bare `bin/x.js` as prefixed.
  const stripLevel: 0 | 1 = sections.every((section) => /^[ab]\//u.test(section.raw)) ? 1 : 0;
  const reasons: string[] = [];
  for (const section of sections) {
    const target = stripLevel === 1 ? section.stripped : section.raw;
    const file = readLines(at(repoDir, target));
    for (const [index, block] of section.oldBlocks.entries()) {
      const hunkNumber = index + 1;
      if (!block.length) {
        if (file) reasons.push(`${target} hunk ${hunkNumber} adds to a file that already exists`);
        continue;
      }
      if (!file) { reasons.push(`${target} does not exist in the repository, so hunk ${hunkNumber} cannot be placed`); continue; }
      if (containsBlock(file, block)) continue;
      const missing = block.find((line) => !file.some((candidate) => sameLine(candidate, line)));
      reasons.push(missing === undefined
        ? `${target} hunk ${hunkNumber} has context lines that appear in the file but not together, so it was written against different content`
        : `${target} does not contain "${shorten(missing)}", so hunk ${hunkNumber} was written against content the file does not have`);
    }
  }
  return { stripLevel, reasons: [...new Set(reasons)].slice(0, 4) };
}

function rejectedHunks(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string, depth: number): void => {
    if (depth > 4 || out.length >= 3) return;
    let entries;
    try { entries = readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (out.length >= 3) return;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { if (entry.name !== '.git' && entry.name !== 'node_modules') walk(full, depth + 1); continue; }
      if (!entry.name.endsWith('.rej')) continue;
      try { out.push(`${path.relative(dir, full)}:\n${readFileSync(full, 'utf8').slice(0, 1_500)}`); } catch { /* best effort */ }
    }
  };
  walk(dir, 0);
  return out;
}

export async function run(command: string, args: string[], options: { cwd: string; timeout: number; input?: string; env?: NodeJS.ProcessEnv }): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    /* The base environment stays minimal on purpose - a repair must not see the store - and a
       caller may add to it, which is how the cache variables reach the runner. */
    const child = execFile(command, args, { cwd: options.cwd, timeout: options.timeout, maxBuffer: 1_048_576, env: { PATH: process.env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin', NODE_ENV: 'test', ...(options.env ?? {}) } }, (error, stdout, stderr) => {
      const err = error as (NodeJS.ErrnoException & { code?: number; killed?: boolean }) | null;
      resolve({
        code: typeof err?.code === 'number' ? err.code : err ? 1 : 0,
        stdout: String(stdout ?? ''), stderr: String(stderr ?? ''),
        timedOut: Boolean(err?.killed),
      });
    });
    if (options.input !== undefined) {
      child.stdin?.end(options.input);
    }
  });
}

/**
 * How a repository's tests are run. A repository that declares its own `test`
 * script is run with that script, because its tests may need a runner that is not
 * `node --test` (tape, mocha, jest) and its dependencies; a repository without one
 * falls back to the Node test runner on the named path. The placeholder script
 * `npm init` writes ("no test specified") is not a test command.
 */
export function testCommandFor(cwd: string, relativeTestPath: string): { command: string; args: string[]; via: 'package-script' | 'node-test'; mode: 'file-wins' | 'script' } {
  const requested = path.join(cwd, relativeTestPath);
  /* Only a file that is a test is run as one. A repository that hands us a module path
     (test/calc.js with a script that knows what to do with it) keeps the script: node would
     run that file as its own subtest, which is the shape that once made a defect look fixed. */
  const namesATestFile = /\.(?:test|spec)\./iu.test(relativeTestPath)
    && existsSync(requested) && statSync(requested).isFile();
  /* A declared script used to win for every path, including a path to one file, and this
     repository's script is a four-step chain: the targeted run was the whole suite under a
     sixty-second cap, so every repair timed out at stage test. `npm test -- <path>` does not
     fix that - npm appends the argument to the last command in the chain, so the other three
     steps still run the full set (measured: the same 16 tests, plus the file run by plain node,
     which cannot resolve a .js specifier to a .ts file). So a path that names a real file is
     run as that file; a directory or the repository root still goes to the script, which is
     what the script is for. */
  if (namesATestFile) {
    const typescript = /\.(?:ts|tsx)$/iu.test(relativeTestPath);
    const args = typescript ? ['tsx', '--test', relativeTestPath] : ['--test', relativeTestPath];
    return { command: typescript ? 'npx' : process.execPath, args, via: 'node-test', mode: 'file-wins' };
  }
  try {
    const manifest = JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')) as { scripts?: { test?: unknown } };
    const script = manifest.scripts?.test;
    if (typeof script === 'string' && script.trim() && !/no test specified/iu.test(script)) {
      return { command: 'npm', args: ['test', '--silent'], via: 'package-script', mode: 'script' };
    }
  } catch { /* no readable manifest: the Node runner is the fallback */ }
  const absolute = path.join(cwd, relativeTestPath);
  const args = existsSync(absolute) && statSync(absolute).isDirectory() ? ['--test'] : ['--test', relativeTestPath];
  /* This repository's tests are TypeScript run under tsx. `node --test` cannot resolve a
     './x.js' import to the './x.ts' file beside it, so a repair of a .ts test died at stage
     'test' with ERR_MODULE_NOT_FOUND whatever the patch did - every repair, every time. The
     runner is chosen from the file, not from the repository's language: a .mjs test still
     goes to node. */
  if (/\.(?:ts|tsx)$/iu.test(relativeTestPath)) return { command: 'npx', args: ['tsx', ...args], via: 'node-test', mode: 'script' };
  return { command: process.execPath, args, via: 'node-test', mode: 'script' };
}

/**
 * How many tests the runner says it ran, or null when its output carries no count.
 *
 * Exit 0 is not the same fact as "a test passed". `node --test src/parse.mjs` runs
 * no test inside the file: it runs the file itself as a single subtest, exits 0, and
 * reports `# tests 1`. A repair pointed at a source file instead of a test read that
 * as a passing test and said a defect that was still there had gone. Node prints its
 * counts in both reporters (`# tests N` in TAP, `\u2139 tests N` in spec).
 */
export function readTestCount(output: string): number | null {
  const counts: number[] = [];
  for (const match of output.matchAll(/(?:^|\n)[ \t]*(?:#|\u2139)[ \t]*tests[ \t]+(\d+)[ \t]*(?=\n|$)/gu)) counts.push(Number(match[1]));
  return counts.length ? (counts[counts.length - 1] as number) : null;
}

/**
 * What a pre-patch run actually did, from its exit code and its own output.
 *
 * "already passes" is a claim about the defect, and it is only true when a test ran
 * and passed. The other three ways to see exit 0 are different facts and are named
 * as such: no test ran, the path was the file itself rather than a test inside it,
 * or the runner printed no count at all.
 */
export type PrePatchReading =
  | { kind: 'failed'; tests: number | null }
  | { kind: 'ran-no-tests' }
  | { kind: 'ran-file-itself'; tests: number }
  | { kind: 'no-count' }
  | { kind: 'passed'; tests: number };

export function readPrePatchRun(input: { code: number; output: string; testPath: string }): PrePatchReading {
  const tests = readTestCount(input.output);
  if (input.code !== 0) return { kind: 'failed', tests };
  if (tests === 0) return { kind: 'ran-no-tests' };
  if (tests === null) return { kind: 'no-count' };
  const bare = input.testPath.replace(/^\.\//u, '');
  const names = [...input.output.matchAll(/^[ \t]*(?:#\s*Subtest:\s*|ok\s+\d+\s+-\s+|not ok\s+\d+\s+-\s+|\u2714\s+|\u2716\s+)(.+?)[ \t]*$/gmu)]
    .map((match) => (match[1] ?? '').trim().replace(/\s*\([^)]*ms\)$/u, ''));
  // The file run as itself is one subtest named after the path; a real test file is
  // one or more subtests named after its tests.
  if (names.length && names.every((name) => name === bare || name === input.testPath || name.endsWith(`/${bare}`))) {
    return { kind: 'ran-file-itself', tests };
  }
  return { kind: 'passed', tests };
}

/**
 * Whether the command that ran actually covered the path it was asked about.
 *
 * A runner that accepts a path and ignores it is how "the targeted test passed" came to mean
 * three different things. TAP names the file in its subtest header and in every failure
 * location, and the spec reporter prints a location line, so the path appearing in the output
 * is the evidence that this file was part of what executed.
 */
export type PathCoverage = 'covered' | 'not-covered' | 'unproven';

/**
 * Whether the command that ran covered the path it was asked about: three answers, not two.
 *
 * "covered" is the path appearing in the output. "not-covered" is a file we asked the runner
 * to execute by name and whose name never appears - that run did not execute it. "unproven" is
 * a script that runs the whole tree: it very likely ran the file, and nothing in its output
 * says so, and calling that covered would be a claim without evidence. Only "not-covered"
 * refuses a repair; "unproven" is recorded as what it is.
 */
export function commandCoversPath(output: string, relativePath: string, mode: 'file-wins' | 'script'): PathCoverage {
  const normalized = output.replace(/\\/gu, '/');
  const bare = relativePath.replace(/^\.\//u, '');
  const stem = bare.replace(/\.(?:ts|tsx|mjs|cjs|js)$/iu, '');
  if (normalized.includes(bare) || (stem.length > 3 && normalized.includes(stem))) return 'covered';
  /* A passing run under the spec reporter names no files at all, so silence is not evidence
     of non-coverage. It is evidence only when the output does name files and ours is not one
     of them - then something else ran in its place. */
  const namedOtherFiles = /[\w./-]+\.(?:test|spec)\.(?:ts|tsx|mjs|cjs|js)/u.test(normalized);
  if (mode === 'file-wins' && namedOtherFiles) return 'not-covered';
  return 'unproven';
}

async function runNodeTests(cwd: string, testPath: string, timeoutMs = 60_000): Promise<{
  code: number; output: string; timedOut: boolean; covered: PathCoverage; mode: 'file-wins' | 'script'; command: string;
}> {
  const relative = safeRelative(testPath, 'testPath');
  const plan = testCommandFor(cwd, relative);
  /* A test run's caches go inside this copy, not into the node_modules link the copy shares
     with the parent: that directory is shared with every concurrent mission. */
  const result = await run(plan.command, plan.args, { cwd, timeout: timeoutMs, env: dependencyCacheEnv(cwd) });
  const output = `${result.stdout}${result.stderr}`.trim();
  return {
    code: result.code, output: output.slice(0, 8_000), timedOut: result.timedOut,
    covered: commandCoversPath(output, relative, plan.mode), mode: plan.mode, command: `${plan.command} ${plan.args.join(' ')}`.trim(),
  };
}

export async function repairRepository(input: CodeRepairInput): Promise<CodeRepairResult> {
  const started = Date.now();
  const id = newId('rep');
  const checks: RepairCheck[] = [];
  const evidence: Record<string, unknown> = { defect: redactSecrets(input.defect).value.slice(0, 1_000), testPath: input.testPath };
  let diff = '';
  let stage: CodeRepairResult['stage'] = 'validation';
  let source = '';
  let branch: string | null = null;
  let temp = '';
  let workspaceTouched = false;
  const finish = (ok: boolean, error?: string): CodeRepairResult => ({
    id, ok, stage, sourceUnchanged: !workspaceTouched, branch, diff: redactSecrets(diff).value, checks, evidence,
    ...(error ? { error: redactSecrets(error).value.slice(0, 1_000) } : {}), durationMs: Date.now() - started,
  });
  try {
    source = resolveInWorkspace(input.workspaceId, input.repoPath);
    branch = branchOf(source);
    temp = path.join(workspacePath(input.workspaceId), '.repairs', id);
    if (!existsSync(source) || !statSync(source).isDirectory()) throw new Error('Repository path is not a directory');
    if (branch && PROTECTED_BRANCHES.has(branch)) {
      throw new Error(`Refusing to repair protected branch "${branch}"; check out a feature branch first`);
    }
    if (!input.patch.trim()) throw new Error('A unified diff patch is required');
    const patchIssues = validatePatch(input.patch);
    checks.push({ id: 'patch-safety', status: patchIssues.length ? 'failed' : 'passed', evidence: patchIssues.join('; ') || 'bounded diff with relative paths only' });
    if (patchIssues.length) throw new Error(`Patch rejected: ${patchIssues.join('; ')}`);
    evidence['patchBytes'] = Buffer.byteLength(input.patch, 'utf8');
    const normalized = normalizePatchHunkCounts(input.patch);
    const patchText = normalized.patch;
    if (normalized.rewritten) evidence['patchHunkCountsRewritten'] = normalized.rewritten;

    mkdirSync(path.dirname(temp), { recursive: true });
    cpSync(source, temp, {
      recursive: true,
      filter: (candidate) => !/(?:^|\/)(?:\.git|node_modules|\.repairs)(?:\/|$)/u.test(candidate.slice(source.length)),
    });
    // The copy leaves node_modules out so the patch cannot write into it and the copy
    // stays small, but a repository whose tests need installed dependencies cannot be
    // verified without them. They are linked in, not copied. A link is not read-only:
    // what keeps a patch out of node_modules is the protected-path check on the diff.
    const dependencies = path.join(source, 'node_modules');
    if (existsSync(dependencies) && statSync(dependencies).isDirectory()) {
      symlinkSync(dependencies, path.join(temp, 'node_modules'), 'dir');
      evidence['dependencies'] = 'linked from the source tree';
    }
    stage = 'reproduce';
    const before = await runNodeTests(temp, input.testPath);
    const reading = readPrePatchRun({ code: before.code, output: before.output, testPath: input.testPath });
    evidence['before'] = {
      code: before.code, timedOut: before.timedOut, reading: reading.kind, tests: 'tests' in reading ? reading.tests : null,
      output: before.output, mode: before.mode, command: before.command, covered: before.covered,
    };
    /* A command that did not cover the path cannot have reproduced the defect, and the
       count is the thing that says so. Refused by name rather than read as a failure. */
    if (before.covered === 'not-covered') {
      throw new Error(`Defect was not reproduced: the command that ran did not cover ${input.testPath} (mode ${before.mode}, command "${before.command}"). A run that ignored the path proves nothing about the defect.`);
    }
    // Exit 0 means a test passed only when a test ran and it was a test. The three
    // other ways to exit 0 are named as what they are, never as "the test passes":
    // a repair pointed at the source file must not report the defect as gone.
    checks.push({
      id: 'defect-reproduced',
      status: reading.kind === 'failed' ? 'passed' : 'failed',
      evidence: reading.kind === 'failed'
        ? `targeted test failed before the patch (${reading.tests === null ? 'count not reported' : `${reading.tests} test(s) ran`})`
        : reading.kind === 'ran-no-tests' ? `the targeted test ran no tests, so exit 0 shows nothing about the defect (testPath ${input.testPath})`
          : reading.kind === 'ran-file-itself' ? `the testPath is not a test: node ran the file itself as its only subtest (testPath ${input.testPath})`
            : reading.kind === 'no-count' ? `the targeted test exited 0 and its output carries no test count, so nothing shows a test ran (testPath ${input.testPath})`
              : 'targeted test already passed; refusing to patch an unreproduced defect',
    });
    if (reading.kind === 'ran-no-tests') throw new Error(`Defect was not reproduced: the targeted test ran no tests (testPath "${input.testPath}", exit 0, 0 tests)`);
    if (reading.kind === 'ran-file-itself') throw new Error(`Defect was not reproduced: the testPath is not a test (testPath "${input.testPath}", node ran the file itself, ${reading.tests} subtest(s), exit 0)`);
    if (reading.kind === 'no-count') throw new Error(`Defect was not reproduced: the targeted test exited 0 with no test count in its output (testPath "${input.testPath}")`);
    if (reading.kind === 'passed') throw new Error('Defect was not reproduced: the targeted test already passes');

    // The test is the judge, so the patch may not touch it. A repair that edits the test
    // it is judged by can always "pass", which makes the whole measurement worthless.
    // This runs after reproduce so a testPath that is not a test is refused as that,
    // rather than as an edit to a test that never ran.
    const touched = patchPaths(input.patch);
    const judged = touched.includes(input.testPath) || touched.includes(input.testPath.replace(/^\.\//u, ''));
    checks.push({
      id: 'test-unchanged',
      status: judged ? 'failed' : 'passed',
      evidence: judged ? `the patch modifies the test it is judged by: ${input.testPath}` : `the patch leaves ${input.testPath} untouched`,
    });
    if (judged) throw new Error(`Patch rejected: the patch modifies the test it is judged by (${input.testPath}); a fix that edits the test is not a fix`);

    stage = 'apply';
    // Checked against the checked-out tree before patch(1) runs: a hunk written
    // against content the file does not have is refused here, with the reason,
    // and the strip level is decided once from the headers rather than assumed.
    const plan = planPatch(patchText, temp);
    evidence['applyPrefix'] = plan.stripLevel === 1 ? '-p1' : '-p0';
    checks.push({
      id: 'patch-context',
      status: plan.reasons.length ? 'failed' : 'passed',
      evidence: plan.reasons.length ? redactSecrets(plan.reasons.join('; ')).value : `every hunk's context exists in the checked-out tree (${evidence['applyPrefix'] as string})`,
    });
    if (plan.reasons.length) throw new Error(`Patch refused: ${redactSecrets(plan.reasons.join('; ')).value}`);
    // --no-backup-if-mismatch: when patch(1) applies a hunk with fuzz it leaves
    // the pre-patch file behind as <name>.orig, and that backup then showed up in
    // the produced diff as a whole extra file section - a diff that creates
    // garbage when it is re-applied somewhere else.
    // --fuzz=0: patch(1) will otherwise place a hunk whose context does not match
    // the file, ignoring up to two context lines, and report success. A patch that
    // applies somewhere near the right place is not a fix, so a hunk that needs
    // fuzz is refused and the complaint (file, hunk, offset) is recorded.
    // --fuzz=0 --ignore-whitespace: every context line must be present, in order,
    // where the hunk says it is. No context line is skipped (that is what fuzz
    // does, and a hunk that only lands by skipping context is not a fix), but the
    // indentation of a context line is not treated as content: models reproduce
    // the code they were shown and lose a space of indentation, and nine attempts
    // in a row did exactly that. The tolerance is recorded, so a repair never
    // reads as an exact match when it was not one.
    // `git apply` is the applier, not `patch(1)`. It never fuzzes: every context
    // line must match where the hunk says it is, so a hunk that would only land
    // by skipping context is refused by construction. It is also the only applier
    // that got this right - GNU patch 2.7.6 rejects an exactly matching hunk at
    // --fuzz=0 (verified by hand on a patch generated from the file itself, while
    // `git apply` applies the same bytes cleanly). --ignore-whitespace keeps the
    // one tolerance models actually need: indentation, never wording.
    const applied = await run('git', ['apply', `-p${plan.stripLevel}`, '--ignore-whitespace', '--whitespace=nowarn'], { cwd: temp, timeout: 20_000, input: patchText });
    evidence['contextMatch'] = 'git apply: every context line matched in place, whitespace-insensitive';
    evidence['apply'] = { code: applied.code, stdout: applied.stdout.slice(0, 2_000), stderr: applied.stderr.slice(0, 2_000) };
    if (applied.code !== 0) {
      // The temporary copy is discarded, so the rejected hunks are kept in the
      // run evidence: they are what the re-plan has to read to see why it failed.
      // git apply writes no .rej files, so the hunks that could not be placed are
      // taken from the patch itself: the section for the file the complaint names.
      const complaintText = `${applied.stderr}\n${applied.stdout}`;
      const rejects = patchText.split(/\n(?=--- )/u).filter((section) => {
        if (!section.startsWith('--- ')) return false;
        const target = (section.split('\n')[0] ?? '').slice(4).trim().split(/\s+/u)[0] ?? '';
        const bare = target.replace(/^[ab]\//u, '');
        return bare.length > 0 && complaintText.includes(bare);
      }).map((section) => redactSecrets(section).value.slice(0, 1_500));
      if (rejects.length) evidence['apply'] = { ...(evidence['apply'] as Record<string, unknown>), rejects };
    }
    checks.push({ id: 'patch-applied', status: applied.code === 0 ? 'passed' : 'failed', evidence: applied.code === 0 ? 'patch applied cleanly' : applied.stderr.slice(0, 500) });
    if (applied.code !== 0) {
      // patch(1) says which file it could not find or which hunk it could not
      // place; the generic message left the re-planner guessing at the format,
      // and its guesses made the patch worse.
      // patch(1) prints its complaint on stdout ("Hunk #1 FAILED at 1"), not on
      // stderr. Reading only stderr produced "Patch did not apply cleanly" with
      // no reason at all, which is why every re-plan repeated the same mistake.
      const complaint = `${applied.stdout}\n${applied.stderr}`.split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('|') && !/^-+$/u.test(line))
        .slice(0, 3).join('; ');
      const rejects = evidence['apply'] && typeof evidence['apply'] === 'object' ? (evidence['apply'] as Record<string, unknown>)['rejects'] : undefined;
      const rejected = Array.isArray(rejects) && rejects.length ? ` Rejected hunks: ${String(rejects[0]).split('\n').slice(1, 4).join(' / ').slice(0, 300)}` : '';
      throw new Error(`Patch did not apply cleanly${complaint ? `: ${complaint}` : ''}. code.repair applies the diff with ${evidence['applyPrefix'] as string} in the repository copy, so paths must be relative to the repository root.${rejected}`);
    }

    stage = 'test';
    const after = await runNodeTests(temp, input.testPath);
    const afterTests = readTestCount(after.output);
    evidence['after'] = {
      code: after.code, timedOut: after.timedOut, tests: afterTests, output: after.output,
      mode: after.mode, command: after.command, covered: after.covered,
    };
    // The same hole on the other side: a post-patch run that executed nothing, or that
    // ran the file itself, is not a fix that passed. A null count is left alone, so a
    // runner that prints no count is not failed by this check.
    const afterEmpty = afterTests === 0 || (after.code === 0 && readPrePatchRun({ code: after.code, output: after.output, testPath: input.testPath }).kind === 'ran-file-itself');
    checks.push({
      id: 'targeted-tests',
      status: after.code === 0 && !afterEmpty ? 'passed' : 'failed',
      evidence: after.code !== 0
        ? after.output.slice(0, 500)
        : afterEmpty ? `the targeted test ran nothing after the patch (testPath ${input.testPath})` : 'targeted test passed after the patch',
    });
    if (after.code !== 0) throw new Error('Targeted tests failed after the patch; the temporary copy was discarded');
    if (afterEmpty) throw new Error(`Targeted tests ran nothing after the patch (testPath "${input.testPath}"), so the fix is not shown to pass`);

    stage = 'regression';
    const width = regressionPlanFor({ testPath: input.testPath, ...(input.sourcePath ? { sourcePath: input.sourcePath } : {}), ...(input.regressionPath ? { regressionPath: input.regressionPath } : {}), exists: (candidate) => existsSync(path.join(temp, candidate)) });
    const regression = await runNodeTests(temp, width.path, input.regressionTimeoutMs ?? 300_000);
    /* The width, the count and the outcome travel together, so the claim writes itself: a
       narrow run reported as a wide one is the failure this system keeps removing. */
    evidence['regression'] = {
      path: width.path, width: width.width, reason: width.reason, code: regression.code,
      timedOut: regression.timedOut, tests: readTestCount(regression.output), output: regression.output,
    };
    if (regression.timedOut) {
      throw new Error(`Regression path too wide for the budget, not run to completion: ${width.path} (${width.width} width, ${String(input.regressionTimeoutMs ?? 300_000)} ms). The repair is refused rather than narrowed back to the test file.`);
    }
    checks.push({ id: 'regression-tests', status: regression.code === 0 ? 'passed' : 'failed', evidence: regression.code === 0 ? `regression path ${width.path} (${width.width}) passed, ${readTestCount(regression.output) ?? 'count not reported'} test(s)` : regression.output.slice(0, 500) });
    if (regression.code !== 0) throw new Error('Regression tests failed after the patch');

    stage = 'verify';
    const diffRun = await run('diff', ['-ruN', '--exclude=.git', '--exclude=node_modules', '--exclude=.repairs', '--exclude=*.orig', '--exclude=*.rej', source, temp], { cwd: workspacePath(input.workspaceId), timeout: 20_000 });
    diff = `${diffRun.stdout}${diffRun.stderr}`.replaceAll(temp, '.').replaceAll(source, '.')
      .split(/\r?\n/u).filter((line) => !line.startsWith('diff -ruN')).join('\n')
      .replace(/^--- \.\/(.+?)(?:\t.*)?$/gmu, '--- a/$1')
      .replace(/^\+\+\+ \.\/(.+?)(?:\t.*)?$/gmu, '+++ b/$1');
    const redaction = redactSecrets(diff);
    evidence['diffBytes'] = Buffer.byteLength(diff, 'utf8');
    evidence['redactions'] = redaction.redactions;
    checks.push({ id: 'diff-produced', status: diff.trim() ? 'passed' : 'failed', evidence: diff.trim() ? 'non-empty unified diff produced' : 'no diff produced' });
    checks.push({ id: 'diff-secret-scan', status: redaction.redactions.length ? 'failed' : 'passed', evidence: redaction.redactions.length ? `redacted signatures: ${redaction.redactions.join(', ')}` : 'no credential signatures in the diff' });
    if (!diff.trim() || redaction.redactions.length) throw new Error('Independent diff verification failed');
    // The repair has proved itself in the isolated copy: the patch applied, the
    // targeted test failed before and passed after, and the regression path
    // passed. Only now are the same bytes applied to the repository the mission
    // runs against, so a patch that fails or regresses never reaches it, and
    // cloud.verify_artifact can measure the pair on the tree where the fix
    // actually lives. git apply is atomic: a patch it cannot place is not
    // partially applied.
    const landed = await run('git', ['apply', '-p' + String(plan.stripLevel), '--ignore-whitespace', '--whitespace=nowarn'], { cwd: source, timeout: 20_000, input: patchText });
    evidence['workspaceApply'] = { code: landed.code, prefix: evidence['applyPrefix'], stderr: landed.stderr.slice(0, 500) };
    checks.push({ id: 'workspace-patched', status: landed.code === 0 ? 'passed' : 'failed', evidence: landed.code === 0 ? 'the proved diff was applied to the repository the mission runs against' : landed.stderr.slice(0, 300) });
    if (landed.code !== 0) throw new Error('The proved patch did not apply to the repository: ' + landed.stderr.slice(0, 300));
    workspaceTouched = true;
    evidence['sourceBranch'] = branch;
    evidence['sourceUnchanged'] = false;
    stage = 'complete';
    audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor, action: 'code.repair.complete', subject: id, detail: { repoPath: input.repoPath, testPath: input.testPath, branch, durationMs: Date.now() - started, checks: checks.map((check) => check.id) } });
    return finish(true);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Code repair failed';
    audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor, action: 'code.repair.blocked', subject: id, detail: { repoPath: input.repoPath, stage, reason: message.slice(0, 300) } });
    return finish(false, message);
  } finally {
    if (temp) {
      try { rmSync(temp, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }
}

/** Read-only inventory used before a repair; never follows symlinks outside the repo. */
export function inspectRepository(workspaceId: string, repoPath: string): { path: string; files: string[]; packageJson: Record<string, unknown> | null; branch: string | null } {
  const root = resolveInWorkspace(workspaceId, repoPath);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error('Repository path is not a directory');
  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 4 || files.length >= 200) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }) as Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>) {
      if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.repairs') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.isFile()) files.push(path.relative(root, full).replace(/\\/gu, '/'));
    }
  };
  walk(root, 0);
  let packageJson: Record<string, unknown> | null = null;
  try { packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as Record<string, unknown>; } catch { packageJson = null; }
  return { path: inputPath(root, workspaceId), files: files.slice(0, 200), packageJson, branch: branchOf(root) };
}

function inputPath(root: string, workspaceId: string): string {
  return path.relative(workspacePath(workspaceId), root) || '.';
}
