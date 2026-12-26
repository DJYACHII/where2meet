# 约在哪 Where2Meet

多人聚会的公平选址与同行导航（上海，2–5 人）。A web app that finds a place that is fair for everyone and brings the group there together.

在线体验 / Live: https://w2m.47-76-103-117.sslip.io/?lang=zh → 先看个例子 → 出发

## 运行 / Run

需要 Node.js 24+，无第三方依赖，无需构建。Node.js 24 or newer; no dependencies, no build step.

```sh
npm start        # http://127.0.0.1:4173
npm test         # 全部自动测试，不需要密钥，不访问外网 / all tests, no keys, no network
```

没有密钥时使用虚构的演示数据。使用高德实时数据：复制 `.env.example` 为 `.env`，填写自己的密钥。
Without keys it runs on made-up sample data. For live Gaode data copy `.env.example` to `.env` and fill in your own keys.

## 公平规则 / The rule

1. 按每个人的出行方式估算用时，找到让最远者用时最短的中心。Find the centre where the longest trip is shortest.
2. 在附近用高德搜索，选出最多 6 个候选；知名品牌只影响能否进入候选，不影响名次。Search nearby with Gaode, keep up to 6 places; a well-known brand only helps a place to be compared, never its rank.
3. 为每个人、每个候选请求真实路线。Ask Gaode for every person's route to every place.
4. 最长路程短者优先，相同时比较总时长。Shortest longest trip first, then the lowest total.

实现 / Code: `server/smart.ts`, `server/ranking.ts`, `public/limits.js`.

## 处理流程 / From a wish to arriving

```
输入 Input            每个人的出发点、出行方式 + 一句话愿望 / starts, travel modes, a wish in words
  → 理解 Understand   规则先读，读不懂的交给通义千问 / rules first, Qwen for the rest      server/quickparse.ts, intent.ts, parser.ts
  → 搜索 Search       高德 POI，围绕公平中心 / Gaode places around the fair centre        server/smart.ts, amap/client.ts
  → 路线 Routes       高德路线，每人 × 每个地点 / Gaode routes, everyone to every place    server/amap/client.ts (routeMatrix)
  → 规则 Rule         最长路程最短者优先，固定且可检查 / shortest longest trip first       server/ranking.ts, public/limits.js
  → 投票 Vote         由大家决定 / the group decides                                     server/rooms.ts
  → 同行 Go together  用已有路线推算进度，不重复请求 / progress from the same routes       public/trip.js
```

### 请求示例 / One request

不需要密钥（虚构的演示数据）。No keys needed (made-up sample data). Start the site, then:

```sh
curl -X POST http://127.0.0.1:4173/api/plan -H 'Content-Type: application/json' -d '{
  "provider": "demo", "objective": "fair", "areaMode": "group",
  "center": [121.4465, 31.2232], "radius": 1500, "candidateLimit": 3,
  "participants": [
    {"id": "p1", "name": "小林", "point": [121.436, 31.2315], "mode": "transit"},
    {"id": "p2", "name": "小美", "point": [121.462, 31.2302], "mode": "transit"}],
  "constraints": {"cuisine": "", "budget": null, "maxMinutes": null}}'
```

回答（节选，已排序）/ Answer (shortened, already in order):

```json
{ "provider": "demo", "objective": "fair", "ranked": [
  { "venue": { "id": "demo-b", "name": "Together Hotpot", "cost": 150 }, "maxSeconds": 1200, "totalSeconds": 2280, "eligible": true,
    "routes": [ { "participantId": "p1", "durationSeconds": 1200 }, { "participantId": "p2", "durationSeconds": 1080 } ] },
  { "venue": { "id": "demo-a", "name": "Garden Table", "cost": 120 }, "maxSeconds": 1500, "totalSeconds": 2340, "eligible": true },
  { "venue": { "id": "demo-c", "name": "Little Shanghai", "cost": null }, "maxSeconds": 1560, "totalSeconds": 2280, "eligible": true } ] }
```

第一名和第三名的总时长相同（2280 秒），但第一名里最远的人只需 20 分钟，而不是 26 分钟。`"cost": null` 表示未知，不会当作 0。
The first and the third place take the group the same total time (2280 s), but in the first the farthest person needs 20 minutes, not 26. `"cost": null` means unknown, never 0.

使用高德实时数据时把 `provider` 改为 `live` 并加上 `"smart": true`。For live Gaode data use `"provider": "live"` and add `"smart": true`.

## 结构 / Structure

| 文件 / File | 作用 / What it does |
|---|---|
| `server/index.ts` | 接口、安全响应头、静态文件 / routes, security headers, files |
| `server/amap/` | 高德接口与数据整理 / Gaode calls and clean-up |
| `server/rooms.ts`, `friends.ts` | 群组、投票、聊天、同行状态、好友 / groups, votes, chat, trips, friends |
| `server/intent.ts`, `parser.ts` | 理解愿望：规则优先，通义千问补充 / understanding a wish: rules first, then Qwen |
| `server/calls.ts` | 调用日志 / call log, totals at `/api/calls` |
| `server/qianyu/` | 千舆等时圈与区域求交 / Qianyu reach zones and their overlap |
| `public/trip.js` | 同行导航的计算（纯函数）/ trip maths (pure functions) |
| `public/app.js`, `map.js` | 界面与地图 / interface and map |

## 验证 / Evidence

- 代码检查 / Code check: `docs/CODE_CHECK.md`
- 对比测试 / Comparison: `docs/benchmark/README.md`（脚本、原始结果、图表 / script, raw results, chart）
- 调用日志 / Call log: `/api/calls`，只含服务、次数、用时和结果，不含密钥、搜索词、地址或位置 / counts only, nothing personal

## 用在其他城市或场景 / Another city or use

目前只支持上海：城市范围、城市代码、地名和地铁线路颜色写在代码的多个文件中（搜索 `120.8`、`'021'` 和 `METRO` 可以找到），换城市需要逐一修改并重新测试。公平规则本身与城市无关，也可用于团队聚餐、跨办公区会面或活动选址。
Shanghai only for now: the city limits, city code, place names and metro colours sit in several files (search for `120.8`, `'021'` and `METRO`); another city means changing and testing each. The rule itself does not depend on the city and also fits team dinners, meetings between offices and event venues.

## 边界 / Limits

用时是高德估算；余位和节假日营业须向商家确认；末班车以地铁公告为准。Times are Gaode estimates; confirm tables, holiday hours and last trains yourself.
