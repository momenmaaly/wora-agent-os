/**
 * Choosing among a wave's candidates, by a rule rather than by arrival order.
 *
 * A wave produces several verdicts and at most one of them may be applied. The rule has to
 * be one a stranger can check from the artifacts: a candidate is eligible only if its target
 * went red to green, nothing that passed before fails after, and its suite actually ran; of
 * those, the smallest diff wins, because the smallest change that turns the test green is
 * the one least likely to have done something else as well. A tie goes to the earliest
 * candidate, so the choice is stable across runs of the same wave.
 */

export interface WaveVerdict {
  id: string;
  ok: boolean;
  regressions: string[];
  /** Lines in the candidate's diff, used only to break ties between eligible candidates. */
  diffLines: number;
  /** Why this candidate is not eligible, when it is not. */
  reason?: string;
}

export interface WaveChoice {
  winnerId: string | null;
  /** One sentence naming the rule that was applied, so the choice explains itself. */
  reason: string;
  eligible: string[];
}

export function chooseWinner(verdicts: WaveVerdict[]): WaveChoice {
  if (!verdicts.length) return { winnerId: null, reason: 'the wave produced no verdicts', eligible: [] };
  const eligible = verdicts.filter((verdict) => verdict.ok && verdict.regressions.length === 0);
  if (!eligible.length) {
    const why = verdicts.slice(0, 3).map((verdict) => `${verdict.id}: ${verdict.reason ?? 'not ok'}`).join('; ');
    return { winnerId: null, reason: `no candidate passed its own verification (${why})`, eligible: [] };
  }
  const ordered = [...eligible].sort((left, right) => left.diffLines - right.diffLines);
  const best = ordered[0]!;
  const sameSize = ordered.filter((verdict) => verdict.diffLines === best.diffLines);
  return {
    winnerId: best.id,
    reason: sameSize.length > 1
      ? `${eligible.length} candidate(s) passed; ${best.id} has the smallest diff (${best.diffLines} line(s)) and the earliest of the tied candidates`
      : `${eligible.length} candidate(s) passed; ${best.id} has the smallest diff (${best.diffLines} line(s))`,
    eligible: eligible.map((verdict) => verdict.id),
  };
}
