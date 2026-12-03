# Independent confirmation studies

Mission 6 and Mission 7 confirmations are separate from the preserved original benchmark JSON/CSV and verdicts. Read each `missionN-protocol.json` and `missionN-freeze.json` before execution. The protocol records the evaluation seeds, all prior/development seed exclusions, exact cell design, frozen learner reference, criteria, verifier, and failure policy. The freeze manifest binds the protocol bytes and all code used by the runner and verifier.

**No confirmation run is authorized until the exact freeze commit is pushed to the active branch, its GitHub-reported commit timestamp is recorded in `freeze-receipts.md`, and that receipt is pushed too.** This is an externally hosted timestamp for the committed immutable bytes, not a trusted third-party timestamp authority. If any protocol or hashed code changes before execution, recalculate all hashes and repeat the full freeze/receipt sequence. If any confirmation result is generated, preserve it as-is, including refusals and failed checks; do not tune or rerun it.

Run from `api-server/` only after the receipt exists:

```sh
npx tsx src/scripts/causal-representation-confirmation.ts
npx tsx src/scripts/verify-causal-representation-confirmation.ts docs/causal/confirmation/mission6-confirmation.json
npx tsx src/scripts/causal-lag-order-confirmation.ts
npx tsx src/scripts/verify-causal-lag-order-confirmation.ts docs/causal/confirmation/mission7-confirmation.json
```

The runner refuses to overwrite a result file (`wx`). Only the two confirmation JSON paths above are permitted deliverables; the original evidence paths are not runner outputs. The independent verifiers read committed protocol/freeze/code and saved rows, and do not import the learner or evaluator calculations.
