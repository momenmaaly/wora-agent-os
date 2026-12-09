import json,glob,numpy as np
U=[]
for f in glob.glob('uniq/uniq_*.json'):U+=json.load(open(f))
U.sort(key=lambda r:(r['gi'],r['seed']))
R={(r['gi'],r['seed']):r for r in json.load(open('e11_results_all.json'))}
vis=np.array([r['vis'] for r in U])
print("models",len(U),"all-visible",int(vis.sum()))
for arm in ("BAYES_RAND","BAYES_CHOSEN"):
    nt=np.array([r[arm]['n_tied'] for r in U]);ti=np.array([r[arm]['true_in_tied'] for r in U])
    st=np.array([r[arm]['strict_exact'] for r in U]);head=np.array([R[(r['gi'],r['seed'])][arm]['exact'] for r in U])
    for nm,m in (("all",np.ones(len(U),bool)),("vis",vis)):
        print(arm,nm,"| non-unique MAP:",int((nt[m]>1).sum()),"of",int(m.sum()),"=",round((nt[m]>1).mean(),4),
              "| true DAG among the tied MAPs:",int(ti[m].sum()),"=",round(ti[m].mean(),4),
              "| strict exact (non-unique counts as miss):",int(st[m].sum()),"=",round(st[m].mean(),4),
              "| headline exact:",int(head[m].sum()),"=",round(head[m].mean(),4),
              "| tie-luck share of headline:",round((head[m].mean()-st[m].mean()),4))
    print(arm,"mean number of tied MAP DAGs",round(nt.mean(),3),"max",int(nt.max()))
