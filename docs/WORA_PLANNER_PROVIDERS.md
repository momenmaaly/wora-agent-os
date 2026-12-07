# Planner providers: measured limits

Written 2026-12-07 after a day of failed windows. Read this before pointing the
planner at a new provider, so nobody repeats the same measurement.

## The prompt is the constraint

The planner sends the whole specialization and tool catalog on every plan. After
the compact-JSON fix it is **38,851 characters, about 9,713 tokens** (it was
60,751 / 15,188 before). Any provider whose per-minute token allowance is smaller
than that plus a usable output budget will reject the request before generating a
single token. A provider is only viable for the planner if it can take roughly
9.7k input tokens in one request.

## Groq: not viable for the planner

Measured on this account's key on 2026-12-07:

- `llama-3.3-70b-versatile`, the model this code used to default to, returns
  **404 model_not_found**. It is no longer on the free plan. The code no longer
  defaults to it: `resolvePlannerConfig` refuses a groq planner without an
  explicit `WORA_PLANNER_MODEL` and says why.
- Free-tier models available on the account: `openai/gpt-oss-120b`,
  `openai/gpt-oss-20b`, `openai/gpt-oss-safeguard-20b`, `qwen/qwen3.8-27b`.
- Every one of them reports `x-ratelimit-limit-tokens: 8000` per minute, and
  input plus requested output count against that same 8000. A 7.5k-token input
  with `max_tokens: 256` returns 200; the same input with `max_tokens: 3000`
  returns 429 "Request too large".
- The planner prompt at ~9.7k tokens is therefore a 413 on every Groq model.
  Do not plan the planner around Groq. Groq is fine for short-prompt work, not
  for this.

## Gemini (google): viable, quota-limited

20 requests per day per project on the free ceiling. One planner call per
mission, so a five-mission window with a retry cap of 2 fits inside a day. The
pool of extra "Google AI Studio key" vault items measured today returned the same
429 for the same model, which means one project and one 20-a-day ceiling shared
across them; do not count them as separate ceilings.

## What a window needs

- A provider that takes ~9.7k input tokens per request.
- A per-mission request and token count, taken from the runner's own rows.
- Three separate outcome counts: converged, attempted-but-stalled, degraded.
