/**
 * Dispatch a wave and collect its verdicts.
 *
 * The block draws the candidates; this puts them somewhere the lanes can read, starts the
 * wave workflow, waits for it, and hands back every verdict with a chosen winner. It never
 * runs a candidate itself: a lane is a fresh runner, and the point of a wave is that no two
 * candidates share one.
 *
 * Usage: npx tsx src/scripts/wave-dispatch.ts <bundle.json>
 * Environment:
 *   GITHUB_TOKEN, GITHUB_REPOSITORY   the block's own token and repository
 *   WORA_WAVE_LEGS                    how many candidates to run (default: all in the bundle)
 *   WORA_WAVE_TIMEOUT_MS              how long to wait (default 30 minutes)
 */
import { readFileSync } from 'node:fs';
import { chooseWinner, type WaveVerdict } from '../os/wave-verdict.js';

const bundlePath = process.argv[2] ?? '';
const token = (process.env['GITHUB_TOKEN'] ?? '').trim();
const repository = (process.env['GITHUB_REPOSITORY'] ?? '').trim();
const timeoutMs = Math.max(60_000, Number(process.env['WORA_WAVE_TIMEOUT_MS'] ?? '1800000') || 1_800_000);
const legs = Math.max(1, Number(process.env['WORA_WAVE_LEGS'] ?? '0') || 0);

if (!bundlePath) { console.log('WAVE_FAILED {"why":"no bundle path given"}'); process.exit(2); }
if (!token || !repository) { console.log('WAVE_FAILED {"why":"GITHUB_TOKEN and GITHUB_REPOSITORY are required to dispatch a wave"}'); process.exit(2); }

const api = (path: string): string => `https://api.github.com/repos/${repository}${path}`;
const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' } as const;

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const response = await fetch(api(path), { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: response.status, json };
}

const bundle = JSON.parse(readFileSync(bundlePath, 'utf8')) as { commit: string; testPath: string; target: string; candidates: unknown[] };
const count = legs ? Math.min(legs, bundle.candidates.length) : bundle.candidates.length;
if (!count) { console.log('WAVE_FAILED {"why":"the bundle holds no candidates"}'); process.exit(2); }

/* The bundle lives on its own branch, never on main: a wave is a measurement, and the
   candidates in it are hypotheses rather than code anyone should find by accident. */
const branch = `wave/bundle-${Date.now()}`;
const base = await call('GET', '/git/ref/heads/main');
if (base.status !== 200) { console.log(`WAVE_FAILED ${JSON.stringify({ why: 'cannot read main', status: base.status })}`); process.exit(2); }
const baseSha = base.json?.object?.sha as string;
const created = await call('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: baseSha });
if (created.status !== 201) { console.log(`WAVE_FAILED ${JSON.stringify({ why: 'cannot create the bundle branch', status: created.status, detail: created.json })}`); process.exit(2); }
const content = Buffer.from(JSON.stringify(bundle, null, 1), 'utf8').toString('base64');
const put = await call('PUT', `/contents/wave/bundle.json`, { message: 'wave: candidate bundle', content, branch });
if (put.status !== 201 && put.status !== 200) { console.log(`WAVE_FAILED ${JSON.stringify({ why: 'cannot write the bundle', status: put.status })}`); process.exit(2); }

const dispatched = await call('POST', '/actions/workflows/wora-candidates.yml/dispatches', { ref: branch, inputs: { bundle_ref: branch, legs: String(count) } });
if (dispatched.status !== 204) { console.log(`WAVE_FAILED ${JSON.stringify({ why: 'the dispatch was refused', status: dispatched.status, detail: dispatched.json })}`); process.exit(2); }

const startedAt = Date.now();
let runId: number | null = null;
let verdicts: WaveVerdict[] = [];
while (Date.now() - startedAt < timeoutMs) {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  const runs = await call('GET', `/actions/workflows/wora-candidates.yml/runs?branch=${encodeURIComponent(branch)}&per_page=5`);
  const run = (runs.json?.workflow_runs ?? [])[0];
  if (!run) continue;
  runId = Number(run.id);
  if (run.status !== 'completed') continue;
  /* The verdicts are read from the lanes' own job logs, which are plain text: the lane
     prints one CANDIDATE_VERDICT line and that line is the record. Reading it here rather
     than unzipping each artifact keeps one source of truth - the same line a person reads
     in the log - and an artifact that fails to upload cannot quietly become a verdict. */
  const jobs = await call('GET', `/actions/runs/${runId}/jobs?per_page=50`);
  for (const job of jobs.json?.jobs ?? []) {
    if (!/^leg \(\d+\)$/u.test(String(job.name))) continue;
    const log = await fetch(`https://api.github.com/repos/${repository}/actions/jobs/${job.id}/logs`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }, redirect: 'follow' });
    const text = await log.text();
    const line = text.split('\n').reverse().find((row) => row.includes('CANDIDATE_VERDICT {'));
    if (!line) { verdicts.push({ id: `job-${job.id}`, ok: false, regressions: [], diffLines: 0, reason: 'the lane printed no verdict' }); continue; }
    try {
      const parsed = JSON.parse(line.slice(line.indexOf('CANDIDATE_VERDICT ') + 'CANDIDATE_VERDICT '.length)) as { id: string; verdict: { ok: boolean; regressions: string[]; reason: string }; diff: string };
      verdicts.push({ id: parsed.id, ok: parsed.verdict.ok, regressions: parsed.verdict.regressions, diffLines: parsed.diff ? parsed.diff.split('\n').filter(Boolean).length : 0, reason: parsed.verdict.reason });
    } catch {
      verdicts.push({ id: `job-${job.id}`, ok: false, regressions: [], diffLines: 0, reason: 'the lane verdict could not be parsed' });
    }
  }
  break;
}
if (Date.now() - startedAt >= timeoutMs && !runId) {
  console.log(`WAVE_FAILED ${JSON.stringify({ why: 'the wave did not finish before the timeout', timeoutMs, branch })}`);
  process.exit(2);
}

const choice = chooseWinner(verdicts);
console.log(`WAVE_RESULT ${JSON.stringify({ branch, runId, legs: count, verdicts: verdicts.length, choice })}`);
