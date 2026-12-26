# 最新结果 / Latest: 2026-12-26 (version 1.1.0)

同样的 12 组，改进选店后的版本，出发时间 2026-12-30（周三）18:30，357 次请求。`2026-12-26/run.ts`、`results.json`、`benchmark-zh.png`。

| | 约在哪 | 总时间最短 | 直线中点 |
|---|---|---|---|
| 平均最长路程 | **41.6** | 42.3 | 47.8 |
| 最快与最慢的差距 | **15.2** | 17.1 | 19.9 |
| 全员总时长 | 118.1 | **116.2** | 131.4 |

对比直线中点：11 组更快，1 组更慢（第 10 组多 6.4 分钟）；平均少 6.3 分钟，最多少 15.8 分钟。对比总时间最短：3 组更快，9 组相同，平均少 0.8 分钟。

---

# 2026-12-24 (release 21)


同样的 12 组，当前版本，高德实时路线，出发时间 2026-12-30（周三）18:30，364 次请求。`2026-12-24/run.ts`、`results.json`、`benchmark-zh.png`。

| | 约在哪 | 总时间最短 | 直线中点 |
|---|---|---|---|
| 平均最长路程 | **42.4** | 43.3 | 47.8 |
| 最快与最慢的差距 | **15.1** | 17.7 | 19.9 |
| 全员总时长 | 120.9 | **118.4** | 131.5 |

对比直线中点：11 组更快，1 组更慢（第 10 组多 6.8 分钟）；平均少 5.4 分钟，最多少 11.7 分钟。对比总时间最短：4 组更快，8 组相同，平均少 0.9 分钟。起点为代表性地铁站；直线中点从另一批餐厅中选。

---

（以下为 12 月 12 日旧版本的结果 / Older run below）

# Where2Meet (约在哪) 公平性对比测试 / Fairness benchmark

**测试时间 / Run:** 2026-12-12, 高德 Web 服务实时数据 / live Gaode Web Service data
**出发时间 / Departure:** 2026-12-16（周三）18:30，全部公共交通 / all friends by public transport

## 方法 / Method

12 个上海真实聚会组合（3–4 人，覆盖市中心到松江、闵行、宝山），菜系包括火锅、日料、川菜、烧烤、咖啡。
每组比较三种选店方法，所有用时都来自高德公交路线规划，同一出发时间：

| 方法 | 怎么选店 |
|---|---|
| **Where2Meet（公平）** | 在候选餐厅中，选“最远那个人的路程”最短的一家（并列时看总时长） |
| **总时间最短** | 选全员路程加起来最短的一家 |
| **直线中点** | 选离所有人直线距离最近的一家（多数“中点”应用的做法），再用高德算实际路程 |

12 real Shanghai groups (3–4 people, city centre to Songjiang, Minhang, Baoshan), cuisines hotpot, Japanese, Sichuan, BBQ, coffee.
Three ways to pick a place, all measured with Gaode transit routes at the same departure time:
Where2Meet (shortest longest trip), lowest total time, straight-line midpoint (closest by straight-line distance, then measured with real routes).

## 结果 / Results

| | Where2Meet | 总时间最短 / Lowest total | 直线中点 / Midpoint |
|---|---|---|---|
| 平均最长路程 / Avg longest trip | **51.4 分钟** | 57.3 | 55.3 |
| 最快与最慢的差距 / Avg gap fastest–slowest | **18.3 分钟** | 30.7 | 21.5 |
| 全员总时长 / Avg group total | 145.2 | **138.2** | 153.5 |
| 单程超过 60 分钟的人次 / Trips over 60 min | **3** | 5 | 6 |

- 对比直线中点：最远的人在 9 组更快、3 组持平、**0 组更慢**；平均少 3.9 分钟（最多 9.1 分钟），而且全员总时长也平均少 8.3 分钟。
- 对比总时间最短：最远的人平均少 5.9 分钟（最多 21.8 分钟），差距缩小 12.4 分钟；代价是全员总时长平均多 7.0 分钟。
- vs midpoint: the farthest friend is faster in 9 groups, equal in 3, **never slower**; 3.9 min less on average (up to 9.1), and the group total is also 8.3 min lower.
- vs lowest total: the farthest friend saves 5.9 min on average (up to 21.8), the gap shrinks by 12.4 min; the group pays 7.0 min more in total.

## 诚实说明 / Limitations

- 12 组是有限样本，坐标为各区代表性地点，不是真实用户的住址。 / 12 groups is a small sample; start points are representative district locations, not real homes.
- Where2Meet 与“总时间最短”在同一批 6 家候选餐厅中选择；“直线中点”从中心附近的餐厅中选。 / Where2Meet and lowest-total choose from the same 6 shortlisted places; the midpoint picks from places near the centre.
- 用时是高德对该出发时间的估算，实际可能不同。 / Times are Gaode estimates for that departure time.

数据：`results.json`；图表：`where2meet-benchmark-zh.png` / `-en.png`；图表脚本：`chart.py`。
