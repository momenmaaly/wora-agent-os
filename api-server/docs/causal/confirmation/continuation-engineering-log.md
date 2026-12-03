# Confirmation-stage continuation engineering log

## Historical benchmark corrections and preservation

- Mission 6/7 charter wording was corrected: the old verdicts remain synthetic benchmark acceptance only; neither is blind-holdout confirmation, out-of-family generalization, independent replication, or real-world discovery. No original benchmark JSON/CSV was modified.
- **Original-evaluation rerun incident:** a targeted test command from `api-server/`, `npx tsx --test src/os/causal-representation-lab.test.ts src/os/causal-lag-order-lab.test.ts`, reported 13/13 tests passing. The Mission 7 test named `full frozen benchmark satisfies lag recovery, false-high-order and held-out checks` invokes the original fixed-seed evaluator. Consequently, the original Mission 7 fixed-seed evaluation was inadvertently recomputed once as a test side effect, contrary to the explicit no-rerun rule. No original artifact was written, changed, or used for tuning; this accidental recomputation is disclosed in the Mission 7 charter §13.5. Do not run that test or original evaluator again. The same invocation did not run the complete original Mission 6 matrix.

## Frozen confirmation design and timestamps

- The two confirmation protocols use unused seed sets disjoint from their declared historical development/evaluation sets. The protocols fully specify cell designs, criteria, exclusions, output handling, and code digests. The runners refuse to overwrite outputs and check protocol/source hashes, GitHub timestamp receipt, freeze commit ancestry, and clean worktree before evaluation.
- Two earlier protocol/code commits were superseded after preflight-only failures: (1) runner schema incorrectly expected top-level families instead of `design.families`; (2) cwd guard compared a normalized path with a URL path containing a trailing slash. Neither attempt reached an evaluator call or generated an outcome. Each issue was corrected, re-hashed, recommitted, and externally timestamped before any evaluation.
- Final pre-outcome freeze commit: `b6d12a38129d2087c664577a4e4ccd95121cc155`. GitHub API reported committer timestamp `2026-12-03T10:41:13Z` and URL `https://github.com/momenmaaly/wora-agent-os/commit/b6d12a38129d2087c664577a4e4ccd95121cc155`. Protocol hashes, source hashes, commit, URL, and timestamp are recorded in `freeze-receipts.json` and were pushed before running either confirmation. This is a GitHub-hosted commit timestamp, not a cryptographic trusted timestamp authority.
- Both runners then completed exactly once on the frozen new-seed designs. Their separate artifacts preserve all seed-family rows and check/refusal outcomes. No confirmation runner was rerun after any outcome.

## Confirmation outcomes and independent checks

- Mission 6 runner reported ACCEPTED on 12 new seeds × 8 families (96 rows): orthogonal paired SHD gain 11.0, t(11)=14.309760, p=1.86933632e-8; all supported-family count checks passed; identity falsifier passed; each of three unsupported families refused 12/12 with zero confident graphs. The output file omitted the replay row even though replay was computed and a check marked it passed. The pre-frozen independent verifier failed with `replay mismatch` because it requires that saved replay evidence. This is a real evidence/serialization defect: Mission 6 confirmation is **not independently verified** and must not be called a separately confirmed acceptance. The result and failing verifier transcript are preserved at `mission6-confirmation.json` and `mission6-verification.log`; neither has been edited, and no replay data was synthesized.
- Mission 7 runner reported ACCEPTED on 12 new seeds × 4 families (48 rows): order-3 lag-SHD gain 8.75, t(11)=31.400249, p=4.05806342e-12; exact orders 10/12, 11/12, 12/12, 12/12; order-1 false-high 2/12; mean relative held-out MSE gain 9.4994%. Its separate verifier passed saved-row recalculation, replay equality, and source/protocol fingerprints. Results and verifier transcript are `mission7-confirmation.json` and `mission7-verification.log`. This is limited to the declared synthetic VAR families, not real-world discovery or wider generalization.
- No original Mission 6/7 benchmark result/verdict was altered. No confirmation result was used for tuning. The M6 verifier failure is preserved; do not re-run or relax the M6 criteria/verifier.

## Engineering checks and remaining work

- `npm run typecheck` passed for the frozen runner/verifier sources before outcome generation.
- The earlier targeted 13-test command passed but had the Mission 7 original-evaluation rerun incident described above. It is not valid evidence of compliance with the no-rerun constraint, and no full-suite pass is claimed.
- Not yet implemented or run: the requested SQLite-backed, cross-process durability acceptance path for both candidate types; a bounded real-world scientific study; and further generalization/capability research. These remain active requirements, not completed work.

This is a continuation chronology, not an independent scientific report, an external timestamp authority, or a correction to the original benchmark artifacts.