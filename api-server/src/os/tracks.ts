/**
 * Which of the five R&D tracks a piece of work served, or none.
 *
 * The architecture document (docs/WORA_ARCHITECTURE.md) requires every block
 * report to name the track its work served, or to state that it served none.
 * The rule has no exceptions, so this module is deliberately unforgiving: an
 * unrecognised track name is reported as unknown rather than dropped, and the
 * block fails visibly on it. Rounding up here would hide the one thing the line
 * exists to show.
 */
export const RND_TRACKS = [
  'native-intelligence',
  'causal-intelligence',
  'continual-intelligence',
  'scientific-discovery',
  'recursive-self-improvement',
] as const;

export type RndTrack = (typeof RND_TRACKS)[number];

export function isRndTrack(value: string): value is RndTrack {
  return (RND_TRACKS as readonly string[]).includes(value);
}

/** A comma-separated declaration, as the workflow passes it. */
export function parseDeclaredTracks(raw: string | null | undefined): { tracks: RndTrack[]; unknown: string[] } {
  const parts = (raw ?? '')
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
  const tracks: RndTrack[] = [];
  const unknown: string[] = [];
  for (const part of parts) {
    if (isRndTrack(part)) {
      if (!tracks.includes(part)) tracks.push(part);
    } else {
      unknown.push(part);
    }
  }
  return { tracks, unknown };
}

/** The sentence a block report carries. Never says progress, only what was served. */
export function trackLine(served: readonly string[]): string {
  if (served.length === 0) return 'tracks served: none of the five R&D tracks';
  return `tracks served: ${served.join(', ')}`;
}
