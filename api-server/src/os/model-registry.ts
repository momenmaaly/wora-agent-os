/**
 * WORA Personal — provider-independent model discovery and capability registry.
 *
 * Connectivity probes are read-only model-list requests. This module never
 * makes a paid completion, never invents a model, and never reports a model as
 * available merely because its name appears in a static catalog.
 */
import { createHash } from 'node:crypto';
import { getOsDb, newId, nowIso, parseJson, audit } from './db.js';
import { getPlannerStatus, type PlannerProvider } from './planner.js';
import { isChatCapableModel } from './model-capability.js';

export type ModelCapability =
  | 'general' | 'reasoning' | 'coding' | 'research' | 'math'
  | 'vision' | 'embedding' | 'speech_to_text' | 'text_to_speech';

export type ModelStatus = 'verified' | 'configured_unverified' | 'blocked' | 'not_configured';

export interface ModelEntry {
  id: string;
  provider: string;
  label: string;
  capabilities: ModelCapability[];
  status: ModelStatus;
  source: 'static-catalog' | 'provider-discovery';
  latencyMs: number | null;
  detail: string;
  paid: boolean | null;
}

export interface ProviderEntry {
  id: string;
  label: string;
  kind: 'cloud' | 'local';
  configured: boolean;
  reachable: boolean;
  modelCount: number;
  reason: string;
  discovery: 'provider-api' | 'static-only' | 'not-configured';
}

export interface ModelRegistrySnapshot {
  schemaVersion: '1.0';
  generatedAt: string;
  providers: ProviderEntry[];
  models: ModelEntry[];
  planner: ReturnType<typeof getPlannerStatus>;
  deterministicFallback: boolean;
  limitations: string[];
}

export interface ModelSelection {
  task: string;
  required: ModelCapability[];
  selected: ModelEntry | null;
  alternatives: ModelEntry[];
  fallback: 'deterministic';
  reason: string;
}

const STATIC_CATALOG: Array<{ provider: string; model: string; capabilities: ModelCapability[]; paid: boolean }> = [
  { provider: 'google', model: 'gemini-2.5-flash', capabilities: ['general', 'research', 'vision'], paid: true },
  { provider: 'google', model: 'gemini-2.5-pro', capabilities: ['reasoning', 'research', 'math', 'vision'], paid: true },
  { provider: 'google', model: 'gemini-2.5-flash-lite', capabilities: ['general'], paid: true },
  { provider: 'openai', model: 'gpt-4.1', capabilities: ['general', 'coding', 'research'], paid: true },
  { provider: 'openai', model: 'gpt-4.1-mini', capabilities: ['general', 'coding'], paid: true },
  { provider: 'openai', model: 'gpt-4o', capabilities: ['general', 'vision'], paid: true },
  { provider: 'openai', model: 'o4-mini', capabilities: ['reasoning', 'math', 'coding'], paid: true },
  { provider: 'anthropic', model: 'claude-sonnet-4-5', capabilities: ['general', 'coding', 'research'], paid: true },
  { provider: 'anthropic', model: 'claude-opus-4-5', capabilities: ['reasoning', 'coding', 'research'], paid: true },
  { provider: 'anthropic', model: 'claude-haiku-4-5', capabilities: ['general', 'coding'], paid: true },
  { provider: 'groq', model: 'llama-3.3-70b-versatile', capabilities: ['general', 'research'], paid: false },
  { provider: 'groq', model: 'llama-3.1-8b-instant', capabilities: ['general'], paid: false },
  { provider: 'groq', model: 'meta-llama/llama-4-scout-east-17b-instruct', capabilities: ['general'], paid: false },
];

const ENV_KEYS: Record<string, string> = { google: 'GEMINI_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', groq: 'GROQ_API_KEY' };
const CLOUD_BASE: Record<string, string> = {
  google: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  groq: 'https://api.groq.com/openai/v1',
};

