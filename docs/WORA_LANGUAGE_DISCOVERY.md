# WORA Personal — Machine-Native Language Discovery

Status: implemented research workstream for Issue #31.

This document reports a bounded design harness. It does not claim that WORA invented a superior language, AGI or ASI.

## 1. Research questions

1. Which small, inspectable representations preserve task outcomes while changing encoding cost?
2. Can an agent representation be decoded, inspected and executed through explicit boundaries?
3. Do candidates generalize to held-out tasks without tuning on them?
4. Which candidates should be rejected rather than promoted?

## 2. Prior art

The prototype does not rename an existing technique as an invention.

| Source | Relation | Limitation |
|---|---|---|
| SICP — Structure and Interpretation of Computer Programs | S-expression syntax and a small evaluator are direct prior art for `wora-sx`. | Educational foundation, not a performance claim. |
| RFC 8259 — JSON Data Interchange Format | JSON is the baseline. | Verbose and has no native execution semantics. |
| LLVM Language Reference | Typed IR and explicit execution boundaries inform `wora-graph`. | Compiler IR, not an agent language. |
| Graph Representation Learning (Hamilton) | Motivate graph-structured candidates. | No learned graph model is trained here. |
| Language Models are Few-Shot Learners | Implicit natural-language baseline for many agents. | No model call is made in this benchmark. |

## 3. Candidate designs

### `wora-sx`

- **Encoding:** prefix S-expression, e.g. `(seq (set x 2) (add x 3) (assert x 5) (emit x))`.
- **Semantics:** deterministic register VM with `set`, `add`, `mul`, `append`, `assert`, `emit`.
- **Compositionality:** `seq` is the only composition form.
- **Errors:** wrong arity, unknown op, wrong type, unbalanced parentheses and reserved names are rejected.
- **Ambiguity:** no implicit coercion; numbers and strings are distinct.
- **Versioning:** version is carried by the experiment manifest.
- **Decoder:** `decodeSx` plus `validateOps`; inspect before execution.
- **Boundary:** no eval, filesystem, network or shell.

### `wora-graph`

- **Encoding:** JSON graph `{v, nodes:[{id,op,args}], edges:[[from,to]]}`.
- **Semantics:** nodes are VM operations; a single linear edge chain defines order.
- **Compositionality:** explicit edges; more inspectable but more verbose.
- **Errors:** cycles, missing nodes, duplicate ids, non-linear chains and unknown operations are rejected.
- **Ambiguity:** no implicit order.
- **Versioning:** fixed `wora-graph/1`.
- **Decoder:** `decodeGraph` validates and materializes the ordered plan.
- **Boundary:** same six-operation VM.

### Baseline: `json-plan`

A JSON array of validated operations executed by the same VM. It is the strong, familiar structured baseline.

## 4. Benchmark tasks

| Task | Split | Property |
|---|---|---|
| `dev-arithmetic` | dev | Multi-step arithmetic and assertion |
| `dev-knowledge` | dev | Accumulation and ordered labels |
| `dev-transform` | dev | Exact transformation with two registers |
| `heldout-combination` | heldout | Unseen arithmetic combination |
| `heldout-knowledge` | heldout | Structured knowledge exchange |
| `heldout-constraint` | heldout | Constraint preservation |
| `heldout-long-chain` | heldout | Longer held-out chain |

The held-out tasks were declared before measurement. Development and held-out IDs must be disjoint; the manifest validator rejects overlap.

Malformed cases cover missing arguments, unbalanced parentheses, unknown operations, graph cycles, missing nodes, unbounded values and unknown JSON operations.

## 5. Metrics

- task accuracy and held-out accuracy
- round-trip plan equality
- malformed-input rejection rate
- mean encoded bytes
- mean encode, decode and interpret time
- declared interpretability label
- failure modes and limitations

Time metrics are illustrative single-process measurements, not production latency claims.

## 6. Measured result

The current benchmark executes seven tasks (three development, four held out):

| Representation | Held-out accuracy | Round-trip | Malformed rejection | Mean bytes |
|---|---:|---:|---:|---:|
| `json-plan` | 1.0 | 1.0 | 1.0 | 198.143 |
| `wora-sx` | 1.0 | 1.0 | 1.0 | 76.429 |
| `wora-graph` | 1.0 | 1.0 | 1.0 | 397.857 |

Pre-declared promotion gate:

- held-out accuracy not below baseline;
- round-trip rate 1.0;
- malformed rejection rate 1.0;
- mean bytes below baseline.

Outcome:

- `wora-sx`: **meets** the gate on this suite, driven by encoding size, not task accuracy.
- `wora-graph`: **does not meet** the gate; it is larger than JSON.
- Recommendation: **continue research**; do not promote either candidate to production.

This is not evidence that a new language is generally superior. The suite is small and authored by the same agent that wrote the prototypes.

## 7. Safety properties

- The interpreter exposes only six operations.
- Variable names are bounded and reserved names are rejected.
- Numbers and strings are bounded.
- Unknown operations cannot invoke shell, filesystem or network.
- Graph cycles and non-linear chains are rejected before execution.
- No candidate is executed in the WORA API process as native code; it is interpreted by the bounded VM.
- No candidate crosses an authorization boundary or sees secrets.

## 8. APIs

- `GET /api/os/language` — prior art, designs, tasks and latest benchmark.
- `GET /api/os/language/benchmark` — latest benchmark report.
- A language experiment is also created and executed through the research loop as `language_roundtrip`.

## 9. Tests

`api-server/src/os/language-discovery.test.ts` covers:

- round-trip for all three representations on all tasks;
- VM memory and emitted output equality;
- shell/eval injection rejection;
- reserved name and unbounded value rejection;
- malformed input rejection;
- development/held-out disjointness;
- benchmark size and promotion-gate honesty.

## 10. Recommendation

Keep both prototypes in the research track. `wora-sx` is worth a larger, independently authored benchmark because it preserves outcomes with smaller encodings. `wora-graph` should remain rejected for this suite. No production adoption, paid compute or runtime change is authorized.
