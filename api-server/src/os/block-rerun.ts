/**
 * A deliberate re-run of one fixture defect, without rewriting history.
 *
 * A passed defect is spent: the loop never runs it again, so once every defect has
 * passed a forced block has nothing to do. A dispatch can name a defect to run
 * anyway, to re-test a changed repair path. The run is real (the mission is a row
 * in the store like any other) but it is not a verdict: nothing is recorded into
 * the block state, so a defect recorded as passed stays passed whatever the rerun
 * does, and a failing rerun is visible in the run's own log and summary only.
 */
export type RerunRequest = { kind: 'none' } | { kind: 'run'; defect: string } | { kind: 'refused'; reason: string };

export function resolveRerun(raw: string | undefined, defects: readonly string[]): RerunRequest {
  const wanted = (raw ?? '').trim();
  if (!wanted) return { kind: 'none' };
  if (!defects.includes(wanted)) return { kind: 'refused', reason: `"${wanted.slice(0, 40)}" is not a fixture defect (${defects.join(', ')})` };
  return { kind: 'run', defect: wanted };
}

/** A fingerprint of the recorded verdicts, to prove a rerun left them alone. */
export function doneFingerprint(done: Record<string, unknown>): string {
  return JSON.stringify(Object.entries(done).sort(([a], [b]) => a.localeCompare(b)));
}