function capabilitiesForModel(model: string): ModelCapability[] {
  const text = model.toLowerCase();
  // 'general' means "can hold a conversation". A classifier, an embedding model or
  // a speech model gets none of it, so it can never satisfy a chat-shaped task.
  const capabilities = new Set<ModelCapability>(isChatCapableModel(model) ? ['general'] : []);
  if (/o[1-4]|reason|r1|qwen.*think|deepseek.*r1/u.test(text)) capabilities.add('reasoning');
  if (/code|coder|devstral|qwen.*code/u.test(text)) capabilities.add('coding');
  if (/embed/u.test(text)) capabilities.add('embedding');
  if (/vision|vl|image|multimodal/u.test(text)) capabilities.add('vision');
  if (/math|deepseek.*math/u.test(text)) capabilities.add('math');
  if (/whisper|speech|stt|transcribe/u.test(text)) capabilities.add('speech_to_text');
  if (/tts|speech|voice/u.test(text)) capabilities.add('text_to_speech');
  return [...capabilities];
}

function providerConfigured(provider: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (provider === 'ollama') {
    return Boolean(env['WORA_OLLAMA_URL']?.trim() || env['WORA_PLANNER_PROVIDER'] === 'ollama');
  }
  if (provider === 'local-openai') {
    return Boolean(env['WORA_LOCAL_MODEL_BASE_URL']?.trim()
      || (env['WORA_PLANNER_PROVIDER'] === 'openai-compatible' && env['WORA_PLANNER_BASE_URL']?.trim()));
  }
  const key = ENV_KEYS[provider];
  return Boolean(key && env[key]?.trim());
}

async function timedFetch(url: string, init: RequestInit, timeoutMs = 8_000): Promise<{ ok: boolean; status: number; body: unknown; latencyMs: number; error: string | null }> {
  const started = Date.now();
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const text = await response.text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* provider returned non-JSON */ }
    return { ok: response.ok, status: response.status, body, latencyMs: Date.now() - started, error: response.ok ? null : `HTTP ${response.status}: ${text.slice(0, 300)}` };
  } catch (error) {
    return { ok: false, status: 0, body: null, latencyMs: Date.now() - started, error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300) };
  }
}

function modelsFromBody(provider: string, body: unknown): string[] {
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const raw = Array.isArray(record['data']) ? record['data'] : Array.isArray(record['models']) ? record['models'] : [];
  const names: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') names.push(item);
    else if (item && typeof item === 'object') {
      const row = item as Record<string, unknown>;
      const name = row['name'] ?? row['id'] ?? row['model'];
      if (typeof name === 'string') names.push(name.replace(/^models\//u, ''));
    }
  }
  if (provider === 'ollama' && Array.isArray(record['models'])) {
    for (const item of record['models']) if (item && typeof item === 'object' && typeof (item as Record<string, unknown>)['name'] === 'string') names.push(String((item as Record<string, unknown>)['name']));
  }
  return [...new Set(names)].slice(0, 100);
}

function probeRequest(provider: string, env: NodeJS.ProcessEnv): { url: string; init: RequestInit } | null {
  if (provider === 'ollama') {
    const base = (env['WORA_OLLAMA_URL'] ?? 'http://127.0.0.1:11434').replace(/\/$/u, '');
    return { url: `${base}/api/tags`, init: { headers: { accept: 'application/json' } } };
  }
  if (provider === 'local-openai') {
    const base = (env['WORA_LOCAL_MODEL_BASE_URL'] ?? '').replace(/\/$/u, '');
    if (!base) return null;
    const key = env['WORA_LOCAL_MODEL_API_KEY']?.trim();
    return { url: `${base}/models`, init: { headers: { accept: 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) } } };
  }
  const key = ENV_KEYS[provider] ? env[ENV_KEYS[provider]!]?.trim() : '';
  if (!key) return null;
  const base = CLOUD_BASE[provider];
  if (!base) return null;
  if (provider === 'google') return { url: `${base}/models?key=${encodeURIComponent(key)}`, init: { headers: { accept: 'application/json' } } };
  return { url: `${base}/models`, init: { headers: { accept: 'application/json', authorization: `Bearer ${key}` } } };
}

