/**
 * The block's own checks, as a source of work that is measured rather than asserted.
 *
 * Typecheck, the suite and the build either pass or they do not, so a failure here is
 * a fact about the tree rather than a wish someone wrote down. This module runs the
 * three checks, turns each failure into a fingerprint, asks the failure to happen a
 * second time, and files the ones that really happen as backlog items. A failure that
 * does not happen twice is flaky: it is recorded and never filed, because a flaky
 * test is a work supply that never ends.
 *
 * Everything that touches the outside world is injected, so the whole decision is
 * testable without running a suite: the command runner, the filing call and the
 * clock.
 */
import {
  fingerprintOf, linkBacklogItem, listFindings, objectiveFor, parseBuildFailures, parseTestFailures,
  parseTypecheckFailures, recordHealthRun, safeRepoPath, titleFor, type HealthFailure,
} from './health-findings.js';
import { redactSecrets } from './secrets.js';
import { statSync } from 'node:fs';
import path from 'node:path';
import { workspacePath } from './workspace.js';
import { dependencyCacheEnv } from './dependency-cache.js';

export interface CommandResult { code: number; output: string; timedOut: boolean }
export type Runner = (command: string, args: string[], options: { cwd: string; timeoutMs: number; env?: NodeJS.ProcessEnv }) => CommandResult;

/**
 * The suite is asked for the runner's own machine-readable report, not its human one.
 *
 * The producer decides which failures are work by reading the suite's output, so the
 * format it reads has to be one that is designed to be parsed. It used to read whatever
 * the runner printed by default, which is the spec reporter on a terminal and something
 * else otherwise; on 13 and 14 December that left a real failing test (a spec-style
 * "✖ <test>" line) invisible, so a red tree filed nothing for two nights. TAP is the
 * runner's own stable contract, and asking for it explicitly means a change of default
 * reporter cannot blind the producer again.
 */
export const SUITE_REPORTER_ENV = '--test-reporter=tap';
/**
 * The environment the suite runs in.
 *
 * The block that runs this producer has WORA_OS_DB pointing at its own live store, and the
 * suite inherited it: every test that does not set a store of its own opened the block's real
 * database and took a writer lease on it, which collided with the block's own lease. On 16
 * December that produced fifteen "reproduced" failures in files that pass in every other
 * environment - the error text was literally "SQLite writer lease is held by runnervm5g69j:6992"
 * in three of them - and the loop would have tried to repair the tests rather than the cause.
 * A test run must not write to the store the loop is running from, so the store and the
 * workspace are removed here and each test uses its own temp paths, which is how they pass.
 */
export const SUITE_SCRUBBED_ENV = ['WORA_OS_DB', 'WORA_OS_ROLE', 'WORA_WORKSPACE', 'WORA_WORKSPACE_ID', 'WORA_OS_WORKSPACE_ID'];
/**
 * The suite's environment: the block's store keys removed, the TAP reporter added.
 *
 * The reporter is a measuring instrument, not part of the tree. It belongs to the suite run
 * because the producer reads that output, and it does not belong to the isolation re-run: on
 * 16 December the re-run was given this environment, and seven src/os/test-json-reporter.test.ts
 * assertions were filed as reproduced that pass 7/7 under the default reporter and fail under
 * --test-reporter=tap. The re-run measures the file, so it gets the store scrub without the
 * instrument: `scrubbedEnv`.
 */
export function scrubbedEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const scrubbed: NodeJS.ProcessEnv = { ...env };
  for (const key of SUITE_SCRUBBED_ENV) delete scrubbed[key];
  return scrubbed;
}
export function suiteEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const existing = (env['NODE_OPTIONS'] ?? '').trim();
  return { ...scrubbedEnv(env), NODE_OPTIONS: `${existing} ${SUITE_REPORTER_ENV}`.trim() };
}

export interface ProduceInput {
  workspaceId: string;
  commit: string;
  /** The directory the checks run in (api-server). */
  apiDir: string;
  /** The repository copy a filed item points the mission at. */
  repoDir: string;
  run: Runner;
  /** Files one item and returns its backlog id, or null when nothing was filed. */
  file?: (failure: HealthFailure, objective: string, title: string) => string | null;
  typecheckTimeoutMs?: number;
  suiteTimeoutMs?: number;
  buildTimeoutMs?: number;
  retestTimeoutMs?: number;
  now?: string;
}

