import sys,hashlib,json
sys.path.insert(0,'/tmp/e7run2')
from run_fix import fixed,composite_candidates,primitive_function,PRIM
P=[primitive_function(n) for n in PRIM]
CAND=[(dl,desc,fn) for _,dl,_,desc,_,fn in composite_candidates(P,PRIM)]+[(dl,desc,fn) for desc,dl,fn in fixed()]
print("space",len(CAND))
FAM={"x%9":(lambda x:x%9,range(0,5),range(4,9),range(9,14)),
"x%7":(lambda x:x%7,range(0,4),range(3,7),range(7,11)),
"x%5":(lambda x:x%5,range(0,3),range(2,5),range(5,9)),
"2*(x%9)+1":(lambda x:2*(x%9)+1,range(0,5),range(4,9),range(9,14)),
"3*(x%9)+2":(lambda x:3*(x%9)+2,range(0,5),range(4,9),range(9,14))}
PROBE=list(range(-20,0))+list(range(14,131))
def fits(f,xs):
    xs=list(xs);ys=[f(x) for x in xs];out={}
    for dl,desc,fn in CAND:
        if all(fn(x)==y for x,y in zip(xs,ys)):
            sig=tuple(fn(x) for x in range(-20,131))
            if sig not in out or (dl,desc)<out[sig][:2]:out[sig]=(dl,desc)
    return out
IDX={x:i for i,x in enumerate(range(-20,131))}
def pv(sig):return tuple(sig[IDX[x]] for x in PROBE)
l1=lambda a,b:sum(abs(i-j) for i,j in zip(a,b))
for name,(f,A,B,C) in FAM.items():
    fa,fb,fc=fits(f,A),fits(f,B),fits(f,C)
    surv=[s for s in fa if s in fb]
    corr=[s for s in surv if s in fc]
    key=lambda s:fa[s]
    pick=min(fa,key=key)
    inpick=pick in fb
    print(name,"A",len(fa),"B",len(fb),"surv",len(surv),"C-correct",len(corr),"pick in surv",inpick,"probe∩blocks",len(set(PROBE)&(set(A)|set(B)|set(C))))
    if not inpick: print("  PICK NOT A SURVIVOR; using pick over A as given"); 
    pvs={s:pv(s) for s in surv}
    distinct=len(set(pvs.values()))
    print("  distinct probe vectors among survivors",distinct,"correct differs from pick on probe:",[pvs[c]!=pv(pick) for c in corr])
    order=sorted(surv,key=lambda s:(l1(pvs[s],pv(pick)),key(s)))
    if inpick: order=[pick]+[s for s in order if s!=pick]
    N=len(surv)
    for k in (1,2,3,5,10,N):
        R=order[:k]
        def tot(s):return sum(l1(pvs[s],pvs[t]) for t in R)
        med=min(R,key=lambda s:(tot(s),key(s)))
        print("  k",k,"medoid!=pick",med!=pick,"corr in R",any(c in R for c in corr),"medoid correct",med in corr,"medoid rank in order",order.index(med),"corr rank",[order.index(c) for c in corr])
