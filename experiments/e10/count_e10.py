import pickle,statistics
D=pickle.load(open('/tmp/sigs.pkl','rb'));RNG=range(-20,131);IDX={x:i for i,x in enumerate(RNG)}
FAM={"x%9":(lambda x:x%9,range(0,5),range(4,9),range(9,14)),
"x%7":(lambda x:x%7,range(0,4),range(3,7),range(7,11)),
"x%5":(lambda x:x%5,range(0,3),range(2,5),range(5,9)),
"2*(x%9)+1":(lambda x:2*(x%9)+1,range(0,5),range(4,9),range(9,14)),
"3*(x%9)+2":(lambda x:3*(x%9)+2,range(0,5),range(4,9),range(9,14))}
DS=[-3,-2,-1,1,2,3]
for name,(f,A,B,C) in FAM.items():
    Pt=sorted(set(A)|set(B));pi=[IDX[x] for x in Pt];ci=[IDX[x] for x in C]
    y=tuple(f(x) for x in Pt);yc=tuple(f(x) for x in C)
    vecs={s:(tuple(s[i] for i in pi),tuple(s[i] for i in ci),k) for s,k in D.items()}
    exact={}
    for s,(v,c,k) in vecs.items():exact.setdefault(v,[]).append(s)
    # e<=1 index: mask each position
    mask=[{} for _ in Pt]
    for s,(v,c,k) in vecs.items():
        for j in range(len(Pt)):
            mask[j].setdefault(v[:j]+v[j+1:],[]).append(s)
    clean=exact.get(y,[]);cleanC=[s for s in clean if vecs[s][1]==yc]
    pickc=min(clean,key=lambda s:vecs[s][2]);
    print(name,"points",len(Pt),"clean exact fits (distinct fns)",len(clean),"C-correct among them",len(cleanC),"clean pick C-correct",vecs[pickc][1]==yc)
    n_cases=0;n_exact=0;n_empty=0;n_exact_C=0;pickC=0;e1sizes=[];fstar_unique_e1=0;fstar_in_exact=0;e0pick_wrong=0
    for j in range(len(Pt)):
        for d in DS:
            yy=list(y);yy[j]+=d;yy=tuple(yy);n_cases+=1
            ex=exact.get(yy,[])
            if ex:
                n_exact+=1;pk=min(ex,key=lambda s:vecs[s][2]);pickC+=vecs[pk][1]==yc
                n_exact_C+=any(vecs[s][1]==yc for s in ex)
            else:n_empty+=1
            fstar_in_exact+=any(vecs[s][1]==yc and vecs[s][0]==y for s in ex)
            # functions with <=1 mismatch on corrupted data
            e1=set(exact.get(yy,[]))
            for jj in range(len(Pt)):e1|=set(mask[jj].get(yy[:jj]+yy[jj+1:],[]))
            e1sizes.append(len(e1))
    print("  single-label corruptions",n_cases,"| exact fit still exists (undetectable by consistency):",n_exact,"empty (detectable):",n_empty,"| picked exact fit C-correct:",pickC,"| any C-correct in exact set:",n_exact_C,"| median size of <=1-mismatch set",statistics.median(e1sizes),"min",min(e1sizes),"max",max(e1sizes))
