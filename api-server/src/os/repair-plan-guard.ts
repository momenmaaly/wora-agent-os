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
import { getTool } from './tools.js';

const REPAIR_OBJECTIVE = /\b(repair|fix|bug|defect|regression)\b/iu;

/**
 * Whether this objective is a repair. Exported because the queue needs the same reading to
 * route it: the deterministic planner cannot repair anything, so a repair item planned by it
 * can only produce a plan that cannot change source or a refusal, and a refusal that never
 * becomes work is a loop that does nothing.
 */
export function isRepairObjective(objective: string): boolean {
  return REPAIR_OBJECTIVE.test(objective);
}
const SOURCE_PATH = /\.(mjs|cjs|js|jsx|ts|tsx|py|go|rs|java|rb|php|cs|c|cc|cpp|h|hpp|sh)$/iu;

export interface GuardTask {
  tool: string | null;
  toolInput?: Record<string, unknown> | null;
}

export interface RepairGuardViolation {
  index: number;
  message: string;
}

/**
 * Whether a tool can change a file at all, asked of the registry rather than of a list
 * here: a tool declares what it may do with its permission, and `workspace:write` is that
 * declaration. The alternative - naming the tools that cannot repair - is a list that goes
 * stale the moment someone adds a tool, and it would let every future tool of that shape
 * through. This is the positive requirement, so anything not declared able to write fails
 * it by name.
 */
export function toolCanChangeSource(toolId: string): boolean {
  return getTool(toolId)?.permission === 'workspace:write';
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
  if (hasRepair) {
    // A repair plan may also write a new file, as long as the fix itself is the
    // repair. Only a plan whose source changes are all hand-written writes is
    // refused.
    const repairTask = tasks.find((task) => task.tool === 'code.repair');
    const repairedPath = typeof repairTask?.toolInput?.['repoPath'] === 'string' ? String(repairTask.toolInput['repoPath']) : '';
    const writesOutsideRepo = writes.filter(({ task }) => !pathOf(task).startsWith(repairedPath));
    if (!repairedPath || !writesOutsideRepo.length) return [];
  }
  if (writes.length) {
    return writes.map(({ index, task }) => ({
      index,
      message: `tasks.${index}: this objective is a repair, and a source fix cannot be planned with cloud.write_file (${pathOf(task)}). Plan the fix with code.repair: repoPath, defect, patch as a unified diff, testPath, and sourcePath - the repository-relative path of the file the fix belongs in, which is the file the repair candidate is shown and returns corrected. It reproduces the defect, applies the diff, runs the target and regression tests, and records the diff as an artifact.`,
    }));
  }
  // The positive requirement: a repair objective must contain at least one task whose tool
  // can change a file. On 14 December a repair objective ran a one-task plan that created
  // an agent - a plan that could never repair anything - and every gate let it through,
  // because the only rule here was about cloud.write_file. This closes that shape and every
  // future tool like it, without naming a single bad tool.
  const canChange = tasks.filter((task) => task.tool && toolCanChangeSource(task.tool));
  if (canChange.length === 0) {
    const chosen = [...new Set(tasks.map((task) => task.tool ?? '(no tool)'))].join(', ');
    return [{
      index: 0,
      message: `this objective is a repair, and nothing in this plan can change source: it plans ${chosen}. A repair must contain at least one task whose tool can modify a file, and code.repair is the one that does it properly (repoPath, defect, patch as a unified diff, testPath, sourcePath): it applies the diff, runs the target and regression tests, and records the diff as an artifact.`,
    }];
  }
  return [];
}

/**
 * A plan may not assert output it has never seen.
 *
 * On 16 December three repair plans put a cloud.exec first with
 * `expect.outputIncludes: "test-assertion"`, a literal the model invented about a test run it
 * had not made: the command ran, printed real test output, and the task failed on the invented
 * predicate. A task that fails on a predicate nobody could have satisfied is indistinguishable
 * from a task that fails on the work, which is exactly the distinction a repair has to keep.
 *
 * The rule applies where the plan was written by a model, and to the literal alone: a plan
 * may assert an exit code, which is a fact about the run, and a marker that came from the
 * evidence it was handed (a fixture's own defect marker, a finding's recorded failure text).
 * Anything else is a guess, so it is refused at planning time, with the task named, and the
 * acceptance that actually matters - that the named test fails - is checked against the
 * per-test result rather than a string match on stdout.
 *
 * This is deliberately not part of repairPlanViolations: a fixture or a caller that hands
 * createMission a plan it wrote itself is not a model guessing, and refusing those would
 * forbid the reproduce-a-defect step the whole repair path depends on.
 */
export interface RepairObservable {
  /**
   * The line the failing command is known to print, handed to the planner as a field.
   *
   * This is the only literal a repair plan may assert on output, and the only reason it can:
   * it came from the caller that knows it - a fixture's own defect marker, a harness's printed
   * line - rather than from a sentence in the objective. Prose cannot tell "the test prints
   * this" from "this phrase appears somewhere in the text", which is why a substring match
   * against the objective was the wrong rule and was refused.
   */
  printedLine?: string;
}

export function inventedAcceptanceViolations(objective: string, tasks: GuardTask[], observable?: RepairObservable): RepairGuardViolation[] {
  if (!REPAIR_OBJECTIVE.test(objective)) return [];
  /* A plan may not assert output it has never seen. On 16 December three repair plans put a
     cloud.exec first with `expect.outputIncludes: "test-assertion"`, a literal the model
     invented about a test run it had not made: the command ran, printed real test output, and
     the task failed on the invented predicate. A task that fails on a predicate nobody could
     have satisfied is indistinguishable from a task that fails on the work, which is exactly
     the distinction a repair has to keep. The exit code is a fact the plan can state; a
     literal in the output is a guess, so it is refused here, at planning time, with the task
     named - and the acceptance that actually matters, that the named test fails, is checked
     against the per-test result rather than a string match on stdout. */
  const known = (observable?.printedLine ?? '').trim();
  const invented = tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => {
      const expect = (task.toolInput ?? {})['expect'] as Record<string, unknown> | undefined;
      const literal = typeof expect?.['outputIncludes'] === 'string' ? String(expect['outputIncludes']).trim() : '';
      if (!literal.length) return false;
      // The one literal a plan may assert is the one it was handed as an observable, and only
      // on an exact match. A word that appears in the objective because it is the failure
      // class, or any other phrase in the prose, is still a guess dressed as evidence.
      return !(known.length > 0 && literal === known);
    });
  if (invented.length) {
    return invented.map(({ task, index }) => {
      const literal = String(((task.toolInput ?? {})['expect'] as Record<string, unknown>)['outputIncludes']).slice(0, 80);
      /* The message says which case it is. It used to assert that the objective did not contain
         the literal, which was false when the objective handed the model the marker in a
         sentence - a refusal that states a fact it did not check is worse than the refusal. */
      const inProse = objective.includes(literal);
      const which = known.length > 0
        ? `the observable handed to this plan is ${JSON.stringify(known.slice(0, 80))}, and this asserts something else`
        : inProse
          ? 'that literal appears in the objective only as prose, and prose is not an observable'
          : 'nothing in the objective or in the observable handed to this plan contains that literal';
      return {
        index,
        message: `tasks.${index}: this objective is a repair, and its acceptance asserts output the plan has not seen ("${literal}"). ${which}. A repair plan may assert an exit code, which is a fact about the run, or the printed line the caller handed it as an observable; anything else is a guess. State the failure as the named test failing and let the per-test result be the evidence.`,
      };
    });
  }

  return [];
}

