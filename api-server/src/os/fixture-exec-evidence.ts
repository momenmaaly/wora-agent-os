/**
 * What a failed cloud.exec on a fixture mission actually ran and saw.
 *
 * "Expected output to include X but it did not" says the assertion failed, not
 * why. This prints the command, the working directory, the provider, the exit
 * code, the first 600 characters of stdout and stderr, and `ls -la` of the
 * working directory and of the repository subdirectory when it exists, so a
 * missing directory and a missing file read differently.
 *
 * Fixture missions only. The caller is the fixture window runner, which creates
 * its missions from the built-in defect list; a mission from a request he wrote
 * never passes through it. Measurement only: nothing here changes a mission, and
 * it never throws.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { getOsDb } from './db.js';
import { workspacePath } from './workspace.js';
import { redactSecrets } from './secrets.js';
import { openTaskToolInput } from '../security/task-fields.js';

export interface EvidenceInputs {
  missionId: string;
  repoName: string;
  workspaceDir: string;
  tasks: Array<{ id: string; tool: string; status: string; input: Record<string, unknown> }>;
  sessions: Array<{ id: string; provider: string }>;
  execs: Array<{ sessionId: string; command: string; exitCode: number | null; stdout: string; stderr: string }>;
  ls: (dir: string) => string;
}

const cut = (text: unknown, max = 600): string => redactSecrets(String(text ?? '')).value.slice(0, max);

export function buildExecEvidence(input: EvidenceInputs): Array<Record<string, unknown>> {
  const root = path.resolve(input.workspaceDir);
  const inside = (dir: string): boolean => dir === root || dir.startsWith(root + path.sep);
  const listing = (dir: string): string => {
    if (!inside(dir)) return `(not listed: ${path.relative(root, dir) || dir} is outside the workspace)`;
    if (!existsSync(dir)) return '(does not exist)';
    return cut(input.ls(dir), 1500);
  };
  const provider = input.sessions.map((session) => session.provider).filter((value, index, all) => all.indexOf(value) === index).join(',') || 'none-recorded';
  const out: Array<Record<string, unknown>> = [];
  for (const task of input.tasks.filter((item) => item.tool === 'cloud.exec' && item.status === 'failed')) {
    const cwdRaw = typeof task.input['cwd'] === 'string' ? String(task.input['cwd']) : '';
    const cwd = path.resolve(root, cwdRaw || '.');
    const sub = path.join(root, input.repoName);
    out.push({
      mission: input.missionId,
      task: task.id,
      provider,
      command: cut(task.input['command'], 300),
      cwd: cwdRaw || '(none, workspace root)',
      cwdExists: inside(cwd) ? existsSync(cwd) && statSync(cwd).isDirectory() : null,
      // One entry per attempt that ran a command, oldest first.
      attempts: input.execs.map((exec) => ({ command: cut(exec.command, 300), exitCode: exec.exitCode, stdout: cut(exec.stdout), stderr: cut(exec.stderr) })),
      lsCwd: listing(cwd),
      lsRepo: cwd === sub ? '(same as cwd)' : listing(sub),
    });
  }
  return out;
}

export interface RepairRunInput {
  taskId: string;
  status: string;
  /** The os_runs.evidence column, as stored. */
  evidence: unknown;
}

/**
 * What a failed code.repair was asked to test and what that run saw.
 *
 * The reproduce step decides whether a defect exists by running one path, so the two
 * facts that explain a failure are which path it was given and what that path did:
 * a run that exits 0 without running a test looks exactly like a defect that is gone.
 * Measurement only: it reads the stored evidence and changes nothing.
 */
