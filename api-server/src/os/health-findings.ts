/**
 * A failing check, turned into a fingerprint we can file and a sentence we wrote.
 *
 * The block's own checks are the only source of work that is measured rather than
 * asserted: typecheck, the test suite and the build either pass or they do not. What
 * this module does is turn their output into findings that survive between blocks:
 * a fingerprint (kind + file + test + assertion), so the same failure is one item
 * until it closes or changes, and an objective built from those fields only.
 *
 * Nothing here copies the repository's words into a mission input. The assertion
 * text and the test's own title stay in this table for a human to read; the
 * objective names the file, the failure class and the fingerprint, and the mission
 * finds the failing test by running it.
 */
import { createHash } from 'node:crypto';
import { getOsDb, newId, nowIso } from './db.js';

export type HealthKind = 'test-assertion' | 'test-timeout' | 'typecheck' | 'build';

export interface HealthFailure {
  kind: HealthKind;
  /** Repository-relative path of the file that carries the failure. */
  file: string;
  /** The test's own title, for a human. Never used in an objective. */
  test: string;
  /** The assertion or compiler message, trimmed. Never used in an objective. */
  detail: string;
}

export type FindingState = 'open' | 'flaky' | 'closed';

export interface HealthFinding {
  fingerprint: string;
  kind: HealthKind;
  file: string;
  test: string;
  detail: string;
  state: FindingState;
  commit: string;
  backlogId: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  closedAt: string | null;
}

const absolute = /\/[^\s]*/gu;

/** Stable text for a fingerprint: no absolute paths, no durations, no run ids. */
export function normalizeDetail(text: string, max = 400): string {
  return text
    .replace(absolute, ' ')
    .replace(/\b\d+(?:\.\d+)?\s?ms\b/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, max);
}

export function fingerprintOf(failure: Pick<HealthFailure, 'kind' | 'file' | 'test' | 'detail'>): string {
  return createHash('sha256')
    .update([failure.kind, failure.file, failure.test, normalizeDetail(failure.detail)].join('\u0000'))
    .digest('hex')
    .slice(0, 32);
}

/** TAP output from `tsx --test` / `node --test`, one entry per failing test. */
export function parseTestFailures(output: string, timedOut = false): HealthFailure[] {
  const lines = output.split('\n');
  const failures: HealthFailure[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const head = /^\s*not ok \d+ - (.+?)\s*$/u.exec(lines[index] ?? '');
    if (!head) continue;
    const test = (head[1] ?? '').trim();
    let file = '';
    const detail: string[] = [];
    for (let cursor = index + 1; cursor < Math.min(lines.length, index + 40); cursor += 1) {
      const line = lines[cursor] ?? '';
      const location = /^\s*location: '([^']+)'/u.exec(line);
      if (location) { file = (location[1] ?? '').replace(/:\d+:\d+$/u, ''); continue; }
      if (/^\s*error: \|?-?\s*$/u.test(line)) {
        for (let inner = cursor + 1; inner < Math.min(lines.length, cursor + 14); inner += 1) {
          const text = (lines[inner] ?? '').trim();
          if (/^(?:\.\.\.|---)$/u.test(text)) break;
          if (/^(?:code|name|expected|actual|operator|stack|duration_ms|type|failureType|location):/u.test(text)) break;
          if (text) detail.push(text);
        }
        break;
      }
      const inline = /^\s*error: '?([^']+)'?\s*$/u.exec(line);
      if (inline) { detail.push((inline[1] ?? '').trim()); break; }
    }
    failures.push({ kind: timedOut ? 'test-timeout' : 'test-assertion', file, test, detail: normalizeDetail(detail.join(' ')) });
  }
  return failures;
}

/** `tsc --noEmit` lines: file(line,col): error TS1234: message. */
export function parseTypecheckFailures(output: string): HealthFailure[] {
  const failures: HealthFailure[] = [];
  for (const line of output.split('\n')) {
    const match = /^(.+?)\(\d+,\d+\): error (TS\d+): (.*)$/u.exec(line.trim());
    if (!match) continue;
    failures.push({ kind: 'typecheck', file: match[1] ?? '', test: match[2] ?? 'typecheck', detail: normalizeDetail(match[3] ?? '') });
  }
  return failures;
}

/** esbuild: `path:line:col: ERROR: text`, or a `✘ [ERROR] text` line after a path line. */
export function parseBuildFailures(output: string): HealthFailure[] {
  const failures: HealthFailure[] = [];
  let lastFile = '';
  for (const line of output.split('\n')) {
    const where = /^(.+?):\d+:\d+: ERROR: (.*)$/u.exec(line.trim());
    if (where) {
      lastFile = where[1] ?? '';
      failures.push({ kind: 'build', file: lastFile, test: 'build', detail: normalizeDetail(where[2] ?? '') });
      continue;
    }
    const bare = /^\u2718 \[ERROR\] (.*)$/u.exec(line.trim());
    if (bare) failures.push({ kind: 'build', file: lastFile, test: 'build', detail: normalizeDetail(bare[1] ?? '') });
  }
  return failures;
}

/**
 * The objective we write, from fields we chose. It names the repository copy, the
 * file, the failure class and the fingerprint, and nothing the repository wrote.
 */
