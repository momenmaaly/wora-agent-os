import sys,os,json,time,math
exec(open('e11_lib.py').read())
from math import lgamma
STATES=np.array(list(itertools.product((0,1),repeat=4)))
NS=len(dags);DAGI={E:i for i,E in enumerate(dags)}
# mask per node: bit a set if a is parent
M=np.zeros((NS,4),dtype=int)
for g,E in enumerate(dags):
    for a,b in E:M[g,b]|=1<<a
TOPO=[]
for E in dags:
    ind={v:0 for v in V}
    for a,b in E:ind[b]+=1
    order=[];q=[v for v in V if ind[v]==0]
    while q:
        v=q.pop(0);order.append(v)
        for a,b in E:
            if a==v:
                ind[b]-=1
                if ind[b]==0:q.append(b)
    TOPO.append(order)
W=np.zeros((16,4),dtype=int)
for m in range(16):
    k=0
    for a in range(4):
        if m>>a&1:W[m,a]=1<<k;k+=1
NQ=[2**bin(m).count('1') for m in range(16)]
CFG=[STATES@W[m] for m in range(16)]
XC=[STATES[:,c] for c in range(4)]
NMAX=3001
LGK={q:np.array([lgamma(1/(2*q)+n) for n in range(NMAX)]) for q in (1,2,4,8)}
LGJ={q:np.array([lgamma(1/q+n) for n in range(NMAX)]) for q in (1,2,4,8)}
LG0K={q:lgamma(1/(2*q)) for q in (1,2,4,8)};LG0J={q:lgamma(1/q) for q in (1,2,4,8)}
MARG=[]
for u in range(4):
    A=np.zeros((16,8))
    oth=[w for w in V if w!=u]
    for i,s in enumerate(STATES):A[i,s[oth[0]]*4+s[oth[1]]*2+s[oth[2]]]=1
    MARG.append(A)
def counts(D,c,m):
    # D: (B,n,4) -> (B,q,2)
    B,n,_=D.shape;q=NQ[m]
    cfg=D@W[m];idx=np.arange(B)[:,None]*(q*2)+cfg*2+D[:,:,c]
    return np.bincount(idx.ravel(),minlength=B*q*2).reshape(B,q,2)
def allcounts(D):
    return {(c,m):counts(D,c,m) for c in range(4) for m in range(16) if not (m>>c&1)}
def local_from(N):
    B=next(iter(N.values())).shape[0];L=np.full((B,4,16),-1e18)
    for (c,m),n in N.items():
        q=NQ[m];nj=n.sum(2)
        s=(LG0J[q]-LGJ[q][nj]).sum(1)+(LGK[q][n]-LG0K[q]).sum((1,2))
        L[:,c,m]=s
    return L
def dag_scores(L):  # L (B,4,16) -> (B,543)
    return sum(L[:,c,:][:,M[:,c]] for c in range(4))
def post(sc):
    p=np.exp(sc-sc.max(-1,keepdims=True));return p/p.sum(-1,keepdims=True)
def entropy(p):
    q=np.where(p>0,p,1);return -(p*np.log(q)).sum(-1)
def theta_hat(Nc):
    # dict (c,m)->(q,2) counts -> Pc[c,m,state]
    Pc=np.zeros((4,16,16))
    for (c,m),n in Nc.items():
        th=(n[:,1]+1)/(n.sum(1)+2)
        t=th[CFG[m]];Pc[c,m]=np.where(XC[c]==1,t,1-t)
    return Pc
def pred(Pc,u,rows):
    pr=0.5*np.ones((len(rows),16))
    for c in range(4):
        if c==u:continue
        pr=pr*Pc[c][M[rows,c]]
    return pr@MARG[u]
def status(Eset,Uset,x,y):
    if (x,y) in Eset:return 1
    if (y,x) in Eset:return 2
    if frozenset((x,y)) in Uset:return 3
    return 0
def shd(truth,Dr,U):
    return sum(status(truth,set(),x,y)!=status(Dr,U,x,y) for x,y in PAIRS)