export function buildRepairEvidence(input: { missionId: string; runs: RepairRunInput[] }): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const run of input.runs) {
    const items = Array.isArray(run.evidence) ? (run.evidence as Array<Record<string, unknown>>) : [];
    for (const item of items) {
      if (String(item['tool'] ?? '') !== 'code.repair') continue;
      const output = (item['output'] ?? null) as Record<string, unknown> | null;
      const repairEvidence = (output?.['evidence'] ?? null) as Record<string, unknown> | null;
      const before = (repairEvidence?.['before'] ?? null) as Record<string, unknown> | null;
      const printed = String(before?.['output'] ?? '');
      const firstLine = printed.split('\n').map((line) => line.trim()).filter(Boolean)[0] ?? '';
      out.push({
        mission: input.missionId,
        task: run.taskId,
        status: run.status,
        stage: cut(output?.['stage'], 60) || null,
        testPath: cut(repairEvidence?.['testPath'], 300) || '(not recorded)',
        beforeExitCode: typeof before?.['code'] === 'number' ? before['code'] : null,
        beforeTests: typeof before?.['tests'] === 'number' ? before['tests'] : null,
        beforeFirstLine: cut(firstLine, 300),
        error: cut(item['error'], 400) || null,
      });
    }
  }
  return out;
}

/** Reads the store and the workspace, then builds the evidence. Never throws. */
export function fixtureExecEvidenceLines(args: { workspaceId: string; missionId: string; repoName: string }): string[] {
  try {
    const db = getOsDb();
    const tasks = (db.prepare('SELECT id, tool, status, tool_input FROM os_tasks WHERE mission_id = ? ORDER BY order_index').all(args.missionId) as unknown as Array<{ id: string; tool: string | null; status: string; tool_input: string }>)
      .map((row) => ({ id: row.id, tool: row.tool ?? '', status: row.status, input: openTaskToolInput<Record<string, unknown>>(args.workspaceId, row.id, row.tool_input, {}) }));
    const sessions = db.prepare('SELECT id, provider FROM os_runtime_sessions WHERE workspace_id = ? AND mission_id = ? ORDER BY created_at').all(args.workspaceId, args.missionId) as unknown as Array<{ id: string; provider: string }>;
    const execs: EvidenceInputs['execs'] = [];
    for (const session of sessions) {
      const rows = db.prepare("SELECT detail FROM os_runtime_events WHERE session_id = ? AND kind = 'exec' AND action = 'command.completed' ORDER BY created_at").all(session.id) as unknown as Array<{ detail: string }>;
      for (const row of rows) {
        try {
          const d = JSON.parse(row.detail) as Record<string, unknown>;
          execs.push({ sessionId: session.id, command: String(d['command'] ?? ''), exitCode: typeof d['exitCode'] === 'number' ? d['exitCode'] : null, stdout: String(d['stdoutPreview'] ?? ''), stderr: String(d['stderrPreview'] ?? '') });
        } catch { /* an unreadable event is skipped */ }
      }
    }
    const repairRuns = (db.prepare(
      `SELECT r.task_id AS taskId, r.status AS status, r.evidence AS evidence
         FROM os_runs r JOIN os_tasks t ON t.id = r.task_id
        WHERE r.mission_id = ? AND t.tool = 'code.repair'
        ORDER BY r.started_at`,
    ).all(args.missionId) as unknown as Array<{ taskId: string; status: string; evidence: string }>)
      .map((row) => ({ taskId: row.taskId, status: row.status, evidence: (() => { try { return JSON.parse(row.evidence) as unknown; } catch { return []; } })() }));
    const repairs = buildRepairEvidence({ missionId: args.missionId, runs: repairRuns });
    const evidence = buildExecEvidence({
      missionId: args.missionId, repoName: args.repoName,
      // The mission's own workspace, derived here and never passed in: a caller that
      // handed over the runner's parent directory made every cwd read as missing.
      workspaceDir: workspacePath(args.workspaceId), tasks, sessions, execs,
      ls: (dir) => execFileSync('ls', ['-la', dir], { encoding: 'utf8', timeout: 5_000 }),
    });
    return [
      ...evidence.map((item) => `FIXTURE_EXEC_EVIDENCE ${JSON.stringify(item)}`),
      ...repairs.map((item) => `FIXTURE_REPAIR_EVIDENCE ${JSON.stringify(item)}`),
    ];
  } catch (error) {
    return [`FIXTURE_EXEC_EVIDENCE mission=${args.missionId} unavailable=${cut(error instanceof Error ? error.message : String(error), 200)}`];
  }
}
