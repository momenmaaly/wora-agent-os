/**
 * WORA OS — a repair objective cannot be planned as a hand-written patch.
 *
 * The first real model plan that reached a repair objective reproduced the
 * defect correctly, then wrote its fix with cloud.write_file, ran the test, and
 * failed: a hand-written file write is not a patch, leaves no diff artifact, and
 * nothing in the mission can prove the change is what fixed the defect.
 *
 * code.repair is the tool that does it properly: it reproduces the defect,
 * applies a unified diff, runs the target and regression tests, and records the
 * diff as a patch artifact that convergence can read. A repair objective that
 * plans a source write and no code.repair is refused before it runs.
 */

import { protectedWriteViolations } from './protected-writes.js';

const REPAIR_OBJECTIVE = /\b(repair|fix|bug|defect|regression)\b/iu;
const SOURCE_PATH = /\.(mjs|cjs|js|jsx|ts|tsx|py|go|rs|java|rb|php|cs|c|cc|cpp|h|hpp|sh)$/iu;

export interface GuardTask {
  tool: string | null;
  toolInput?: Record<string, unknown> | null;
}

export interface RepairGuardViolation {
  index: number;
  message: string;
}

function pathOf(task: GuardTask): string {
  const input = task.toolInput ?? {};
  for (const key of ['path', 'file', 'target', 'filename']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/**
 * Returns the violations, not a boolean, so the rejection can name the task and
 * tell the model what to do instead.
 */
export function repairPlanViolations(objective: string, tasks: GuardTask[]): RepairGuardViolation[] {
  if (!REPAIR_OBJECTIVE.test(objective)) return [];
  // A repair may not write its own evidence: not the test, not the acceptance
  // check, not the harness. This runs before the hand-written-patch rule because
  // it is the stricter one.
  const evidenceWrites = protectedWriteViolations(objective, tasks);
  if (evidenceWrites.length) return evidenceWrites.map((violation) => ({ index: violation.index, message: violation.message }));
  const hasRepair = tasks.some((task) => task.tool === 'code.repair');
  const writes = tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => task.tool === 'cloud.write_file' && SOURCE_PATH.test(pathOf(task)));
  if (!writes.length) return [];
  if (hasRepair) {
    // A repair plan may also write a new file, as long as the fix itself is the
    // repair. Only a plan whose source changes are all hand-written writes is
    // refused.
    const repairTask = tasks.find((task) => task.tool === 'code.repair');
    const repairedPath = typeof repairTask?.toolInput?.['repoPath'] === 'string' ? String(repairTask.toolInput['repoPath']) : '';
    const writesOutsideRepo = writes.filter(({ task }) => !pathOf(task).startsWith(repairedPath));
    if (!repairedPath || !writesOutsideRepo.length) return [];
  }
  return writes.map(({ index, task }) => ({
    index,
    message: `tasks.${index}: this objective is a repair, and a source fix cannot be planned with cloud.write_file (${pathOf(task)}). Plan the fix with code.repair: repoPath, defect, patch as a unified diff, testPath, and sourcePath - the repository-relative path of the file the fix belongs in, which is the file the repair candidate is shown and returns corrected. It reproduces the defect, applies the diff, runs the target and regression tests, and records the diff as an artifact.`,
  }));
}
