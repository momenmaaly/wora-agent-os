/**
 * Dispatch a candidate wave and read its verdicts back.
 *
 * The block draws the candidates; this puts them somewhere the lanes can read, starts the
 * wave workflow, waits for it, and returns every verdict with a chosen winner. It never runs
 * a candidate itself: a lane is a fresh runner, and the point of a wave is that no two
 * candidates share one.
 *
 * Kept here rather than in the script so the repair path can call it directly, and so a
 * caller can pass its own transport in a test without a network.
 */
import { chooseWinner, type WaveVerdict } from './wave-verdict.js';

export interface WaveBundle {
  commit: string;
  testPath: string;
  target: string;
  candidates: Array<{ id: string; patch: string; note?: string }>;
}

export interface WaveDispatchOptions {
  bundle: WaveBundle;
  repository: string;
  token: string;
  legs?: number;
  timeoutMs?: number;
  /** A caller's own HTTP, so a test can answer without a network. Defaults to fetch. */
  http?: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; text: () => Promise<string> }>;
}

export interface WaveDispatchResult {
  branch: string;
  runId: number | null;
  verdicts: WaveVerdict[];
  choice: ReturnType<typeof chooseWinner>;
  failure?: string;
}

/**
 * Whether a repair should go to a wave at all.
 *
 * Off unless the environment turns it on, because a wave costs a seven-minute run and the
 * in-process fan-out is still the path every other mission uses. It also needs more than one
 * candidate (a wave of one is a runner spent to learn nothing) and a token to dispatch with.
 */
export function shouldWave(env: NodeJS.ProcessEnv, input: { candidates: number; approvalRequired: boolean }): string | null {
  if (input.approvalRequired) return 'the task needs an approval, which is bound to one patch';
  if ((env['WORA_WAVE'] ?? '').trim() !== '1') return 'the wave is off (set WORA_WAVE=1)';
  if (!(env['GITHUB_TOKEN'] ?? '').trim() || !(env['GITHUB_REPOSITORY'] ?? '').trim()) return 'no token or repository to dispatch a wave with';
  if (input.candidates < 2) return 'fewer than two candidates: a wave of one learns nothing';
  return null;
}

export async function dispatchWave(options: WaveDispatchOptions): Promise<WaveDispatchResult> {
  const doFetch = options.http ?? ((url, init) => fetch(url, init as RequestInit) as unknown as Promise<{ status: number; text: () => Promise<string> }>);
  const timeoutMs = Math.max(60_000, options.timeoutMs ?? 1_800_000);
  const api = (path: string): string => `https://api.github.com/repos/${options.repository}${path}`;
  const headers = { authorization: `Bearer ${options.token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' };
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> => {
    const response = await doFetch(api(path), { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: response.status, json };
  };
  const fail = (failure: string, branch = ''): WaveDispatchResult => ({ branch, runId: null, verdicts: [], choice: chooseWinner([]), failure });

  const count = Math.max(1, Math.min(options.legs ?? options.bundle.candidates.length, options.bundle.candidates.length));
  const branch = `wave/bundle-${Date.now()}`;
  const base = await call('GET', '/git/ref/heads/main');
  if (base.status !== 200) return fail(`cannot read main (${base.status})`, branch);
  const created = await call('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: base.json?.object?.sha });
  if (created.status !== 201) return fail(`cannot create the bundle branch (${created.status})`, branch);
  const put = await call('PUT', '/contents/wave/bundle.json', {
    message: 'wave: candidate bundle',
    content: Buffer.from(JSON.stringify(options.bundle, null, 1), 'utf8').toString('base64'),
    branch,
  });
  if (put.status !== 201 && put.status !== 200) return fail(`cannot write the bundle (${put.status})`, branch);
  const dispatched = await call('POST', '/actions/workflows/wora-candidates.yml/dispatches', { ref: branch, inputs: { bundle_ref: branch, legs: String(count) } });
  if (dispatched.status !== 204) return fail(`the dispatch was refused (${dispatched.status})`, branch);

  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    const runs = await call('GET', `/actions/workflows/wora-candidates.yml/runs?branch=${encodeURIComponent(branch)}&per_page=5`);
    const run = (runs.json?.workflow_runs ?? [])[0];
    if (!run) continue;
    if (run.status !== 'completed') continue;
    const runId = Number(run.id);
    const verdicts: WaveVerdict[] = [];
    const jobs = await call('GET', `/actions/runs/${runId}/jobs?per_page=50`);
    for (const job of jobs.json?.jobs ?? []) {
      if (!/^leg \(\d+\)$/u.test(String(job.name))) continue;
      const log = await doFetch(`https://api.github.com/repos/${options.repository}/actions/jobs/${job.id}/logs`, { headers });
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
    return { branch, runId, verdicts, choice: chooseWinner(verdicts) };
  }
  return fail('the wave did not finish before the timeout', branch);
}