export function objectiveFor(finding: Pick<HealthFailure, 'kind' | 'file'> & { fingerprint: string }, repoDir: string): string {
  return `Make one failing check pass in the repository copy at ${repoDir}, and change no test file. `
    + `The check fails in ${finding.file} (failure class ${finding.kind}, reference ${finding.fingerprint.slice(0, 8)}). `
    + `Run that file's tests to see the failure yourself; do not trust any description of it. `
    + `Acceptance: that test unchanged and green, and the rest of the suite still green. `
    + 'A patch that edits the test file does not count as a fix.';
}

export function titleFor(finding: Pick<HealthFailure, 'file' | 'kind'>): string {
  return `Make the failing ${finding.kind} check in ${finding.file} pass`;
}

/** Repository-relative path, or null when the string is not one we will put in an objective. */
export function safeRepoPath(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 300) return null;
  if (trimmed.startsWith('/') || trimmed.includes('\0')) return null;
  if (trimmed.split('/').includes('..')) return null;
  if (!/^[A-Za-z0-9._@+/-]+$/u.test(trimmed)) return null;
  return trimmed;
}

function rowView(row: Record<string, unknown>): HealthFinding {
  return {
    fingerprint: String(row['fingerprint'] ?? ''),
    kind: String(row['kind'] ?? 'test-assertion') as HealthKind,
    file: String(row['file'] ?? ''),
    test: String(row['test_name'] ?? ''),
    detail: String(row['detail'] ?? ''),
    state: String(row['state'] ?? 'open') as FindingState,
    commit: String(row['commit_sha'] ?? ''),
    backlogId: row['backlog_id'] ? String(row['backlog_id']) : null,
    firstSeenAt: String(row['first_seen_at'] ?? ''),
    lastSeenAt: String(row['last_seen_at'] ?? ''),
    closedAt: row['closed_at'] ? String(row['closed_at']) : null,
  };
}

export function listFindings(workspaceId: string, state?: FindingState): HealthFinding[] {
  const db = getOsDb();
  const rows = state
    ? db.prepare('SELECT * FROM os_health_findings WHERE workspace_id = ? AND state = ? ORDER BY last_seen_at DESC').all(workspaceId, state)
    : db.prepare('SELECT * FROM os_health_findings WHERE workspace_id = ? ORDER BY last_seen_at DESC').all(workspaceId);
  return (rows as Array<Record<string, unknown>>).map(rowView);
}

export interface RecordResult { opened: number; refreshed: number; flaky: number; closed: number }

/**
 * One health run against one commit. A finding that reproduced is open; one that did
 * not reproduce on the second run is flaky and is never work; anything that was open
 * and did not appear at all is closed.
 */
export function recordHealthRun(input: {
  workspaceId: string;
  commit: string;
  reproduced: HealthFailure[];
  flaky: HealthFailure[];
  now?: string;
}): RecordResult {
  const db = getOsDb();
  const at = input.now ?? nowIso();
  const known = new Map(listFindings(input.workspaceId).map((row) => [row.fingerprint, row]));
  const seen = new Set<string>();
  const result: RecordResult = { opened: 0, refreshed: 0, flaky: 0, closed: 0 };
  const write = (failure: HealthFailure, state: FindingState): void => {
    const fingerprint = fingerprintOf(failure);
    seen.add(fingerprint);
    const existing = known.get(fingerprint);
    if (!existing) {
      db.prepare(`INSERT INTO os_health_findings
        (id, workspace_id, fingerprint, kind, file, test_name, detail, state, commit_sha, backlog_id, first_seen_at, last_seen_at, closed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`)
        .run(newId('hlf'), input.workspaceId, fingerprint, failure.kind, failure.file, failure.test, failure.detail, state, input.commit, at, at, state === 'flaky' ? at : null);
      if (state === 'open') result.opened += 1; else result.flaky += 1;
      return;
    }
    db.prepare('UPDATE os_health_findings SET state = ?, commit_sha = ?, last_seen_at = ?, detail = ?, closed_at = ? WHERE workspace_id = ? AND fingerprint = ?')
      .run(state, input.commit, at, failure.detail, state === 'flaky' ? at : null, input.workspaceId, fingerprint);
    if (state === 'flaky') result.flaky += 1;
    else if (existing.state !== 'open') result.opened += 1;
    else result.refreshed += 1;
  };
  for (const failure of input.reproduced) write(failure, 'open');
  for (const failure of input.flaky) write(failure, 'flaky');
  for (const row of known.values()) {
    if (row.state === 'closed' || seen.has(row.fingerprint)) continue;
    // The link goes with it: an item that closed and later comes back is new work, not
    // a second use of an item that has already been answered.
    db.prepare("UPDATE os_health_findings SET state = 'closed', closed_at = ?, backlog_id = NULL WHERE workspace_id = ? AND fingerprint = ?").run(at, input.workspaceId, row.fingerprint);
    result.closed += 1;
  }
  return result;
}

export function linkBacklogItem(workspaceId: string, fingerprint: string, backlogId: string): void {
  getOsDb().prepare('UPDATE os_health_findings SET backlog_id = ? WHERE workspace_id = ? AND fingerprint = ?').run(backlogId, workspaceId, fingerprint);
}
