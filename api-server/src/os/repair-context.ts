/**
 * The real content of the files a repair objective names.
 *
 * Four of five real repair attempts failed because the model wrote its patch
 * against a file it had imagined: different parameter names, different bodies,
 * and hunks whose context was nowhere in the checked-out tree. The planner's
 * request carried the objective text and nothing else, so the model had no way
 * to know what the file actually said.
 *
 * This module supplies that content, and only that: paths named in the
 * objective, read from the repository being patched, bounded in size, with
 * anything missing or outside the repository reported rather than silently
 * dropped. A repair that invents the file has no excuse left, and a patch whose
 * context is absent is refused downstream with the reason recorded.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export interface RepairContextFile { path: string; content: string; truncated: boolean }
export interface RepairContext {
  files: RepairContextFile[];
  missing: string[];
  refused: string[];
  text: string;
}

const PATH_LIKE = /(?:^|[\s(:"'`])((?:\.{0,2}\/)?(?:[\w.@-]+\/)+[\w.@-]+\.(?:[cm]?[jt]sx?|json|md|sql|ya?ml|sh))/gu;
const MAX_FILES = 8;
const MAX_BYTES = 24_000;

/** Paths an objective names, in the order they appear, de-duplicated. */
export function extractPaths(objective: string): string[] {
  const found: string[] = [];
  for (const match of objective.matchAll(PATH_LIKE)) {
    const candidate = match[1]!.replace(/^\.\//u, '');
    if (!found.includes(candidate)) found.push(candidate);
  }
  return found;
}

function insideRepo(repoPath: string, relative: string): boolean {
  const root = realpathSync(repoPath);
  const resolved = path.resolve(root, relative);
  return resolved === root || resolved.startsWith(`${root}${path.sep}`);
}

export function buildRepairContext(input: { repoPath: string; objective: string; maxBytes?: number }): RepairContext {
  const maxBytes = Math.max(1_000, input.maxBytes ?? MAX_BYTES);
  const files: RepairContextFile[] = [];
  const missing: string[] = [];
  const refused: string[] = [];
  const repoExists = existsSync(input.repoPath);
  for (const relative of extractPaths(input.objective).slice(0, MAX_FILES)) {
    if (!repoExists) { missing.push(relative); continue; }
    if (!insideRepo(input.repoPath, relative)) { refused.push(relative); continue; }
    // An objective often names the file with the fixture's own prefix
    // ("fixture/src/clamp.mjs") while the repository root is the fixture. Try the
    // path as written, then each shorter suffix, and take the first that is a
    // real file inside the repository. Nothing is guessed: if no suffix exists,
    // the path is reported as missing.
    const segments = relative.split('/');
    let resolved: { absolute: string; path: string } | null = null;
    for (let start = 0; start < segments.length; start += 1) {
      const candidate = segments.slice(start).join('/');
      if (!insideRepo(input.repoPath, candidate)) continue;
      const absolute = path.resolve(input.repoPath, candidate);
      if (existsSync(absolute) && statSync(absolute).isFile()) { resolved = { absolute, path: candidate }; break; }
    }
    if (!resolved) { missing.push(relative); continue; }
    const raw = readFileSync(resolved.absolute, 'utf8');
    const truncated = raw.length > maxBytes;
    files.push({ path: resolved.path, content: truncated ? `${raw.slice(0, maxBytes)}\n[truncated at ${maxBytes} bytes]` : raw, truncated });
  }
  return { files, missing, refused, text: renderRepairContext({ files, missing, refused }) };
}

/** The block that goes into the plan request. Empty when there is nothing to show. */
export function renderRepairContext(context: Omit<RepairContext, 'text'>): string {
  const lines: string[] = [];
  if (context.files.length) {
    lines.push('The files this objective names, exactly as they are in the repository you are patching. A patch must match this text, including parameter names and indentation.');
    for (const file of context.files) {
      lines.push(`--- ${file.path} (verbatim) ---`, file.content.replace(/\n$/u, ''), `--- end ${file.path} ---`);
    }
  }
  if (context.missing.length) lines.push(`Named but not present in the repository: ${context.missing.join(', ')}. Do not write a patch for a file that does not exist; say what you found instead.`);
  if (context.refused.length) lines.push(`Refused because they resolve outside the repository: ${context.refused.join(', ')}.`);
  return lines.join('\n');
}

/**
 * The context for an objective that does not say which directory holds the
 * repository: the workspace itself, the repository path the caller already has,
 * and each repository sitting directly under the workspace. The first candidate
 * that actually contains a named file wins, and the repository it belongs to is
 * returned with the context so a caller can reuse it instead of guessing twice.
 */
export function repairContextForObjective(input: { workspaceRoot: string; objective: string; repoPath?: string }): { context: RepairContext; repoPath: string | null } {
  const empty: RepairContext = { files: [], missing: [], refused: [], text: '' };
  const candidates: string[] = [];
  if (input.repoPath) {
    // A named repository is the only one this context may speak for. Searching
    // the workspace after it came up empty would hand the model a different
    // repository's file and let it write a patch for the wrong tree.
    const named = path.isAbsolute(input.repoPath) ? input.repoPath : path.resolve(input.workspaceRoot, input.repoPath);
    if (!existsSync(named)) return { context: empty, repoPath: null };
    const context = buildRepairContext({ repoPath: named, objective: input.objective });
    return { context, repoPath: context.files.length > 0 ? named : null };
  }
  candidates.push(input.workspaceRoot);
  try {
    for (const entry of readdirSync(input.workspaceRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      candidates.push(path.join(input.workspaceRoot, entry.name));
      if (candidates.length >= 40) break;
    }
  } catch { /* an unreadable workspace yields no candidates, which is reported below */ }
  for (const root of candidates) {
    if (!existsSync(root)) continue;
    const context = buildRepairContext({ repoPath: root, objective: input.objective });
    if (context.files.length > 0) return { context, repoPath: root };
  }
  return { context: buildRepairContext({ repoPath: input.workspaceRoot, objective: input.objective }), repoPath: null };
}
