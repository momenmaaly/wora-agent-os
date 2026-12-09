import json,glob,math,numpy as np
R=[]
for f in sorted(glob.glob('results/part_*.json'),key=lambda x:int(x.split('_')[1])):R+=json.load(open(f))
n=len(R);vis=np.array([r['vis'] for r in R]);ARMS=["BASE_RAND","BASE_CHOSEN","BAYES_RAND","BAYES_CHOSEN"]
print("models",n,"all-visible",int(vis.sum()),"| fallback models",sum(r['fb'] for r in R))
print("GATE interventions per arm and model equal 1 by construction (one v each)")
ex={a:np.array([r[a]['exact'] for r in R]) for a in ARMS}
print("GATE6 BASE_CHOSEN exact: all",int(ex['BASE_CHOSEN'].sum()),round(ex['BASE_CHOSEN'].mean(),4),"| visible",int(ex['BASE_CHOSEN'][vis].sum()),round(ex['BASE_CHOSEN'][vis].mean(),4),"(gate6.py gave 503 / 458 on 2114)")
fl=np.array([np.mean([r['floor_all_u'][u] for u in range(4) if u!=r['BASE_CHOSEN']['v']]) for r in R])
print("noise floor TV (true joint vs 2000 fresh draws), mean over models and non-intervened u:",round(fl.mean(),4))
for a in ARMS:print("reference TV (true graph, same estimator) ",a,round(np.mean([r[a]['ref'] for r in R]),4))
print("--- MEASUREMENTS (prereg 15e8f143) ---")
for a in ARMS:
    sh=np.array([r[a]['shd'] for r in R]);tv=np.array([r[a]['tv'] for r in R])
    print(a,"exact all",round(ex[a].mean(),4),"vis",round(ex[a][vis].mean(),4),"| SHD all",round(sh.mean(),3),"vis",round(sh[vis].mean(),3),"| TV all",round(tv.mean(),4),"vis",round(tv[vis].mean(),4),"| ref",round(np.mean([r[a]['ref'] for r in R]),4))
def mcn(a,b,mask):
    x=ex[a][mask];y=ex[b][mask];n10=int((x&~y).sum());n01=int((~x&y).sum());m=n10+n01
    p=min(1,2*sum(math.comb(m,k) for k in range(0,min(n10,n01)+1))/2**m) if m else 1.0
    return n10,n01,p
for a,b in (("BASE_CHOSEN","BASE_RAND"),("BAYES_CHOSEN","BASE_CHOSEN"),("BAYES_CHOSEN","BAYES_RAND"),("BAYES_RAND","BASE_RAND")):
    for name,mask in (("vis",vis),("all",np.ones(n,bool))):
        n10,n01,p=mcn(a,b,mask);print("paired",a,"minus",b,name,"diff",round(ex[a][mask].mean()-ex[b][mask].mean(),4),"only-first",n10,"only-second",n01,"McNemar exact p",round(p,5))
for A,B in (("BAYES_CHOSEN","BASE_CHOSEN"),("BAYES_RAND","BASE_RAND")):
    m=np.array([r[B]['undir'] for r in R])
    print("held-out TV on models where",B,"has undirected edges (",int(m.sum()),"):",A,round(np.mean([R[i][A]['tv'] for i in np.where(m)[0]]),4),B,round(np.mean([R[i][B]['tv'] for i in np.where(m)[0]]),4))
print("intervention variable counts (BASE_CHOSEN):",np.bincount([r['BASE_CHOSEN']['v'] for r in R],minlength=4).tolist(),"(BAYES_CHOSEN):",np.bincount([r['BAYES_CHOSEN']['v'] for r in R],minlength=4).tolist())
print("BAYES_CHOSEN v equals BASE_CHOSEN v in",round(np.mean([r['BAYES_CHOSEN']['v']==r['BASE_CHOSEN']['v'] for r in R]),3))
