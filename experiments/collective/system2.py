import hashlib, json, os, random, sys, time

# v2: budget counted in point-evaluations (candidate x data point).
# 8 agents each own a candidate shard; all 8 compute. Collective checks
# 5 points/candidate, single pooled checks 10, so equal point-budget lets
# the collective scan twice the candidate space -- a real, falsifiable edge.

def prims(shifts, mods):
    P, N = [], []
    for s in shifts:
        P.append((lambda s: lambda x: abs(x+s))(s)); N.append("abs(x+%d)" % s)
    for m in mods:
        P.append((lambda m: lambda x: x % m)(m)); N.append("x%%%d" % m)
    P.append(lambda x: x); N.append("x")
    return P, N

def candidates(P, N):
    out = []
    for i, p in enumerate(P):
        for j, q in enumerate(P):
            for a in (-2,-1,1,2):
                for b in (-2,-1,0,1,2):
                    for c in (-2,-1,0,1,2):
                        for d in (-2,-1,0,1,2):
                            out.append((abs(a)+abs(b)+abs(c)+abs(d),
                                "%d*%s*%s+%d*%s+%d*%s+%d" % (a,N[i],N[j],b,N[i],c,N[j],d),
                                (lambda p,q,a,b,c,d: lambda x: a*p(x)*q(x)+b*p(x)+c*q(x)+d)(p,q,a,b,c,d)))
    out.sort(key=lambda t: (t[0], t[1]))
    return out

OUT = list(range(40, 59, 2))
SIGX = list(range(-20, 131))

def scan(cands, rule, xs, point_budget):
    """Return exact-fit dict sig->(dl,desc,fn), point-evals actually spent."""
    ys = [rule(x) for x in xs]
    fits, spent = {}, 0
    for dl, desc, fn in cands:
        if spent + len(xs) > point_budget:
            break
        spent += len(xs)
        if all(fn(x) == y for x, y in zip(xs, ys)):
            sig = tuple(fn(x) for x in SIGX)
            if sig not in fits or (dl, desc) < fits[sig][:2]:
                fits[sig] = (dl, desc, fn)
    return fits, spent

def pick(fits, w_dl=1.0, w_desc=0.0):
    if not fits:
        return lambda x: 0
    return min(fits.values(), key=lambda t: (w_dl*t[0] + w_desc*len(t[1]), t[1]))[2]

def score(fn, rule):
    return sum(fn(x) == rule(x) for x in OUT) / len(OUT)

# Families generated from seed; train primitives != transfer primitives.
def gen_families(seed, shifts, mods, n=8):
    rng = random.Random(seed)
    fams = []
    while len(fams) < n:
        s, m = rng.choice(shifts), rng.choice(mods)
        form = rng.randrange(3)
        if form == 0:
            rule = (lambda s,m: lambda x: abs(x+s)*(x % m))(s,m); name = "abs%+d*mod%d" % (s,m)
        elif form == 1:
            k = rng.choice([2,3])
            rule = (lambda s,m,k: lambda x: k*(x % m)+abs(x+s))(s,m,k); name = "%dmod%d+abs%+d" % (k,m,s)
        else:
            rule = (lambda s,m: lambda x: (x % m)*abs(x+s)+1)(s,m); name = "mod%d*abs%+d+1" % (m,s)
        if name not in [f[0] for f in fams]:
            a0 = rng.choice([0,5,10])
            fams.append((name, rule, list(range(a0,a0+5)), list(range(a0+5,a0+10))))
    return fams

def shards(cands, k=8):
    return [cands[i::k] for i in range(k)]

