# Mission 6/7 evidence-preservation handoff

**Scope:** preservation and review only. Neither scientific evaluation was rerun for this handoff; no scientific result was edited. The per-seed CSVs are derived presentations of the saved JSON rows, not new evaluation outputs.

## Snapshot and provenance

- Active branch: `arena/f1ae422b-wora-agent-os`.
- HEAD at inspection: `a1ca08c4c7bcc1390abbfd22f1c61e469d803e5f` (the supplied base commit).
- Before handoff packaging, the tree had 60 modified tracked files, 624 untracked files, 0 staged files and 0 deletions. The tracked diff was 12,336 insertions / 1,057 deletions across 60 files; `git diff --binary` was 998,689 bytes. Changed working-file payload total was 16,406,832 bytes. The complete path inventory is `evidence-handoff-paths.txt`.
- The artifacts say `commit: unrecorded` (Mission 6) / have no commit field (Mission 7). They were evaluated from the working tree, not from a committed revision. Each artifact's SHA-256 fingerprints for its principal lab, proof runner and independent verifier match those current files. No full-tree or dependency-closure hash was recorded; therefore exact identity of every transitive dependency at run time is not independently proven.
- Environment clock notes: Arena's supplied session date is 2026-12-02 UTC; the sandbox clock and file metadata reported 2026-12-03 UTC. Raw timestamps are preserved as reported and are not normalized.

## Freeze chronology — important limitation

Current protocol-document hashes:

- Mission 6 charter: `5954ebe2f6b366e451a8fb81fd018a9d08a9beb15e5007c70aaa96349fc9495b` (`12-representation-discovery-charter.md`).
- Mission 7 charter: `f1649784ecb3ba4b09b6855e035fbe7f263b93e9236f58ca2cd52cbddb8614f0` (`13-unknown-lag-order-charter.md`).

These are hashes of the **current report-bearing charters**, not saved pre-evaluation protocol snapshots. Mission 6 artifact time is `2026-12-03T09:35:23.133Z`; the current charter mtime is `2026-12-03 09:38:43.201811111 +0000`. Mission 7 artifact mtime is `2026-12-03 09:40:27.410211451 +0000`; current charter mtime is `2026-12-03 09:42:17.258633473 +0000`. The conversation/tool-call order shows the Mission 7 design draft was written before the first evaluation call, and the Mission 6 criteria were already declared in the earlier charter. However, neither mission has an immutable protocol copy, protocol hash, or trusted timestamp captured at freeze; both current charter files were subsequently updated with results. **A frozen protocol version/hash and its exact freeze timestamp cannot now be independently established.**

The final Mission 6 source fingerprints are recorded inside its raw artifact and match the current lab/proof/verifier. Mission 7 does the same. Mission 6's artifact `createdAt` and Mission 7's artifact mtime identify saved output, not protocol freeze.

## Mission 6 — representation discovery

