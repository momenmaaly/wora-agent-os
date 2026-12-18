"""Collective active selection with charged communication and dropout.

Pre-registration: docs/COLLECTIVE_COMMUNICATION_COST_PREREG.md,
committed (fdcd58a) before any family in this experiment was
generated and before this code was written. Tests whether the
PR #67 collective contribution survives communication charged in
bytes (32-byte wire records, 1 byte = 1 evaluation-equivalent
primary rate, inside the cap), a 256-byte/family bandwidth limit,
and 2-of-8 agent dropout. Self-contained: candidate spaces, family
generation, and the active algorithm follow PR #64-#67 parameters
unchanged.
"""
import hashlib, json, math, os, random, sys, time
from collections import Counter

CAP = 120000
Q = list(range(-15, 40))
VALID = [-13, -7, -1, 17, 23, 31, 37]
OUT = list(range(40, 59, 2))
SIGX = list(range(-20, 131))
SIG_COST = len(SIGX)  # 151 point-evaluations per exact-fit signature
ROUNDS = 10
PER_AGENT_ROUND_CANDS = 270
SINGLE_ROUND_CANDS = 1080
RECORD_BYTES = 32
BANDWIDTH_BYTES = 256
DROPOUT_COUNT = 2


def prims(shifts, mods):
    P, N = [], []
    for s in shifts:
        P.append((lambda s: lambda x: abs(x + s))(s))
        N.append("abs(x+%d)" % s)
    for m in mods:
        P.append((lambda m: lambda x: x % m)(m))
        N.append("x%%%d" % m)
    P.append(lambda x: x)
    N.append("x")
    return P, N


def spaces(shifts, mods):
    P, N = prims(shifts, mods)
    mult, add = [], []
    for i in range(len(P)):
        for j in range(len(P)):
            for a in (-2, -1, 1, 2):
                for b in (-2, -1, 0, 1, 2):
                    for c in (-2, -1, 0, 1, 2):
                        for d in (-2, -1, 0, 1, 2):
                            mult.append((abs(a) + abs(b) + abs(c) + abs(d),
                                         "%d*%s*%s+%d*%s+%d*%s+%d"
                                         % (a, N[i], N[j], b, N[i], c, N[j], d),
                                         ("M", i, j, a, b, c, d)))
            for b in range(-4, 5):
                for c in range(-4, 5):
                    for d in range(-2, 3):
                        add.append((abs(b) + abs(c) + abs(d),
                                    "%d*%s+%d*%s+%d" % (b, N[i], c, N[j], d),
                                    ("A", i, j, 0, b, c, d)))
    mult.sort(key=lambda t: (t[0], t[1]))
    add.sort(key=lambda t: (t[0], t[1]))
    union = sorted(mult + add, key=lambda t: (t[0], t[1]))
    pv = {x: tuple(p(x) for p in P) for x in range(-20, 131)}
    return {"MULT": mult, "ADD": add, "UNION": union}, pv


def cval(cand, pv, x):
    kind, i, j, a, b, c, d = cand
    p, q = pv[x][i], pv[x][j]
    if kind == "M":
        return a * p * q + b * p + c * q + d
    return b * p + c * q + d


def gen_families(seed, shifts, mods, n=24):
    rng = random.Random(seed)
    fams = []
    while len(fams) < n:
        s, m = rng.choice(shifts), rng.choice(mods)
        form = rng.randrange(3)
        if form == 0:
            rule = (lambda s, m: lambda x: abs(x + s) * (x % m))(s, m)
            name = "abs%+d*mod%d" % (s, m)
        elif form == 1:
            k = rng.choice([2, 3])
            rule = (lambda s, m, k: lambda x: k * (x % m) + abs(x + s))(s, m, k)
            name = "%dmod%d+abs%+d" % (k, m, s)
        else:
            rule = (lambda s, m: lambda x: (x % m) * abs(x + s) + 1)(s, m)
            name = "mod%d*abs%+d+1" % (m, s)
        if name not in [f[0] for f in fams]:
            a0 = rng.choice([0, 5, 10])
            fams.append((name, rule, list(range(a0, a0 + 5)),
                         list(range(a0 + 5, a0 + 10))))
    return fams


