# 代码检查 / Code check

日期 / Date: 2026-12-26 · 版本 / Version: 1.1.0 (release 25)

## 用什么检查 / What was used

- ESLint 9.39.5：`recommended`、typescript-eslint 8.77.0、eslint-plugin-security 4.2.1、eslint-plugin-no-unsanitized 4.1.5。配置 / config: `docs/code-check/eslint.config.js`
- 范围 / Scope: `server/`、`public/`、`scripts/`，34 个文件 / files。第三方二维码库 `public/qrcode.js`（MIT）不检查 / the third-party QR library is not checked.
- 自动测试 / Automated tests: Node.js 24，**155 项，全部通过 / 155, all pass**。

## 结果 / Result

| | 错误 / Errors | 警告 / Warnings |
|---|---|---|
| 检查前 / Before (release 23) | 170 | 224 |
| 检查后 / After (release 24) | 140 | 224 |
| 现在 / Now (release 25, 新功能 / new features) | 147 | 226 |

剩下的不是未处理的问题，下面逐类说明。The rest was reviewed type by type, below.

## 已修复 / Fixed

- 未使用的变量、函数和导入；永远不执行的分支；`new Promise` 中的 async；翻译表中的重复键；`server/index.ts` 的导入统一放在文件顶部。Unused names and imports, a branch that never ran, async inside `new Promise`, duplicate translation keys, imports in one place.
- **真实错误 / Real bug:** 切换数据源时调用了已删除的函数 `clearQy`。A removed function was still called when the data source changed.
- **真实错误 / Real bug:** 群组保存的搜索半径不在选项中时，群组页面无法打开。界面不会发送这样的值，是在安全测试中发现的。A group page did not open when its saved radius was not one of the options; the interface never sends that, the security test found it.
- **安全漏洞 / Security hole:** 成员编号为 `__proto__` 时，地点评论会写入服务器的公共对象原型。影响较小，但确实存在；现已拒绝这类编号，并有自动测试。A member with the id `__proto__` could write a place comment into a prototype shared by the whole server. Small effect, but real; such ids are now refused, with a test.
- 好友文件改为仅服务器用户可读（0600）。The friends file is now readable by the server user only.
- 一项计时测试在繁忙的电脑上可能误报，已改为检查真正的保证。One timing test could fail on a busy computer; it now checks the actual guarantee.

## 剩余提示 / What remains and why

| 规则 / Rule | 数量 / Count | 判断 / Assessment |
|---|---|---|
| security/detect-object-injection | 163 | 多数是数组下标和固定键。以成员编号为键的写入（投票、评论、加入）曾允许 `__proto__`，已禁止并加了测试；地点编号必须属于当前结果。/ Mostly array positions and fixed keys. Writes keyed by a member id (votes, notes, claims) used to allow `__proto__`; now refused, with a test. Place ids must be in the current results. |
| no-unsanitized (innerHTML, insertAdjacentHTML) | 69 | 页面用模板生成。用户和高德的文字经过 `esc()` 转义。见下方攻击测试。/ Pages are built from templates; text from people and Gaode goes through `esc()`. See the attack test. |
| security/detect-non-literal-fs-filename | 38 | 路径由服务器自己决定；唯一来自网址的编号须符合 `^[A-Za-z0-9_-]{8,40}$`。/ Paths are set by the server; the only id that comes from an address must match that pattern. |
| no-empty | 29 | 有意忽略：浏览器禁用存储、动画清理等失败不应影响使用。/ Deliberate: blocked storage or a failed animation clean-up must not stop the page. |
| @typescript-eslint/no-explicit-any | 28 | 外部接口的原始数据，先检查再使用。/ Raw answers from outside services, checked before use. |
| security/detect-unsafe-regex | 19 | 已测量：25 个表达式（含控制字符类），1000 个字符的输入，最慢 1.2 毫秒。/ Measured: 25 expressions, 1000-character inputs, slowest 1.2 ms. |
| no-func-assign | 15 | `app.js` 中有意扩展已有函数。可以工作，但不是理想结构，见“已知不足”。/ `app.js` extends existing functions on purpose; works, but not ideal, see below. |
| security/detect-non-literal-regexp | 6 | 由代码中的词表组成，不含用户输入。/ Built from word lists in the code, not from input. |
| no-control-regex | 6 | 正是用来删除控制字符的。/ These remove control characters on purpose. |

## 攻击测试 / Attack test

在真实的 Chrome 中，把 `<img src=x onerror=…>` 和 `"><svg onload=…>` 写入群组成员姓名、聊天和地点评论，然后打开详情、聊天、同行导航和分享海报：代码执行 **0** 次，注入元素 **0** 个，内容按普通文字显示。
In a real Chrome, both strings were used as member names, a chat message and a place comment. In the details, the chat, the trip and the share card the code ran **0** times and **0** elements were injected; it was shown as plain text.

## 其他保护 / Other protection

- 没有第三方依赖。No third-party packages to install.
- 内容安全策略、来源和主机检查、每个地址的请求限制、每日调用上限。Content security policy, origin and host checks, limits per address, daily call limits.
- 群组和好友的令牌只以哈希保存；位置只在内存中，最长 2 小时。Tokens are stored as hashes; positions stay in memory, 2 hours at most.
- 图片代理只接受高德的图片域名。The photo route accepts Gaode photo hosts only.
- 每次外部调用都有日志，不含密钥、搜索词、地址或位置（`/api/calls`）。Every outside call is logged without keys, words, addresses or positions.

## 已知不足 / Known weak points

- `public/app.js` 约 2,700 行，应当拆分为模块。提交前不做大改，以免影响稳定。It should be split into modules; not done right before the deadline, to keep it stable.
- 内容安全策略需要 `'unsafe-eval'`，因为高德 JS API 需要它。The Gaode JS API needs it.
- 这是自动扫描加人工复核，不是独立的安全审计。An automatic scan with a manual review, not an independent audit.
