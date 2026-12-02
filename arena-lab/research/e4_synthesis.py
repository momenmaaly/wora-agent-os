"""E4 — Program synthesis: bottom-up enumerative search with observational-equivalence
pruning vs blind random sampling over the same grammar and the same evaluation budget.

This is the clearest place where a hand-written algorithm can be shown to work or
fail on its own terms, with no external model involved.

Grammar (integer functions over x):
    leaves : x, 1, 2, 3
    unary  : inc(a)=a+1, dec(a)=a-1, dbl(a)=2a
    binary : add(a,b), mul(a,b), sub(a,b), vmax(a,b)=max(a,b)

Task: recover a hidden program. Two programs are treated as equivalent when they
produce identical outputs on the probe inputs x = 0..7 (observational equivalence).
Targets are sampled from the same grammar with depth <= 3 and filtered to be
non-degenerate (not constant, bounded outputs).

Budget: each arm may *evaluate* at most 20_000 candidate programs.

Hypothesis H4: at equal evaluation budget, enumerative search with equivalence
pruning solves strictly more targets than random sampling.
Falsifier: solved(enum) <= solved(random).
"""
from __future__ import annotations

import numpy as np

from common import save

X = np.arange(8, dtype=np.int64)
BUDGET = 20_000
N_TARGETS = 30
MAX_DEPTH = 3
MAX_TABLE = 20_000


class Budget:
    def __init__(self, limit: int):
        self.limit = limit
        self.used = 0

    def spend(self, n: int = 1) -> bool:
        if self.used + n > self.limit:
            return False
        self.used += n
        return True


def evaluate(node: tuple) -> np.ndarray:
    op = node[0]
    if op == "x":
        return X
    if op == "c":
        return np.full_like(X, node[1], dtype=np.int64)
    if op == "inc":
        return np.clip(evaluate(node[1]) + 1, -10**6, 10**6)
    if op == "dec":
        return np.clip(evaluate(node[1]) - 1, -10**6, 10**6)
    if op == "dbl":
        return np.clip(evaluate(node[1]) * 2, -10**6, 10**6)
    a = evaluate(node[1])
    b = evaluate(node[2])
    if op == "add":
        return np.clip(a + b, -10**6, 10**6)
    if op == "sub":
        return np.clip(a - b, -10**6, 10**6)
    if op == "mul":
        return np.clip(a * b, -10**6, 10**6)
    if op == "vmax":
        return np.maximum(a, b)
    raise ValueError(op)


UNARY = ("inc", "dec", "dbl")
BINARY = ("add", "sub", "mul", "vmax")


def size(node: tuple) -> int:
    if node[0] in ("x", "c"):
        return 1
    if node[0] in UNARY:
        return 1 + size(node[1])
    return 1 + size(node[1]) + size(node[2])


def random_program(rng: np.random.Generator, depth: int) -> tuple:
    if depth <= 0:
        return ("x",) if rng.random() < 0.6 else ("c", int(rng.integers(1, 4)))
    kind = rng.random()
    if kind < 0.3:
        return (UNARY[int(rng.integers(len(UNARY)))], random_program(rng, depth - 1))
    if kind < 0.9:
        return (
            BINARY[int(rng.integers(len(BINARY)))],
            random_program(rng, depth - 1),
            random_program(rng, depth - 1),
        )
    return ("x",) if rng.random() < 0.5 else ("c", int(rng.integers(1, 4)))


def make_targets(n: int = N_TARGETS, seed: int = 7):
    rng = np.random.default_rng(seed)
    targets, seen, guard = [], set(), 0
    while len(targets) < n and guard < 10_000:
        guard += 1
        prog = random_program(rng, MAX_DEPTH)
        table = tuple(int(v) for v in evaluate(prog))
        if len(set(table)) < 3:                       # constant / near-constant
            continue
        if max(abs(v) for v in table) > 1000:         # numeric blow-up
            continue
        if table in seen:                             # duplicate behaviour
            continue
        seen.add(table)
        targets.append((prog, table))
    return targets


