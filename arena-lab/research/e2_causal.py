"""E2 — Causal structure discovery: how much does interventional data buy over
purely observational conditional-independence testing?

Ground-truth SCM (5 nodes, includes a collider and a confounder-free chain):
    X1 -> X2 <- X3        (collider at X2)
    X1 -> X4, X2 -> X4
    X3 -> X5

Methods compared on identical samples:
  A. Observational PC-lite: skeleton from Fisher-z partial-correlation CI tests
     (conditioning sets of size 0 and 1) + v-structure orientation. Returns a
     CPDAG: edges it cannot orient stay undirected and are scored as half errors.
  B. Same skeleton, but every remaining edge is oriented by shift interventions
     (do(X=+d) vs do(X=-d)); an edge i-j is oriented i->j when intervening on i
     moves j and intervening on j does not move i.

Hypothesis H2: on this graph, interventional orientation strictly reduces
structural Hamming distance versus the observational CPDAG.
Falsifier: mean SHD(B) >= mean SHD(A) over seeds.

Metric: SHD where missing=1, extra=1, reversed=1, undirected-but-adjacent=0.5.
"""
from __future__ import annotations

import itertools
import math

import numpy as np

from common import save, summarise

NODES = 5
NAMES = ["X1", "X2", "X3", "X4", "X5"]
TRUE_EDGES = {(0, 1), (2, 1), (0, 3), (1, 3), (2, 4)}  # (parent, child)
ALPHA = 0.01
N_SAMPLES = 2000
N_INTERVENTION = 800
DELTA = 1.0
SEEDS = list(range(1, 21))


def sample_scm(rng: np.random.Generator, n: int, do_var: int | None = None, do_val: float = 0.0) -> np.ndarray:
    """Linear-Gaussian SCM; do() replaces the structural equation of one node."""
    x1 = rng.normal(size=n)
    x3 = rng.normal(size=n)
    if do_var == 0:
        x1 = np.full(n, do_val)
    if do_var == 2:
        x3 = np.full(n, do_val)
    x2 = 1.4 * x1 + 1.2 * x3 + 0.6 * rng.normal(size=n)
    if do_var == 1:
        x2 = np.full(n, do_val)
    x4 = 0.9 * x1 + 1.1 * x2 + 0.6 * rng.normal(size=n)
    if do_var == 3:
        x4 = np.full(n, do_val)
    x5 = 1.3 * x3 + 0.6 * rng.normal(size=n)
    if do_var == 4:
        x5 = np.full(n, do_val)
    return np.column_stack([x1, x2, x3, x4, x5])


def partial_corr(X: np.ndarray, i: int, j: int, cond: tuple[int, ...]) -> float:
    idx = [i, j, *cond]
    sub = X[:, idx]
    if sub.shape[1] == 2:
        r = np.corrcoef(sub, rowvar=False)[0, 1]
        return float(r)
    prec = np.linalg.pinv(np.corrcoef(sub, rowvar=False))
    d = np.sqrt(np.diag(prec))
    return float(-prec[0, 1] / (d[0] * d[1]))


def fisher_p(r: float, n: int, k: int) -> float:
    r = max(min(r, 0.999999), -0.999999)
    z = 0.5 * math.log((1 + r) / (1 - r)) * math.sqrt(max(n - k - 3, 1))
    # two-sided normal tail
    return 2.0 * (1.0 - 0.5 * (1.0 + math.erf(abs(z) / math.sqrt(2.0))))


def pc_skeleton(X: np.ndarray):
    adj = {i: set(range(NODES)) - {i} for i in range(NODES)}
    sepset: dict[tuple[int, int], set[int]] = {}
    n = X.shape[0]
    for order in (0, 1):
        for i, j in itertools.combinations(range(NODES), 2):
            if j not in adj[i]:
                continue
            others = sorted(adj[i] - {j})
            for cond in itertools.combinations(others, order):
                r = partial_corr(X, i, j, cond)
                if fisher_p(r, n, order) > ALPHA:
                    adj[i].discard(j)
                    adj[j].discard(i)
                    sepset[(i, j)] = sepset[(j, i)] = set(cond)
                    break
    return adj, sepset


