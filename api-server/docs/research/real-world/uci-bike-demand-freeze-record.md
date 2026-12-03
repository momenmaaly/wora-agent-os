# Pre-outcome freeze record

This bounded study was selected after the confirmation engineering acceptance and before acquiring or opening the dataset bytes. The public GitHub API was used only to pin repository/file metadata (repository commit, blob SHA, byte length, and documented column names); no CSV rows, target-year values, or model outcomes were read for study design.

- Protocol: `uci-bike-demand-protocol.json`
- Protocol SHA-256: `e7c724ceebbce543ac5d4b8ca4e1f96a1deac57c4822b761d7a66c929c80967d`
- Runner/verifier SHA-256 values: recorded in both the protocol and `uci-bike-demand-freeze.json`.
- Dataset: public GitHub mirror pinned to commit `5fdd3f8a281f464ffacb32100db77946491a1f74`, file Git blob `7498062a459fff5db9254f5e1a100defa6a961b5`, expected 56,837 bytes. The data bytes remain uninspected and are not checked into this repository.
- The pure-Python solver/bootstrap smoke checks used only fabricated numerical values. They did not load the dataset or holdout.
- Freeze commit `73286c836a9ce3eeb473c8607ad89d33d1cc3d20` was pushed to the active branch before data acquisition. GitHub API reported committer timestamp `2026-12-03T10:53:50Z`; exact URL and hashes are recorded in `uci-bike-demand-freeze-receipt.json`. This is a GitHub-hosted timestamp, not an independent cryptographic timestamp authority.
- The receipt was committed and pushed before data acquisition. The frozen runner verified commit ancestry, clean worktree, timestamp, protocol, and code hashes before reading the CSV.

## Result (frozen criteria; no post-result tuning)

The study was executed once and returned **NOT ACCEPTED**. The prior-day-weather ridge achieved 2012 MAE 2081.651 bikes/day, versus 2078.992 for the otherwise identical calendar+lag-7 ridge (−0.13% relative change); the paired 14-day block-bootstrap 95% interval for absolute-error reduction was [−59.359, 49.466]. It also failed to beat the lag-7 naive baseline (MAE 1110.396), though it beat 2011 month-by-weekday climatology (MAE 2341.997). The independent saved-prediction verifier passed; artifacts and exact outputs are `uci-bike-demand-results.json`, `uci-bike-demand-predictions.csv`, `uci-bike-demand-study-run.log`, and `uci-bike-demand-verification.log`.

Conclusion limited to this fixed one-city, one-year holdout: this frozen prior-day-weather feature set did not show useful incremental predictive value under the specified criteria. No tuning, rerun, causal interpretation, or broader generalization claim follows.
