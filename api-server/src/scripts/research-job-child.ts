/**
 * The isolated research child.
 *
 * Spawned by `research-executor.ts` for exactly one already-claimed job. The parent owns the
 * queue; this process owns the CPU. Everything it writes is fenced by the attempt number the
 * parent claimed, so a stale child cannot overwrite a newer owner's result.
 *
 * It prints one line of JSON on success. Diagnostics go to stderr, which the parent captures and
 * truncates, so a failed run leaves a reason behind rather than an empty exit code.
 */

const argOf = (name: string): string | null => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1]! : null;
};

const workspaceId = argOf('workspace');
const jobId = argOf('job');
const attempts = Number(argOf('attempts') ?? Number.NaN);
const owner = argOf('owner') ?? `research-child-${process.pid}`;
const actor = argOf('actor') ?? 'research-worker';

const fail = (message: string): never => {
  process.stderr.write(`research-child: ${message}\n`);
  process.exit(2);
};

if (!workspaceId || !jobId || !Number.isFinite(attempts)) fail('workspace, job and attempts are required');

const { getResearchJob } = await import('../os/research-jobs.js');
const { executeResearchJob } = await import('../os/self-improvement.js');

const job = getResearchJob(workspaceId!, jobId!);
if (!job) fail(`job ${jobId} does not exist in workspace ${workspaceId}`);
if (job!.status !== 'running') fail(`job ${jobId} is ${job!.status}, not running`);
if (job!.attempts !== attempts) fail(`attempt mismatch: row is ${job!.attempts}, child was given ${attempts}`);

// The row is the contract: the child runs the evaluator and the shared completion path records
// the outcome under the parent's attempt, so ownership rules are the same as for inline work.
const { executeClaimedJob } = await import('../os/research-jobs.js');
const status = await executeClaimedJob(job!, { owner, execute: (claimed) => executeResearchJob(claimed, actor) });

const payload = { child: 'research-job', jobId: job!.id, candidateKey: job!.candidateKey, status, pid: process.pid };
process.stdout.write(JSON.stringify(payload) + '\n');
