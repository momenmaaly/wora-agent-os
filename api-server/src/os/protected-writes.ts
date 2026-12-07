/**
 * A repair mission may not write to its own evidence.
 *
 * The window that failed five times out of five also produced a re-plan that
 * proposed to make the test print the expected marker instead of fixing the
 * defect. That is the same lie the project exists to remove, with better
 * manners, so the rule is structural: while a mission is repairing, no plan and
 * no re-plan may write to a test, to the fixture's acceptance check, or to the
 * harness that runs it. The refusal is hard and it is recorded with the paths,
 * because a rule that only warns is a rule that loses to a confident model.
 */

const REPAIR_OBJECTIVE = /\b(repair|fix|bug|defect|regression)\b/iu;
const TEST_SEGMENTS = new Set(['test', 'tests', 'spec', 'specs', '__tests__', '__snapshots__', 'fixture', 'fixtures', 'testdata', 'harness', 'e2e']);
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/iu;
const HARNESS_PATH = [
  /^\.github\/workflows\//iu,
  /(?:^|\/)scripts\/(?:window-run|block-run|checkpoint-store|mission-runtime-soak)\.[cm]?[jt]s$/iu,
  /(?:^|\/)wora-(?:block|mission-window)\.ya?ml$/iu,
];
const PATCH_PATH_FIELDS = ['path', 'file', 'target', 'filename'];
const WRITE_TOOLS = new Set(['cloud.write_file', 'fs.write', 'filesystem.write']);

/** Paths as a diff or a tool writes them: a/ and b/ prefixes and "./" removed. */
export function normalisePath(raw: string): string {
  return raw
    .trim()
    .split('\t')[0]!
    .replace(/\\/gu, '/')
    .replace(/^(?:\.\/)+/u, '')
    .replace(/^[ab]\//u, '')
    .replace(/^\/+/u, '')
    .replace(/\/+$/u, '');
}

export function isProtectedPath(raw: string): boolean {
  const path = normalisePath(raw);
  if (!path) return false;
  const segments = path.split('/');
  if (segments.some((segment) => TEST_SEGMENTS.has(segment.toLowerCase()))) return true;
  if (TEST_FILE.test(segments[segments.length - 1] ?? '')) return true;
  return HARNESS_PATH.some((pattern) => pattern.test(path));
}

/** Every path a tool call would write, as far as the input says. */
export function writtenPaths(tool: string | null, toolInput: Record<string, unknown> | null | undefined): string[] {
  const input = toolInput ?? {};
  if (tool && WRITE_TOOLS.has(tool)) {
    const paths = PATCH_PATH_FIELDS
      .map((key) => input[key])
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .map(normalisePath);
    return [...new Set(paths)];
  }
  if (tool === 'code.repair') {
    const patch = typeof input['patch'] === 'string' ? input['patch'] : '';
    const paths = patch.split('\n')
      .map((line) => line.trim())
      .map((line) => /^(?:---|\+\+\+|rename to|rename from)\s+(.+)$/u.exec(line)?.[1] ?? '')
      .filter((value) => Boolean(value))
      .map((value) => normalisePath(value))
      .filter((value) => value && value !== '/dev/null');
    return [...new Set(paths)];
  }
  return [];
}

export interface ProtectedWriteViolation { index: number; paths: string[]; message: string }

export function isRepairObjective(objective: string): boolean {
  return REPAIR_OBJECTIVE.test(objective);
}

/**
 * The violations for a plan or a re-plan. Empty means every write in this plan
 * leaves the test, the acceptance check and the harness alone.
 */
export function protectedWriteViolations(objective: string, tasks: Array<{ tool: string | null; toolInput?: Record<string, unknown> | null }>): ProtectedWriteViolation[] {
  // A code.repair task is a repair whatever the objective's wording says: the
  // rule must not depend on a mission describing itself accurately.
  if (!isRepairObjective(objective) && !tasks.some((task) => task.tool === 'code.repair')) return [];
  const violations: ProtectedWriteViolation[] = [];
  tasks.forEach((task, index) => {
    const offending = writtenPaths(task.tool, task.toolInput).filter((path) => isProtectedPath(path));
    if (!offending.length) return;
    violations.push({
      index,
      paths: offending,
      message: `tasks.${index}: a repair may not write to the test, the acceptance check or the harness (${offending.join(', ')}). Fix the source; the test and the harness are the evidence that the fix is real.`,
    });
  });
  return violations;
}

/** One call, so the orchestrator and the re-planner cannot disagree about the rule. */
export function protectedWriteGap(objective: string, tool: string | null, toolInput: Record<string, unknown> | null | undefined): string | null {
  const violations = protectedWriteViolations(objective, [{ tool, toolInput }]);
  if (!violations.length) return null;
  return `protected_write:${violations[0]!.paths.join(',')}`;
}