def scan(cands, rule, xs, budget, pv):
    """Exact fits sig->(dl,desc,cand). Charges len(xs) per candidate
    plus SIG_COST per exact fit found (signature computation); a
    candidate starts only if spent + len(xs) + SIG_COST <= budget.
    Returns (fits, spent, sig_evals, fit_count)."""
    ys = [rule(x) for x in xs]
    fits, spent, sig_evals, fit_count = {}, 0, 0, 0
    for dl, desc, cand in cands:
        if spent + len(xs) + SIG_COST > budget:
            break
        spent += len(xs)
        if all(cval(cand, pv, x) == y for x, y in zip(xs, ys)):
            spent += SIG_COST
            sig_evals += SIG_COST
            fit_count += 1
            sig = tuple(cval(cand, pv, x) for x in SIGX)
            if sig not in fits or (dl, desc) < fits[sig][:2]:
                fits[sig] = (dl, desc, cand)
    return fits, spent, sig_evals, fit_count


def pick(fits, pv):
    if not fits:
        return lambda x: 0
    cand = min(fits.values(), key=lambda t: (t[0], t[1]))[2]
    return lambda x: cval(cand, pv, x)


class Oracle:
    """Query access. limit=None and noise_rng=None is the PR #66 oracle
    condition; otherwise at most `limit` answers per family, each
    corrupted with probability 0.10 by +-1."""

    def __init__(self, rule, limit=None, noise_rng=None):
        self.rule, self.limit, self.rng = rule, limit, noise_rng
        self.used = 0

    def available(self):
        return self.limit is None or self.used < self.limit

    def query(self, x):
        self.used += 1
        y = self.rule(x)
        if self.rng is not None and self.rng.random() < 0.10:
            y += self.rng.choice([-1, 1])
        return y


def active_query(fits, oracle, budget, pv):
    spent, phase_queries, fits = 0, 0, dict(fits)
    while len(fits) > 1 and phase_queries < 10 and oracle.available():
        cost = len(fits) * len(Q)
        if spent + cost + 1 > budget:
            break
        vals = {x: [cval(c, pv, x) for _, _, c in fits.values()] for x in Q}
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
        y = oracle.query(best_x)
        spent += 1
        phase_queries += 1
        fits = {k: v for k, v in fits.items()
                if cval(v[2], pv, best_x) == y}
        if not fits:
            break
    return fits, spent


def validate(fits, oracle, budget, pv):
    if len(fits) != 1:
        return fits, 0
    (_, _, cand), = fits.values()
    spent = 0
    for x in VALID:
        if not oracle.available():
            break  # limited condition: unique fit accepted unvalidated
        if spent + 2 > budget:
            break
        spent += 2
        if cval(cand, pv, x) != oracle.query(x):
            return {}, spent
    return fits, spent


def settle(base, oracle, budget, pv):
    fits, spent = active_query(base, oracle, budget, pv)
    if len(fits) == 1:
        fits, vsp = validate(fits, oracle, budget - spent, pv)
        spent += vsp
        if fits:
            return "answer", fits, spent
        return "dead", {}, spent
    if len(fits) > 1:
        return "answer", fits, spent
    return "dead", {}, spent


def communicating(fams, idx, sp, pv, oracle, shuffled=False,
                  bandwidth=None, dropped=()):
    name, rule, A, B = fams[idx]
    agents = []
    for space in ("MULT", "ADD"):
        cands = sp[space]
        shards = [cands[0::2], cands[1::2]]
        for block, xs in (("A", A), ("B", B)):
            for s_ in range(2):
                agents.append([space, block, shards[s_], 0, {}, xs])
    spent = sig_evals = fit_count = comm_records = comm_bytes = 0
    for rnd in range(ROUNDS):
        for ai, ag in enumerate(agents):
            if ai in dropped:
                continue
            space, block, shard, pos, fits, xs = ag
            batch = shard[pos:pos + PER_AGENT_ROUND_CANDS]
            ag[3] = pos + len(batch)
            r = fams[(idx + 1) % len(fams)][1] if (shuffled and block == "A") else rule
            f, spn, sge, fc = scan(batch, r, xs, CAP - spent, pv)
            spent += spn
            sig_evals += sge
            fit_count += fc
            fits.update(f)
        # Exchange: every live agent offers all current fit records.
        # Transmit in ascending (dl, desc) order while the charge fits
        # the remaining cap and, if set, the remaining bandwidth.
        offered = []
        for ai, (space, block, shard, pos, fits, xs) in enumerate(agents):
            if ai in dropped:
                continue
            for sig, (dl, desc, cand) in fits.items():
                offered.append((dl, desc, space, block, sig))
        offered.sort(key=lambda t: (t[0], t[1], t[2], t[3]))
        transmitted = {}
        for dl, desc, space, block, sig in offered:
            if spent + RECORD_BYTES > CAP:
                break
            if bandwidth is not None and comm_bytes + RECORD_BYTES > bandwidth:
                break
            spent += RECORD_BYTES
            comm_bytes += RECORD_BYTES
            comm_records += 1
            # Receiver holds the record; candidate recovered from the
            # offering agent's fit for this signature.
            cand = None
            for ai, (sp2, bl2, sh2, po2, fi2, xs2) in enumerate(agents):
                if sp2 == space and bl2 == block and sig in fi2:
                    cand = fi2[sig][2]
                    break
            transmitted.setdefault((space, block), {})[sig] = (dl, desc, cand)
        inter = {}
        for space in ("MULT", "ADD"):
            fa = transmitted.get((space, "A"), {})
            fb = transmitted.get((space, "B"), {})
            inter.update({k: v for k, v in fb.items() if k in fa})
        if inter:
            status, fits, qsp = settle(inter, oracle, CAP - spent, pv)
            spent += qsp
            if status == "answer":
                return (pick(fits, pv), spent, rnd + 1, sig_evals,
                        fit_count, comm_records, comm_bytes)
            for ag in agents:
                for dead in inter:
                    ag[4].pop(dead, None)
    return ((lambda x: 0), spent, ROUNDS, sig_evals, fit_count,
            comm_records, comm_bytes)


