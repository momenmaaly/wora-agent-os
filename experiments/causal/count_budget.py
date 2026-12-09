import itertools,random,math,sys
import numpy as np
src=open('count_causal.py').read().split("res={200")[0]
# reuse definitions (dags, key, mut, ikey, joint, cmi, size, cls, K) without running tests
exec(src)
ident={}
for gi,E in enumerate(dags):
    others=[j for j in cls[K[gi]] if j!=gi]
    for I in subs:
        mine=ikey(E,I);ident[(gi,I)]=all(ikey(dags[j],I)!=mine for j in others)
def chosen(gi,B):
    # adaptive greedy on the observational class using only class members, never the truth except to read the outcome
    members=list(cls[K[gi]]);I=frozenset();order=[]
    for t in range(B):
        if len(members)==1:break
        best=None
        for v in V:
            if v in I:continue
            J=I|{v};groups={}
            for j in members:groups.setdefault(ikey(dags[j],J),[]).append(j)
            score=(len(groups),-max(len(g) for g in groups.values()),-v)
            if best is None or score>best[0]:best=(score,v)
        I=I|{best[1]};order.append(best[1])
        members=[j for j in members if ikey(dags[j],I)==ikey(dags[gi],I)]
    return I,len(members)==1
print("budget B | identified at population level: chosen-order, random-order | gap")
res={}
for B in (1,2,3):
    ch=0;rd=0
    for gi in range(len(dags)):
        if size[gi]==1:ch+=1;rd+=1;continue
        I,ok=chosen(gi,B);ch+=ok
        tot=0
        for perm in itertools.permutations(V):tot+=ident[(gi,frozenset(perm[:B]))]
        rd+=tot/24
    res[B]=(ch/len(dags),rd/len(dags))
    print(B,round(res[B][0],3),round(res[B][1],3),round(res[B][0]-res[B][1],3))
# visibility ceiling at n=1000 over the 5430 models
n=1000;allvis=0;models=0;vis_by_dag=[]
for gi,E in enumerate(dags):
    for seed in range(1,11):
        rg=random.Random(1000*gi+seed)
        tabs={c:[rg.uniform(.1,.9) for _ in range(2**len([a for a,b in E if b==c]))] for c in V}
        P,pa=joint(E,tabs);ok=True
        for (x,y) in E:
            Z=[p for p in pa[y] if p!=x]
            if 2*n*cmi(P,x,y,Z)<20:ok=False
        models+=1;allvis+=ok;vis_by_dag.append((gi,ok))
print("models",models,"all edges visible at n=1000:",allvis,round(allvis/models,3))
# ceiling per budget: models where all edges visible AND identifiable at population level
for B in (1,2,3):
    c=0
    for gi,ok in vis_by_dag:
        if not ok:continue
        if size[gi]==1:c+=1;continue
        I,idd=chosen(gi,B);c+=idd
    print("ceiling B",B,"models both all-visible and identified by chosen order:",c,round(c/models,3))