def run_model(gi,seed):
    E=dags[gi];rg=random.Random(1000*gi+seed)
    tabs={c:[rg.uniform(.1,.9) for _ in range(2**len([a for a,b in E if b==c]))] for c in V}
    P,pa=joint(E,tabs)
    vis=all(2*1000*cmi(P,x,y,[p for p in pa[y] if p!=x])>=20 for (x,y) in E)
    flat=P.reshape(-1)/P.sum()
    D=STATES[np.random.RandomState(1000*gi+seed+7).choice(16,size=1000,p=flat)]
    def Qdo(v):
        Q=np.zeros(16)
        for i,s in enumerate(STATES):
            p=0.5
            for c in V:
                if c==v:continue
                cfg=0
                for a in pa[c]:cfg=cfg*2+s[a]
                q=tabs[c][cfg];p*=q if s[c] else 1-q
            Q[i]=p
        return Q/Q.sum()
    Qs={v:Qdo(v) for v in V}
    def intdata(v):return STATES[np.random.RandomState(1000*gi+seed+11+100000*v).choice(16,size=1000,p=Qs[v])]
    Dr,U,k=base_obs(D)
    vb,fb=chosen_v(Dr,U,k)
    vr=int(np.random.RandomState(1000*gi+seed+19).randint(4))
    No=allcounts(D[None]);Lo=local_from(No)
    sc_obs=dag_scores(Lo)[0];po=post(sc_obs)
    rs=np.random.RandomState(1000*gi+seed+17)
    ent={}
    for v in V:
        gs=rs.choice(NS,size=30,p=po);sim=np.zeros((30,1000,4),dtype=int)
        for b,g in enumerate(gs):
            for c in TOPO[g]:
                if c==v:sim[b,:,c]=(rs.random_sample(1000)<0.5).astype(int);continue
                m=M[g,c];n=No[(c,m)][0];th=rs.beta(1/(2*NQ[m])+n[:,1],1/(2*NQ[m])+n[:,0])
                cfg=sim[b]@W[m];sim[b,:,c]=(rs.random_sample(1000)<th[cfg]).astype(int)
        Ni=allcounts(sim);
        Lsim=np.full((30,4,16),-1e18)
        for (c,m),n in Ni.items():
            q=NQ[m];tot=n+No[(c,m)] if c!=v else np.repeat(No[(c,m)],30,0)
            nj=tot.sum(2);Lsim[:,c,m]=(LG0J[q]-LGJ[q][nj]).sum(1)+(LGK[q][tot]-LG0K[q]).sum((1,2))
        ps=post(dag_scores(Lsim));ent[v]=entropy(ps).mean()
    mn=min(ent.values());vc=min(v for v in V if ent[v]<=mn+1e-12)
    out={"gi":gi,"seed":seed,"vis":bool(vis),"fb":bool(fb)}
    def noise():
        pass
    cache={}
    def finish(arm,v,kind):
        Di=intdata(v);Ni=allcounts(Di[None])
        # posterior: obs counts for all nodes, int counts for c!=v
        L=np.full((1,4,16),-1e18);Npool={}
        for (c,m),n in No.items():
            tot=n+Ni[(c,m)] if c!=v else n
            Npool[(c,m)]=tot
            q=NQ[m];nj=tot.sum(2);L[:,c,m]=(LG0J[q]-LGJ[q][nj]).sum(1)+(LGK[q][tot]-LG0K[q]).sum((1,2))
        sc=dag_scores(L)[0];pp=post(sc[None])[0]
        Pc=theta_hat({key:val[0] for key,val in Npool.items()})
        if kind=="bayes":
            ok_ids=np.where(sc>=sc.max()-1e-9)[0];g=int(ok_ids[0])
            Dr2=set(dags[g]);U2=set()
        else:
            Dr1,U1=after_int(Dr,U,Di,v);Dr2,U2=Dr1,U1
            sk=set(frozenset(e) for e in Dr2)|set(U2)
            g=None
            for j,Ej in enumerate(dags):
                if frozenset(frozenset(e) for e in Ej)==frozenset(sk) and Dr2<=set(Ej) and key(Ej)[1]==k[1]:g=j;break
            if g is None:g=DAGI[frozenset()]
        res={"exact":bool((not U2) and Dr2==set(E)),"shd":int(shd(set(E),Dr2,U2)),"v":int(v),"undir":bool(U2)}
        tvs=[];refs=[]
        for u in V:
            if u==v:continue
            emp=np.bincount(np.random.RandomState(1000*gi+seed+13+100000*u).choice(16,size=2000,p=Qs[u]),minlength=16)/2000@MARG[u]
            if kind=="bayes":pr=pp@pred(Pc,u,np.arange(NS))
            else:pr=pred(Pc,u,np.array([g]))[0]
            ref=pred(Pc,u,np.array([gi]))[0]
            tvs.append(0.5*abs(pr-emp).sum());refs.append(0.5*abs(ref-emp).sum())
        res["tv"]=float(np.mean(tvs));res["ref"]=float(np.mean(refs))
        return res
    out["BASE_RAND"]=finish("BASE_RAND",vr,"base")
    out["BASE_CHOSEN"]=finish("BASE_CHOSEN",vb,"base")
    out["BAYES_RAND"]=finish("BAYES_RAND",vr,"bayes")
    out["BAYES_CHOSEN"]=finish("BAYES_CHOSEN",vc,"bayes")
    fl=[]
    for u in V:
        Qu=Qs[u]  # floor uses do(u): exact true marginal vs empirical
        emp=np.bincount(np.random.RandomState(1000*gi+seed+13+100000*u).choice(16,size=2000,p=Qu),minlength=16)/2000@MARG[u]
        fl.append(0.5*abs(Qu@MARG[u]-emp).sum())
    out["floor_all_u"]=fl
    return out
if __name__=="__main__":
    a,b=int(sys.argv[1]),int(sys.argv[2]);os.makedirs('results',exist_ok=True)
    fn=f'results/part_{a}_{b}.json'
    if os.path.exists(fn):print("exists",fn);sys.exit(0)
    t=time.time();res=[]
    idx=[(gi,s) for gi in range(NS) for s in range(1,11)][a:b]
    for gi,s in idx:res.append(run_model(gi,s))
    json.dump(res,open(fn,'w'));print(fn,len(res),round(time.time()-t,1),"s")
