import sys,os,json,glob
_g={'__name__':'e11mod'}
exec(compile(open('run_e11.py').read(),'run_e11.py','exec'),_g)
_g.pop('__name__',None)
globals().update(_g)
SAVED={}
for f in glob.glob('results/part_*.json'):
    for r in json.load(open(f)):SAVED[(r['gi'],r['seed'])]=r
def model_data(gi,seed):
    E=dags[gi];rg=random.Random(1000*gi+seed)
    tabs={c:[rg.uniform(.1,.9) for _ in range(2**len([a for a,b in E if b==c]))] for c in V}
    P,pa=joint(E,tabs);flat=P.reshape(-1)/P.sum()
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
    return D,Qdo
def strict(gi,seed,v):
    D,Qdo=model_data(gi,seed)
    Di=STATES[np.random.RandomState(1000*gi+seed+11+100000*v).choice(16,size=1000,p=Qdo(v))]
    No=allcounts(D[None]);Ni=allcounts(Di[None])
    L=np.full((1,4,16),-1e18)
    for (c,m),n in No.items():
        tot=n+Ni[(c,m)] if c!=v else n
        q=NQ[m];nj=tot.sum(2);L[:,c,m]=(LG0J[q]-LGJ[q][nj]).sum(1)+(LGK[q][tot]-LG0K[q]).sum((1,2))
    sc=dag_scores(L)[0];ok=np.where(sc>=sc.max()-1e-9)[0]
    return {"n_tied":int(len(ok)),"true_in_tied":bool(gi in set(ok.tolist())),"strict_exact":bool(len(ok)==1 and ok[0]==gi)}
if __name__=="__main__":
    a,b=int(sys.argv[1]),int(sys.argv[2])
    fn=f'uniq/uniq_{a}_{b}.json'
    if os.path.exists(fn):print("exists",fn);sys.exit(0)
    os.makedirs('uniq',exist_ok=True)
    out=[]
    idx=[(gi,s) for gi in range(NS) for s in range(1,11)][a:b]
    for gi,s in idx:
        r=SAVED[(gi,s)];e={"gi":gi,"seed":s,"vis":r['vis']}
        for arm in ("BAYES_RAND","BAYES_CHOSEN"):
            e[arm]=strict(gi,s,r[arm]['v'])
        out.append(e)
    json.dump(out,open(fn,'w'));print(fn,len(out))