def single_active(fams, idx, sp, pv, oracle):
    name, rule, A, B = fams[idx]
    cands, pos, fits_all = sp["UNION"], 0, {}
    spent = sig_evals = fit_count = 0
    for rnd in range(ROUNDS):
        batch = cands[pos:pos + SINGLE_ROUND_CANDS]
        pos += len(batch)
        f, spn, sge, fc = scan(batch, rule, A + B, CAP - spent, pv)
        spent += spn
        sig_evals += sge
        fit_count += fc
        fits_all.update(f)
        if fits_all:
            status, fits, qsp = settle(fits_all, oracle, CAP - spent, pv)
            spent += qsp
            if status == "answer":
                return pick(fits, pv), spent, rnd + 1, sig_evals, fit_count, 0, 0
            fits_all = {}
    return (lambda x: 0), spent, ROUNDS, sig_evals, fit_count, 0, 0


def independent(fams, idx, sp, pv, oracle):
    name, rule, A, B = fams[idx]
    spent = sig_evals = fit_count = 0
    responder = {}
    for space in ("MULT", "ADD"):
        cands = sp[space]
        shards = [cands[0::2], cands[1::2]]
        for block, xs in (("A", A), ("B", B)):
            for s in range(2):
                batch = shards[s][:PER_AGENT_ROUND_CANDS * ROUNDS]
                f, spn, sge, fc = scan(batch, rule, xs, CAP - spent, pv)
                spent += spn
                sig_evals += sge
                fit_count += fc
                if space == "MULT" and block == "B" and s == 0:
                    responder = f
    if not responder:
        return (lambda x: 0), spent, ROUNDS, sig_evals, fit_count, 0, 0
    status, fits, qsp = settle(responder, oracle, CAP - spent, pv)
    spent += qsp
    fn = pick(fits, pv) if status == "answer" else (lambda x: 0)
    return fn, spent, ROUNDS, sig_evals, fit_count, 0, 0


