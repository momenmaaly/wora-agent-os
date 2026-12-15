#!/usr/bin/env node
/**
 * One JSON line per test, written by the run itself.
 *
 * Until now the only per-test record of a failing run was the runner's own text log,
 * which has to be parsed after the fact. Parsing loses what the log never printed: 73 of
 * the 147 failing-test occurrences in the 15 December export carried no exception type
 * and no in-repo frame, because the runner's "failing tests:" summary list repeats the
 * test's name without its detail block. It also keeps only the latest attempt of a re-run.
 *
 * This reporter is a second destination on the same run: the spec reporter still writes
 * the log exactly as before, and this one appends structured rows to its own file. Same
 * tests, same pass/fail, one more artifact.
 *
 * Usage, alongside the normal output:
 *   node --test --test-reporter=spec --test-reporter-destination=stdout \
 *     --test-reporter=./src/scripts/test-json-reporter.mjs \
 *     --test-reporter-destination=/tmp/os-results/one-file.jsonl one-file.test.ts
 *
 * Rows (schema 1), one per line, in the order the runner emitted them:
 *   {"type":"run", ...}       first line: when, which node, which root the paths are relative to
 *   {"type":"test", ...}      one per test and one per group; outcome pass|fail
 *   {"type":"summary", ...}   last line: counts, so an empty file and a zero are different facts
 *
 * A "test" row carries: node_id (the ancestor names joined with " > ", then the test's own
 * name), name, ancestors, file (relative to the repo root), line, column, duration_ms,
 * test_number, aggregate (true for a group whose failure is only that its children failed),
 * and exception {name, message, code, failure_type, first_in_repo_frame {file, line,
 * column, function}}. first_in_repo_frame skips node: internals and node_modules, so it is
 * the innermost frame that belongs to this repository - the one that names the code at fault.
 *
 * Env: WORA_TEST_REPO_ROOT (paths are made relative to this; defaults to GITHUB_WORKSPACE,
 * then the nearest ancestor of the working directory holding .git).
 *
 * The reporter never throws and never changes the run's result: a reporter that broke would
 * turn a green run red, so every row is built inside try/catch and a failure to build one
 * costs that row and a single "reporter_error" line, not the run.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA = 1;

function repoRoot() {
  const fromEnv = process.env['WORA_TEST_REPO_ROOT'] || process.env['GITHUB_WORKSPACE'] || '';
  if (fromEnv) return path.resolve(fromEnv);
  let dir = process.cwd();
  for (let i = 0; i < 12; i += 1) {
    if (existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return process.cwd();
}

const ROOT = repoRoot();

function toPath(file) {
  if (!file) return '';
  if (file.startsWith('file://')) {
    try {
      return fileURLToPath(file);
    } catch {
      return file;
    }
  }
  return file;
}

function rel(file) {
  const abs = toPath(file);
  if (!abs) return '';
  if (!path.isAbsolute(abs)) return abs;
  const r = path.relative(ROOT, abs);
  if (r.startsWith('..')) return abs;
  return r.split(path.sep).join('/');
}

const FRAME = /^\s*at\s+(?:(.*?)\s+\()?(.+?):(\d+):(\d+)\)?\s*$/;

function framesOf(stack) {
  const out = [];
  for (const line of String(stack || '').split('\n')) {
    const m = FRAME.exec(line);
    if (!m) continue;
    out.push({ fn: m[1] || '', file: toPath(m[2]), line: Number(m[3]), column: Number(m[4]) });
  }
  return out;
}

function firstInRepoFrame(stack) {
  for (const f of framesOf(stack)) {
    if (f.file.startsWith('node:')) continue;
    if (f.file.includes('node_modules')) continue;
    if (!path.isAbsolute(f.file)) continue;
    const r = rel(f.file);
    if (r.startsWith('/') || r.startsWith('..')) continue;
    return { file: r, line: f.line, column: f.column, function: f.fn || null };
  }
  return null;
}

function exceptionOf(details) {
  const error = details && details.error;
  if (!error) return null;
  const rawCause = error.cause;
  const cause = rawCause instanceof Error ? rawCause : null;
  const leaf = cause ?? error;
  const stack =
    typeof leaf.stack === 'string' ? leaf.stack : typeof error.stack === 'string' ? error.stack : '';
  const message = String(leaf.message ?? error.message ?? '');
  return {
    name: leaf.name || error.name || 'Error',
    message: message.split('\n')[0].slice(0, 400),
    // The runner wraps every failure in its own Error carrying code ERR_TEST_FAILURE, with
    // the real error in .cause. That wrapper code says only that a test failed, so it is
    // never the exception's code: an AssertionError keeps ERR_ASSERTION, a plain throw has none.
    code: leaf.code ?? (leaf === error && error.code !== 'ERR_TEST_FAILURE' ? error.code : null),
    failure_type: error.failureType ?? null,
    first_in_repo_frame: firstInRepoFrame(stack),
  };
}

function line(obj) {
  return JSON.stringify(obj) + '\n';
}

export default async function* testJsonReporter(source) {
  const counts = { tests: 0, passed: 0, failed: 0, aggregates: 0 };
  // Ancestry comes from test:start, not from the pass/fail rows: a group reports after its
  // children, so by then its name is too late to label them. test:start fires before a
  // group's first child and carries its nesting depth.
  const started = [];
  let reportedBreak = false;
  yield line({
    schema: SCHEMA,
    type: 'run',
    started_at: new Date().toISOString(),
    node: process.version,
    repo_root: ROOT,
  });
  for await (const event of source) {
    try {
      if (event && event.type === 'test:start') {
        const sd = event.data || {};
        const sn = Number.isInteger(sd.nesting) ? sd.nesting : 0;
        started[sn] = sd.name;
        started.length = sn + 1;
        continue;
      }
      if (!event || (event.type !== 'test:pass' && event.type !== 'test:fail')) continue;
      const d = event.data || {};
      const nesting = Number.isInteger(d.nesting) ? d.nesting : 0;
      const ancestors = started.slice(0, nesting).filter((n) => typeof n === 'string' && n);
      started.length = nesting;
      const details = d.details || {};
      const aggregate = details.error?.failureType === 'subtestsFailed';
      const failed = event.type === 'test:fail';
      counts.tests += 1;
      if (failed) counts.failed += 1;
      else counts.passed += 1;
      if (aggregate) counts.aggregates += 1;
      yield line({
        schema: SCHEMA,
        type: 'test',
        outcome: failed ? 'fail' : 'pass',
        aggregate,
        node_id: [...ancestors, d.name ?? ''].join(' > '),
        name: d.name ?? '',
        ancestors,
        file: rel(d.file),
        line: d.line ?? null,
        column: d.column ?? null,
        duration_ms: details.duration_ms ?? null,
        test_number: d.testNumber ?? null,
        exception: failed ? exceptionOf(details) : null,
      });
    } catch (err) {
      if (!reportedBreak) {
        reportedBreak = true;
        yield line({
          schema: SCHEMA,
          type: 'reporter_error',
          message: String((err && err.message) || err).slice(0, 300),
        });
      }
    }
  }
  yield line({
    schema: SCHEMA,
    type: 'summary',
    tests: counts.tests,
    passed: counts.passed,
    failed: counts.failed,
    aggregates: counts.aggregates,
    finished_at: new Date().toISOString(),
  });
}
