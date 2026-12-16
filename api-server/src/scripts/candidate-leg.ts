/**
 * One lane of a candidate wave: apply one patch, and say what it proved.
 *
 * A wave is several independent repairs of one defect, each in its own runner against the
 * real suite. This is the half that runs inside a lane. It takes one candidate from the
 * bundle, runs the target test on the untouched tree to see it fail, applies the patch,
 * runs the target again, then runs the suite, and prints one CANDIDATE_VERDICT line built
 * by the same decision function every other lane uses.
 *
 * Usage: npx tsx src/scripts/candidate-leg.ts
 * Environment:
 *   WORA_CANDIDATE_BUNDLE      path to the bundle JSON (commit, testPath, candidates[])
 *   WORA_CANDIDATE_INDEX       which candidate this lane owns
 *   WORA_CANDIDATE_SUITE_CMD   the suite command (default: node src/scripts/test-safe-os.mjs)
 *   WORA_CANDIDATE_TIMEOUT_MS  per command (default 900000)
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { candidateVerdict, parseTapNames, type RunOutcome } from '../os/candidate-verdict.js';

interface Bundle {
  commit: string;
  testPath: string;
  target: string;
  candidates: Array<{ id: string; patch: string; note?: string }>;
}

const bundlePath = (process.env['WORA_CANDIDATE_BUNDLE'] ?? '').trim();
const index = Number(process.env['WORA_CANDIDATE_INDEX'] ?? '-1');
const suiteCmd = (process.env['WORA_CANDIDATE_SUITE_CMD'] ?? 'node src/scripts/test-safe-os.mjs').trim();
const timeoutMs = Math.max(30_000, Number(process.env['WORA_CANDIDATE_TIMEOUT_MS'] ?? '900000') || 900_000);

if (!bundlePath || !existsSync(bundlePath)) {
  console.log(`CANDIDATE_LEG_FAILED ${JSON.stringify({ why: 'WORA_CANDIDATE_BUNDLE is not a file', bundlePath })}`);
  process.exit(2);
}
const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as Bundle;
const candidate = bundle.candidates[index];
if (!candidate) {
  console.log(`CANDIDATE_LEG_FAILED ${JSON.stringify({ why: 'no candidate at this index', index, candidates: bundle.candidates.length })}`);
  process.exit(2);
}

/** Run a command and read the runner's own names out of its output. */
function run(command: string, args: string[]): RunOutcome {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 128 * 1024 * 1024 });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const timedOut = Boolean(result.error && (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT');
  const names = parseTapNames(output);
  return {
    code: timedOut ? null : (typeof result.status === 'number' ? result.status : null),
    ...names,
    ...(timedOut ? { note: `timed out after ${timeoutMs} ms` } : {}),
  };
}

const testFile = bundle.testPath;
const target = bundle.target;

// The target must fail on the tree as it is, or the patch proves nothing.
const before = run('npx', ['tsx', '--test', testFile]);
// A patch that does not apply is a candidate that never ran, not a candidate that failed.
const patchFile = path.join(process.cwd(), `candidate-${index}.patch`);
writeFileSync(patchFile, candidate.patch, 'utf8');
let applyNote = '';
try {
  execFileSync('git', ['apply', '--whitespace=nowarn', patchFile], { cwd: process.cwd(), timeout: 60_000, stdio: 'pipe' });
} catch (error) {
  applyNote = String((error as { stderr?: Buffer }).stderr ?? (error as Error).message).slice(0, 400);
}
const after = applyNote ? { code: null, failed: [], passed: [], note: `the patch did not apply: ${applyNote}` } : run('npx', ['tsx', '--test', testFile]);
const suite = applyNote ? { code: null, failed: [], passed: [], note: 'not run: the patch did not apply' } : run('sh', ['-c', suiteCmd]);
const verdict = candidateVerdict({ before, after, suite, target });
const diff = execFileSync('git', ['diff'], { cwd: process.cwd(), encoding: 'utf8', timeout: 60_000 });
const report = {
  index,
  id: candidate.id,
  commit: bundle.commit,
  testPath: testFile,
  target,
  verdict,
  before: { code: before.code, failed: before.failed.length },
  after: { code: after.code, failed: after.failed.length },
  suite: { code: suite.code, failed: suite.failed.length, note: suite.note ?? null },
  diff,
};
// The line is for the job log; the file is what the lane's artifact carries, so a wave can
// be read after the fact without the logs.
writeFileSync(path.join(process.cwd(), 'candidate-verdict.json'), JSON.stringify(report, null, 1), 'utf8');
console.log(`CANDIDATE_VERDICT ${JSON.stringify(report)}`);
