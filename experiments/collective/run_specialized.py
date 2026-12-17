"""Collective specialization vs pooled single agents (WORA research).

Pre-registration: docs/COLLECTIVE_SPECIALIZATION_PREREG.md, committed
before held-out/transfer/replication families were generated.
Question: do agents specializing in different candidate spaces
(MULT vs ADD) solve more families than the strongest single-space
pooled agent at equal actual point-evaluation budget cap, and how do
they compare with a union-space pooled single agent (simulation
ceiling), independent specialists, and shuffled false evidence with
no fallback?
"""
import hashlib, json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from system2 import prims, candidates, gen_families, scan, pick, score

CAP = 120000  # actual point-evaluations per family, every arm


def add_candidates(P, N):
    out = []
    for i, p in enumerate(P):
        for j, q in enumerate(P):
            for b in range(-4, 5):
                for c in range(-4, 5):
                    for d in range(-2, 3):
                        out.append((abs(b) + abs(c) + abs(d),
                                    "%d*%s+%d*%s+%d" % (b, N[i], c, N[j], d),
                                    (lambda p, q, b, c, d:
                                     lambda x: b * p(x) + c * q(x) + d)(p, q, b, c, d)))
    out.sort(key=lambda t: (t[0], t[1]))
    return out


def spaces(shifts, mods):
    P, N = prims(shifts, mods)
    mult = candidates(P, N)
    add = add_candidates(P, N)
    union = sorted(mult + add, key=lambda t: (t[0], t[1]))
    return {"MULT": mult, "ADD": add, "UNION": union}


def specialists(fams, idx, sp, shuffled=False):
    """8 agents: (space, block, stride shard), cap/8 each.
    Returns per-space fit dicts by block, spent, fit count, responder fits."""
    name, rule, A, B = fams[idx]
    per = CAP // 8
    by = {}
    spent = 0
    fit_count = 0
    responder = {}
    for space in ("MULT", "ADD"):
        cands = sp[space]
        shards = [cands[0::2], cands[1::2]]
        for block, xs in (("A", A), ("B", B)):
            merged = {}
            for s in range(2):
                r = fams[(idx + 1) % len(fams)][1] if (shuffled and block == "A") else rule
                f, spn = scan(shards[s], r, xs, per)
                spent += spn
                fit_count += len(f)
                merged.update(f)
                if space == "MULT" and block == "B" and s == 0:
                    responder = f
            by[(space, block)] = merged
    return by, spent, fit_count, responder


def run_arm(arm, fams, sp, best_space):
    t0 = time.perf_counter()
    rows, spent, fit_count = [], 0, 0
    for idx, (name, rule, A, B) in enumerate(fams):
        if arm == "pooled_single_bestspace":
            fits, spn = scan(sp[best_space], rule, A + B, CAP)
            spent += spn; fit_count += len(fits); fn = pick(fits)
        elif arm == "pooled_single_union":
            fits, spn = scan(sp["UNION"], rule, A + B, CAP)
            spent += spn; fit_count += len(fits); fn = pick(fits)
        elif arm == "pooled_single_union_twostage":
            fits, spn = scan(sp["UNION"], rule, A, int(CAP * 0.9))
            spent += spn; fit_count += len(fits)
            verified = {}
            ys = [rule(x) for x in B]
            for sig, (dl, desc, fnc) in sorted(fits.items(),
                                               key=lambda kv: (kv[1][0], kv[1][1])):
                if spn + len(B) > CAP:
                    break
                spn += len(B); spent += len(B)
                if all(fnc(x) == y for x, y in zip(B, ys)):
                    verified[sig] = (dl, desc, fnc)
            fn = pick(verified)
        elif arm in ("independent_specialized", "communicating_specialized",
                     "shuffled_specialized"):
            by, spn, fc, responder = specialists(
                fams, idx, sp, shuffled=(arm == "shuffled_specialized"))
            spent += spn; fit_count += fc
            if arm == "independent_specialized":
                fn = pick(responder)
            else:
                inter = {}
                for space in ("MULT", "ADD"):
                    fa, fb = by[(space, "A")], by[(space, "B")]
                    inter.update({k: v for k, v in fb.items() if k in fa})
                fn = pick(inter) if inter else (lambda x: 0)  # NO fallback
        else:
            raise ValueError(arm)
        acc = score(fn, rule)
        rows.append({"family": name, "out_acc": acc, "solved": int(acc == 1.0)})
    assert spent <= CAP * len(fams), (arm, spent)
    return {"arm": arm, "solved": sum(r["solved"] for r in rows),
            "pooled": sum(r["out_acc"] for r in rows) / len(rows),
            "point_evals_spent": spent, "point_eval_cap": CAP * len(fams),
            "fit_count_uncounted_signatures": fit_count,
            "wall_s": time.perf_counter() - t0, "rows": rows}


def main():
    prereg_path = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                               "..", "..", "docs",
                               "COLLECTIVE_SPECIALIZATION_PREREG.md")
    with open(prereg_path, "rb") as f:
        prereg_sha = hashlib.sha256(f.read()).hexdigest()
    # Development selection of the single space (seed 101, disclosed).
    dev_fams = gen_families(101, [3, -3, 4], [5, 7, 9])
    dev_sp = spaces([3, -3, 4], [5, 7, 9])
    dev = {}
    for space in ("MULT", "ADD"):
        dev[space] = run_arm("pooled_single_bestspace", dev_fams, dev_sp, space)
    best_space = "ADD" if dev["ADD"]["solved"] > dev["MULT"]["solved"] else "MULT"
    print("dev selection: MULT solved %d, ADD solved %d -> best_space=%s"
          % (dev["MULT"]["solved"], dev["ADD"]["solved"], best_space),
          file=sys.stderr)
    out = {"prereg_sha256": prereg_sha, "cap_per_family": CAP,
           "dev_best_space": best_space,
           "dev": {k: {kk: v[kk] for kk in
                       ("solved", "pooled", "point_evals_spent", "rows")}
                   for k, v in dev.items()},
           "space_sizes": {k: len(v) for k, v in dev_sp.items()}}
    arms = ("pooled_single_bestspace", "pooled_single_union",
            "pooled_single_union_twostage", "independent_specialized",
            "communicating_specialized", "shuffled_specialized")
    for label, seed, shifts, mods in [
            ("heldout", 505, [3, -3, 4], [5, 7, 9]),
            ("transfer_new_primitives", 606, [6, -5, 2], [4, 6, 11]),
            ("replication", 707, [3, -3, 4], [5, 7, 9])]:
        fams = gen_families(seed, shifts, mods)
        sp = spaces(shifts, mods)
        out[label] = {a: run_arm(a, fams, sp, best_space) for a in arms}
        gate = out[label]["shuffled_specialized"]["solved"]
        print("%s gate shuffled solved=%d/8" % (label, gate), file=sys.stderr)
    print(json.dumps(out, indent=1, sort_keys=True))


if __name__ == "__main__":
    main()
