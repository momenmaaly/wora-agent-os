import itertools,random,math,numpy as np
exec(open("e11_lib.py").read())
print("STATE INDEX MAPPING: index = 8*s0 + 4*s1 + 2*s2 + s3, i.e. itertools.product((0,1),repeat=4) order.")
print("The joint P has shape (2,2,2,2) indexed [s0,s1,s2,s3]; P.reshape(-1) gives the index above.")
for i,s in enumerate(itertools.product((0,1),repeat=4)):print("  index %2d -> s0=%d s1=%d s2=%d s3=%d"%(i,s[0],s[1],s[2],s[3]))
print()
print("TABLE DRAW ORDER: rg=random.Random(1000*gi+s); then for c in V = 0,1,2,3, draw 2**len(pa[c]) uniforms")
print("with rg.uniform(0.1,0.9), consumed in configuration-index order k = 0 .. 2**len(pa[c])-1, where k's bits")
print("are the parents in sorted(pa[c]) order with the first (lowest-numbered) parent as the most significant bit.")
print()
for gi in range(10):
    E=dags[gi]
    print("gi=%d edges=%s"%(gi,sorted(E)))
    for s in (1,2):
        rg=random.Random(1000*gi+s)
        tabs={c:[rg.uniform(.1,.9) for _ in range(2**len([a for a,b in E if b==c]))] for c in V}
        P,pa=joint(E,tabs)
        print("  model gi=%d s=%d  pa=%s"%(gi,s,{c:pa[c] for c in V}))
        for c in V:
            pcs=pa[c];k=len(pcs)
            if k==0:print("    node %d: 1 uniform, index 0 = (no parents)"%c)
            else:
                print("    node %d: %d uniforms, index bits over %s"%(c,2**k,pcs))
                for idx in range(2**k):
                    bits=[(idx>>(k-1-j))&1 for j in range(k)]
                    print("      k=%d -> %s"%(idx,dict(zip(pcs,bits))))
            print("      draws: %s"%["%.6f"%v for v in tabs[c]])
        ok=True
        for (x,y) in E:
            Z=[p for p in pa[y] if p!=x];v=cmi(P,x,y,Z);ps=v>=0.010;ok=ok and ps
            print("    edge %d->%d  Z=%s  cmi_nats=%.6f  2*n*cmi=%.3f  pass(cmi>=0.010)=%s"%(x,y,Z,v,2*1000*v,ps))
        print("    ALL_VISIBLE=%s"%ok)
