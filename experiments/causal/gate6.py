import itertools,random,math,sys
import numpy as np
exec(open('count_causal.py').read().split("res={200")[0])
ik1=[[ikey(E,frozenset([v])) for v in V] for E in dags]
def meek(Dr,U):
    ch=True
    while ch:
        ch=False
        adj=lambda a,b:(a,b) in Dr or (b,a) in Dr or frozenset((a,b)) in U
        for u in list(U):
            a,b=tuple(u)
            for x,y in ((a,b),(b,a)):
                # R1: z->x, x-y, z,y nonadjacent => x->y
                if any((z,x) in Dr and not adj(z,y) for z in V if z not in (x,y)):
                    U.discard(u);Dr.add((x,y));ch=True;break
                # R2: x->z->y and x-y => x->y
                if any((x,z) in Dr and (z,y) in Dr for z in V if z not in (x,y)):
                    U.discard(u);Dr.add((x,y));ch=True;break
                # R3: x-c->y, x-d->y, c,d nonadjacent, x-y => x->y
                cs=[c for c in V if c not in (x,y) and frozenset((x,c)) in U and (c,y) in Dr]
                if any(not adj(c,d) for c,d in itertools.combinations(cs,2)):
                    U.discard(u);Dr.add((x,y));ch=True;break
            if ch:break
    return Dr,U
def base_obs(D):
    adjp={};sep={}
    for x,y in PAIRS:
        rest=[v for v in V if v not in (x,y)];lo,hi=rest
        Zs=[[],[lo],[hi],[lo,hi]];a=True
        for Z in Zs:
            if not gtest(D,x,y,Z):a=False;sep[(x,y)]=set(Z);break
        adjp[(x,y)]=a
    Dr=set();U={frozenset(p) for p in PAIRS if adjp[p]}
    conflict=set();vs=set()
    for x,y in PAIRS:
        if adjp[(x,y)]:continue
        for c in V:
            if c in (x,y):continue
            if frozenset((x,c)) in U and frozenset((y,c)) in U and c not in sep[(x,y)]:
                vs.add((x,c,y))
    for x,c,y in vs:
        for e in ((x,c),(y,c)):
            if (e[1],e[0]) in Dr:conflict.add(frozenset(e))
            Dr.add(e)
    for u in conflict:
        a,b=tuple(u);Dr.discard((a,b));Dr.discard((b,a))
    for e in Dr:U.discard(frozenset(e))
    for u in conflict:U.add(u)
    Dr,U=meek(Dr,U)
    sk=frozenset(frozenset(p) for p in PAIRS if adjp[p])
    lv=frozenset((a,c,b) for a,c,b in vs if frozenset((a,c)) not in conflict and frozenset((b,c)) not in conflict)
    lv=frozenset((min(a,b),c,max(a,b)) for a,c,b in lv)
    return Dr,U,(sk,lv)
cache={}
def chosen_v(Dr,U,k):
    mem=cls.get(k)
    if not mem:
        cnt={v:sum(1 for u in U if v in u) for v in V};return max(V,key=lambda v:(cnt[v],-v)),True
    best=None
    for v in V:
        groups={}
        for j in mem:groups.setdefault(ik1[j][v],[]).append(j)
        sc=(len(groups),-max(len(g) for g in groups.values()),-v)
        if best is None or sc>best[0]:best=(sc,v)
    return best[1],False
def after_int(Dr,U,Dint,v):
    Dr=set(Dr);U=set(U)
    for u in list(U):
        if v in u:
            o=[w for w in u if w!=v][0]
            dep=gtest(Dint,v,o,[])
            U.discard(u);Dr.add((v,o) if dep else (o,v))
    return meek(Dr,U)
ok_all=0;ok_vis=0;nm=0;nv=0;fallback=0;vcount={0:0,1:0,2:0,3:0};ok_rand_all=0;ok_rand_vis=0
for gi,E in enumerate(dags):
    for seed in range(1,11):
        rg=random.Random(1000*gi+seed)
        tabs={c:[rg.uniform(.1,.9) for _ in range(2**len([a for a,b in E if b==c]))] for c in V}
        P,pa=joint(E,tabs)
        vis=all(2*1000*cmi(P,x,y,[p for p in pa[y] if p!=x])>=20 for (x,y) in E)
        nr=np.random.RandomState(1000*gi+seed+7);states=list(itertools.product((0,1),repeat=4))
        flat=(P.reshape(-1)/P.sum())
        D=np.array([states[i] for i in nr.choice(16,size=1000,p=flat)])
        Dr,U,k=base_obs(D)
        def intdata(v):
            # do(v~Bern(.5)): truncated factorisation joint with v marginal 0.5
            Q=np.zeros((2,)*4)
            for s in states:
                p=0.5
                for c in V:
                    if c==v:continue
                    cfg=0
                    for a in pa[c]:cfg=cfg*2+s[a]
                    q=tabs[c][cfg];p*=q if s[c] else 1-q
                Q[s]=p
            r=np.random.RandomState(1000*gi+seed+11+100000*v)
            return np.array([states[i] for i in r.choice(16,size=1000,p=Q.reshape(-1)/Q.sum())])
        v,fb=chosen_v(Dr,U,k);fallback+=fb
        Dr2,U2=after_int(Dr,U,intdata(v),v)
        ok=(not U2) and Dr2==set(E)
        nm+=1;ok_all+=ok;nv+=vis;ok_vis+=ok and vis
print("models",nm,"all-visible",nv,"fallback to most-undirected rule",fallback)
print("GATE6 BASE_CHOSEN exact recovery: all models",ok_all,round(ok_all/nm,4),"| all-visible models",ok_vis,round(ok_vis/nv,4))
r=ok_vis/nv
print("VOID" if (r>0.9 or r<0.1) else "GATE6 PASS (between 0.1 and 0.9 on the all-visible denominator)")
