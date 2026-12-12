/**
 * One printed line per candidate, so a loser is readable from the block log
 * without the sealed store.
 *
 * A candidate that never ran prints too, with the stage that stopped it: a
 * candidate silently skipped is the failure this exists to prevent. Every task
 * that reaches the fan-out prints at least one line, including the tasks where
 * it does not apply, so "never reached a code.repair task" and "reached it and
 * was skipped" read differently in the log.
 */
import { redactSecrets } from './secrets.js';

const clean = (value: unknown, max = 200): string =>
  redactSecrets(String(value ?? '')).value.replace(/\s+/gu, ' ').trim().slice(0, max) || '-';

export function candidateLogLines(input: { missionId: string; taskId: string; tool: string; record: Record<string, unknown> | null }): string[] {
  const head = `mission=${input.missionId} task=${input.taskId}`;
  const record = input.record;
  if (!record) return [`CANDIDATES ${head} tool=${clean(input.tool, 60)} fanout=not-applicable (only code.repair tasks draw candidates)`];
  const lines: string[] = [];
  const considered = Number(record['considered'] ?? 0);
  if (typeof record['error'] === 'string') lines.push(`CANDIDATES ${head} fanout=errored considered=${considered} error=${clean(record['error'])}`);
  else if (typeof record['skipped'] === 'string') lines.push(`CANDIDATES ${head} fanout=skipped considered=${considered} reason=${clean(record['skipped'])}`);
  else {
    const winner = record['winner'] as { id?: string } | null | undefined;
    const landing = record['landing'] as { applied?: boolean } | undefined;
    lines.push(`CANDIDATES ${head} fanout=ran considered=${considered} maxConcurrency=${Number(record['maxConcurrency'] ?? 0)} winner=${winner?.id ?? 'none'} landed=${landing?.applied === true ? 'yes' : 'no'}`);
  }
  for (const dropped of Array.isArray(record['dropped']) ? record['dropped'] : []) lines.push(`CANDIDATE ${head} id=- ok=no stage=dropped-before-draw reason=${clean(dropped)}`);
  for (const raw of Array.isArray(record['candidates']) ? record['candidates'] : []) {
    const c = raw as Record<string, unknown>;
    const stage = c['rejectedBeforeRun'] ? `not-run` : clean(c['stage'] ?? 'unknown', 60);
    lines.push(`CANDIDATE ${head} id=${clean(c['id'], 60)} ok=${c['ok'] === true ? 'yes' : 'no'} stage=${stage} reason=${clean(c['rejectedBeforeRun'] ?? c['reason'])}`);
  }
  return lines;
}
