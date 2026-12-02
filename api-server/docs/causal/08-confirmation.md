# 8. Second mission — fresh-seed confirmation of the targeting claim

**Status:** executed. Declaration committed in `40a533c` *before* the measurement commit.
**Artefact:** `docs/causal/causal-confirmation.json`
**Run:** `npx tsx src/scripts/causal-confirmation.ts` (~17 s, CPU only)

---

## 8.1 Why this mission exists

The first mission ended **NOT ACCEPTED**. The claim is about *expected* structural error,
but the pre-registered check demanded a conjunction of a mean gain and a sign test. The mean
half passed easily (0.75 SHD, paired t p = 0.0006); the sign half did not (8W/2L/2T,
p = 0.109). Relaxing the criterion after seeing the result would have been p-hacking, so the
verdict was left standing.

The correct repair is a *separate* confirmation with the right primary test and data that
the first mission never touched. That is what this is.

## 8.2 What was declared before the run, and where

`CAUSAL_CONFIRMATION_CRITERIA` and `CAUSAL_FRESH_SEEDS` in `api-server/src/os/causal-lab.ts`,
committed in `40a533c`, a commit that contains **only the declaration and the runner**. The
measurement was made afterwards and committed separately, so the ordering can be checked in
history rather than taken on trust.

| Element | Value |
|---|---|
| Seeds | 301, 313, 331, 349, 367, 389, 401, 419, 439, 457, 479, 499 — **none used in mission 1** |
| Budget | 1 intervention per graph (the tight regime) |
| Primary test | paired t on the mean per-seed SHD difference, α = 0.05 |
| Effect-size floor | mean gain ≥ 0.25 SHD |
| Secondary | sign test — reported, **not decisive** |
| Falsification | the zero-ambiguity `collider` family must show \|gain\| ≤ 0.25 |
| Disjointness | asserted in code: every seed must be absent from `CAUSAL_SEEDS` |

## 8.3 Result — **CONFIRMED**, 6 of 6 checks

| Metric | Candidate | Random | Gain |
|---|---|---|---|
| SHD at budget 1 | **0.458** | 1.021 | **0.563** |
| vs exact observational learning | 0.458 | 2.44 | **1.98** (p < 1e-5) |

- Primary: paired t = 3.28, **p = 0.00105** (α = 0.05) ✓
- Effect size: 0.563 ≥ 0.25 ✓
- Falsification control: `collider` gain **0.00** ✓
- Secondary sign test: 9W/2L/1T, **p = 0.065 — still not significant** ✓ (reported, not decisive)

Per-seed gains: 0.75, 1.25, 1.00, 0.00, 0.75, 0.75, 0.75, 0.50, 0.25, 1.50, −0.25, −0.50.

## 8.4 What this does and does not establish

**Establishes.** On twelve graphs the first mission never saw, targeted intervention
selection reduces *mean* structural error by more than half relative to uniform random
selection at the same budget, with a paired t-test at p ≈ 0.001, and the harness's
falsification control stays silent. Combined with mission 1 that is 24 seeds and two
independent seed sets pointing the same way.

**Does not establish.**

- **Not an independent replication.** Fresh seeds are new data, not a new design, a new
  implementation or a new author. The same agent wrote the policy, the benchmark and the
  test. A third-party re-run remains the only real replication.
- **Not a uniform improvement.** The sign test is still p = 0.065 with two seeds where random
  selection did better. The correct statement remains "better on average", never "always
  better". Anyone quoting this work should quote the mean and the losses together.
- **Nothing about other regimes.** One budget (1), one graph size (8), linear-Gaussian,
  causally sufficient, synthetic. The `bow` family in mission 1 showed the advantage
  shrinking toward zero when ambiguity is highest.
- **Nothing about real WORA traffic.** There is still no intervention log from production
  behaviour, which is the gap the next mission has to close before this can be called
  generally useful.

## 8.5 Effect on the first verdict

None. `05-evidence.md` still reads **NOT ACCEPTED**, because that run's pre-registered
criterion was not met and rewriting history to make a benchmark look better is exactly the
failure mode this project is built to avoid. The relationship is:

```
mission 1  (seeds 11..277):  mean gain 0.75, t p=0.0006, sign p=0.109  -> NOT ACCEPTED
mission 2  (seeds 301..499): mean gain 0.56, t p=0.0011, sign p=0.065  -> CONFIRMED
```

Two runs, two criteria, both reported in full, neither retro-edited.
