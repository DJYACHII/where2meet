import json, matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib import font_manager as fm
from matplotlib.path import Path
from matplotlib.patches import PathPatch
import numpy as np
f='/System/Library/Fonts/Hiragino Sans GB.ttc'; fm.fontManager.addfont(f); plt.rcParams['font.family']=fm.FontProperties(fname=f).get_name()
Z=json.load(open('zones.json')); P=json.load(open('places.json')); R=json.load(open('results.json')); B=json.load(open('../2026-12-24/results.json'))
INK,MUTED,V='#151a2d','#667085','#4f46e5'; C=['#7c3aed','#f97316','#0891b2','#d946ef']
fig=plt.figure(figsize=(12,6.2),dpi=170,facecolor='white')
def zone(ax,g,title):
    row=next(r for r in B if r['g']==g); rings=[Z[f'{n}|transit|45']['rings'] for n in row['people']]
    inside=None; xs=np.linspace(121.28,121.66,420); ys=np.linspace(31.08,31.36,360); X,Y=np.meshgrid(xs,ys); pts=np.c_[X.ravel(),Y.ravel()]
    for i,(n,r) in enumerate(zip(row['people'],rings)):
        m=np.zeros(len(pts),bool)
        for poly in r:
            q=Path(poly[0]).contains_points(pts)
            for h in poly[1:]: q&=~Path(h).contains_points(pts)
            m|=q; ax.add_patch(PathPatch(Path(poly[0]),fc='none',ec=C[i],lw=1.1,alpha=.9))
        inside=m if inside is None else inside&m; x,y=Z[f'{n}|transit|45']['point']; ax.plot(x,y,'o',ms=9,color=C[i],mec='white',mew=1.6,zorder=5); ax.annotate(n,(x,y),xytext=(7,6),textcoords='offset points',fontsize=9.5,color=C[i],weight='bold')
    ax.contourf(X,Y,inside.reshape(X.shape).astype(float),levels=[.5,1.5],colors=[V],alpha=.35)
    x,y=P[row['ours']['name']]; ax.plot(x,y,'*',ms=17,color='#ff6b5a',mec='white',mew=1.2,zorder=6); ax.set_aspect(1/np.cos(np.radians(31.2)))
    ax.set_title(title,loc='left',fontsize=11.5,color=INK,pad=7); ax.set_xticks([]); ax.set_yticks([]); [s.set_color('#e6e8f2') for s in ax.spines.values()]; ax.autoscale_view()
zone(fig.add_axes([.02,.12,.38,.72]),1,'第 1 组：有共同区域（紫色），★ 为约在哪选的店')
ax=fig.add_axes([.63,.12,.35,.72]); G=R['groups']
for i,g in enumerate(G):
    y=len(G)-1-i; ok=g['km2']>0; ax.barh(y,g['ours']['longest'],color=V if ok else '#c9cede',height=.62); ax.text(max(g['ours']['longest'],45)+1.5,y,f"{g['ours']['longest']:.1f}  "+(f"共同区域 {g['km2']:.0f} 平方公里" if ok else '无共同区域'),va='center',fontsize=9,color=INK if ok else MUTED)
ax.axvline(45,color='#ff6b5a',lw=1.6,ls=(0,(4,3))); ax.text(45.5,len(G)-.35,'45 分钟',color='#d9402f',fontsize=9)
ax.set_yticks(range(len(G))); ax.set_yticklabels([f"{g['g']} · {'/'.join(g['people'])}" for g in G][::-1],fontsize=8.6,color=INK); ax.set_xlim(0,100); ax.set_xticks([]); ax.tick_params(left=False); [s.set_visible(False) for s in ax.spines.values()]
ax.set_title('高德路线的最长路程（分钟）与千舆 45 分钟共同区域',loc='left',fontsize=11.5,color=INK,pad=14)
fig.text(.02,.93,'两种方法得到相近的结论：12 组中 11 组一致',fontsize=17,weight='bold',color=INK)
fig.text(.02,.045,'千舆等时圈：公共交通 45 分钟，2026-12-24 计算；高德路线：2026-12-30（周三）18:30 出发。图中边界为千舆返回的原始多边形。',fontsize=9,color=MUTED)
fig.savefig('zones-zh.png',facecolor='white')
