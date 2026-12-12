/**
 * A deliberate block: run the body now, and say so.
 *
 * The five-hour gate is right for unattended operation and wrong for testing a
 * change. A dispatch may pass force=true to skip the due check. The verdict the
 * gate would have given is still computed and printed, and the reason carries
 * the word FORCED, so a forced block can never be read as a scheduled one.
 * Only a literal "true" forces: anything else leaves the gate as it was.
 */
export interface GateVerdict { due: boolean; reason: string }

export function isForced(raw: string | undefined): boolean {
  return (raw ?? '').trim().toLowerCase() === 'true';
}

export function applyForce(verdict: GateVerdict, forced: boolean): GateVerdict & { forced: boolean } {
  if (!forced) return { ...verdict, forced: false };
  const would = verdict.due ? 'the gate would have run it anyway' : `the gate would have said no: ${verdict.reason}`;
  return { due: true, reason: `FORCED by workflow_dispatch; ${would}`, forced: true };
}
