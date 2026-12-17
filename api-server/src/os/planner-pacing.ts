/**
 * Pacing a free tier instead of failing on it.
 *
 * Groq's free tier allows 8,000 tokens per minute and says so in its own headers. The
 * compact planner prompt is ~3,200 tokens, so the second request in a minute cannot fit
 * and is refused with HTTP 429 - and the drain makes one request per item, as fast as it
 * can. Block 55 reached groq on every fallback, was given the compact catalogue, and still
 * failed: not because the catalogue was too big, and not because groq was absent from the
 * chain, but because nothing in the chain ever asked how much of the minute was left before
 * spending it.
 *
 * So a 429 from a free tier is "not now", and the honest answer is to wait, not to fall
 * through. This module keeps, per provider and model, the window the provider last
 * described, and answers one question before every call: will this request fit, and if not,
 * how long until it does.
 *
 * Two rules bound the waiting, because a sleeper inside a drain is how a block hangs:
 *   - every wait has a ceiling, and the ceiling that matters is the block's own deadline.
 *     A wait that would run past it is refused, and the refusal says how long it would have
 *     needed and how much time was left, so the next reader sees a decision rather than a
 *     timeout;
 *   - the waits are counted and printed. A total wait and a delay count are the difference
 *     between "the pacing worked" and "the pacing silently ate the block".
 */

export interface PacingClock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

export interface ProviderPacing {
  /** `provider:model`, the identity a rate limit actually belongs to. */
  key: string;
  provider: string;
  model: string;
  /** Tokens per window the provider last reported, or null when it never said. */
  limitTokens: number | null;
  /** Tokens the provider said were left when it last answered. */
  remainingTokens: number | null;
  /** Milliseconds the provider said were left in the window, at the time it said so. */
  windowResetMs: number | null;
  /** Sum of the request sizes we actually sent to this provider. */
  usedTokens: number;
  /** Requests this provider accepted, refused, or both. */
  calls: number;
  /** Calls held back before they were sent because the window had no room. */
  delayedCalls: number;
  /** Waits taken, before a call or after a 429. */
  waits: number;
  waitedMs: number;
  /** The wait this provider's limit demanded but the block could not afford, if any. */
  stoppedBecause: string | null;
}

const RESERVE_MS = 5_000;
const DEFAULT_SINGLE_WAIT_MS = 70_000;
const DEFAULT_TOTAL_WAIT_MS = 180_000;

let clock: PacingClock = {
  now: () => Date.now(),
  sleep: (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); }),
};
const windows = new Map<string, ProviderPacing & { blockedUntilMs: number | null; windowResetAtMs: number | null }>();

/** Tests set a fake clock; production keeps the real one. */
export function setPacingClock(next: PacingClock): void {
  clock = next;
}

/** The pacing's own clock, so a caller deciding how long to wait reads the same time it will sleep on. */
export function pacingNowMs(): number {
  return clock.now();
}

/**
 * How long until the next minute boundary, at most 60,000ms.
 *
 * A per-minute token window is the only shape a provider can have when it refuses without naming an
 * opening time and its limit is stated in tokens per minute. Waiting to the boundary is then
 * derived from what we know rather than guessed: the window is a minute, so the minute is the most
 * it can be. This is what keeps a refused final provider from being a bare end of the chain.
 */
export function nextMinuteBoundaryMs(nowMs: number): number {
  const intoMinute = nowMs % 60_000;
  return intoMinute === 0 ? 60_000 : 60_000 - intoMinute;
}

export function resetPlannerPacing(): void {
  windows.clear();
}

function state(provider: string, model: string): ProviderPacing & { blockedUntilMs: number | null; windowResetAtMs: number | null } {
  const key = `${provider}:${model}`;
  let entry = windows.get(key);
  if (!entry) {
    entry = {
      key, provider, model,
      limitTokens: null, remainingTokens: null, windowResetMs: null,
      usedTokens: 0, calls: 0, delayedCalls: 0, waits: 0, waitedMs: 0,
      stoppedBecause: null, blockedUntilMs: null, windowResetAtMs: null,
    };
    windows.set(key, entry);
  }
  return entry;
}

/**
 * `retry-after` is either a number of seconds or an HTTP date, and providers use both.
 * `x-ratelimit-reset-tokens` is a Go-style duration: "20ms", "7.66s", "1m2.5s".
 */
