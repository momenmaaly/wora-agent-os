"""Collective active selection vs pooled single agents (WORA research).

Pre-registration: docs/COLLECTIVE_ACTIVE_SELECTION_PREREG.md, committed
before held-out/transfer/replication families were generated.
Question: does a communicating collective that scans candidate shards
sequentially, actively selects the next query point maximising
disagreement among surviving exact fits, and stops once a unique fit
survives disambiguation plus validation queries, exceed the PR #65
pooled-single union ceiling (more solved, or equal solved at <=70%
actual point-evaluations vs union_twostage)? A pooled single agent with
the identical active algorithm is the simulation-ceiling control.
"""
import hashlib, json, math, os, sys, time
from collections import Counter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from system2 import gen_families, scan, pick, score
from run_specialized import spaces, CAP

Q = list(range(-15, 40))
VALID = [-13, -7, -1, 17, 23, 31, 37]
ROUNDS = 10
PER_AGENT_ROUND_CANDS = 270  # 8 x 270 x 5 = 10,800 evals/round
SINGLE_ROUND_CANDS = 1080    # 1,080 x 10 = 10,800 evals/round


def active_query(fits, rule, budget):
    """Disambiguate fits by max-entropy query selection.
    Returns (fits, spent, oracle_queries). Evaluating every fit at every
    pool point is charged; each oracle query is charged 1."""
    spent, queries, fits = 0, 0, dict(fits)
    while len(fits) > 1 and queries < 10:
        cost = len(fits) * len(Q)
        if spent + cost + 1 > budget:
            break
        vals = {x: [fn(x) for _, _, fn in fits.values()] for x in Q}
        spent += cost
        best_x, best_key = None, None
        for x in Q:
            counts = Counter(vals[x])
            if len(counts) == 1:
                continue
            n = len(vals[x])
            ent = -sum((v / n) * math.log2(v / n) for v in counts.values())
            if best_key is None or (ent, -x) > best_key:
                best_key, best_x = (ent, -x), x
        if best_x is None:
            break
        y = rule(best_x)
        spent += 1
        queries += 1
        fits = {k: v for k, v in fits.items() if v[2](best_x) == y}
        if not fits:
            break
    return fits, spent, queries


def validate(fits, rule, budget):
    """Unique fit must match the rule at VALID points (charged 2/point:
    candidate evaluation + oracle query). Returns (fits, spent, queries);
    empty fits if validation fails."""
    if len(fits) != 1:
        return fits, 0, 0
    (_, _, fn), = fits.values()
    spent, queries = 0, 0
    for x in VALID:
        if spent + 2 > budget:
            break
        spent += 2
        queries += 1
        if fn(x) != rule(x):
            return {}, spent, queries
    return fits, spent, queries


def settle(base, rule, budget):
    """One disambiguation+validation phase on a non-empty fit set.
    Returns (status, fits, spent, queries): status 'answer' (unique
    validated or multiple agreeing fits), 'dead' (all eliminated)."""
    fits, spent, queries = active_query(base, rule, budget)
    if len(fits) == 1:
        fits, vsp, vnq = validate(fits, rule, budget - spent)
        spent += vsp
        queries += vnq
        if fits:
            return "answer", fits, spent, queries
        return "dead", {}, spent, queries
    if len(fits) > 1:
        return "answer", fits, spent, queries
    return "dead", {}, spent, queries


def communicating(fams, idx, sp, shuffled=False):
    name, rule, A, B = fams[idx]
    agents = []
    for space in ("MULT", "ADD"):
        cands = sp[space]
        shards = [cands[0::2], cands[1::2]]
        for block, xs in (("A", A), ("B", B)):
            for s in range(2):
                agents.append([space, block, shards[s], 0, {}, xs])
    spent = queries = fit_count = 0
    rounds_used = ROUNDS
    for rnd in range(ROUNDS):
        rounds_used = rnd + 1
        for ag in agents:
            space, block, shard, pos, fits, xs = ag
            batch = shard[pos:pos + PER_AGENT_ROUND_CANDS]
            ag[3] = pos + len(batch)
            r = fams[(idx + 1) % len(fams)][1] if (shuffled and block == "A") else rule
            f, spn = scan(batch, r, xs, len(batch) * len(xs))
            spent += spn
            fit_count += len(f)
            fits.update(f)
        by = {}
        for space, block, shard, pos, fits, xs in agents:
            by.setdefault((space, block), {}).update(fits)
        inter = {}
        for space in ("MULT", "ADD"):
            fa, fb = by[(space, "A")], by[(space, "B")]
            inter.update({k: v for k, v in fb.items() if k in fa})
        if inter:
            status, fits, qsp, nq = settle(inter, rule, CAP - spent)
            spent += qsp
            queries += nq
            if status == "answer":
                return pick(fits), spent, queries, rounds_used, fit_count
            for ag in agents:  # purge eliminated fits, keep scanning
                for dead in inter:
                    ag[4].pop(dead, None)
    return (lambda x: 0), spent, queries, rounds_used, fit_count