def enumerative_solve(target_table: tuple, budget: Budget):
    """Bottom-up enumeration by size with observational-equivalence pruning."""
    by_size: dict[int, list[tuple[tuple, tuple]]] = {
        1: [(("x",), tuple(int(v) for v in X))] + [(("c", c), tuple([c] * 8)) for c in (1, 2, 3)]
    }
    signature_seen = {1: {sig for _, sig in by_size[1]}}
    evaluated = 4

    for s in range(2, 2 * MAX_DEPTH + 2):
        level: list[tuple[tuple, tuple]] = []
        sigs = set()
        # unary combinations
        for child_size in range(1, s):
            for child, _csig in by_size.get(child_size, []):
                for op in UNARY:
                    if evaluated >= budget.limit:
                        return None, evaluated
                    node = (op, child)
                    table = tuple(int(v) for v in evaluate(node))
                    evaluated += 1
                    if table == target_table:
                        return node, evaluated
                    if table not in sigs:
                        sigs.add(table)
                        level.append((node, table))
        # binary combinations: a + b = s - 1
        for left_size in range(1, s - 1):
            right_size = s - 1 - left_size
            lefts, rights = by_size.get(left_size, []), by_size.get(right_size, [])
            for ln, _lsig in lefts:
                for rn, _rsig in rights:
                    for op in BINARY:
                        if evaluated >= budget.limit:
                            return None, evaluated
                        node = (op, ln, rn)
                        table = tuple(int(v) for v in evaluate(node))
                        evaluated += 1
                        if table == target_table:
                            return node, evaluated
                        if table not in sigs:
                            sigs.add(table)
                            level.append((node, table))
        # keep the level bounded but retain diversity by first-seen order
        by_size[s] = level[:MAX_TABLE]
        signature_seen[s] = sigs
    return None, evaluated


def random_solve(target_table: tuple, budget: Budget, seed: int):
    rng = np.random.default_rng(seed)
    evaluated = 0
    while evaluated < budget.limit:
        depth = int(rng.integers(1, MAX_DEPTH + 1))
        prog = random_program(rng, depth)
        table = tuple(int(v) for v in evaluate(prog))
        evaluated += 1
        if table == target_table:
            return prog, evaluated
    return None, evaluated


def run():
    targets = make_targets()
    enum_solved, rand_solved = 0, 0
    enum_costs, rand_costs = [], []
    per_target = []
    for k, (prog, table) in enumerate(targets):
        budget = Budget(BUDGET)
        node, used = enumerative_solve(table, budget)
        if node is not None:
            enum_solved += 1
            enum_costs.append(used)
        rb = Budget(BUDGET)
        rnode, rused = random_solve(table, rb, seed=1000 + k)
        if rnode is not None:
            rand_solved += 1
            rand_costs.append(rused)
        per_target.append({
            "target_program": str(prog),
            "program_size": size(prog),
            "enum_solved": node is not None,
            "enum_evals": used,
            "random_solved": rnode is not None,
            "random_evals": rused,
        })

    results = {
        "experiment": "E4_program_synthesis",
        "meta": {"grammar": {"unary": UNARY, "binary": BINARY, "leaves": ["x", 1, 2, 3]},
                 "budget_evaluations": BUDGET, "n_targets": len(targets), "max_depth": MAX_DEPTH,
                 "hypothesis": "enumeration with equivalence pruning beats random search at equal budget"},
        "results": {
            "enumeration": {"solved": enum_solved, "solved_rate": enum_solved / len(targets),
                            "mean_evals_when_solved": float(np.mean(enum_costs)) if enum_costs else None},
            "random": {"solved": rand_solved, "solved_rate": rand_solved / len(targets),
                       "mean_evals_when_solved": float(np.mean(rand_costs)) if rand_costs else None},
        },
        "per_target": per_target,
        "verdict": {"h4_supported": bool(enum_solved > rand_solved)},
    }
    path = save("e4_synthesis.json", results)
    print(f"[E4] wrote {path}")
    print(f"[E4] solved: enumerative {enum_solved}/{len(targets)}  random {rand_solved}/{len(targets)}")
    return results


if __name__ == "__main__":
    run()