export interface HealthReport {
  commit: string;
  typecheck: 'pass' | 'fail';
  suite: 'pass' | 'fail';
  /** The suite command's own exit code, so a failing line never needs explaining. */
  suiteExit: number;
  /**
   * Why the suite line says what it says when the counts cannot explain it. A suite
   * that exits non-zero while naming no failing test is a real state: nothing was
   * reproduced and nothing was filed, and the line has to say that itself.
   */
  suiteNote: string;
  /**
   * The last few lines of the suite's own output, redacted, and only when it failed
   * while naming no failing test. The parser reads `not ok N -` lines; a step that
   * fails in another shape would otherwise leave a reader with a failing check and no
   * way to name it. Empty on every other path, because a passing run has nothing to
   * explain and a named failure already says what broke.
   */
  suiteTail: string[];
  build: 'pass' | 'fail';
  /** Checks that ran out of time. A killed run is not a measured failure. */
  truncated: string[];
  failures: number;
  reproduced: number;
  flaky: number;
  /** Failures that failed as a group and passed alone: filed, because they are real work. */
  orderDependent: number;
  orderDependentList: Array<{ file: string; kind: string; test: string }>;
  filed: number;
  /**
   * The failures that went into the queue, named with the item each one became. The
   * count alone cannot tell a filing from a filing that was never made, and the bucket
   * that carries work into the queue has to be as inspectable as the one that hides it.
   */
  filedList: Array<{ file: string; kind: string; backlogId: string }>;
  notFiled: Array<{ file: string; kind: string; why: string }>;
  /**
   * The failures that did not reproduce when the same test was run alone again, named
   * rather than counted. This is the one bucket where a real failure can disappear: it is
   * recorded and never filed, so a reader who sees only a number cannot tell a genuine
   * flake from a red that was re-run into a green.
   */
  flakyList: Array<{ file: string; kind: string; test: string; why: string }>;
}

const escapePattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * Does this failure happen again on the same commit? One test re-run, with the
 * test-name pattern pinned to the failure, is enough to tell a flake from a defect.
 * A failure with no file, or a compiler or bundler failure, is not re-run: those are
 * deterministic, and re-running a whole build to prove it would cost the block.
 */
export function reproducedOnRetry(failure: HealthFailure, input: Pick<ProduceInput, 'apiDir' | 'run' | 'retestTimeoutMs'>): boolean {
  if (failure.kind !== 'test-assertion' && failure.kind !== 'test-timeout') return true;
  const relative = safeRepoPath(failure.file);
  if (!relative || !failure.test) return true;
  /* The whole file, in a fresh process, with no name pattern.
     This used to re-run only the named test with --test-name-pattern. On 16 December fifteen
     files were reported as reproduced that way and every one of them passed when the file was
     run whole, alone and in pairs: the re-run was a different run mode, not an isolation check,
     and a repair mission told to fix one of those assertions would have gone into that file's
     logic and found nothing wrong. The defect is that the files interfere when they share a
     process, and that is one defect, not fifteen.
     So a failure is reproduced only when the same named test fails again in a fresh process
     running its whole file. A file that fails here but on a different test is also not this
     test's defect: it is the same shared-state evidence. */
  /* The same environment the suite gets. The suite was scrubbed of WORA_OS_DB and the block's
     other store keys, and the retest was not, so it ran the file against the live store path the
     block is using - the leak this was meant to close, one layer in. On 16 December four files
     were filed as reproduced that pass in a clean environment on both the tree before and after
     that day's merges. A retest is only an isolation check if it runs where the suite ran. */
  const result = input.run('npx', ['tsx', '--test', relative], {
    cwd: input.apiDir, timeoutMs: input.retestTimeoutMs ?? 300_000, env: { ...scrubbedEnv(), ...dependencyCacheEnv(input.apiDir) },
  });
  if (result.code === 0) return false;
  const again = parseTestFailures(String(result.output ?? ''), false);
  if (!again.length) return true;
  return again.some((entry) => entry.test === failure.test);
}

/** A repository-relative path: TAP prints an absolute one, and an objective needs neither. */
function relativeTo(file: string, apiDir: string): string {
  if (!file) return '';
  if (!file.startsWith('/')) return file;
  const prefix = apiDir.endsWith('/') ? apiDir : `${apiDir}/`;
  return file.startsWith(prefix) ? file.slice(prefix.length) : '';
}

