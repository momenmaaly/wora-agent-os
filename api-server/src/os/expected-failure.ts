/**
 * WORA OS — expected failures.
 *
 * A mission that repairs a defect starts by reproducing it, and a reproduced
 * defect exits non-zero by definition. The executor used to read every
 * non-zero exit as a task failure, so the first task of every repair mission
 * was unpassable and the repair and verification behind it were blocked.
 *
 * A task now declares the failure it means to see: `toolInput.expect` names
 * the exit code and, optionally, text that must appear in the output. A run
 * that matches the declaration passes with the observed failure recorded as
 * evidence. A run that does not match fails with the difference spelled out.
 *
 * This is deliberately not `|| true`. The exit code is still checked, and the
 * output assertion is what stops "it failed for some other reason" from
 * counting as "the defect reproduced".
 */

export interface ExpectedFailure {
  exitCode: number;
  outputIncludes?: string;
}

export interface ExpectedFailureAssessment {
  passed: boolean;
  issues: string[];
  evidence: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Read `expect` from a resolved tool input. A malformed declaration is null. */
export function readExpectedFailure(input: unknown): ExpectedFailure | null {
  if (!isRecord(input)) return null;
  const raw = input['expect'];
  if (!isRecord(raw)) return null;
  const exitCode = raw['exitCode'];
  if (typeof exitCode !== 'number' || !Number.isInteger(exitCode) || exitCode < 0 || exitCode > 255) return null;
  const outputIncludes = raw['outputIncludes'];
  if (outputIncludes === undefined) return { exitCode };
  if (typeof outputIncludes !== 'string' || !outputIncludes.trim()) return null;
  return { exitCode, outputIncludes };
}

/** The combined text a command produced, for the output assertion. */
function outputText(output: Record<string, unknown>): string {
  return [output['stdout'], output['stderr']]
    .filter((part): part is string => typeof part === 'string')
    .join('\n');
}

/**
 * Why a run reported no exit code, in words a reader can act on.
 *
 * "The command reported no exit code" is true and useless: a command that timed out, a
 * command that could not be started at all, and a tool whose output never carried an exit
 * code field are three different defects, and block 34 could not tell them apart from the
 * line it got. Each of those states leaves a different mark on the output, so the mark is
 * read here rather than guessed at.
 */
function noExitCodeReason(output: unknown): string {
  if (!isRecord(output)) return `the tool output was ${output === null ? 'null' : typeof output}, so there was nothing to read`;
  if (output['timedOut'] === true) {
    const ms = typeof output['durationMs'] === 'number' ? ` after ${output['durationMs']} ms` : '';
    return `the command timed out${ms} and was killed`;
  }
  if (typeof output['error'] === 'string' && output['error'].trim()) return `the command could not be started: ${output['error'].slice(0, 200)}`;
  const signal = output['signal'];
  if (typeof signal === 'string' && signal.trim()) return `the command was killed by ${signal}`;
  const keys = Object.keys(output).sort().join(', ');
  return `the tool output carries no exitCode field (it has: ${keys || 'nothing'})`;
}

/**
 * What actually ran, so a timeout is a measurement and not a mystery.
 *
 * Two cloud.exec tasks died on 16 December with "the command timed out after 120015 ms" and
 * "exited with unknown", and neither the block log nor the run's own row recorded the command,
 * the directory or a line of output. A timeout with no command in it cannot be diagnosed: the
 * suite script and one slow file look identical from the outside. This carries the command,
 * the directory it ran in, the elapsed time, the exit state and the last lines of output into
 * the issue the block already prints.
 */
export function describeCommandRun(input: unknown, output: unknown): string {
  const command = isRecord(input) && typeof input['command'] === 'string' && input['command'].trim()
    ? input['command'].trim().slice(0, 300) : '(no command was recorded on the task)';
  const cwd = isRecord(input) && typeof input['cwd'] === 'string' && input['cwd'].trim() ? input['cwd'].trim() : 'workspace root';
  const elapsed = isRecord(output) && typeof output['durationMs'] === 'number' ? `${output['durationMs']} ms` : 'elapsed not reported';
  const state = !isRecord(output) ? 'no output object'
    : output['timedOut'] === true ? 'timed out and was killed'
      : typeof output['exitCode'] === 'number' ? `exit ${output['exitCode']}`
        : typeof output['signal'] === 'string' ? `killed by ${output['signal']}` : 'no exit code reported';
  const text = isRecord(output) ? outputText(output) : '';
  const tail = text.split('\n').map((line) => line.trim()).filter(Boolean).slice(-3).join(' / ').slice(-300);
  return `command "${command}" (cwd ${cwd}, ${elapsed}, ${state})${tail ? `; last output: ${tail}` : '; no output was captured'}`;
}

/**
 * Check a run against its declared failure. `observed` is the exit code the
 * runtime reported; a run with no exit code cannot satisfy a declaration.
 */
export function assessExpectedFailure(
  expect: ExpectedFailure,
  output: unknown,
  observed: unknown = isRecord(output) ? output['exitCode'] : undefined,
): ExpectedFailureAssessment {
  const issues: string[] = [];
  const code = typeof observed === 'number' ? observed : null;
  if (code === null) {
    issues.push(`Expected exit code ${expect.exitCode} but the command reported no exit code: ${noExitCodeReason(output)}`);
  } else if (code !== expect.exitCode) {
    issues.push(`Expected exit code ${expect.exitCode} but the command exited ${code}`);
  }
  const text = isRecord(output) ? outputText(output) : '';
  if (expect.outputIncludes && !text.includes(expect.outputIncludes)) {
    issues.push(`Expected output to include ${JSON.stringify(expect.outputIncludes)} but it did not`);
  }
  if (issues.length) return { passed: false, issues, evidence: issues.join('; ') };
  const matched = expect.outputIncludes ? ` and the output contained ${JSON.stringify(expect.outputIncludes)}` : '';
  return { passed: true, issues, evidence: `expected exit code ${expect.exitCode} observed${matched}` };
}