export function parseDurationMs(raw: string | null | undefined, nowMs = Date.now()): number | null {
  if (raw == null) return null;
  const value = raw.trim();
  if (!value) return null;
  if (/^\d+(\.\d+)?$/.test(value)) return Math.round(Number(value) * 1_000);
  const date = Date.parse(value);
  if (!Number.isNaN(date) && /[a-z]{3}/i.test(value) && !/^[\d.]+m?s?$/i.test(value)) {
    return Math.max(0, date - nowMs);
  }
  const pattern = /(\d+(?:\.\d+)?)(ms|s|m|h)/gi;
  let total = 0;
  let matched = false;
  for (let match = pattern.exec(value); match; match = pattern.exec(value)) {
    matched = true;
    const amount = Number(match[1]);
    const unit = (match[2] ?? '').toLowerCase();
    total += unit === 'ms' ? amount : unit === 's' ? amount * 1_000 : unit === 'm' ? amount * 60_000 : amount * 3_600_000;
  }
  return matched ? Math.round(total) : null;
}

export interface RateHint {
  /** Milliseconds the provider asked us to wait, from `retry-after` or its error body. */
  retryAfterMs?: number | null;
}

function headerValue(headers: Record<string, string> | undefined, name: string): string | null {
  if (!headers) return null;
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return found ? found[1] : null;
}

/**
 * Read what the provider said about its window. Called after every response, accepted or
 * refused, because a provider that answers still spends the minute.
 */
export function noteProviderResponse(
  provider: string,
  model: string,
  headers: Record<string, string> | undefined,
  estimateTokens: number,
  hint: RateHint = {},
): ProviderPacing {
  const entry = state(provider, model);
  const now = clock.now();
  entry.calls += 1;
  entry.usedTokens += Math.max(0, Math.round(estimateTokens));
  const limit = headerValue(headers, 'x-ratelimit-limit-tokens');
  const remaining = headerValue(headers, 'x-ratelimit-remaining-tokens');
  const reset = headerValue(headers, 'x-ratelimit-reset-tokens');
  if (limit != null && Number.isFinite(Number(limit))) entry.limitTokens = Number(limit);
  if (remaining != null && Number.isFinite(Number(remaining))) entry.remainingTokens = Number(remaining);
  const resetMs = parseDurationMs(reset, now);
  if (resetMs != null) { entry.windowResetMs = resetMs; entry.windowResetAtMs = now + resetMs; }
  const retryAfterMs = hint.retryAfterMs ?? parseDurationMs(headerValue(headers, 'retry-after'), now);
  if (retryAfterMs != null && retryAfterMs > 0) {
    entry.blockedUntilMs = now + retryAfterMs;
    entry.windowResetAtMs = Math.max(entry.windowResetAtMs ?? 0, entry.blockedUntilMs);
  }
  return entry;
}

