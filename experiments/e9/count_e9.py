import sys,random,math,statistics
sys.path.insert(0,'/tmp/e7run2')
from run_fix import fixed,composite_candidates,primitive_function,PRIM
P=[primitive_function(n) for n in PRIM]
CAND=[(dl,desc,fn) for _,dl,_,desc,_,fn in composite_candidates(P,PRIM)]+[(dl,desc,fn) for desc,dl,fn in fixed()]
FAM={"x%9":(lambda x:x%9,range(0,5),range(4,9),range(9,14)),
"x%7":(lambda x:x%7,range(0,4),range(3,7),range(7,11)),
"x%5":(lambda x:x%5,range(0,3),range(2,5),range(5,9)),
"2*(x%9)+1":(lambda x:2*(x%9)+1,range(0,5),range(4,9),range(9,14)),
"3*(x%9)+2":(lambda x:3*(x%9)+2,range(0,5),range(4,9),range(9,14))}
RNG=range(-20,131);IDX={x:i for i,x in enumerate(RNG)}
PROBE=list(range(-20,0))+list(range(14,131))
def fits(f,xs):
    xs=list(xs);ys=[f(x) for x in xs];out={}
    for dl,desc,fn in CAND:
        if all(fn(x)==y for x,y in zip(xs,ys)):
            sig=tuple(fn(x) for x in RNG)
            if sig not in out or (dl,desc)<out[sig][:2]:out[sig]=(dl,desc)
    return out
def cost(S,truth_idx,order):
    # S: list of sigs consistent so far; queries in order; truth label at idx from oracle
    V=list(S);q=0
    for i in order:
        if len(V)<=1:break
        lab=truth_idx(i)
        newV=[s for s in V if s[i]==lab]
        if len(newV)<len(V):q+=1   # count only informative queries... also count wasted below
        V=newV
    return q,V
for name,(f,A,B,C) in FAM.items():
    fa,fb,fc=fits(f,A),fits(f,B),fits(f,C)
    S=[s for s in fa if s in fb];N=len(S)
    ftr=tuple(f(x) for x in RNG)
    pidx=[IDX[x] for x in PROBE]
    full=[s for s in S if s==ftr]
    onprobe=[s for s in S if all(s[i]==ftr[i] for i in pidx)]
    corr=[s for s in S if s in fc]
    c=corr[0]
    cdiff=[x for x in PROBE if c[IDX[x]]!=ftr[IDX[x]]]
    print(name,"N",N,"truth f itself in S:",len(full),"survivors equal f on all PROBE:",len(onprobe),"C-correct equals f on all PROBE:",c in onprobe,"C-correct disagrees with f at",len(cdiff),"of",len(PROBE),"probe points")
    # oracle = f on probe. greedy splitter over PROBE, version space = survivors consistent
    V=list(S);qs=0
    while len(V)>1:
        best=None
        for i in pidx:
            vals={}
            for s in V:vals[s[i]]=vals.get(s[i],0)+1
            if len(vals)<2:continue
            m=max(vals.values())
            if best is None or m<best[0]:best=(m,i)
        if best is None:break
        i=best[1];V=[s for s in V if s[i]==ftr[i]];qs+=1
    print("  greedy splitter queries",qs,"final version space",len(V),"C-correct in it:",c in V,"ceil(log2 N)",math.ceil(math.log2(N)))
    # random points, uniform over PROBE, count queries (every drawn point is a query, informative or not) until V<=1 or exhausted
    res=[];fin=[]
    for seed in range(1000):
        rg=random.Random(seed);order=pidx[:];rg.shuffle(order)
        V=list(S);q=0
        for i in order:
            if len(V)<=1:break
            V=[s for s in V if s[i]==ftr[i]];q+=1
        res.append(q);fin.append(len(V))
    print("  random queries mean",round(statistics.mean(res),2),"median",statistics.median(res),"min",min(res),"max",max(res),"p10",sorted(res)[100],"p90",sorted(res)[900],"final V sizes",sorted(set(fin)))
    # informative fraction of probe points at start
    inf=sum(1 for i in pidx if len(set(s[i] for s in S))>1)
    print("  probe points that split S at start:",inf,"of",len(PROBE))
