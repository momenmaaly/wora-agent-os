/**
 * Local open-weight model benchmark.
 *
 * Only owner-configured local endpoints are eligible. Cloud providers are
 * refused even when a key exists, so running a benchmark cannot create a paid
 * completion. Raw model output is reduced to a digest and a redacted excerpt;
 * the endpoint credential is never stored or returned.
 */
import { createHash } from 'node:crypto';
import { getOsDb, newId, nowIso, audit } from './db.js';
import { redactSecrets } from './secrets.js';

export const MODEL_BENCHMARK_SCHEMA_VERSION = '1.0';

export type LocalModelProvider = 'ollama' | 'local-openai';

export interface ModelBenchmarkTaskResult {
  taskId: string;
  passed: boolean;
  latencyMs: number;
  outputDigest: string | null;
  outputExcerpt: string | null;
  error: string | null;
}

export interface ModelBenchmarkRun {
  schemaVersion: string;
  id: string;
  workspaceId: string;
  provider: LocalModelProvider;
  model: string;
  status: 'completed' | 'failed';
  reachable: boolean;
  score: number;
  metrics: {
    taskPassRate: number;
    jsonValidity: number;
    toolCallValidity: number;
    meanLatencyMs: number;
    totalLatencyMs: number;
  };
  tasks: ModelBenchmarkTaskResult[];
  digest: string;
  limitations: string[];
  createdAt: string;
}

interface TaskDefinition {
  id: string;
  prompt: string;
  validate: (text: string) => boolean;
}

const TASKS: TaskDefinition[] = [
  {
    id: 'json_exact',
    prompt: 'Return only this JSON object and nothing else: {"answer": 42}',
    validate: (text) => {
      try {
        const value = JSON.parse(text.trim()) as Record<string, unknown>;
        return value['answer'] === 42;
      } catch {
        return false;
      }
    },
  },
  {
    id: 'tool_selection',
    prompt: 'Available tools: or.solve_lp (solve a linear program), browser.open (open a URL), github.create_issue (create an issue). Choose the best tool for "solve a linear program". Return only JSON: {"tool":"<id>","arguments":{}}',
    validate: (text) => {
      try {
        const value = JSON.parse(text.trim()) as Record<string, unknown>;
        return value['tool'] === 'or.solve_lp' && value['arguments'] !== null && typeof value['arguments'] === 'object';
      } catch {
        return false;
      }
    },
  },
  {
    id: 'instruction_exact',
    prompt: 'Reply with exactly READY and nothing else.',
    validate: (text) => text.trim() === 'READY',
  },
  {
    id: 'structured_extraction',
    prompt: 'Extract the total, currency and due date from "Invoice total is 125.50 USD due 2026-12-01". Return only JSON: {"total":125.5,"currency":"USD","due":"2026-12-01"}',
    validate: (text) => {
      try {
        const value = JSON.parse(text.trim()) as Record<string, unknown>;
        return value['total'] === 125.5 && value['currency'] === 'USD' && value['due'] === '2026-12-01';
      } catch {
        return false;
      }
    },
  },
];

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function endpointFor(provider: LocalModelProvider, env: NodeJS.ProcessEnv): { base: string; url: string; headers: Record<string, string>; body: (prompt: string, model: string) => Record<string, unknown> } | null {
  const base = provider === 'ollama'
    ? (env['WORA_OLLAMA_URL'] ?? 'http://127.0.0.1:11434').replace(/\/$/u, '')
    : (env['WORA_LOCAL_MODEL_BASE_URL'] ?? '').replace(/\/$/u, '');
  if (!base) return null;
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
  const key = env['WORA_LOCAL_MODEL_API_KEY']?.trim();
  if (key) headers.authorization = `Bearer ${key}`;
  if (provider === 'ollama') {
    return {
      base,
      url: `${base}/api/generate`,
      headers,
      body: (prompt, model) => ({ model, prompt, stream: false, format: 'json', options: { temperature: 0, num_predict: 160 } }),
    };
  }
  return {
    base,
    url: `${base}/chat/completions`,
    headers,
    body: (prompt, model) => ({
      model,
      temperature: 0,
      max_tokens: 160,
      messages: [
        { role: 'system', content: 'Follow the user instruction exactly. Return only the requested output.' },
        { role: 'user', content: prompt },
      ],
    }),
  };
}

function completionText(provider: LocalModelProvider, raw: string): string {
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (provider === 'ollama') return String(parsed['response'] ?? '');
  const choices = parsed['choices'] as Array<Record<string, unknown>> | undefined;
  const message = choices?.[0]?.['message'] as Record<string, unknown> | undefined;
  return String(message?.['content'] ?? '');
}

function persist(workspaceId: string, run: ModelBenchmarkRun, actor: string): void {
  const db = getOsDb();
  const content = redactSecrets(JSON.stringify(run)).value;
  db.prepare(`INSERT INTO os_artifacts (id, mission_id, workspace_id, name, kind, content, created_at)
    VALUES (?, NULL, ?, ?, 'model-benchmark', ?, ?)`)
    .run(run.id, workspaceId, `model-benchmark:${run.provider}:${run.model}:${run.createdAt}`, content, run.createdAt);
  audit(db, {
    workspaceId, actor, action: 'models.benchmark', subject: run.id,
    detail: { provider: run.provider, model: run.model, status: run.status, score: run.score, digest: run.digest },
  });
}

