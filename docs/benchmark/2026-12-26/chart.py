import json, statistics as st, matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib import font_manager as fm
f = '/System/Library/Fonts/Hiragino Sans GB.ttc'; fm.fontManager.addfont(f); plt.rcParams['font.family'] = fm.FontProperties(fname=f).get_name()
rows = json.load(open('results.json')); K = ['ours', 'minTotal', 'midpoint']; N = ['约在哪（公平）', '总时间最短', '直线中点']
C = ['#4f46e5', '#ff8a78', '#b4bcc8']; INK, MUTED, GRID = '#151a2d', '#667085', '#e6e8f2'
avg = lambda m, k: st.mean(r[m][k] for r in rows)
fig = plt.figure(figsize=(12, 7.4), dpi=170, facecolor='white')
fig.text(.045, .93, '12 组上海聚会：最远的那个人要坐多久？', fontsize=21, weight='bold', color=INK)
fig.text(.045, .885, '2026-12-30（周三）18:30 出发，全部公共交通，高德实时路线估算；2026-12-26 测试', fontsize=11.5, color=MUTED)
def bars(box, k, title):
    ax = fig.add_axes(box); v = [avg(m, k) for m in K]
    ax.barh([2, 1, 0], v, color=C, height=.56)
    for y, x, c in zip([2, 1, 0], v, C): ax.text(x + max(v) * .025, y, f'{x:.1f}', va='center', fontsize=14, weight='bold' if c == C[0] else 'normal', color=INK)
    ax.set_yticks([2, 1, 0]); ax.set_yticklabels(N, fontsize=11.5, color=INK); ax.set_xlim(0, max(v) * 1.25); ax.set_xticks([]); ax.tick_params(left=False)
    ax.set_title(title, loc='left', fontsize=12.5, color=INK, pad=7); [s.set_visible(False) for s in ax.spines.values()]
bars([.15, .63, .22, .17], 'longest', '平均最长路程（分钟）'); bars([.15, .36, .22, .17], 'spread', '最快与最慢的差距（分钟）'); bars([.15, .09, .22, .17], 'total', '全员总时长（分钟）')
ax = fig.add_axes([.62, .1, .35, .69])
for i, r in enumerate(rows):
    y = len(rows) - 1 - i; xs = [r[m]['longest'] for m in K]; ax.plot([min(xs), max(xs)], [y, y], color=GRID, lw=3, zorder=1)
    for m, c, mk, s in zip(K[::-1], C[::-1], ['o', 's', 'o'], [85, 85, 125]): ax.scatter(r[m]['longest'], y, s=s, color=c, marker=mk, edgecolor='white', linewidth=1.6, zorder=3)
ax.set_yticks(range(len(rows))); ax.set_yticklabels([f"{r['g']} · {'/'.join(r['people'])}" for r in rows][::-1], fontsize=9.5, color=INK)
ax.set_title('每组的最长路程（分钟）', loc='left', fontsize=12.5, color=INK, pad=26); ax.grid(axis='x', color=GRID); ax.set_axisbelow(True); ax.tick_params(colors=MUTED, left=False)
[ax.spines[s].set_visible(False) for s in ['top', 'right', 'left']]; ax.spines['bottom'].set_color(GRID); [t.set_color(INK) for t in ax.get_yticklabels()]
ax.legend(handles=[plt.Line2D([], [], marker=mk, ls='', markersize=8, markerfacecolor=c, markeredgecolor='white', label=n) for n, c, mk in zip(N, C, ['o', 's', 'o'])], loc='lower left', bbox_to_anchor=(-.02, 1.0), ncol=3, frameon=False, fontsize=9.5, handletextpad=.2, columnspacing=1)
fig.savefig('benchmark-zh.png', facecolor='white')
