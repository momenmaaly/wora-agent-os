/**
 * One line at session start: how much is being mounted.
 *
 * A session now mounts the mission workspace. If a fixture there carries
 * node_modules, `docker run` has more to bring up and a slow start has a cause
 * you can see here before it becomes a timeout nobody can explain. Symlinks are
 * counted, never followed. The walk is capped, and a capped count says so.
 */
import { lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';

export interface MountCensus { files: number; bytes: number; nodeModulesFiles: number; truncated: boolean }

export function censusDirectory(root: string, maxEntries = 300_000): MountCensus {
  const census: MountCensus = { files: 0, bytes: 0, nodeModulesFiles: 0, truncated: false };
  let seen = 0;
  const walk = (dir: string, inModules: boolean): void => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      if (census.truncated) return;
      if (++seen > maxEntries) { census.truncated = true; return; }
      const full = path.join(dir, name);
      let st;
      try { st = lstatSync(full); } catch { continue; }
      if (st.isDirectory()) { walk(full, inModules || name === 'node_modules'); continue; }
      census.files += 1;
      census.bytes += st.size;
      if (inModules) census.nodeModulesFiles += 1;
    }
  };
  walk(root, false);
  return census;
}

export function censusLine(input: { sessionId: string; provider: string; workspaceId: string; census: MountCensus }): string {
  const c = input.census;
  return `SESSION_MOUNT session=${input.sessionId} provider=${input.provider} workspace=${input.workspaceId} files=${c.files}${c.truncated ? '+' : ''} bytes=${c.bytes}${c.truncated ? '+' : ''} nodeModulesFiles=${c.nodeModulesFiles}${c.truncated ? '+' : ''}${c.truncated ? ' (count capped)' : ''}`;
}
