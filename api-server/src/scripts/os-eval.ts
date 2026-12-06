/**
 * CLI for the frozen evaluation harness.
 *
 *   tsx src/scripts/os-eval.ts freeze <suiteDir>
 *   tsx src/scripts/os-eval.ts run <suiteDir> [--kind=smoke] [--scorecard=DIR]
 *   tsx src/scripts/os-eval.ts compare <baselineIds> <candidateIds>
 *   tsx src/scripts/os-eval.ts list
 *
 * Run it from the repo root. The suite directory defaults to
 * api-server/eval-suites/smoke-v1.
 */
import { compareEvalRuns, evalScorecard, freezeEvalSuite, listEvalRuns, runEvalSuite, writeScorecard } from '../os/eval-harness.js';

const args = process.argv.slice(2);
const command = args[0] ?? 'help';
const workspaceId = process.env['WORA_OS_WORKSPACE_ID'] ?? 'wora-preview';
const flag = (name: string): string | undefined => {
  const hit = args.find((arg) => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const suiteDir = args[1] && !args[1].startsWith('--') ? args[1] : 'api-server/eval-suites/smoke-v1';

if (command === 'freeze') {
  const manifest = freezeEvalSuite(suiteDir);
  console.log(JSON.stringify({ frozen: manifest.name, treeHash: manifest.treeHash, items: manifest.items.map((item) => item.id) }, null, 2));
} else if (command === 'run') {
  const kind = (flag('kind') ?? 'smoke') as 'smoke' | 'capability' | 'selfimprove' | 'regression';
  const run = runEvalSuite({ workspaceId, suiteDir, kind, repoRoot: process.cwd() });
  const card = flag('scorecard') ? writeScorecard(run, String(flag('scorecard'))) : null;
  console.log(evalScorecard(run));
  if (card) console.log(`scorecard written to ${card}`);
  if (run.summary.verdict !== 'pass') process.exitCode = 1;
} else if (command === 'compare') {
  const baseline = (args[1] ?? '').split(',').filter(Boolean);
  const candidate = (args[2] ?? '').split(',').filter(Boolean);
  if (!baseline.length || !candidate.length) {
    console.error('usage: compare <baselineId[,baselineId]> <candidateId[,candidateId]>');
    process.exit(2);
  }
  console.log(JSON.stringify(compareEvalRuns(baseline, candidate), null, 2));
} else if (command === 'list') {
  console.log(JSON.stringify(listEvalRuns(workspaceId), null, 2));
} else {
  console.log('usage: os-eval.ts <freeze|run|compare|list> [suiteDir] [--kind=...] [--scorecard=DIR]');
}