- Raw, full artifact: `causal-representation-evaluation.json` — 96 rows, 8 families × 12 evaluation seeds, all four arms and seed-level metrics; it also stores full development calibration summaries and source fingerprints.
- Readable 96-row matrix: `causal-representation-per-seed.csv` (derived without rerunning the evaluator).
- Protocol/report and its current SHA-256 are above. Generator, learner, thresholds and fixed seeds: `../../src/os/causal-representation-lab.ts`. Proof runner and independent verifier: `../../src/scripts/causal-representation-proof.ts` and `../../src/scripts/verify-causal-representation-evaluation.ts`.
- Families: five-variable, stable one-step linear dynamics; graph kind is selected among chain, fork, collider, diamond and dense using the seed. The five supported observation families are identity, permuted/scaled linear mixing, orthogonal mixing, triangular mixing, and tall 7×5 mixing. Controls are exact duplicate-channel rank deficiency, Gaussian innovations under Gaussian mixing, and quadratic nonlinear observation mixing. Supported innovations are standardized Laplace; series length is 1,500 after 200 burn-in rows. Five hard-clamp interventional streams per seed use target value 2. Exact matrices/coefficients and generation order are implemented in the linked source; generated raw series were not serialized, only per-seed scores/graphs/arms.
- Evaluation seeds: `3001, 3011, 3019, 3023, 3037, 3041, 3049, 3059, 3061, 3067, 3079, 3083` for every family. Disjoint development seeds: `7001, 7019, 7027, 7043, 7057, 7069, 7079, 7103, 7121, 7151, 7177, 7193`. The verifier checked calibration/evaluation disjointness from the artifact.
- Recovery: infer innovation dimension from covariance rank; reject exact duplicate channels; preserve the observed basis only when the held-out permutation independence gate accepts it, otherwise run deterministic multi-start FastICA and require held-out innovation independence. Lag parents are fit by BIC over the declared previous-sample model and interventions; target alignment uses the variance-collapse heuristic. Source is the complete definition.
- Calibration details: contiguous 40% training / 60% validation split; full nonlinear level/residual dependence threshold **0.12**; held-out threshold **0.11**; observed-basis permutation test uses 199 permutations and alpha **0.024**; ICA held-out independence alpha **0.01**; Gaussianity lower cutoff **0.4**; development-calibrated extreme-kurtosis upper cutoff **10**. Full seed/family ranges are in artifact `developmentCalibration`. In the development cells the full/held-out nonlinear screen alone did not separate nonlinear systems reliably (5/12 and 7/12 nonlinear cells exceeded the respective thresholds); the extreme-kurtosis guard was needed for 12/12 final evaluation abstentions.
- Four decision areas represented by the implementation (there is no separate four-item decision ledger): (1) dimension uses innovation rank, with explicit duplicate-channel refusal; (2) choose observed basis vs ICA by a held-out test, rather than always ICA; (3) use contiguous train/validation data for fitting and independence gates; (4) abstain on unsupported Gaussian/nonlinear innovations using explicit fixed thresholds. Component alignment is an additional scoring correction: the best permutation must save the current candidate mapping, not the mutable recursion buffer.
- **Post-outcome disclosure:** earlier exploratory/proof runs on the evaluation seed set exposed poor SHD, an identity alignment defect and a false nonlinear acceptance. The alignment implementation, observed-basis/ICA decision path and unsupported gates were revised after those diagnostics; an extreme-tail cutoff was added after the nonlinear screen proved insufficient. These changes preceded the saved accepted artifact but followed earlier exposure to the same evaluation seeds. The criteria were not relaxed, but the evaluation seeds were not an untouched blind holdout for the final implementation. The final acceptance statistics are therefore valid as a reproduced result on fixed seeds, not as independent hidden-holdout evidence. Exact post-hoc chronology of each intermediate result is in the conversation tool history; intermediate console logs were not separately saved.
- Final saved result: accepted, 14 checks; orthogonal contrast recovered SHD 0.58 vs observed 8.92, gain 8.3333, *t*(11)=9.2702, *p*=1.568e-6, 12/0; supported-family true-variable gap 0.6167; exact count 12/12; identity gap 0; each declared unsupported control refused 12/12.
- Independent verifier source: `../../src/scripts/verify-causal-representation-evaluation.ts`. Captured verifier output: `INDEPENDENT VERIFICATION PASSED · 96 rows, 8 families × 12 seeds; primary orthogonal gain 8.3333, t(11)=9.2702, wins/losses 12/0; identity gap 0.0000, count 12/12; mean true-variable gap 0.6167, count error 0.0000, lag SHD 0.6167; zero confident graphs in all refusal controls.` The verifier recomputes summaries from saved rows; it does not establish pre-evaluation protocol freeze.
- Fourteen raw check records, all per-seed arm values, full graph rows, and calibration cells are in the JSON. No standalone Mission 6 proof stdout log or generated raw time-series file was saved. The separate in-memory self-improvement smoke job ID and its limitation are recorded in `evidence-handoff-test-record.md`.