function numberFromEnv(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const parsed = Number(env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * How long the block can afford to wait. The drain passes its own deadline
 * (`WORA_QUEUE_DEADLINE_EPOCH_MS`); without one, a single wait is capped and so is the
 * process total, so the worst case is bounded even when nothing supplies a deadline.
 */
function allowance(env: NodeJS.ProcessEnv): { allowedMs: number; source: string } {
  const deadline = Number(env['WORA_QUEUE_DEADLINE_EPOCH_MS']);
  if (Number.isFinite(deadline) && deadline > 0) {
    return { allowedMs: Math.max(0, deadline - clock.now() - RESERVE_MS), source: 'block-deadline' };
  }
  const total = numberFromEnv(env, 'WORA_PLANNER_PACE_MAX_TOTAL_MS', DEFAULT_TOTAL_WAIT_MS);
  const spent = [...windows.values()].reduce((sum, entry) => sum + entry.waitedMs, 0);
  return { allowedMs: Math.max(0, total - spent), source: 'process-total' };
}

export interface PaceDecision {
  /** Milliseconds this call should wait before it is sent; 0 means send now. */
  waitMs: number;
  /** Set when the wait the provider needs does not fit what the block has left. */
  refusal: string | null;
  reason: 'fits' | 'window-full' | 'retry-after' | 'unknown';
}

/**
 * The question before every call: will this request fit in what the provider says is left?
 *
 * A request bigger than the whole window can never fit by waiting, so that is refused
 * immediately with both numbers - waiting a minute for a window that still cannot hold the
 * request would only lose the minute.
 */
export function planPacing(provider: string, model: string, estimateTokens: number, env: NodeJS.ProcessEnv = process.env): PaceDecision {
  const entry = state(provider, model);
  const now = clock.now();
  const estimate = Math.max(1, Math.round(estimateTokens));
  const single = numberFromEnv(env, 'WORA_PLANNER_PACE_MAX_WAIT_MS', DEFAULT_SINGLE_WAIT_MS);
  const { allowedMs, source } = allowance(env);

  let waitMs = 0;
  let reason: PaceDecision['reason'] = 'fits';
  if (entry.blockedUntilMs != null && now < entry.blockedUntilMs) {
    waitMs = entry.blockedUntilMs - now;
    reason = 'retry-after';
  } else if (entry.remainingTokens != null && entry.windowResetAtMs != null && estimate > entry.remainingTokens) {
    waitMs = Math.max(0, entry.windowResetAtMs - now);
    reason = 'window-full';
  }
  if (waitMs <= 0) return { waitMs: 0, refusal: null, reason: 'fits' };

  if (entry.limitTokens != null && estimate > entry.limitTokens) {
    return {
      waitMs,
      refusal: `a request of ${String(estimate)} tokens cannot fit a window of ${String(entry.limitTokens)} tokens, so waiting ${String(Math.round(waitMs))}ms would not make room`,
      reason,
    };
  }
  const capped = Math.min(waitMs, single);
  if (capped > allowedMs) {
    return {
      waitMs,
      refusal: `would have needed ${String(Math.round(waitMs))}ms for ${provider} ${model}, but ${String(Math.round(allowedMs))}ms is left in the block (${source})`,
      reason,
    };
  }
  return { waitMs: capped, refusal: null, reason };
}

/**
 * Hold the call back until the window has room, within the bounds. Returns the wait taken
 * and, when the provider's own limit cannot be honoured, the sentence that says why.
 */
export async function paceBeforeCall(
  provider: string,
  model: string,
  estimateTokens: number,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ waitedMs: number; refusal: string | null }> {
  const decision = planPacing(provider, model, estimateTokens, env);
  if (decision.refusal) {
    state(provider, model).stoppedBecause = decision.refusal;
    return { waitedMs: 0, refusal: decision.refusal };
  }
  if (decision.waitMs <= 0) return { waitedMs: 0, refusal: null };
  const entry = state(provider, model);
  entry.delayedCalls += 1;
  entry.waits += 1;
  await clock.sleep(decision.waitMs);
  entry.waitedMs += decision.waitMs;
  // The window has reset by the time the sleep is over, so what is left is the whole window.
  entry.blockedUntilMs = null;
  entry.windowResetAtMs = null;
  entry.remainingTokens = entry.limitTokens;
  return { waitedMs: decision.waitMs, refusal: null };
}

/**
 * A wait taken after the provider refused with a 429, rather than before a call. It is
 * counted the same way: a delayed call is a delayed call whichever side of the request the
 * limit was discovered on.
 */
export async function waitAfterRefusal(
  provider: string,
  model: string,
  waitMs: number,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ waitedMs: number; refusal: string | null }> {
  const entry = state(provider, model);
  const single = numberFromEnv(env, 'WORA_PLANNER_PACE_MAX_WAIT_MS', DEFAULT_SINGLE_WAIT_MS);
  const { allowedMs, source } = allowance(env);
  const capped = Math.min(waitMs, single);
  if (capped > allowedMs) {
    const refusal = `would have needed ${String(Math.round(waitMs))}ms for ${provider} ${model} after its refusal, but ${String(Math.round(allowedMs))}ms is left in the block (${source})`;
    entry.stoppedBecause = refusal;
    return { waitedMs: 0, refusal };
  }
  entry.delayedCalls += 1;
  entry.waits += 1;
  await clock.sleep(capped);
  entry.waitedMs += capped;
  entry.blockedUntilMs = null;
  entry.windowResetAtMs = null;
  entry.remainingTokens = entry.limitTokens;
  return { waitedMs: capped, refusal: null };
}

export function plannerPacingSnapshot(): ProviderPacing[] {
  return [...windows.values()].map((entry) => ({
    key: entry.key, provider: entry.provider, model: entry.model,
    limitTokens: entry.limitTokens, remainingTokens: entry.remainingTokens, windowResetMs: entry.windowResetMs,
    usedTokens: entry.usedTokens, calls: entry.calls, delayedCalls: entry.delayedCalls,
    waits: entry.waits, waitedMs: entry.waitedMs, stoppedBecause: entry.stoppedBecause,
  }));
}

/**
 * One line per provider, printed whenever a call is delayed and once at the end of a drain.
 * The numbers are the answer to "did the pacing work": a small total wait and repairs being
 * planned is success; a large wait count and nothing planned is the pacing finding its own
 * ceiling, which is a different fact from a dead provider.
 */
export function printPlannerPacing(label: string): ProviderPacing[] {
  const rows = plannerPacingSnapshot();
  if (!rows.length) return rows;
  console.log(`PLANNER_PACING ${JSON.stringify({ label, providers: rows })}`);
  return rows;
}