def single_active(fams, idx, sp):
    name, rule, A, B = fams[idx]
    cands, pos, fits_all = sp["UNION"], 0, {}
    spent = queries = fit_count = 0
    for rnd in range(ROUNDS):
        batch = cands[pos:pos + SINGLE_ROUND_CANDS]
        pos += len(batch)
        f, spn = scan(batch, rule, A + B, len(batch) * 10)
        spent += spn
        fit_count += len(f)
        fits_all.update(f)
        if fits_all:
            status, fits, qsp, nq = settle(fits_all, rule, CAP - spent)
            spent += qsp
            queries += nq
            if status == "answer":
                return pick(fits), spent, queries, rnd + 1, fit_count
            fits_all = {}
    return (lambda x: 0), spent, queries, ROUNDS, fit_count


def independent(fams, idx, sp):
    name, rule, A, B = fams[idx]
    spent = fit_count = 0
    responder = {}
    for space in ("MULT", "ADD"):
        cands = sp[space]
        shards = [cands[0::2], cands[1::2]]
        for block, xs in (("A", A), ("B", B)):
            for s in range(2):
                batch = shards[s][:PER_AGENT_ROUND_CANDS * ROUNDS]
                f, spn = scan(batch, rule, xs, len(batch) * len(xs))
                spent += spn
                fit_count += len(f)
                if space == "MULT" and block == "B" and s == 0:
                    responder = f
    if not responder:
        return (lambda x: 0), spent, 0, ROUNDS, fit_count
    status, fits, qsp, nq = settle(responder, rule, CAP - spent)
    spent += qsp
    fn = pick(fits) if status == "answer" else (lambda x: 0)
    return fn, spent, nq, ROUNDS, fit_count


def run_arm(arm, fams, sp):
    t0 = time.perf_counter()
    rows, spent, queries, fit_count = [], 0, 0, 0
    for idx, (name, rule, A, B) in enumerate(fams):
        nq, rounds = 0, 0
        if arm == "pooled_single_union":
            fits, spn = scan(sp["UNION"], rule, A + B, CAP)
            spent += spn
            fit_count += len(fits)
            fn = pick(fits)
        elif arm == "pooled_single_union_twostage":
            fits, spn = scan(sp["UNION"], rule, A, int(CAP * 0.9))
            fit_count += len(fits)
            verified, ys = {}, [rule(x) for x in B]
            for sig, (dl, desc, fnc) in sorted(
                    fits.items(), key=lambda kv: (kv[1][0], kv[1][1])):
                if spn + len(B) > CAP:
                    break
                spn += len(B)
                if all(fnc(x) == y for x, y in zip(B, ys)):
                    verified[sig] = (dl, desc, fnc)
            spent += spn
            fn = pick(verified)
        elif arm == "pooled_single_union_active_seq":
            fn, spn, nq, rounds, fc = single_active(fams, idx, sp)
            spent += spn
            queries += nq
            fit_count += fc
        elif arm == "independent_active":
            fn, spn, nq, rounds, fc = independent(fams, idx, sp)
            spent += spn
            queries += nq
            fit_count += fc
        elif arm in ("communicating_active_seq", "shuffled_active_seq"):
            fn, spn, nq, rounds, fc = communicating(
                fams, idx, sp, shuffled=(arm == "shuffled_active_seq"))
            spent += spn
            queries += nq
            fit_count += fc
        else:
            raise ValueError(arm)
        acc = score(fn, rule)
        rows.append({"family": name, "out_acc": acc,
                     "solved": int(acc == 1.0), "oracle_queries": nq,
                     "rounds_used": rounds})
    assert spent <= CAP * len(fams), (arm, spent)
    return {"arm": arm, "solved": sum(r["solved"] for r in rows),
            "pooled": sum(r["out_acc"] for r in rows) / len(rows),
            "point_evals_spent": spent, "point_eval_cap": CAP * len(fams),
            "oracle_queries": queries,
            "fit_count_uncounted_signatures": fit_count,
            "wall_s": time.perf_counter() - t0, "rows": rows}


def main():
    prereg_path = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                               "..", "..", "docs",
                               "COLLECTIVE_ACTIVE_SELECTION_PREREG.md")
    with open(prereg_path, "rb") as f:
        prereg_sha = hashlib.sha256(f.read()).hexdigest()
    out = {"prereg_sha256": prereg_sha, "cap_per_family": CAP}
    arms = ("pooled_single_union", "pooled_single_union_twostage",
            "pooled_single_union_active_seq", "independent_active",
            "communicating_active_seq", "shuffled_active_seq")
    for label, seed, shifts, mods in [
            ("heldout", 808, [3, -3, 4], [5, 7, 9]),
            ("transfer_new_primitives", 909, [6, -5, 2], [4, 6, 11]),
            ("replication", 1111, [3, -3, 4], [5, 7, 9])]:
        fams = gen_families(seed, shifts, mods)
        sp = spaces(shifts, mods)
        out[label] = {a: run_arm(a, fams, sp) for a in arms}
        for a in arms:
            r = out[label][a]
            print("%s %s solved=%d/8 spent=%d queries=%d" % (
                label, a, r["solved"], r["point_evals_spent"],
                r["oracle_queries"]), file=sys.stderr)
    print(json.dumps(out, indent=1, sort_keys=True))


if __name__ == "__main__":
    main()
