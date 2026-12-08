/**
 * A command planned at the workspace root runs there. When the objective names a
 * repository that lives in a subdirectory of the workspace, `npm test` at the
 * root finds no package.json and fails before it says anything about the defect.
 * The planner prompt tells the model to pass `cwd` in that case; a model does not
 * always do it, and a retry repeats the same input. So the plan is anchored here,
 * after it is accepted: a `cloud.exec` task with no working directory (or "."),
 * in a workspace where the objective names exactly one repository directory, runs
 * in that directory.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

export interface AnchorTask { tool?: string | null; toolInput?: Record<string, unknown> | null }

/** Repository directories directly under the workspace root that the objective names. */
export function namedRepositories(workspaceRoot: string, objective: string): string[] {
  if (!existsSync(workspaceRoot)) return [];
  const names: string[] = [];
  for (const entry of readdirSync(workspaceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = path.join(workspaceRoot, entry.name);
    const isRepository = existsSync(path.join(dir, 'package.json')) || (existsSync(path.join(dir, '.git')) && statSync(path.join(dir, '.git')).isDirectory());
    if (!isRepository) continue;
    const escaped = entry.name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    if (new RegExp(`(^|[^\\w.-])${escaped}($|[^\\w.-])`, 'iu').test(objective)) names.push(entry.name);
  }
  return names;
}

export function anchorExecToRepository<T extends AnchorTask>(workspaceRoot: string, objective: string, tasks: T[]): { tasks: T[]; anchored: Array<{ index: number; cwd: string }> } {
  const named = namedRepositories(workspaceRoot, objective);
  if (named.length !== 1) return { tasks, anchored: [] };
  const cwd = named[0]!;
  const anchored: Array<{ index: number; cwd: string }> = [];
  const out = tasks.map((task, index) => {
    if (task.tool !== 'cloud.exec') return task;
    const input = task.toolInput ?? {};
    const current = input['cwd'];
    if (typeof current === 'string' && current.trim() !== '' && current.trim() !== '.') return task;
    anchored.push({ index, cwd });
    return { ...task, toolInput: { ...input, cwd } };
  });
  return { tasks: out, anchored };
}

/**
 * The same miss one step further out. `cloud.verify_artifact` resolves its
 * `path` against the workspace root and requires the command to name that path.
 * A plan that names `lib/index.js` for a repository in `mri/` fails before it
 * runs anything: "Artifact not found in the session: lib/index.js". The path is
 * prefixed with the repository directory when it exists only there, and the
 * command's references to it are prefixed the same way so the two still match.
 */
export interface ArtifactTask extends AnchorTask { tool?: string | null }

export function anchorArtifactToRepository<T extends ArtifactTask>(workspaceRoot: string, objective: string, tasks: T[]): { tasks: T[]; anchored: Array<{ index: number; from: string; to: string }> } {
  const named = namedRepositories(workspaceRoot, objective);
  if (named.length !== 1) return { tasks, anchored: [] };
  const repo = named[0]!;
  const anchored: Array<{ index: number; from: string; to: string }> = [];
  const out = tasks.map((task, index) => {
    if (task.tool !== 'cloud.verify_artifact') return task;
    const input = task.toolInput ?? {};
    const artifact = input['path'];
    if (typeof artifact !== 'string' || !artifact.trim() || path.isAbsolute(artifact)) return task;
    const clean = artifact.replace(/^\.\//u, '');
    // Only when the artifact is not where the tool would look, and is where the
    // repository puts it. A path that resolves at the root is left alone.
    if (existsSync(path.join(workspaceRoot, clean))) return task;
    if (!existsSync(path.join(workspaceRoot, repo, clean))) return task;
    const rewritten = `${repo}/${clean}`;
    const command = typeof input['command'] === 'string' ? input['command'].split(artifact).join(rewritten) : input['command'];
    anchored.push({ index, from: artifact, to: rewritten });
    return { ...task, toolInput: { ...input, path: rewritten, command } };
  });
  return { tasks: out, anchored };
}

/**
 * The same anchoring for a single task input, because the executor also loads a
 * task input it did not get from the planner: a retry re-plans the input with the
 * failure attached, and that path bypassed the plan-time anchoring. Attempt 1
 * named the anchored artifact and was refused for a command that did not inspect
 * it; attempt 2 came back with the unanchored path and reported "Artifact not
 * found in the session: lib/index.js" for a file the repair had produced in mri/.
 */
export function anchorTaskInput(workspaceRoot: string, objective: string, tool: string | null | undefined, input: Record<string, unknown>): { input: Record<string, unknown>; anchored: boolean } {
  if (!tool) return { input, anchored: false };
  const [task] = [{ tool, toolInput: input }];
  const exec = anchorExecToRepository(workspaceRoot, objective, [task!]).tasks[0]!;
  const artifact = anchorArtifactToRepository(workspaceRoot, objective, [exec]).tasks[0]!;
  const after = artifact.toolInput ?? {};
  const anchored = after['cwd'] !== input['cwd'] || after['path'] !== input['path'] || after['command'] !== input['command'];
  return { input: anchored ? after : input, anchored };
}