export interface HealthMeasurement {
  typecheck: 'pass' | 'fail';
  suite: 'pass' | 'fail';
  suiteExit: number;
  /** The suite's own output, kept only so a failure the parser could not name can be read. */
  suiteOutput: string;
  build: 'pass' | 'fail';
  truncated: string[];
  failures: HealthFailure[];
  reproduced: HealthFailure[];
  flaky: HealthFailure[];
  /**
   * Failures that passed alone but failed as a group: two or more tests in one file failing
   * in the suite run and every one of them passing when run by itself is not a flake, it is
   * the file's tests sharing state. It gets filed, because a flake is never work and this is.
   */
  orderDependent: HealthFailure[];
}

/**
 * Run the checks and decide which failures are real. It touches no database on
 * purpose: the checks block for minutes, and a process that holds the store's writer
 * lease through a blocking run loses it, because the lease is renewed on a timer that
 * cannot fire while the event loop is blocked. Measuring first and recording after
 * keeps every write inside a few seconds of opening the store.
 */
export function measureHealth(input: ProduceInput): HealthMeasurement {
  const typecheck = input.run('npx', ['tsc', '--noEmit', '-p', 'tsconfig.json'], { cwd: input.apiDir, timeoutMs: input.typecheckTimeoutMs ?? 600_000 });
  const suite = input.run('npm', ['test', '--silent'], { cwd: input.apiDir, timeoutMs: input.suiteTimeoutMs ?? 2_700_000, env: { ...suiteEnv(), ...dependencyCacheEnv(input.apiDir) } });
  const build = input.run('npm', ['run', 'build', '--silent'], { cwd: input.apiDir, timeoutMs: input.buildTimeoutMs ?? 900_000 });

  // A check that ran out of time says nothing about the tree: its output is a partial
  // log, and parsing a partial log would file a failure that was never measured.
  const truncated: string[] = [];
  if (typecheck.timedOut) truncated.push('typecheck');
  if (suite.timedOut) truncated.push('suite');
  if (build.timedOut) truncated.push('build');
  const failures: HealthFailure[] = [
    ...(typecheck.timedOut ? [] : parseTypecheckFailures(typecheck.output)),
    ...(suite.timedOut ? [] : parseTestFailures(suite.output, false)),
    ...(build.timedOut ? [] : parseBuildFailures(build.output)),
  ].map((failure) => ({ ...failure, file: relativeTo(failure.file, input.apiDir) }));

  const reproduced: HealthFailure[] = [];
  const passedAlone: HealthFailure[] = [];
  for (const failure of failures) {
    if (reproducedOnRetry(failure, input)) reproduced.push(failure); else passedAlone.push(failure);
  }
  /* One test that passes alone is a flake and is never work. Two or more in the same file,
     all of them failing together in the suite and all passing alone, is a different fact: the
     file's tests share state, so the suite order decides the result. That is a defect with a
     cause, and calling it flaky put it in the bin that files nothing - which is where the
     seven tests of src/os/test-json-reporter.test.ts sat in every block on 16 December. */
  const aloneByFile = new Map<string, number>();
  for (const failure of passedAlone) aloneByFile.set(failure.file, (aloneByFile.get(failure.file) ?? 0) + 1);
  const orderDependent: HealthFailure[] = [];
  const flaky: HealthFailure[] = [];
  for (const failure of passedAlone) {
    const together = aloneByFile.get(failure.file) ?? 0;
    if (together < 2) { flaky.push(failure); continue; }
    orderDependent.push({
      ...failure,
      detail: `order-dependent: ${together} tests in this file failed together in the suite run and every one of them passed when run alone. The suite order decides the result, so this is shared state in the file rather than a one-off failure.`,
    });
  }

  return {
    typecheck: typecheck.code === 0 ? 'pass' : 'fail',
    suite: suite.code === 0 ? 'pass' : 'fail',
    suiteExit: suite.code,
    suiteOutput: suite.output,
    build: build.code === 0 ? 'pass' : 'fail',
    truncated, failures, reproduced, flaky, orderDependent,
  };
}

/** A repository-relative path, resolved against the copy the mission is pointed at. */
export function sourceExistsIn(root: string): (repoPath: string) => boolean {
  const base = path.resolve(root);
  return (repoPath: string) => {
    const full = path.resolve(base, 'api-server', repoPath);
    // A path that escapes the copy is not a file in it.
    if (!full.startsWith(base + path.sep)) return false;
    try { return statSync(full).isFile(); } catch { return false; }
  };
}

