import sys,random,json
sys.path.insert(0,'/tmp/e7run2')
from run_fix import fixed,composite_candidates,primitive_function,PRIM,pilot
P=[primitive_function(n) for n in PRIM]
CAND=[(dl,desc,fn) for _,dl,_,desc,_,fn in composite_candidates(P,PRIM)]+[(dl,desc,fn) for desc,dl,fn in fixed()]
FAM={"x%9":(lambda x:x%9,range(0,5),range(4,9),range(9,14),59),
"x%7":(lambda x:x%7,range(0,4),range(3,7),range(7,11),87),
"x%5":(lambda x:x%5,range(0,3),range(2,5),range(5,9),139),
"2*(x%9)+1":(lambda x:2*(x%9)+1,range(0,5),range(4,9),range(9,14),76),
"3*(x%9)+2":(lambda x:3*(x%9)+2,range(0,5),range(4,9),range(9,14),47)}
PROBE=list(range(-20,0))+list(range(14,131))
IDX={x:i for i,x in enumerate(range(-20,131))}
def fits(f,xs):
    xs=list(xs);ys=[f(x) for x in xs];out={}
    for dl,desc,fn in CAND:
        if all(fn(x)==y for x,y in zip(xs,ys)):
            sig=tuple(fn(x) for x in range(-20,131))
            if sig not in out or (dl,desc)<out[sig][:2]:out[sig]=(dl,desc)
    return out
pv=lambda s:tuple(s[IDX[x]] for x in PROBE)
l1=lambda a,b:sum(abs(i-j) for i,j in zip(a,b))
KS=(1,2,3,5,10,'N')
def medoid(R,pvs,key):
    return min(R,key=lambda s:(sum(l1(pvs[s],pvs[t]) for t in R),key(s)))
ok=True
pvl=pilot();pooled=sum(pvl)/3
print("GATE pilot",pvl,pooled,pooled>=0.90);ok&=pooled>=0.90
D={}
for name,(f,A,B,C,Nexp) in FAM.items():
    fa,fb,fc=fits(f,A),fits(f,B),fits(f,C)
    jt=fits(f,list(A)+list(B))
    surv=[s for s in fa if s in fb];corr=[s for s in surv if s in fc]
    key=lambda s,fa=fa:fa[s];pick=min(fa,key=key);pvs={s:pv(s) for s in surv}
    order=[pick]+sorted([s for s in surv if s!=pick],key=lambda s:(l1(pvs[s],pvs[pick]),key(s)))
    inter=len(set(PROBE)&(set(A)|set(B)|set(C)))
    c0=corr[0]
    print("GATE",name,"surv",len(surv),"expected",Nexp,"C-correct",len(corr),"C exact fits",len(fc),"C out-vectors",len(set(pv(s) for s in fc)),"probe∩blocks",inter,"corr probe differs from pick",pvs[c0]!=pvs[pick],"joint set==A∩B",set(jt)==set(surv))
    ok&=(len(surv)==Nexp and len(corr)==1 and inter==0 and pvs[c0]!=pvs[pick] and set(jt)==set(surv))
    N=len(surv);D[name]=(surv,corr,pick,pvs,order,key,N)
    prev=None;rng=random.Random(0)
    for k in KS:
        kk=N if k=='N' else k;R=order[:kk]
        if prev is not None and not set(prev)<=set(R):print("GATE nesting broken",name,k);ok=False
        prev=R;m=medoid(R,pvs,key)
        out=[s for s in order if s not in R and s not in corr]
        if k=='N':diff='n/a'
        elif kk==1:diff='n/a'
        else:
            kc=c0 in R;fill=rng.sample(out,min(kk-1-(1 if kc else 0),len(out))) if out else []
            Pd=[pick]+([c0] if kc else [])+fill;diff=len(set(Pd)^set(R))//2
        print("GATE",name,"k",k,"med!=pick",m!=pick,"corr in R",c0 in R,"padded set-diff",diff)
    mN=medoid(order,pvs,key);print("GATE",name,"joint medoid==clean_N medoid",medoid(list(order),{s:pv(s) for s in jt},key)==mN and set(jt)==set(order))
print("GATE HOLD" if ok else "GATE FAIL")
if not ok:sys.exit(1)
print("ARMS derived, confirmed by run (harness consistency check, not a measurement)")
for k in KS:
    row=[]
    for name,(surv,corr,pick,pvs,order,key,N) in D.items():
        kk=N if k=='N' else k;R=order[:kk];m=medoid(R,pvs,key)
        row.append((m in corr,corr[0] in R))
    print("clean_k",k,"solved",sum(r[0] for r in row),"of 5; correct in R_k:",sum(r[1] for r in row),"of 5; pick correct:",sum(D[n][2] in D[n][1] for n in D))
for k in KS:
    print("null_k",k,[round((N if k=='N' else k)/N,4) for (_,_,_,_,_,_,N) in D.values()])
print("padded: void" if all(corr[0] not in order[:k] for k in (2,3,5,10) for (_,corr,_,_,order,_,_) in D.values()) else "padded: informative families exist")
