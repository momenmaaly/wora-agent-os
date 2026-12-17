/* Shadow-run fidelity: the same plan executed twice, once in its own store and once in a copy of it, and whether
   the work completes in both. Threshold fixed before the run: 18 of 20. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name: string, fallback: number) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : fallback; };
const COUNT = arg('count', 20);
const OFFSET = arg('offset', 0);
const SET = args.includes('--set') ? args[args.indexOf('--set') + 1]! : 'plain';
const ROOT = mkdtempSync(path.join(os.tmpdir(), 'wora-shadow-fid-'));

const results: Array<Record<string, unknown>> = [];
const started = Date.now();
for (let index = OFFSET; index < OFFSET + COUNT; index += 1) {
  const dir = path.join(ROOT, `item-${index}`);
  mkdirSync(dir, { recursive: true });
  const realOut = path.join(dir, 'real.json');
  const shadowOut = path.join(dir, 'shadow.json');
  const run = (mode: string, out: string) => execFileSync('npx', ['tsx', 'shadow-item.mts', '--mode', mode, '--dir', dir, '--index', String(index), '--out', out, '--set', SET],
    { cwd: path.dirname(new URL(import.meta.url).pathname), encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'], timeout: 90_000 });
  run('real', realOut);
  const real = JSON.parse(readFileSync(realOut, 'utf8')) as Record<string, any>;
  if (real['skipped']) { results.push({ index, skipped: real['skipped'] }); continue; }
  run('shadow', shadowOut);
  const shadow = JSON.parse(readFileSync(shadowOut, 'utf8')) as Record<string, any>;
  const agree = real['real'].status === shadow['shadow'].status
    && real['real'].outcome === shadow['shadow'].outcome
    && real['real'].tasks.join(',') === shadow['shadow'].tasks.join(',');
  results.push({
    index, item: real['item'], kind: real['kind'], plan_source: real['plan_source'], tools: real['tools'],
    plan_identical: shadow['plan_identical'], agree,
    real: real['real'], shadow: shadow['shadow'], isolation: real['isolation'],
    real_runs: [real['real_runs_before'], real['real_runs_after']], shadow_runs: [shadow['shadow_runs_before'], shadow['shadow_runs_after']],
  });
}
const compared = results.filter((r) => !r['skipped']);
const agreements = compared.filter((r) => r['agree'] === true).length;
const summary = {
  compared: compared.length, agreements, threshold: 18,
  meets_threshold: compared.length === 20 ? agreements >= 18 : null,
  plan_identical_all: compared.every((r) => r['plan_identical'] === true),
  isolation_all: compared.every((r) => {
    const iso = r['isolation'] as Record<string, unknown>;
    return iso['nested'] === false && iso['same_store_inode'] === false && iso['symlink_leaks'] === 0;
  }),
  plan_sources: [...new Set(compared.map((r) => r['plan_source']))],
  tools: [...new Set(compared.flatMap((r) => r['tools'] as string[]))],
  elapsed_ms: Date.now() - started,
};
writeFileSync(args.includes('--out') ? args[args.indexOf('--out') + 1]! : '/tmp/shadow-fidelity.json', `${JSON.stringify({ summary, results }, null, 2)}\n`);
console.log(JSON.stringify(summary));
for (const r of compared) console.log(`${String(r['index']).padStart(2)} ${r['agree'] ? 'agree ' : 'DIFFER'} real=${(r['real'] as any).status}/${(r['real'] as any).outcome} shadow=${(r['shadow'] as any).status}/${(r['shadow'] as any).outcome}`);
rmSync(ROOT, { recursive: true, force: true });
