# Bounded real-world study

`uci-bike-demand-protocol.json` defines the prediction question, split, models, tuning, metrics, leakage guards, baselines, falsification rule, and interpretation limits before inspecting the final-year outcomes. `run-uci-bike-demand-study.py` and `verify-uci-bike-demand-study.py` are pinned by the protocol/freeze manifests. The runner refuses to execute until its GitHub commit timestamp receipt exists and all hashes match.

The source is the public GitHub mirror `Alexfer18/UCI-bike-sharing`, pinned to commit `5fdd3f8a281f464ffacb32100db77946491a1f74`, file `UCI_BikeSharing_day.csv`, Git blob `7498062a459fff5db9254f5e1a100defa6a961b5`. The mirror README attributes the source to the UCI Bike Sharing Dataset and describes the variables. The mirror does not include a license file or explicit data license; no license is inferred and the CSV will not be committed or redistributed. The runner verifies the Git blob identifier and records a SHA-256 digest.

After the freeze receipt has been pushed, obtain the exact source file outside the repository:

```sh
gh api 'repos/Alexfer18/UCI-bike-sharing/contents/UCI_BikeSharing_day.csv?ref=5fdd3f8a281f464ffacb32100db77946491a1f74' --jq .content | base64 --decode > /tmp/UCI_BikeSharing_day.csv
```

Then, from `api-server/`, run the frozen study and its independent verifier:

```sh
WORA_BIKE_DATA_PATH=/tmp/UCI_BikeSharing_day.csv python3 src/scripts/run-uci-bike-demand-study.py
WORA_BIKE_DATA_PATH=/tmp/UCI_BikeSharing_day.csv python3 src/scripts/verify-uci-bike-demand-study.py
```

The run writes `uci-bike-demand-results.json` and `uci-bike-demand-predictions.csv`. Preserve either result, including NOT ACCEPTED or verifier failures; do not edit the protocol, runner, thresholds, split, features, or output after viewing the final year. Do not describe this predictive test as a causal effect or a general law.
