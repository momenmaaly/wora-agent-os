# Phase 3 Evidence Reconciliation

This document reconciles two denominator and aggregation questions in the Phase 3 report. It does not change the historical evidence.

- Original artifact: `docs/evidence/continual-adaptation-proof-2026-12-01.json`
- Original artifact commit: `355b9ad`
- Reconciliation artifact: `docs/evidence/phase3-continual-reconciliation-2026-12-01.json`
- Recalculation script: `api-server/src/scripts/reconcile-phase3-evidence.ts`

The reconciliation records the original artifact's SHA-256 and only reads it.

## 1. Why 175 and 150

The Phase 3 stage table includes all five stages: stable, sudden, gradual, reversal and new-family.

Per seed:

- stable: 5 hidden tasks
- sudden: 5
- gradual: 6
- reversal: 5
- new-family: 14

Total: **35 per seed**. Five seeds: **175 hidden tasks**.

The architecture comparison intentionally reports **shifted stages only**:

- sudden 5 + gradual 6 + reversal 5 + new-family 14 = **30 per seed**
- five seeds = **150 shifted hidden tasks**

Therefore:

- all-stage post solved: **109/175**
- shifted-stage post solved: **92/150**
- stable stage post solved: **17/25**

The 175 and 150 are different denominator windows, not a calculation error. The Phase 3 report did not label the windows clearly enough.

## 2. Why +2 and -1

Per-stage adaptation gains:

| Stage | Gain |
|---|---:|
| stable | +3 |
| sudden | -1 |
| gradual | 0 |
| reversal | 0 |
| new-family | 0 |

All-stage sum: **+2**.

Shifted-stage sum: **-1**.

The aggregate hybrid `adaptationGain` excludes the stable stage, so it is **-1**. The per-stage table includes the stable stage, so its sum is **+2**. These are different aggregation windows, not contradictory measurements.

## 3. Reproducible calculation

```bash
cd api-server
npx tsx src/scripts/reconcile-phase3-evidence.ts
```

The script asserts:

- artifact shifted denominator equals 150;
- artifact shifted solved equals 92;
- artifact shifted gain equals -1;
- every architecture baseline uses the same 150 denominator.

All four checks pass.

## 4. Correction to reporting

The original evidence artifact is preserved unchanged. This reconciliation supersedes only the ambiguous labeling in the prose report:

- use `92/150` for the shifted-stage architecture comparison;
- use `109/175` for the all-stage total;
- use `-1` for the shifted-stage adaptation aggregate;
- use `+2` for the all-stage adaptation sum.

No benchmark, candidate, or acceptance result was changed.
