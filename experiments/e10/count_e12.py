import pickle,sys,itertools
import numpy as np
sys.path.insert(0,'/tmp/e7run2')
from gen import F,NAMES,A,B,OUT,FAR
D=pickle.load(open('/tmp/sigs.pkl','rb'));RNG=range(-20,131);IDX={x:i for i,x in enumerate(RNG)}
sigs=list(D.keys());S=np.array(sigs,dtype=np.int64)
keys=[D[s] for s in sigs]
order=sorted(range(len(sigs)),key=lambda i:keys[i]);rank=np.empty(len(sigs),dtype=np.int64);rank[order]=np.arange(len(sigs))
DS=[-3,-2,-1,1,2,3]
for fam in range(5):
    f=F[fam];Pt=A+B[fam];pi=[IDX[x] for x in Pt];oi=[IDX[x] for x in OUT];fi=[IDX[x] for x in FAR]
    V=S[:,pi];y=np.array([f(x) for x in Pt]);yo=np.array([f(x) for x in OUT]);yf=np.array([f(x) for x in FAR])
    okO=(S[:,oi]==yo).all(1);okF=(S[:,fi]==yf).all(1)
    n=0;empty=0;detect_e=[];pk_ok=0;pk_far=0;ge=0;e_hist={};unique=0;fstar_min=0;wrong_better=0
    for j1,j2 in itertools.combinations(range(len(Pt)),2):
        for d1 in DS:
            for d2 in DS:
                yy=y.copy();yy[j1]+=d1;yy[j2]+=d2;n+=1
                e=(V!=yy).sum(1);m=e.min()
                e_hist[m]=e_hist.get(m,0)+1
                if m==0:continue
                empty+=1
                cand=np.where(e==m)[0];pk=cand[np.argmin(rank[cand])]
                pk_ok+=bool(okO[pk]);pk_far+=bool(okF[pk])
                if m<2:wrong_better+=1
    print(NAMES[fam],"two-label corruptions",n,"| min errors histogram (0 = exact fit exists, undetectable):",dict(sorted(e_hist.items())),"| detectable",empty,"| (e,dl,desc) pick correct on OUT:",pk_ok,"FAR:",pk_far,"| cases where some function beats the true one (min errors <2):",wrong_better)
