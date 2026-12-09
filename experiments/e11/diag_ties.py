import json,glob,numpy as np
exec(open('e11_lib.py').read())
R=[]
for f in glob.glob('results/part_*.json'):R+=json.load(open(f))
R.sort(key=lambda r:(r['gi'],r['seed']))
idn={}
def identified(gi,v):
    if (gi,v) in idn:return idn[(gi,v)]
    mem=[j for j in cls[K[gi]] if j!=gi]
    r=all(ik1[j][v]!=ik1[gi][v] for j in mem);idn[(gi,v)]=r;return r
for a in ("BASE_RAND","BASE_CHOSEN","BAYES_RAND","BAYES_CHOSEN"):
    for name,sel in (("vis",lambda r:r['vis']),("all",lambda r:True)):
        rs=[r for r in R if sel(r)]
        idd=[identified(r['gi'],r[a]['v']) for r in rs];ex=[r[a]['exact'] for r in rs]
        n_id=sum(idd);ok_id=sum(e for e,i in zip(ex,idd) if i);n_un=len(rs)-n_id;ok_un=sum(e for e,i in zip(ex,idd) if not i)
        print(a,name,"v identifies truth at population level in",n_id,"of",len(rs),"| exact there",ok_id,round(ok_id/max(n_id,1),3),"| v does NOT identify:",n_un,"exact (tie luck)",ok_un,round(ok_un/max(n_un,1),3))
