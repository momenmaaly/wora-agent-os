import sys,pickle,time
sys.path.insert(0,'/tmp/e7run2')
from run_fix import fixed,composite_candidates,primitive_function,PRIM
P=[primitive_function(n) for n in PRIM]
RNG=range(-20,131)
t=time.time();D={}
for dl,desc,fn in ([(dl,desc,fn) for _,dl,_,desc,_,fn in composite_candidates(P,PRIM)]+[(dl,desc,fn) for desc,dl,fn in fixed()]):
    sig=tuple(fn(x) for x in RNG)
    if sig not in D or (dl,desc)<D[sig]:D[sig]=(dl,desc)
pickle.dump(D,open('/tmp/sigs.pkl','wb'));print(len(D),time.time()-t)
