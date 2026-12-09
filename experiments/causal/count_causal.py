import itertools,random,math
import numpy as np
V=range(4);PAIRS=list(itertools.combinations(V,2))
def acyclic(E):
    ind={v:0 for v in V}
    for a,b in E:ind[b]+=1
    q=[v for v in V if ind[v]==0];seen=0;E=list(E)
    while q:
        v=q.pop();seen+=1
        for a,b in E:
            if a==v:
                ind[b]-=1
                if ind[b]==0:q.append(b)
    return seen==4
dags=[]
for pat in itertools.product(range(3),repeat=6):
    E=[(p[0],p[1]) if c==1 else (p[1],p[0]) for p,c in zip(PAIRS,pat) if c]
    if acyclic(E):dags.append(frozenset(E))
print("DAGs",len(dags))
def key(E):
    sk=frozenset(frozenset(e) for e in E);vs=set()
    for c in V:
        pa=[a for a,b in E if b==c]
        for a,b in itertools.combinations(sorted(pa),2):
            if frozenset((a,b)) not in sk:vs.add((a,c,b))
    return (sk,frozenset(vs))
def mut(E,i):return frozenset((a,b) for a,b in E if b!=i)
K=[key(E) for E in dags];cls={}
for i,k in enumerate(K):cls.setdefault(k,[]).append(i)
size=[len(cls[k]) for k in K]
print("MEC classes",len(cls),"(a) fraction of DAGs in class>1:",sum(s>1 for s in size)/len(dags),"singleton DAGs",sum(s==1 for s in size))
subs=[frozenset(s) for r in range(1,5) for s in itertools.combinations(V,r)]
def ikey(E,I):return (key(E),tuple(key(mut(E,i)) for i in sorted(I)))
diffs=[];rand_m=[];best_m=[]
for gi,E in enumerate(dags):
    if size[gi]==1:continue
    others=[j for j in cls[K[gi]] if j!=gi]
    ident={}
    for I in subs:
        mine=ikey(E,I);ident[I]=all(ikey(dags[j],I)!=mine for j in others)
    best=min(len(I) for I in subs if ident[I])
    tot=0
    for perm in itertools.permutations(V):
        for t in range(1,5):
            if ident[frozenset(perm[:t])]:tot+=t;break
    r=tot/24;rand_m.append(r);best_m.append(best);diffs.append(r-best)
print("(b) DAGs class>1:",len(diffs),"mean best",round(np.mean(best_m),3),"mean random",round(np.mean(rand_m),3),"mean diff",round(np.mean(diffs),3),"max diff",round(max(diffs),3),"fraction with diff>=0.5",round(np.mean([d>=0.5 for d in diffs]),3))
def dsep(E,x,y,Z):
    anc=set(Z)|{x,y};ch=True
    while ch:
        ch=False
        for a,b in E:
            if b in anc and a not in anc:anc.add(a);ch=True
    adj={v:set() for v in anc}
    for a,b in E:
        if a in anc and b in anc:adj[a].add(b);adj[b].add(a)
    for c in anc:
        pa=[a for a,b in E if b==c and a in anc]
        for a,b in itertools.combinations(pa,2):adj[a].add(b);adj[b].add(a)
    seen={x};st=[x]
    while st:
        v=st.pop()
        for w in adj[v]:
            if w in Z:continue
            if w not in seen:seen.add(w);st.append(w)
    return y not in seen
CRIT={1:6.635,2:9.210,4:13.277}
def gtest(D,x,y,Z):
    zc=0;idx=np.zeros(len(D),dtype=int)
    for z in Z:idx=idx*2+D[:,z]
    nz=2**len(Z);G=0.0
    for s in range(nz):
        m=idx==s;n=m.sum()
        if n==0:continue
        a=D[m,x];b=D[m,y];O=np.array([[np.sum((a==i)&(b==j)) for j in (0,1)] for i in (0,1)],float)
        R=O.sum(1);C=O.sum(0)
        for i in (0,1):
            for j in (0,1):
                e=R[i]*C[j]/n
                if O[i,j]>0 and e>0:G+=2*O[i,j]*math.log(O[i,j]/e)
    return G>CRIT[nz]
def joint(E,tabs):
    pa={c:sorted(a for a,b in E if b==c) for c in V};P=np.zeros((2,)*4)
    for s in itertools.product((0,1),repeat=4):
        p=1.0
        for c in V:
            cfg=0
            for a in pa[c]:cfg=cfg*2+s[a]
            q=tabs[c][cfg];p*=q if s[c] else 1-q
        P[s]=p
    return P,pa
def cmi(P,x,y,Z):
    tot=0.0
    for zs in itertools.product((0,1),repeat=len(Z)):
        sl=[slice(None)]*4
        for z,v in zip(Z,zs):sl[z]=v
        sub=P[tuple(sl)]
        ax=[i for i in V if i not in Z]
        # marginalise others
        other=tuple(a for a in range(len(ax)) if ax[a] not in (x,y))
        sub=sub.sum(axis=other) if other else sub
        if ax.index(x)>ax.index(y):sub=sub.T
        pz=sub.sum()
        if pz<=0:continue
        q=sub/pz;px=q.sum(1);py=q.sum(0)
        for i in (0,1):
            for j in (0,1):
                if q[i,j]>0:tot+=pz*q[i,j]*math.log(q[i,j]/(px[i]*py[j]))
    return tot
res={200:dict(fp=0,fn=0,tests=0,indep=0,dep=0,ev=0,e=0),1000:dict(fp=0,fn=0,tests=0,indep=0,dep=0,ev=0,e=0)}
for gi,E in enumerate(dags):
    for seed in range(1,11):
        rg=random.Random(1000*gi+seed)
        tabs={c:[rg.uniform(.1,.9) for _ in range(2**len([a for a,b in E if b==c]))] for c in V}
        P,pa=joint(E,tabs)
        flat=P.reshape(-1);states=list(itertools.product((0,1),repeat=4))
        for n in (200,1000):
            r=res[n]
            for (x,y) in E:
                Z=[p for p in pa[y] if p!=x];r['e']+=1;r['ev']+=(2*n*cmi(P,x,y,Z)>=20)
            nr=np.random.RandomState(1000*gi+seed+7)
            ix=nr.choice(16,size=n,p=flat/flat.sum());D=np.array([states[i] for i in ix])
            for x,y in PAIRS:
                rest=[v for v in V if v not in (x,y)]
                for k in range(3):
                    for Z in itertools.combinations(rest,k):
                        truth_dep=not dsep(E,x,y,set(Z));rej=gtest(D,x,y,list(Z))
                        r['tests']+=1
                        if truth_dep:r['dep']+=1;r['fn']+=(not rej)
                        else:r['indep']+=1;r['fp']+=rej
for n,r in res.items():
    print("n",n,"edges",r['e'],"visible fraction",round(r['ev']/r['e'],3),"| tests",r['tests'],"true-dep",r['dep'],"true-indep",r['indep'],"| error rate",round((r['fp']+r['fn'])/r['tests'],4),"FP rate among true-indep",round(r['fp']/max(r['indep'],1),4),"FN rate among true-dep",round(r['fn']/max(r['dep'],1),4))
