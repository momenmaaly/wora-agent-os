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
