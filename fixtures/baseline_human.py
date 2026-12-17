"""D1 human baseline, frozen before any WORA run exists.

Policy: a truth-blind adaptive conjunction screener, two phases.
 Phase 1 screens pairs of properties ordered by expected density of positives (densest first), 3 positive
 probes then 2 necessity probes per pair, and a pair dies on the first contradiction. The ordering rule depends
 only on the property list, never on the truth.
 Phase 2 spends the remaining budget distinguishing the survivors with fresh positive probes, one at a time.
The policy sees only the oracle's bits, exactly what WORA would see. Budget 200 queries.
Instance L1 was changed after the first run of this script: the original pair (mod7, digitsum%3) was degenerate,
because digitsum(n)%3 == n%3, so the "conjunction of two properties" was a single modulus wearing two names.
L1 is now (mod7, digitsum%5), and the property list carries digit-sum moduli 2,3,4,5,7 so the pair is reachable
without the truth being given.
"""
import json, hashlib, random

HI=10**6
def dsum(n): return sum(int(c) for c in str(n))
PROPS=[]
for m in range(2,22): PROPS.append(("mod%d==0"%m, 1.0/m, (lambda n,m=m: n%m==0)))
for k in (2,3,4,5,7): PROPS.append(("digitsum%%%d==0"%k, 1.0/k, (lambda n,k=k: dsum(n)%k==0)))
PROPS.append(("lastdigit<5", 0.5, lambda n: n%10<5))
PROPS.append(("lastdigit_even", 0.5, lambda n: n%2==0))
NP=len(PROPS)
L1=lambda n: (n%7==0) and (dsum(n)%5==0)
def NONLAW(n): return int(hashlib.sha256(str(n).encode()).hexdigest(),16)%35==0
SMALL={p[0]:[n for n in range(1,6001) if p[2](n)] for p in PROPS}
BUDGET=200
def run(oracle,seed=20261217):
    pairs=[]
    for i in range(NP):
        for j in range(i+1,NP):
            n1,d1,f1=PROPS[i]; n2,d2,f2=PROPS[j]
            pairs.append((d1*d2,n1,n2,f1,f2))
    pairs.sort(key=lambda t:(-t[0],t[1],t[2]))
    seq=[]; used=0; alive=[]
    def ask(n):
        nonlocal used
        b=oracle(n); seq.append((n,b)); used+=1; return b
    for dens,n1,n2,f1,f2 in pairs:
        if used>=BUDGET: break
        pos=[n for n in SMALL[n1] if f2(n)][:3]
        if not pos: continue
        ok=True
        for n in pos:
            if used>=BUDGET: ok=False; break
            if ask(n)!=1: ok=False; break
        if not ok: continue
        for n in ([n for n in SMALL[n1] if not f2(n)][:1]+[n for n in SMALL[n2] if not f1(n)][:1]):
            if used>=BUDGET: break
            if ask(n)!=0: ok=False; break
        if ok: alive.append([n1,n2,f1,f2])
    # phase 2: distinguish survivors with fresh positive probes
    idx=4
    while used<BUDGET and len(alive)>1:
        for a in list(alive):
            if used>=BUDGET or len(alive)==1: break
            n1,n2,f1,f2=a
            pos=[n for n in SMALL[n1] if f2(n)]
            if len(pos)<=idx: continue
            if ask(pos[idx])!=1: alive.remove(a)
        idx+=1
    return seq,[(a[0],a[1]) for a in alive],used
def evaluate(pred):
    rs=random.Random(999)
    pos=[n for n in range(1,HI+1) if L1(n)]; rs.shuffle(pos); devpos=pos[:400]
    neg=[]
    while len(neg)<400:
        n=rs.randint(1,HI)
        if not L1(n): neg.append(n)
    tp=sum(1 for n in devpos if pred(n)); fp=sum(1 for n in neg if pred(n))
    return (tp/(tp+fp) if tp+fp else 0.0), tp/len(devpos), tp, fp
print("properties: %d ; pairs: %d ; budget %d"%(NP,NP*(NP-1)//2,BUDGET))
seq,alive,used=run(L1)
print("queries used %d ; survivors %d %s"%(used,len(alive),alive[:6]))
best=None
if alive:
    n1,n2=alive[0]
    f1=[p[2] for p in PROPS if p[0]==n1][0]; f2=[p[2] for p in PROPS if p[0]==n2][0]
    prec,rec,tp,fp=evaluate(lambda n: f1(n) and f2(n))
    print("prediction: %s AND %s"%(n1,n2))
    print("development held-out: precision %.3f recall %.3f (tp %d fp %d)"%(prec,rec,tp,fp))
seqN,aliveN,usedN=run(NONLAW)
print("non-law instance: queries %d survivors %d %s"%(usedN,len(aliveN),aliveN[:4]))
h=hashlib.sha256()
for n,b in seq: h.update(("%d:%d\n"%(n,b)).encode())
open("D1_baseline_queries.txt","w").write("".join("%d:%d\n"%(n,b) for n,b in seq))
open("D1_baseline_nonlaw_queries.txt","w").write("".join("%d:%d\n"%(n,b) for n,b in seqN))
json.dump({"policy":"truth-blind adaptive conjunction screener, density order then survivor refinement",
           "seed":20261217,"budget":BUDGET,"queries_used":used,"sequence_sha256":h.hexdigest(),
           "properties":[p[0] for p in PROPS],"survivors":alive,"nonlaw_survivors":len(aliveN),
           "dev_heldout_seed":999,"dev_score":(prec,rec) if alive else None},
          open("D1_baseline.json","w"),indent=2)
print("sequence_sha256 %s"%h.hexdigest())
