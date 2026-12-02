"""Exact paired significance tests for the experiments, using sign-flip permutations.

No scipy dependency: with n = 5 paired seeds there are only 2^5 = 32 sign patterns,
so the exact null distribution is enumerable. This is more honest for tiny n than a
t-test's normal approximation, and it needs no distributional assumption.

Reported per comparison: mean paired difference, the exact two-sided p-value, and
how many of the individual seeds agree with the mean's sign.
"""
from __future__ import annotations

import itertools
import json

import numpy as np

from common import EVIDENCE, save


def sign_flip_p(diffs: list[float]) -> float:
    d = np.asarray(diffs, dtype=float)
    observed = abs(d.mean())
    n = d.size
    count = 0
    for signs in itertools.product((1, -1), repeat=n):
        if abs((d * np.asarray(signs)).mean()) >= observed - 1e-12:
            count += 1
    return count / (2 ** n)


def paired(name_a: str, a: list[float], name_b: str, b: list[float], lower_is_better: bool) -> dict:
    a, b = np.asarray(a, float), np.asarray(b, float)
    assert a.size == b.size, "paired test needs equal seed counts"
    diffs = (b - a) if lower_is_better else (a - b)
    return {
        "comparison": f"{name_a} vs {name_b}",
        "mean_a": float(a.mean()),
        "mean_b": float(b.mean()),
        "mean_paired_difference_a_minus_b": float((a - b).mean()),
        "exact_two_sided_p": sign_flip_p(list(diffs)),
        "seeds_agreeing_with_mean": int(np.sum(np.sign(diffs) == np.sign(diffs.mean()))),
        "n_seeds": int(a.size),
        "significant_at_0.05": bool(sign_flip_p(list(diffs)) < 0.05),
    }


def main():
    out: dict = {"tests": [], "method": "exact sign-flip permutation, two-sided"}

    e1 = json.loads((EVIDENCE / "e1_compositional.json").read_text())
    mult = e1["worlds"]["multiplicative"]
    add = e1["worlds"]["additive"]
    out["tests"].append({
        "id": "E1_multiplicative_bilinear_vs_mlp256",
        **paired("bilinear", mult["bilinear"]["per_seed_heldout"],
                 "mlp256", mult["mlp256"]["per_seed_heldout"], lower_is_better=True),
    })
    out["tests"].append({
        "id": "E1_additive_bilinear_vs_mlp256",
        **paired("bilinear", add["bilinear"]["per_seed_heldout"],
                 "mlp256", add["mlp256"]["per_seed_heldout"], lower_is_better=True),
    })

    e2 = json.loads((EVIDENCE / "e2_causal.json").read_text())
    out["tests"].append({
        "id": "E2_interventional_vs_observational_SHD",
        **paired("interventional", e2["per_seed"]["B"], "observational", e2["per_seed"]["A"], lower_is_better=True),
    })

    e3 = json.loads((EVIDENCE / "e3_continual.json").read_text())
    out["tests"].append({
        "id": "E3_ewc_vs_naive_forgetting",
        **paired("ewc", e3["modes"]["ewc"]["per_seed_forgetting_task1"],
                 "naive", e3["modes"]["naive"]["per_seed_forgetting_task1"], lower_is_better=True),
    })

    e4s = json.loads((EVIDENCE / "e4_scaling.json").read_text())
    diffs = [c["enum_minus_random"] for c in e4s["cells"]]
    out["e4_scaling_margins"] = {
        "per_cell_enum_minus_random": diffs,
        "cells_where_enumeration_wins": sum(1 for d in diffs if d > 0),
        "cells_where_random_wins": sum(1 for d in diffs if d < 0),
        "cells_tied": sum(1 for d in diffs if d == 0),
    }

    path = save("stats.json", out)
    print(f"[stats] wrote {path}")
    for t in out["tests"]:
        print(f"[stats] {t['id']}: diff={t['mean_paired_difference_a_minus_b']:+.3f} "
              f"exact_p={t['exact_two_sided_p']:.4f} seeds_agree={t['seeds_agreeing_with_mean']}/{t['n_seeds']}")
    print(f"[stats] E4 cells: {out['e4_scaling_margins']}")


if __name__ == "__main__":
    main()
