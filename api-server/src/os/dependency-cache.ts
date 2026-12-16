/**
 * Where a test run's caches go, so they never land in a directory another run is using.
 *
 * The mission's repository copy does not hold its own dependencies: api-server/node_modules is
 * a symlink to the parent's real directory, and a symlink to a directory is not read-only. Any
 * tool that writes a cache, a lock file or a coverage directory inside node_modules writes into
 * the parent's directory, which every concurrent mission and the block itself share. That is the
 * fourth instance of the same class in one day - the suite, the child spawn, the isolation
 * re-run, and now this.
 *
 * The fix is not a copy of node_modules. Each tool that writes a cache inside the tree is named
 * here with the variable that moves it, and the variables are set from the environment the
 * runner already controls. A tool whose cache cannot be moved this way is named in
 * `DEPENDENCY_CACHE_UNROUTABLE` rather than covered by a cleanup step: a cleanup that runs after
 * a crash never runs.
 */
import path from 'node:path';

/** The variables each tool reads for its cache location. Named, not assumed. */
export function dependencyCacheEnv(copyRoot: string): Record<string, string> {
  /* Beside the copy, never inside it: a compile cache inside the tree lands in the diff the
     repair produces, and a repair whose diff is full of cache binaries proves nothing. */
  const cache = path.join(path.dirname(path.resolve(copyRoot)), '.caches', path.basename(path.resolve(copyRoot)));
  return {
    npm_config_cache: path.join(cache, 'npm'),
    YARN_CACHE_FOLDER: path.join(cache, 'yarn'),
    // pnpm reads PNPM_HOME for its global store and its own store-dir for packages.
    PNPM_HOME: path.join(cache, 'pnpm'),
    npm_config_store_dir: path.join(cache, 'pnpm-store'),
    // Node's own compile cache, added in 22.1, is written beside the modules it compiles.
    NODE_COMPILE_CACHE: path.join(cache, 'node'),
    // Playwright and Puppeteer both write browser downloads under the home directory.
    PLAYWRIGHT_BROWSERS_PATH: path.join(cache, 'playwright'),
    PUPPETEER_CACHE_DIR: path.join(cache, 'puppeteer'),
    XDG_CACHE_HOME: cache,
  };
}

/**
 * Tools whose cache is not reachable by an environment variable, so a reader knows what this
 * does not cover instead of assuming it covers everything.
 *
 * `tsx` compiles in memory and writes nothing. `esbuild` writes a binary under node_modules
 * only when its postinstall runs, which is at install time in the parent, not in a copy.
 */
export const DEPENDENCY_CACHE_UNROUTABLE: string[] = [];