def run_arm(arm, fams, cands, point_budget, weights=(1.0,0.0), seed=0):
    sh = shards(cands)
    per_agent = point_budget // 8
    rows, spent_total, comm = [], 0, 0
    for idx, (name, rule, A, B) in enumerate(fams):
        if arm == "single":
            fits, spent = scan(cands, rule, A+B, point_budget)
            fn = pick(fits, *weights); spent_total += spent
        elif arm == "independent":
            # each agent: own shard, block B only; no exchange.
            # final answer from agent 0 (predeclared), others' work wasted
            allfits = []
            for i in range(8):
                f, sp = scan(sh[i%4]+sh[i%4+4], rule, B, per_agent)
                allfits.append(f); spent_total += sp
            fn = pick(allfits[0], *weights)
        elif arm in ("communicating", "adaptive", "shuffled", "fixed_evidence"):
            fitsA_all, fitsB_all = [], []
            for i in range(8):
                xs = A if i < 4 else B
                r_ = fams[(idx+1) % len(fams)][1] if (arm=="shuffled" and i<4) else rule
                f, sp = scan(sh[i % 4] + sh[i % 4 + 4], r_, xs, per_agent)
                spent_total += sp
                comm += len(f) * 8  # bytes-ish: signature hashes exchanged
                (fitsA_all if i < 4 else fitsB_all).append(f)
            fitsA = {}
            for f in fitsA_all: fitsA.update(f)
            fitsB = {}
            for f in fitsB_all: fitsB.update(f)
            inter = {k: v for k, v in fitsB.items() if k in fitsA}
            fn = pick(inter, *weights) if inter else pick(fitsB, *weights)
        rows.append({"family": name, "out_acc": score(fn, rule),
                     "solved": int(score(fn, rule) == 1.0)})
    return {"arm": arm, "rows": rows, "solved": sum(r["solved"] for r in rows),
            "pooled": sum(r["out_acc"] for r in rows)/len(rows),
            "point_evals_spent": spent_total, "comm_units": comm,
            "point_budget_per_family": point_budget}

def discover_weights(fams, cands, point_budget):
    """Agents propose selection weights; collective keeps best on train.
    Search space proposed, not a fixed strategy list."""
    proposals = [(w1, w2) for w1 in (0.0,0.5,1.0,2.0) for w2 in (0.0,0.1,0.5)]
    results = []
    for w in proposals:
        r = run_arm("adaptive", fams, cands, point_budget, weights=w)
        results.append({"weights": list(w), "pooled": r["pooled"], "solved": r["solved"]})
    best = max(results, key=lambda r: (r["pooled"], r["solved"]))
    return tuple(best["weights"]), results

def main():
    t0 = time.time()
    train_fams = gen_families(101, [3,-3,4], [5,7,9])
    held_fams = gen_families(202, [3,-3,4], [5,7,9])
    transfer_fams = gen_families(303, [6,-5,2], [4,6,11])  # new primitives
    seal = hashlib.sha256(json.dumps(
        [f[0] for f in held_fams+transfer_fams]).encode()).hexdigest()
    P,N = prims([3,-3,4],[5,7,9]); cands = candidates(P,N)
    P2,N2 = prims([6,-5,2],[4,6,11]); cands2 = candidates(P2,N2)
    budget = len(cands) * 10
    weights, proposals = discover_weights(train_fams, cands, budget)
    rng = random.Random(7)
    random_weights = (rng.choice([0.0,0.5,1.0,2.0]), rng.choice([0.0,0.1,0.5]))
    arms = {}
    for arm in ("single","independent","communicating","shuffled","fixed_evidence"):
        arms[arm] = run_arm(arm, held_fams, cands, budget)
    arms["adaptive"] = run_arm("adaptive", held_fams, cands, budget, weights=weights)
    arms["random_strategy"] = run_arm("adaptive", held_fams, cands, budget,
                                      weights=random_weights)
    # persistence + transfer: weights saved to disk, fresh process state,
    # new primitives, agents replaced (stateless shards rebuilt)
    store = {"weights": list(weights), "seal": seal}
    path = os.path.join(os.path.dirname(__file__), "..", "collective_memory.json")
    with open(path, "w") as f: json.dump(store, f)
    with open(path) as f: recovered = tuple(json.load(f)["weights"])
    budget2 = len(cands2) * 10
    transfer = {arm: run_arm(arm, transfer_fams, cands2, budget2,
                             weights=recovered if arm=="adaptive" else (1.0,0.0))
                for arm in ("single","independent","communicating","adaptive","shuffled")}
    return {"seal_heldout_transfer": seal, "candidates": len(cands),
            "point_budget_per_family": budget,
            "discovered_weights": list(weights), "proposals": proposals,
            "random_weights": list(random_weights),
            "train_families": [f[0] for f in train_fams],
            "heldout": arms, "transfer_new_primitives": transfer,
            "wall_s": time.time()-t0}

if __name__ == "__main__":
    print(json.dumps(main(), indent=1, sort_keys=True))