def run_arm(arm, fams, sp, pv, set_index):
    t0 = time.perf_counter()
    rows = []
    spent = sig_evals = fit_count = queries = comm_records = comm_bytes = 0
    for idx, (name, rule, A, B) in enumerate(fams):
        rounds = 0
        oracle = Oracle(rule)
        dropped = ()
        if "dropout" in arm:
            dropped = tuple(sorted(random.Random(
                700000 + 1000 * set_index + idx).sample(range(8),
                                                         DROPOUT_COUNT)))
        if arm == "pooled_single_union_twostage":
            fits, spn, sge, fc = scan(sp["UNION"], rule, A,
                                       int(CAP * 0.9), pv)
            verified, ys = {}, [rule(x) for x in B]
            for sig, (dl, desc, cand) in sorted(
                    fits.items(), key=lambda kv: (kv[1][0], kv[1][1])):
                if spn + len(B) > CAP:
                    break
                spn += len(B)
                if all(cval(cand, pv, x) == y for x, y in zip(B, ys)):
                    verified[sig] = (dl, desc, cand)
            fn = pick(verified, pv)
            comm = comm_b = 0
        elif arm == "pooled_single_union_active_seq":
            fn, spn, rounds, sge, fc, comm, comm_b = single_active(
                fams, idx, sp, pv, oracle)
        elif arm == "independent_active":
            fn, spn, rounds, sge, fc, comm, comm_b = independent(
                fams, idx, sp, pv, oracle)
        elif arm in ("communicating_active_charged",
                     "communicating_active_bandwidth",
                     "communicating_active_dropout",
                     "communicating_active_bandwidth_dropout",
                     "shuffled_active_charged"):
            bw = BANDWIDTH_BYTES if "bandwidth" in arm else None
            fn, spn, rounds, sge, fc, comm, comm_b = communicating(
                fams, idx, sp, pv, oracle,
                shuffled=(arm == "shuffled_active_charged"),
                bandwidth=bw, dropped=dropped)
        else:
            raise ValueError(arm)
        assert spn <= CAP, (arm, name, spn)
        if "bandwidth" in arm:
            assert comm_b <= BANDWIDTH_BYTES, (arm, name, comm_b)
        spent += spn
        sig_evals += sge
        fit_count += fc
        queries += oracle.used
        comm_records += comm
        comm_bytes += comm_b
        acc = sum(fn(x) == rule(x) for x in OUT) / len(OUT)
        rows.append({"family": name, "out_acc": acc,
                     "solved": int(acc == 1.0),
                     "oracle_queries": oracle.used,
                     "rounds_used": rounds,
                     "total_eval_equiv": spn,
                     "signature_evals": sge,
                     "comm_records": comm, "comm_bytes": comm_b,
                     "dropped_agents": list(dropped)})
    assert spent <= CAP * len(fams), (arm, spent)
    return {"arm": arm, "solved": sum(r["solved"] for r in rows),
            "n_families": len(rows),
            "pooled": sum(r["out_acc"] for r in rows) / len(rows),
            "total_eval_equiv": spent,
            "eval_equiv_excl_comm": spent - comm_bytes,
            "total_at_1byte_16eval": spent - comm_bytes + comm_bytes / 16,
            "total_at_1byte_256eval": spent - comm_bytes + comm_bytes / 256,
            "signature_evals": sig_evals,
            "eval_equiv_cap": CAP * len(fams),
            "oracle_queries": queries, "fit_count": fit_count,
            "comm_records": comm_records, "comm_bytes": comm_bytes,
            "wall_s": time.perf_counter() - t0, "rows": rows}


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    prereg_path = os.path.join(here, "..", "..", "docs",
                               "COLLECTIVE_COMMUNICATION_COST_PREREG.md")
    with open(prereg_path, "rb") as f:
        prereg_sha = hashlib.sha256(f.read()).hexdigest()
    out = {"prereg_sha256": prereg_sha, "cap_per_family": CAP,
           "signature_cost_per_fit": SIG_COST,
           "record_bytes": RECORD_BYTES,
           "bandwidth_bytes_per_family": BANDWIDTH_BYTES,
           "dropout_count": DROPOUT_COUNT,
           "primary_conversion": "1 byte = 1 evaluation-equivalent"}
    arms = ("communicating_active_charged",
            "communicating_active_bandwidth",
            "communicating_active_dropout",
            "communicating_active_bandwidth_dropout",
            "pooled_single_union_active_seq",
            "pooled_single_union_twostage",
            "independent_active",
            "shuffled_active_charged")
    for set_index, (label, seed, shifts, mods) in enumerate([
            ("heldout", 41018, [3, -3, 4], [5, 7, 9]),
            ("transfer_new_primitives", 42018, [6, -5, 2], [4, 6, 11]),
            ("replication", 43018, [3, -3, 4], [5, 7, 9])]):
        fams = gen_families(seed, shifts, mods, n=24)
        sp, pv = spaces(shifts, mods)
        out[label] = {a: run_arm(a, fams, sp, pv, set_index) for a in arms}
        for a in arms:
            r = out[label][a]
            print("%s %s solved=%d/24 total=%d sig=%d comm_bytes=%d "
                  "queries=%d wall=%.2fs"
                  % (label, a, r["solved"], r["total_eval_equiv"],
                     r["signature_evals"], r["comm_bytes"],
                     r["oracle_queries"], r["wall_s"]),
                  file=sys.stderr)
    print(json.dumps(out, indent=1, sort_keys=True))


if __name__ == "__main__":
    main()