def orient_v_structures(adj, sepset):
    directed = set()
    for k in range(NODES):
        for i, j in itertools.combinations(sorted(adj[k]), 2):
            if j in adj[i]:
                continue
            if k in sepset.get((i, j), set()):
                continue
            directed.add((i, k))
            directed.add((j, k))
    return directed


def interventional_effect(rng, cause: int, effect: int) -> float:
    hi = sample_scm(rng, N_INTERVENTION, do_var=cause, do_val=DELTA)
    lo = sample_scm(rng, N_INTERVENTION, do_var=cause, do_val=-DELTA)
    scale = hi[:, effect].std() + lo[:, effect].std() + 1e-9
    return float(abs(hi[:, effect].mean() - lo[:, effect].mean()) / scale)


def shd(estimated_directed: set[tuple[int, int]], estimated_undirected: set[frozenset]) -> float:
    score = 0.0
    estimated_pairs = {frozenset(e) for e in estimated_directed} | set(estimated_undirected)
    true_pairs = {frozenset(e) for e in TRUE_EDGES}
    for pair in true_pairs - estimated_pairs:
        score += 1.0  # missing edge
    for pair in estimated_pairs - true_pairs:
        score += 1.0  # extra edge
    for pair in true_pairs & estimated_pairs:
        if pair in estimated_undirected:
            score += 0.5  # adjacency right, orientation unknown
        else:
            (a, b) = tuple(pair)
            if (a, b) in estimated_directed:
                continue  # correct direction
            score += 1.0  # reversed
    return score


def run():
    shd_a, shd_b = [], []
    oriented_by_intervention = []
    for seed in SEEDS:
        rng = np.random.default_rng(seed)
        X = sample_scm(rng, N_SAMPLES)
        adj, sepset = pc_skeleton(X)
        v = orient_v_structures(adj, sepset)

        # Method A: CPDAG = v-structures + everything else undirected.
        und_a = {frozenset((i, j)) for i, j in itertools.combinations(range(NODES), 2) if j in adj[i]}
        und_a = {p for p in und_a if not (tuple(p) in v or (tuple(p)[1], tuple(p)[0]) in v)}
        shd_a.append(shd(v, und_a))

        # Method B: same skeleton, orient every edge with interventions.
        directed_b, und_b = set(v), set()
        for pair in sorted(({frozenset((i, j)) for i, j in itertools.combinations(range(NODES), 2) if j in adj[i]})):
            i, j = tuple(pair)
            if (i, j) in directed_b or (j, i) in directed_b:
                continue
            ij = interventional_effect(rng, i, j)
            ji = interventional_effect(rng, j, i)
            if ij > 0.20 and ji <= 0.20:
                directed_b.add((i, j))
                oriented_by_intervention.append((seed, i, j))
            elif ji > 0.20 and ij <= 0.20:
                directed_b.add((j, i))
                oriented_by_intervention.append((seed, j, i))
            else:
                und_b.add(pair)
        shd_b.append(shd(directed_b, und_b))

    results = {
        "experiment": "E2_causal_structure_learning",
        "meta": {
            "true_edges": [f"{NAMES[a]}->{NAMES[b]}" for a, b in sorted(TRUE_EDGES)],
            "n_samples": N_SAMPLES, "n_intervention_samples": N_INTERVENTION,
            "alpha": ALPHA, "delta": DELTA, "seeds": SEEDS,
            "metric": "SHD (missing=1, extra=1, reversed=1, undirected=0.5)",
            "hypothesis": "interventional orientation beats observational CPDAG",
        },
        "method_A_observational_cpdag": {"shd": summarise(shd_a)},
        "method_B_interventional": {"shd": summarise(shd_b),
                                    "edges_oriented_by_intervention": len(oriented_by_intervention)},
        "per_seed": {"A": shd_a, "B": shd_b},
        "verdict": {
            "h2_supported": bool(np.mean(shd_b) < np.mean(shd_a)),
            "delta_mean_shd": float(np.mean(shd_a) - np.mean(shd_b)),
            "note": (
                "Both methods share the observational skeleton; only orientation differs, "
                "so the measured gain is attributable to interventions alone."
            ),
        },
    }
    path = save("e2_causal.json", results)
    print(f"[E2] wrote {path}")
    print(f"[E2] SHD A (observational) = {np.mean(shd_a):.2f}  SHD B (interventional) = {np.mean(shd_b):.2f}")
    return results


if __name__ == "__main__":
    run()
