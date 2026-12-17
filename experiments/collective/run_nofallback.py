"""Collective evidence without fallback (WORA research increment).

Question: when data is distributed (4 agents block A, 4 block B) and the
collective must answer from the intersection of exact-fit sets with NO
fallback, does communication beat independent agents and shuffled evidence
at equal actual point-evaluation budget? Single pooled agent is the
upper-bound comparator at the same budget.
"""
import json, random, sys
sys.path.insert(0, ".")
from system2 import (candidates, prims, gen_families, scan, pick, score, shards)

def run(arm, fams, cands, budget):
    sh = shards(cands); per = budget // 8
    rows, spent = [], 0
    for idx, (name, rule, A, B) in enumerate(fams):
        if arm == "single":
            fits, sp = scan(cands, rule, A + B, budget); spent += sp
            fn = pick(fits)
        elif arm == "independent":
            fits = {}
            for i in range(8):
                f, sp = scan(sh[i % 4] + sh[i % 4 + 4], rule, B, per)
                spent += sp
                if i == 0: fits = f
            fn = pick(fits)
        else:
            fA, fB = {}, {}
            for i in range(8):
                xs = A if i < 4 else B
                r = fams[(idx + 1) % len(fams)][1] if (arm == "shuffled" and i < 4) else rule
                f, sp = scan(sh[i % 4] + sh[i % 4 + 4], r, xs, per); spent += sp
                (fA if i < 4 else fB).update(f)
            inter = {k: v for k, v in fB.items() if k in fA}
            fn = pick(inter) if inter else (lambda x: 0)  # NO fallback
        rows.append({"family": name, "out_acc": score(fn, rule),
                     "solved": int(score(fn, rule) == 1.0)})
    return {"arm": arm, "solved": sum(r["solved"] for r in rows),
            "pooled": sum(r["out_acc"] for r in rows) / len(rows),
            "point_evals_spent": spent, "rows": rows}

def main():
    out = {}
    for label, seed, shifts, mods in [
            ("heldout", 202, [3, -3, 4], [5, 7, 9]),
            ("transfer_new_primitives", 303, [6, -5, 2], [4, 6, 11]),
            ("seed404", 404, [3, -3, 4], [5, 7, 9])]:
        fams = gen_families(seed, shifts, mods)
        P, N = prims(shifts, mods); cands = candidates(P, N)
        budget = len(cands) * 10
        out[label] = {a: run(a, fams, cands, budget)
                      for a in ("single", "independent", "communicating", "shuffled")}
    print(json.dumps(out, indent=1, sort_keys=True))

if __name__ == "__main__":
    main()
