# WORA Personal — Local Model Benchmark

The model gateway can discover cloud, Ollama and local OpenAI-compatible
models. Discovery proves reachability only; it does not prove completion
quality. `model-benchmark.ts` adds a small, deterministic completion benchmark
for owner-configured local endpoints.

## Eligible providers

Only `ollama` and `local-openai` are accepted. Cloud providers are refused even
when an API key exists, so running a benchmark cannot create a paid completion.

Configuration:

```bash
# Ollama
WORA_OLLAMA_URL=http://127.0.0.1:11434

# Local OpenAI-compatible server
WORA_LOCAL_MODEL_BASE_URL=http://127.0.0.1:8000/v1
WORA_LOCAL_MODEL_API_KEY=...   # optional; never returned or stored
```

## Tasks

| Task | What it measures |
| --- | --- |
| `json_exact` | Returns a valid JSON object with the exact requested value. |
| `tool_selection` | Selects `or.solve_lp` and returns a JSON argument object. |
| `instruction_exact` | Follows an exact-output instruction (`READY`). |
| `structured_extraction` | Extracts total, currency and due date into JSON. |

Each task runs with temperature 0 and a bounded output. The benchmark records
pass/fail, latency, output digest and a redacted excerpt. Raw output and
credentials are not stored.

## API

```http
POST /api/os/models/benchmark
{ "provider": "local-openai", "model": "qwen2.5-coder-7b" }

GET /api/os/models/benchmarks?limit=20
```

`POST` is owner/admin-only and rate-limited. `GET` is workspace-scoped.

## Honest interpretation

- Four deterministic prompts are a smoke test, not a model-quality ranking.
- A failed endpoint is stored as `failed` with score 0; no score is invented.
- A model that passes does not prove general capability or safety.
- Model selection remains separate from research-kernel execution.
- No cloud or paid provider is called by this benchmark.