export async function runModelBenchmark(input: {
  workspaceId: string;
  provider: LocalModelProvider;
  model: string;
  actor?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<ModelBenchmarkRun> {
  const env = input.env ?? process.env;
  const actor = input.actor ?? 'owner';
  const createdAt = nowIso();
  const model = input.model.trim().slice(0, 200);
  if (!model) throw new Error('model is required');
  const endpoint = endpointFor(input.provider, env);
  const baseRun: ModelBenchmarkRun = {
    schemaVersion: MODEL_BENCHMARK_SCHEMA_VERSION,
    id: newId('mbk'), workspaceId: input.workspaceId, provider: input.provider, model,
    status: 'failed', reachable: false, score: 0,
    metrics: { taskPassRate: 0, jsonValidity: 0, toolCallValidity: 0, meanLatencyMs: 0, totalLatencyMs: 0 },
    tasks: [], digest: '', limitations: [], createdAt,
  };
  if (!endpoint) {
    const run: ModelBenchmarkRun = {
      ...baseRun,
      limitations: [
        input.provider === 'ollama'
          ? 'No Ollama endpoint is configured; no request was made.'
          : 'WORA_LOCAL_MODEL_BASE_URL is not configured; no request was made.',
        'Cloud and paid providers are refused by this benchmark.',
      ],
    };
    run.digest = digest({ provider: run.provider, model: run.model, status: run.status, tasks: run.tasks });
    persist(input.workspaceId, run, actor);
    return run;
  }
  const tasks: ModelBenchmarkTaskResult[] = [];
  const started = Date.now();
  for (const task of TASKS) {
    const taskStarted = Date.now();
    try {
      const response = await (input.fetchImpl ?? fetch)(endpoint.url, {
        method: 'POST',
        headers: endpoint.headers,
        body: JSON.stringify(endpoint.body(task.prompt, model)),
        signal: AbortSignal.timeout(30_000),
      });
      const raw = await response.text();
      if (!response.ok) {
        tasks.push({ taskId: task.id, passed: false, latencyMs: Date.now() - taskStarted, outputDigest: null, outputExcerpt: null, error: `HTTP ${response.status}` });
        continue;
      }
      const text = completionText(input.provider, raw);
      const redacted = redactSecrets(text).value;
      tasks.push({
        taskId: task.id,
        passed: task.validate(text),
        latencyMs: Date.now() - taskStarted,
        outputDigest: createHash('sha256').update(text).digest('hex'),
        outputExcerpt: redacted.slice(0, 500),
        error: null,
      });
    } catch (error) {
      tasks.push({
        taskId: task.id, passed: false, latencyMs: Date.now() - taskStarted,
        outputDigest: null, outputExcerpt: null,
        error: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
      });
    }
  }
  const totalLatencyMs = Date.now() - started;
  const completed = tasks.filter((task) => task.error === null).length;
  const passed = tasks.filter((task) => task.passed).length;
  const jsonTasks = tasks.filter((task) => ['json_exact', 'tool_selection', 'structured_extraction'].includes(task.taskId));
  const toolTask = tasks.find((task) => task.taskId === 'tool_selection');
  const run: ModelBenchmarkRun = {
    ...baseRun,
    status: completed === 0 ? 'failed' : 'completed',
    reachable: completed > 0,
    score: Math.round((passed / TASKS.length) * 1000) / 1000,
    metrics: {
      taskPassRate: Math.round((passed / TASKS.length) * 1000) / 1000,
      jsonValidity: jsonTasks.length ? Math.round((jsonTasks.filter((task) => task.passed).length / jsonTasks.length) * 1000) / 1000 : 0,
      toolCallValidity: toolTask?.passed ? 1 : 0,
      meanLatencyMs: tasks.length ? Math.round(tasks.reduce((sum, task) => sum + task.latencyMs, 0) / tasks.length) : 0,
      totalLatencyMs,
    },
    tasks,
    limitations: [
      'Four deterministic prompts are a smoke test, not a model-quality ranking.',
      'No cloud or paid provider is called; only owner-configured local endpoints are eligible.',
      'The benchmark measures one model at one point in time and does not prove general capability.',
    ],
  };
  run.digest = digest({
    provider: run.provider, model: run.model, status: run.status,
    metrics: { taskPassRate: run.metrics.taskPassRate, jsonValidity: run.metrics.jsonValidity, toolCallValidity: run.metrics.toolCallValidity },
    tasks: run.tasks.map(({ latencyMs: _latencyMs, ...task }) => task),
  });
  persist(input.workspaceId, run, actor);
  return run;
}

export function listModelBenchmarks(workspaceId: string, limit = 20): ModelBenchmarkRun[] {
  const rows = getOsDb().prepare(`SELECT content FROM os_artifacts
    WHERE workspace_id = ? AND kind = 'model-benchmark'
    ORDER BY created_at DESC LIMIT ?`).all(workspaceId, Math.min(Math.max(limit, 1), 100)) as Array<{ content: string }>;
  return rows.flatMap((row) => {
    try {
      return [JSON.parse(row.content) as ModelBenchmarkRun];
    } catch {
      return [];
    }
  });
}