## Mission 7 — unknown lag order

- Raw artifact: `causal-lag-order-evaluation.json` — 48 rows, exact 12 seeds × 4 families, candidate/fixed-lag/oracle models, edge lists, true edges, and per-seed held-out MSEs. Readable exact-order/SHD/MSE table: `causal-lag-order-per-seed.csv` (derived directly from the saved rows, no scientific evaluator rerun).
- Protocol/report and current hash are above. Generator and BIC learner: `../../src/os/causal-lag-order-lab.ts`; test/proof/verifier: `../../src/os/causal-lag-order-lab.test.ts`, `../../src/scripts/causal-lag-order-proof.ts`, `../../src/scripts/verify-causal-lag-order-evaluation.ts`.
- Families: four-variable stable sparse structural VARs with independent standardized Laplace innovations; 1,800 retained rows after 400 burn-in; contiguous 70/30 train/held-out split; maximum candidate lag 3. Each active lag assigns one randomly chosen parent to each child with signed coefficient magnitude 0.17–0.26. Families: active lag 1 only; active lags 1–2; active lags 1–3; and active lags 2–3 with no lag-1 edges. Candidate selects train-only BIC-forward lagged parents; held-out score is one-step prediction given observed lag history. Baselines: fixed VAR(1), true-order oracle (ceiling only), and training-mean predictor. Exact formulas and RNG in source.
- Development seeds: `8101, 8111, 8123, 8147, 8161, 8179, 8191, 8209, 8221, 8237, 8243, 8263`; evaluation seeds: `8303, 8311, 8321, 8333, 8347, 8353, 8363, 8377, 8387, 8393, 8401, 8419`, each across the four families. Development/evaluation lists are disjoint; no calibration threshold was fit on evaluation data.
- All per-seed selected-order, exact-order, edge-SHD and held-out MSE values are in the CSV and JSON. For order 3, per-seed paired observations are the 12 `primaryPairedGain` CSV values (`SHD_fixed_VAR1 − SHD_candidate`). Artifact check: mean 9.167, *t*(11)=15.938, two-sided *p*=6.010e-9, 12/0; exact sign *p*=0.000488. Exact selected order: 11/12, 11/12, 12/12, 12/12 across families. Order-1 false-high: 1/12. Order-3 held-out one-step MSE: selected 0.9888, fixed VAR(1) 1.0965, training mean 1.1540; 9.82% relative improvement vs fixed VAR(1), selected below training-mean in all 12 cells.
- **Post-outcome disclosure:** the preregistration draft preceded the initial evaluation call by tool-call order, but the initial primary output was observed before the final proof artifact. Subsequent edits added the planned secondary sign-test report, corrected the training-mean baseline calculation and made deterministic replay explicit; the BIC candidate, primary SHD contrast, seeds and thresholds were not changed after that output. The current artifact fingerprints current lab/proof/verifier. No immutable protocol hash at freeze was recorded, so freeze is not independently established.
- Independent verifier source: `../../src/scripts/verify-causal-lag-order-evaluation.ts`. Captured output: `INDEPENDENT VERIFICATION PASSED · 48 rows · order-3 gain 9.167, t(11)=15.938 · exact order order-1 11/12, order-2 11/12, order-3 12/12, order-3-no-lag1 12/12 · order-1 false-high 1/12 · held-out MSE gain 9.82%`. It independently recomputes SHD, paired *t*, exact sign, exact-order counts, false-high count, MSE, replay equality, and source hashes.

## Engineering checks, durability, and classifications

