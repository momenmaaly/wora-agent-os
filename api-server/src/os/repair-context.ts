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
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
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