export function recordHealth(input: ProduceInput, measured: HealthMeasurement): HealthReport {
  const recorded = recordHealthRun({
    workspaceId: input.workspaceId, commit: input.commit,
    reproduced: measured.reproduced, flaky: measured.flaky, orderDependent: measured.orderDependent, now: input.now,
  });

  const notFiled: HealthReport['notFiled'] = [];
  const filedList: HealthReport['filedList'] = [];
  let filed = 0;
  // File the ones that are open and unlinked. The same fingerprint is one item until it
  // closes or changes, so a block five hours later does not file it again.
  const open = new Map(listFindings(input.workspaceId, 'open').map((row) => [row.fingerprint, row]));
  /* A measured frame is only handed on when it is a file in the copy the mission gets. */
  const sourceExists = sourceExistsIn(path.resolve(workspacePath(input.workspaceId), input.repoDir));
  for (const failure of [...measured.reproduced, ...measured.orderDependent]) {
    const fingerprint = fingerprintOf(failure);
    const path = safeRepoPath(failure.file);
    if (!path) { notFiled.push({ file: failure.file, kind: failure.kind, why: 'the path is not one we will put in an objective' }); continue; }
    const row = open.get(fingerprint);
    if (!row) { notFiled.push({ file: path, kind: failure.kind, why: 'not open after recording' }); continue; }
    if (row.backlogId) { notFiled.push({ file: path, kind: failure.kind, why: `already filed as ${row.backlogId}` }); continue; }
    /* The measured frame travels into the objective, and it is the only source path the
       planner is given: derived from the failure's own stack, never from the test's name. */
    const id = input.file?.(
      { ...failure, file: path },
      objectiveFor({ kind: failure.kind, file: path, fingerprint, ...(failure.sourceFrame ? { sourceFrame: failure.sourceFrame } : {}) }, input.repoDir, sourceExists),
      titleFor({ file: path, kind: failure.kind }),
    );
    if (id) { linkBacklogItem(input.workspaceId, fingerprint, id); filed += 1; filedList.push({ file: path, kind: failure.kind, backlogId: id }); }
    else notFiled.push({ file: path, kind: failure.kind, why: 'nothing filed' });
  }
  // The line has to explain itself. A suite that fails while naming no test is the one
  // state a reader cannot tell from the counts, and it is exactly the state that needs
  // saying out loud rather than being read as a filing that went missing.
  const suiteNote = measured.suite === 'pass' ? ''
    : measured.truncated.includes('suite') ? 'the suite ran out of time; its partial output was not parsed, so nothing was reproduced or filed'
    : measured.failures.length === 0 ? `the suite command exited ${measured.suiteExit} and its output named no failing test, so nothing was reproduced or filed`
    : '';
  const suiteTail = measured.suite !== 'pass' && measured.failures.length === 0 && !measured.truncated.includes('suite')
    ? measured.suiteOutput.split('\n').map((line) => line.trimEnd()).filter(Boolean).slice(-20).map((line) => redactSecrets(line).value.slice(0, 400))
    : [];
  return {
    commit: input.commit,
    typecheck: measured.typecheck,
    suite: measured.suite,
    suiteExit: measured.suiteExit,
    suiteNote,
    suiteTail,
    build: measured.build,
    truncated: measured.truncated,
    failures: measured.failures.length,
    reproduced: measured.reproduced.length,
    flaky: recorded.flaky,
    orderDependent: measured.orderDependent.length,
    orderDependentList: measured.orderDependent.map((failure) => ({
      file: safeRepoPath(failure.file) ?? failure.file,
      kind: failure.kind,
      test: failure.test ?? '',
    })),
    flakyList: measured.flaky.map((failure) => ({
      file: safeRepoPath(failure.file) ?? failure.file,
      kind: failure.kind,
      test: failure.test ?? '',
      why: 'failed in the suite run and passed when the same test was run alone again, so it was recorded and not filed',
    })),
    filed,
    filedList,
    notFiled,
  };
}

/** The whole thing, for callers that are not racing a writer lease. */
export function produceHealth(input: ProduceInput): HealthReport {
  return recordHealth(input, measureHealth(input));
}