function persistProbe(workspaceId: string, provider: string, model: string, status: ModelStatus, latencyMs: number | null, detail: string): void {
  getOsDb().prepare(`INSERT INTO os_model_probes (id, workspace_id, provider, model, status, latency_ms, detail, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(newId('mdl'), workspaceId, provider, model.slice(0, 160), status, latencyMs, detail.slice(0, 1_000), nowIso());
}

async function probeProvider(workspaceId: string, provider: string, env: NodeJS.ProcessEnv): Promise<{ entry: ProviderEntry; models: ModelEntry[] }> {
  const label = provider === 'ollama' ? 'Ollama (local)' : provider === 'local-openai' ? 'Local OpenAI-compatible' : provider;
  const request = probeRequest(provider, env);
  if (!request) {
    const local = provider === 'ollama';
    return {
      entry: { id: provider, label, kind: local ? 'local' : 'cloud', configured: providerConfigured(provider, env), reachable: false, modelCount: 0, reason: local ? 'Local provider is optional and has no configured endpoint.' : `No credential configured for ${provider}; no paid request was made.`, discovery: 'not-configured' },
      models: [],
    };
  }
  const result = await timedFetch(request.url, request.init);
  if (!result.ok) {
    const entry: ProviderEntry = { id: provider, label, kind: provider === 'ollama' || provider === 'local-openai' ? 'local' : 'cloud', configured: true, reachable: false, modelCount: 0, reason: result.error ?? 'Provider probe failed.', discovery: 'provider-api' };
    persistProbe(workspaceId, provider, '*', 'blocked', result.latencyMs, entry.reason);
    return { entry, models: [] };
  }
  const names = modelsFromBody(provider, result.body);
  const models = names.map((name) => ({
    id: `${provider}:${name}`, provider, label: name, capabilities: capabilitiesForModel(name),
    status: 'verified' as const, source: 'provider-discovery' as const, latencyMs: result.latencyMs, detail: 'Model was returned by the provider model-list API; no completion was purchased.', paid: provider === 'ollama' || provider === 'local-openai' ? false : null,
  }));
  for (const model of models) persistProbe(workspaceId, provider, model.label, 'verified', model.latencyMs, model.detail);
  return {
    entry: { id: provider, label, kind: provider === 'ollama' || provider === 'local-openai' ? 'local' : 'cloud', configured: true, reachable: true, modelCount: models.length, reason: `${models.length} model(s) returned by provider discovery.`, discovery: 'provider-api' },
    models,
  };
}

export async function probeModelProviders(input: { workspaceId: string; actor?: string; env?: NodeJS.ProcessEnv }): Promise<ModelRegistrySnapshot> {
  const env = input.env ?? process.env;
  const providers = ['google', 'openai', 'anthropic', 'groq', 'ollama', 'local-openai'];
  const results = await Promise.all(providers.map((provider) => probeProvider(input.workspaceId, provider, env)));
  const discovered = results.flatMap((result) => result.models);
  const staticEntries: ModelEntry[] = STATIC_CATALOG.map((entry) => {
    const probe = results.find((result) => result.entry.id === entry.provider);
    const observed = probe?.models.find((model) => model.label === entry.model);
    const configured = providerConfigured(entry.provider, env);
    const status: ModelStatus = observed ? 'verified' : configured ? 'configured_unverified' : 'not_configured';
    return {
      id: `${entry.provider}:${entry.model}`, provider: entry.provider, label: entry.model, capabilities: entry.capabilities,
      status, source: 'static-catalog', latencyMs: null,
      detail: observed ? 'Listed by provider discovery.' : configured ? 'Credential exists but this exact model was not listed by discovery.' : `No ${ENV_KEYS[entry.provider] ?? 'credential'} configured; unavailable.`,
      paid: entry.paid,
    };
  });
  const all = [...discovered, ...staticEntries.filter((entry) => !discovered.some((model) => model.id === entry.id))];
  const snapshot = snapshotFrom(all, results.map((result) => result.entry), env);
  audit(getOsDb(), { workspaceId: input.workspaceId, actor: input.actor ?? 'owner', action: 'models.probe', subject: input.workspaceId, detail: { providers: snapshot.providers.map((provider) => `${provider.id}:${provider.reachable}`), models: snapshot.models.length } });
  return snapshot;
}

function snapshotFrom(models: ModelEntry[], providers: ProviderEntry[], env: NodeJS.ProcessEnv): ModelRegistrySnapshot {
  const planner = getPlannerStatus(env);
  return {
    schemaVersion: '1.0', generatedAt: nowIso(), providers, models, planner,
    deterministicFallback: !planner.configured || !models.some((model) => model.status === 'verified' && model.provider === planner.provider),
    limitations: [
      'A verified entry means the provider model list was reachable; it does not prove a completion succeeded.',
      'No paid completion is made by discovery. A missing key or unreachable provider is reported, never replaced by a fake model.',
      'Deterministic planning remains available and is labeled separately from model-backed planning.',
      'Local model quality is not benchmarked until the owner enables a local endpoint and runs an approved evaluation.',
    ],
  };
}

export function modelRegistrySnapshot(input: { env?: NodeJS.ProcessEnv; history?: boolean } = {}): ModelRegistrySnapshot {
  const env = input.env ?? process.env;
  const providers: ProviderEntry[] = ['google', 'openai', 'anthropic', 'groq', 'ollama', 'local-openai'].map((provider) => {
    const configured = providerConfigured(provider, env);
    return {
      id: provider, label: provider, kind: provider === 'ollama' || provider === 'local-openai' ? 'local' : 'cloud',
      configured, reachable: false, modelCount: 0,
      reason: configured ? 'Not probed in this snapshot. Run a probe to verify connectivity.' : `No endpoint or credential configured; unavailable.`,
      discovery: configured ? 'static-only' : 'not-configured',
    };
  });
  return snapshotFrom(STATIC_CATALOG.map((entry) => ({
    id: `${entry.provider}:${entry.model}`, provider: entry.provider, label: entry.model, capabilities: entry.capabilities,
    status: providerConfigured(entry.provider, env) ? 'configured_unverified' : 'not_configured', source: 'static-catalog', latencyMs: null,
    detail: providerConfigured(entry.provider) ? 'Credential exists, but this model has not been verified by discovery.' : `No ${ENV_KEYS[entry.provider] ?? 'credential'} configured.`,
    paid: entry.paid,
  })), providers, env);
}

export function modelProbeHistory(workspaceId: string, limit = 50): Array<Record<string, unknown>> {
  return getOsDb().prepare('SELECT provider, model, status, latency_ms, detail, checked_at FROM os_model_probes WHERE workspace_id = ? ORDER BY checked_at DESC LIMIT ?')
    .all(workspaceId, Math.min(Math.max(limit, 1), 200)) as Array<Record<string, unknown>>;
}

/** Select only a model that was observed through provider discovery. Static names alone are not enough. */
export function selectModelForTask(input: { task: string; required?: ModelCapability[]; models?: ModelEntry[] }): ModelSelection {
  const required = input.required?.length ? input.required : [inferCapability(input.task)];
  const models = input.models ?? modelRegistrySnapshot().models;
  // A chat-shaped task can only be served by a chat-capable model, whatever its
  // capabilities claim: a safety classifier is the cheapest row on a free plan and
  // must never be selected as the planner or the patch author.
  const chatShaped = required.some((capability) => capability !== 'embedding' && capability !== 'speech_to_text' && capability !== 'text_to_speech');
  const candidates = models.filter((model) => model.status === 'verified'
    && (!chatShaped || isChatCapableModel(model.label))
    && required.every((capability) => model.capabilities.includes(capability)));
  const alternatives = candidates.slice(0, 5);
  return {
    task: input.task, required, selected: alternatives[0] ?? null, alternatives,
    fallback: 'deterministic',
    reason: alternatives.length ? 'Selected the first verified model matching the task capabilities; selection is not a quality benchmark.' : 'No verified model matched the task; WORA must use deterministic planning and report the gap.',
  };
}

function inferCapability(task: string): ModelCapability {
  const text = task.toLowerCase();
  if (/code|bug|implement|typescript|python|test/u.test(text)) return 'coding';
  if (/math|equation|proof|calculate/u.test(text)) return 'math';
  if (/image|screenshot|vision/u.test(text)) return 'vision';
  if (/research|paper|source|cite/u.test(text)) return 'research';
  if (/reason|plan|analy|decision/u.test(text)) return 'reasoning';
  return 'general';
}

export function modelProviderFromPlanner(provider: PlannerProvider | string): string {
  return provider === 'google' || provider === 'openai' || provider === 'anthropic' || provider === 'groq' ? provider : 'local-openai';
}

export function modelRegistrySummary(snapshot: ModelRegistrySnapshot): Record<string, unknown> {
  return {
    providers: snapshot.providers.length,
    reachable: snapshot.providers.filter((provider) => provider.reachable).length,
    models: snapshot.models.length,
    verified: snapshot.models.filter((model) => model.status === 'verified').length,
    deterministicFallback: snapshot.deterministicFallback,
    limitations: snapshot.limitations,
  };
}

export function parseModelDetail(value: unknown): Record<string, unknown> {
  return parseJson<Record<string, unknown>>(String(value ?? '{}'), {});
}

export interface ModelInferenceTest {
  schemaVersion: '1.0';
  provider: 'ollama' | 'local-openai';
  model: string;
  configured: boolean;
  reachable: boolean;
  latencyMs: number | null;
  responseDigest: string | null;
  responseExcerpt: string | null;
  usage: { inputTokens: number | null; outputTokens: number | null } | null;
  error: string | null;
  testedAt: string;
}

/**
 * Explicit local inference check. It calls only an owner-configured local
 * endpoint; cloud/paid providers are refused here even when a key exists.
 */
export async function testLocalModelInference(input: {
  provider: 'ollama' | 'local-openai';
  model: string;
  prompt: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<ModelInferenceTest> {
  const env = input.env ?? process.env;
  const testedAt = nowIso();
  const prompt = input.prompt.trim().slice(0, 4_000);
  if (!prompt) throw new Error('prompt is required');
  if (!input.model.trim()) throw new Error('model is required');
  const base = input.provider === 'ollama'
    ? (env['WORA_OLLAMA_URL'] ?? 'http://127.0.0.1:11434').replace(/\/$/u, '')
    : (env['WORA_LOCAL_MODEL_BASE_URL'] ?? '').replace(/\/$/u, '');
  if (!base) {
    return { schemaVersion: '1.0', provider: input.provider, model: input.model, configured: false, reachable: false, latencyMs: null, responseDigest: null, responseExcerpt: null, usage: null, error: input.provider === 'ollama' ? 'Ollama URL is not configured and the default endpoint is unavailable.' : 'WORA_LOCAL_MODEL_BASE_URL is not configured; no request was made.', testedAt };
  }
  const started = Date.now();
  try {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
    const key = env['WORA_LOCAL_MODEL_API_KEY']?.trim();
    if (key) headers.authorization = `Bearer ${key}`;
    const url = input.provider === 'ollama' ? `${base}/api/generate` : `${base}/chat/completions`;
    const body = input.provider === 'ollama'
      ? { model: input.model, prompt, stream: false }
      : { model: input.model, messages: [{ role: 'user', content: prompt }], stream: false, max_tokens: 128 };
    const response = await (input.fetchImpl ?? fetch)(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    const raw = await response.text();
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      const error = `HTTP ${response.status}: ${raw.slice(0, 300)}`;
      getOsDb().prepare(`INSERT INTO os_model_probes (id, workspace_id, provider, model, status, latency_ms, detail, checked_at) VALUES (?, ?, ?, ?, 'blocked', ?, ?, ?)`)
        .run(newId('mdl'), 'inference-test', input.provider, input.model, latencyMs, error, testedAt);
      return { schemaVersion: '1.0', provider: input.provider, model: input.model, configured: true, reachable: false, latencyMs, responseDigest: null, responseExcerpt: null, usage: null, error, testedAt };
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const text = input.provider === 'ollama'
      ? String(parsed['response'] ?? '')
      : String((((parsed['choices'] as Array<Record<string, unknown>> | undefined)?.[0]?.['message'] as Record<string, unknown> | undefined)?.['content']) ?? '');
    if (!text.trim()) throw new Error('provider returned no completion text');
    const usage = parsed['usage'] && typeof parsed['usage'] === 'object' ? parsed['usage'] as Record<string, unknown> : null;
    return {
      schemaVersion: '1.0', provider: input.provider, model: input.model, configured: true, reachable: true,
      latencyMs, responseDigest: createHash('sha256').update(text).digest('hex'),
      responseExcerpt: text.slice(0, 300), usage: usage ? { inputTokens: Number(usage['prompt_tokens'] ?? usage['input_tokens'] ?? 0) || null, outputTokens: Number(usage['completion_tokens'] ?? usage['output_tokens'] ?? 0) || null } : null,
      error: null, testedAt,
    };
  } catch (error) {
    return { schemaVersion: '1.0', provider: input.provider, model: input.model, configured: true, reachable: false, latencyMs: Date.now() - started, responseDigest: null, responseExcerpt: null, usage: null, error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300), testedAt };
  }
}
