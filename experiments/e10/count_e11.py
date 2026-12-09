import pickle,sys,statistics
sys.path.insert(0,'/tmp/e7run2')
from gen import F,NAMES,A,B,OUT,FAR
D=pickle.load(open('/tmp/sigs.pkl','rb'));RNG=range(-20,131);IDX={x:i for i,x in enumerate(RNG)}
DS=[-3,-2,-1,1,2,3]
for fam in range(5):
    f=F[fam];Pt=A+B[fam];pi=[IDX[x] for x in Pt];oi=[IDX[x] for x in OUT];fi=[IDX[x] for x in FAR]
    y=tuple(f(x) for x in Pt);yo=tuple(f(x) for x in OUT);yf=tuple(f(x) for x in FAR)
    vec={s:tuple(s[i] for i in pi) for s in D}
    ok=lambda s:tuple(s[i] for i in oi)==yo
    okf=lambda s:tuple(s[i] for i in fi)==yf
    exact={};mask=[{} for _ in Pt]
    for s,v in vec.items():
        exact.setdefault(v,[]).append(s)
        for j in range(len(Pt)):mask[j].setdefault(v[:j]+v[j+1:],[]).append(s)
    clean=exact.get(y,[])
    print(NAMES[fam],"points",len(Pt),"clean exact fits",len(clean),"clean pick correct on OUT:",all(ok(s) for s in clean),"FAR:",all(okf(s) for s in clean))
    cnt={"empty":0,"nonempty":0};ne_ok=0;ne_n=0;fb_ok=0;fb_n=0;fb_sizes=[];fb_unique=0;fbfar=0;ne_far=0
    per_pos={}
    for j in range(len(Pt)):
        for d in DS:
            yy=list(y);yy[j]+=d;yy=tuple(yy)
            ex=exact.get(yy,[])
            if ex:
                cnt["nonempty"]+=1;pk=min(ex,key=lambda s:D[s]);ne_n+=1;ne_ok+=ok(pk);ne_far+=okf(pk)
                per_pos.setdefault(j,[0,0])[1]+=1
            else:
                cnt["empty"]+=1
                e1=set()
                for jj in range(len(Pt)):e1|=set(mask[jj].get(yy[:jj]+yy[jj+1:],[]))
                fb_sizes.append(len(e1))
                pk=min(e1,key=lambda s:D[s]) if e1 else None
                fb_n+=1;fb_ok+=bool(pk and ok(pk));fbfar+=bool(pk and okf(pk))
                per_pos.setdefault(j,[0,0])[0]+=1
    print("  corruptions",cnt["empty"]+cnt["nonempty"],"| empty exact set (detectable):",cnt["empty"],"| nonempty (undetectable):",cnt["nonempty"],"-> pick correct on OUT in",ne_ok,"of",ne_n,"(FAR",ne_far,")")
    print("  empty cases: E7's (errors,dl,desc) fallback pick correct on OUT in",fb_ok,"of",fb_n,"(FAR",fbfar,") ; <=1-mismatch set size median",statistics.median(fb_sizes) if fb_sizes else None,"min",min(fb_sizes) if fb_sizes else None,"max",max(fb_sizes) if fb_sizes else None)
    print("  nonempty cases by corrupted position (empty, nonempty):",{Pt[j]:tuple(v) for j,v in sorted(per_pos.items())})