- TypeScript and the 20 named focused tests: locally tested; details in `evidence-handoff-test-record.md`.
- Both saved scientific JSON artifacts: source-fingerprint matches confirmed; independent verifiers previously passed. **Independently verified** as saved-row calculations, subject to the protocol/holdout caveats above.
- SQLite completed/failure persistence across separate Node processes: locally tested; command/output and job IDs in `evidence-handoff-queue-restart.log`.
- Mission 6 and Mission 7 candidate queue integration: locally tested; detailed evidence and missing IDs/logs in `evidence-handoff-test-record.md`.
- Full repository suite: **not locally validated**; timeout and explicit visible Chromium failures in `evidence-handoff-test-record.md`.
- Snapshot commit: `64ac915a7c3c0a880c6c24813a2dabab9c5eb89d` (`Preserve WORA Mission 6 and 7 evidence snapshot`), on the authorized active development branch. It contains the full 689-path pre-snapshot inventory and the complete then-current repository patch. The branch push succeeded and created `origin/arena/f1ae422b-wora-agent-os`. This final manifest update is committed and pushed separately after publication; the final HEAD is given in the handoff response. No PR #35 CI status is used as evidence.

### Evidence classification

| Item | Locally implemented | Locally tested | Committed | Pushed | Independently verified |
|---|---|---|---|---|---|
| Mission 6 learner, tests, proof and 96-row artifact | Yes | Focused tests and proof completed | Yes | Yes | Yes, saved-row verifier; protocol-freeze/holdout caveats remain |
| Mission 7 learner, tests, proof and 48-row artifact | Yes | Focused tests and proof completed | Yes | Yes | Yes, separate saved-row verifier; freeze/initial-outcome caveat remains |
| Mission 6/7 per-seed CSVs | Derived from saved JSON, no evaluator run | Structural counts checked | Yes | Yes | Not separately verified as CSV files; source JSON is verified |
| Self-improvement/worker integration | Yes | Queue execution tests passed | Yes | Yes | Local integration evidence only |
| SQLite cross-process restart log | No source change; test fixture only | Yes, separate Node processes on a shared temporary SQLite DB | Yes | Yes | State was read back after process exit; not a third-party audit |
| Full repository `npm test` | N/A | Incomplete: timed out; browser failures visible | Snapshot only | Yes | No full-suite pass claimed |

`evidence-handoff-paths.txt` is the exact pre-snapshot 689-path working-tree inventory (60 tracked modifications, 629 additions, no deletions); it is historical and intentionally does not enumerate this later handoff-manifest metadata commit.

## Compact source/artifact manifest

All paths below are repository-relative; the exact full-tree changed/created/deleted inventory is `evidence-handoff-paths.txt`.

| Evidence | Paths |
|---|---|
| Mission 6 protocol, code, test | `12-representation-discovery-charter.md`; `../../src/os/causal-representation-lab.ts`; `../../src/os/causal-representation-lab.test.ts` |
| Mission 6 raw matrix/calibration and derived matrix | `causal-representation-evaluation.json`; `causal-representation-per-seed.csv` |
| Mission 6 proof/verifier | `../../src/scripts/causal-representation-proof.ts`; `../../src/scripts/verify-causal-representation-evaluation.ts` |
| Mission 7 protocol, code, test | `13-unknown-lag-order-charter.md`; `../../src/os/causal-lag-order-lab.ts`; `../../src/os/causal-lag-order-lab.test.ts` |
| Mission 7 raw matrix and derived exact-order/SHD/MSE table | `causal-lag-order-evaluation.json`; `causal-lag-order-per-seed.csv` |
| Mission 7 proof/verifier | `../../src/scripts/causal-lag-order-proof.ts`; `../../src/scripts/verify-causal-lag-order-evaluation.ts` |
| Research queue/worker integration | `../../src/os/self-improvement.ts`; `../../src/os/self-improvement.test.ts`; `../../src/os/worker.ts`; `../../src/os/worker.test.ts`; `../../src/os/scheduler-ticks.ts` |
| Test record and process-persistence log | `evidence-handoff-test-record.md`; `evidence-handoff-queue-restart.log` |
