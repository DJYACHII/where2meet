import json, sys, statistics as st
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib import font_manager as fm
lang = sys.argv[1]
fm.fontManager.addfont('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc')
plt.rcParams['font.family'] = 'Noto Sans CJK SC'
rows = json.load(open('results.json'))
BLUE, DARK, LIGHT, INK, MUTED, GRID = '#1677ff', '#5c6675', '#b4bcc8', '#1d2433', '#6b7686', '#e8ebf0'
L = {'zh': dict(title='12 个真实上海聚会：谁要在路上坐最久？', sub='同一批餐厅、同一时间（周三 18:30 出发），全部用高德实时公交路线计算',
        m=['约在哪（公平）','总时间最短','直线中点'], p1='平均最长路程（分钟）', p2='最快与最慢的差距（分钟）', p3='每组的最长路程（分钟）', same='三种方法选了同一家', near='用时几乎相同',
        g='组', foot='直线中点 = 离所有人直线距离最近的餐厅（多数“中点”应用的做法）。代价：约在哪的全员总时长比“总时间最短”平均多 {extra:.0f} 分钟，换来最远的人少坐 {save:.0f} 分钟。'),
     'en': dict(title='12 real Shanghai meetups: who spends longest on the way?', sub='Same restaurants, same time (Wed 18:30 departure), all times from live Gaode transit routes',
        m=['Where2Meet (fair)','Lowest total time','Straight-line midpoint'], p1='Average longest trip (min)', p2='Gap between fastest and slowest (min)', p3='Longest trip in each group (min)', same='all three picked the same place', near='almost the same time',
        g='Group', foot='Straight-line midpoint = the restaurant closest to everyone in straight-line distance (what most "midpoint" apps do). Trade-off: Where2Meet adds {extra:.0f} min to the group total vs "lowest total", so the farthest friend travels {save:.0f} min less.')}[lang]
keys = ['ours','minTotal','midpoint']; cols = [BLUE, DARK, LIGHT]
avg = lambda m,k: st.mean(r[m][k] for r in rows)
extra = avg('ours','total') - avg('minTotal','total'); save = avg('minTotal','longest') - avg('ours','longest')
fig = plt.figure(figsize=(16, 9), dpi=120, facecolor='white')
fig.text(.04,.93,L['title'],fontsize=26,weight='bold',color=INK)
fig.text(.04,.885,L['sub'],fontsize=14,color=MUTED)
def bars(ax, k, title):
    vals = [avg(m,k) for m in keys]
    y = range(3)[::-1]
    ax.barh(list(y), vals, color=cols, height=.56, edgecolor='white', linewidth=2)
    for yy, v, c in zip(y, vals, cols):
        ax.text(v + max(vals)*.02, yy, f'{v:.1f}', va='center', fontsize=17, weight='bold' if c==BLUE else 'normal', color=INK)
    ax.set_yticks(list(y)); ax.set_yticklabels(L['m'], fontsize=14, color=INK)
    ax.set_xlim(0, max(vals)*1.22); ax.set_title(title, loc='left', fontsize=16, color=INK, pad=10)
    for s in ['top','right','bottom']: ax.spines[s].set_visible(False)
    ax.spines['left'].set_color(GRID); ax.set_xticks([]); ax.tick_params(left=False)
bars(fig.add_axes([.17,.56,.2,.24]), 'longest', L['p1'])
bars(fig.add_axes([.17,.18,.2,.24]), 'spread', L['p2'])
ax = fig.add_axes([.64,.14,.33,.68])
for i, r in enumerate(rows):
    y = len(rows)-1-i
    xs = [r[m]['longest'] for m in keys]
    ax.plot([min(xs), max(xs)], [y, y], color=GRID, lw=3, zorder=1, solid_capstyle='round')
    if len({r[m]['name'] for m in keys}) == 1: ax.text(max(xs) + 2.5, y, L['same'], va='center', fontsize=11, color=MUTED)
    elif max(xs) - min(xs) < .5: ax.text(max(xs) + 2.5, y, L['near'], va='center', fontsize=11, color=MUTED)
    for m, c, mk in zip(keys[::-1], cols[::-1], ['o','s','o']):
        ax.scatter(r[m]['longest'], y, s=150 if m=='ours' else 110, color=c, marker=mk, edgecolor='white', linewidth=2, zorder=3 if m=='ours' else 2)
ax.set_yticks(range(len(rows))); ax.set_yticklabels([f"{L['g']} {r['g']} · {'/'.join(r['people'])}" if lang=='zh' else f"{L['g']} {r['g']} · {len(r['people'])} friends" for r in rows][::-1], fontsize=11.5, color=INK)
ax.set_title(L['p3'], loc='left', fontsize=16, color=INK, pad=10)
ax.grid(axis='x', color=GRID, lw=1); ax.set_axisbelow(True)
for s in ['top','right','left']: ax.spines[s].set_visible(False)
ax.spines['bottom'].set_color(GRID); ax.tick_params(colors=MUTED, labelsize=12, left=False)
handles = [plt.Line2D([],[],marker=mk,ls='',markersize=11,markerfacecolor=c,markeredgecolor='white',label=n) for n,c,mk in zip(L['m'],cols,['o','s','o'])]
ax.legend(handles=handles, loc='upper right', frameon=False, fontsize=12.5)
import textwrap
foot = L['foot'].format(extra=extra, save=save)
fig.text(.04,.03,foot if lang=='zh' else '\n'.join(textwrap.wrap(foot, 150)),fontsize=12,color=MUTED,va='bottom')
fig.savefig(f'where2meet-benchmark-{lang}.png', facecolor='white')
