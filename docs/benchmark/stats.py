import json, statistics as st
from raw import G
M = ['ours','minTotal','midpoint']
rows=[]
for g,c,ppl,*picks in G:
    r={'g':g,'cuisine':c,'people':ppl}
    for m,(name,t) in zip(M,picks):
        r[m]={'name':name,'times':t,'longest':max(t),'total':sum(t),'spread':max(t)-min(t),'over45':sum(x>45 for x in t),'over60':sum(x>60 for x in t)}
    rows.append(r)
json.dump(rows,open('results.json','w'),ensure_ascii=False,indent=1)
def avg(m,k): return st.mean(r[m][k] for r in rows)
for m in M: print(m, {k:round(avg(m,k),1) for k in ['longest','total','spread']}, 'over45', sum(r[m]['over45'] for r in rows),'over60', sum(r[m]['over60'] for r in rows))
for b in ['midpoint','minTotal']:
    d=[r[b]['longest']-r['ours']['longest'] for r in rows]
    print(b,'longest saved avg',round(st.mean(d),1),'max',round(max(d),1),'better',sum(x>0.5 for x in d),'equal',sum(abs(x)<=0.5 for x in d),'worse',sum(x<-0.5 for x in d))
    dt=[r['ours']['total']-r[b]['total'] for r in rows]; print('  ours extra total avg',round(st.mean(dt),1))
    ds=[r[b]['spread']-r['ours']['spread'] for r in rows]; print('  spread reduced avg',round(st.mean(ds),1))
