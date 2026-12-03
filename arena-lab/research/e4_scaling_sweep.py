"""E4 scaling sweep — how does the enumerative-vs-random gap behave as the search
space grows?

The main E4 run found only a 27-vs-25 margin, which is too small to claim much.
Random search benefits from targets being drawn from the same generator it samples
from, and from the tiny grammar. Sweep the two knobs that should separate the
methods: maximum target depth (search-space size) and evaluation budget.

Reported per cell: solved counts out of N per arm. A method that degrades faster
is the weaker search procedure.
"""
from __future__ import annotations

import numpy as np

import e4_synthesis as e4
from common import save

DEPTHS = (2, 3, 4)
BUDGETS = (2_000, 20_000)
N_TARGETS = 12


def run():
    cells = []
    for depth in DEPTHS:
        e4.MAX_DEPTH = depth
        targets = e4.make_targets(n=N_TARGETS, seed=7)
        for budget in BUDGETS:
            enum_solved = rand_solved = 0
            for k, (prog, table) in enumerate(targets):
                b = e4.Budget(budget)
                node, _ = e4.enumerative_solve(table, b)
                enum_solved += node is not None
                rb = e4.Budget(budget)
                rnode, _ = e4.random_solve(table, rb, seed=5000 + k)
                rand_solved += rnode is not None
            cells.append({
                "max_depth": depth,
                "budget": budget,
                "n_targets": len(targets),
                "enumeration_solved": enum_solved,
                "random_solved": rand_solved,
                "enum_minus_random": enum_solved - rand_solved,
            })
            print(f"[E4s] depth={depth} budget={budget}: enum={enum_solved}/{len(targets)} random={rand_solved}/{len(targets)}")

    results = {
        "experiment": "E4_scaling_sweep",
        "cells": cells,
        "meta": {"depths": DEPTHS, "budgets": BUDGETS, "n_targets": N_TARGETS,
                 "target_seed": 7, "note": "grammar and evaluator identical to e4_synthesis.py"},
        "verdict": {
            "enumeration_never_worse": all(c["enum_minus_random"] >= 0 for c in cells),
            "max_margin": max(c["enum_minus_random"] for c in cells),
            "mean_margin": float(np.mean([c["enum_minus_random"] for c in cells])),
        },
    }
    path = save("e4_scaling.json", results)
    print(f"[E4s] wrote {path}")
    return results


if __name__ == "__main__":
    run()
