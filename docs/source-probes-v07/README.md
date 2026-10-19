# v0.7 深度采集接入记录

逐源机器基线：[latest.json](latest.json)（2026-09-28，不能把文件名 `latest` 理解为之后全部补验结果）。每个来源保留自己的实测 UTC 时间；记录是实际接入观察，不是需求结论或全平台可用性保证。测试进程通过仅表示记录格式有效，不能把受限、空结果或未执行能力计为通过。

后续实际结果按日期补充，不改写旧基线：

- [10 月 4 日公开深采](acceptance-20261004.md)：App Store 两个非空评论页、HN 回复树、V2EX 回复、GitHub 两页评论及重取；没有自然编辑仍明确未观测。
- [10 月 5 日知乎官方接口](zhihu-official-20261005.md)：官方搜索取得 10 条部分正文；未验证回复或任意目标 URL 完整抽取。
- [10 月 15 日小红书账户实测](xhs-owner-live-20261015.md)：用户确认登录后，同一笔记正式链路取得正文和 25 条去重评论，六批滚动仍为部分采集。登录材料默认私有，未获得模型外发授权。

以下表格描述 **9 月 28 日当时的观察**；其知乎/小红书受限项不能覆盖上述后来实测，后来局部成功也不能反过来把整个平台标成全通过。Reddit API 资格仍须真实授权，不由其他来源成功替代。

2026-09-28 14:25 UTC 一轮公开探针：

| 来源 | 实际发现 | 正文 / 真实回复观察 | 深度与限制 |
|---|---|---|---|
| GitHub | 两页原生搜索各 30 个候选 | issue 正文 + 110 条评论 | 遍历完指定 issue 的 REST 评论三页；数字仓库 ID 的真实 Link 别名已处理 |
| Stack Exchange | 两页原生搜索各 50 个候选 | 问题正文 + 17 条问题评论 + 32 个回答 | 回答评论还有服务器检查点；API backoff 会保留给调度方，不能立即忽略 |
| Hacker News | 两页 Algolia 搜索各 30 个候选 | 56 条评论；所选 story 没有用户正文 | Firebase 子树批次，保存真实 parent、deleted/dead 标记；还有未采节点 |
| V2EX | 站点限定搜索 | 主题正文 + 137 条回复 | 本次公开 API 返回的回复数覆盖主题声明数量；只有主题归属，不从 @ 提及猜父评论 |
| Google Play | 站点限定搜索 | 商品描述 + 450 条评论/开发者回复记录 | 三个实际令牌页，保持 us/en，不切换地域语言；剩余游标保留 |
| App Store | 原生 iTunes 搜索 | 商品描述；本轮 RSS 空结果 | 空 RSS 不等于无评论。较早同日观察曾返回 50 条，后续响应变化，未把早期成功冒充本轮通过 |
| Reddit | 站点限定搜索 | 正文/评论拒绝执行 | 缺已批准 Data API 资格声明和 OAuth 配置；浏览器登录不替代资格 |
| 知乎 | 已配置官方搜索受限 | 未执行深采 | 本轮 rate_limited；未配置本地浏览器会话 |
| 小红书 | 站点限定搜索找到实际笔记链接 | 未执行深采 | needs_configuration；没有手动登录实测 |

App Store 的真实 `next` 链接可能指向 Atom XML，而非 JSON。适配器只跟随服务端提供的链接，支持 XML/JSON 内容协商，校验同一应用和 storefront；不自行补造页号。遇到非 Feed、重复游标、空 Feed 或受限结果保留未知／部分状态。Google Play 为公开竞品页面读取，不使用或冒充自有应用的 Android Publisher 权限；App Store 同样不是 App Store Connect 自有应用接口。

## 复现

在项目根目录的 PowerShell 中，使用已有环境配置：

```powershell
$env:RESEARCH_DEEP_SOURCE_PROBE='1'
$env:WEB_SEARCH_PROVIDER='tavily'
npx vitest run src/lib/research/deep-connectors/live-probe.test.ts
```

可用 `RESEARCH_PROBE_SOURCES=github,appstore` 仅复测选定来源，未重跑条目保留此前时间。探针每源最多两页发现、四个正文／回复批次；这是验收脚本边界，不是产品的整次研究上限。原始材料不写入文档，URL 中的 token、认证与签名参数会去除。

```powershell
npx vitest run src/lib/research/deep-connectors/deep-connectors.test.ts
node --test sidecars/browser-scrape/security.test.mjs sidecars/browser-scrape/dom-policy.test.mjs
```

## 本地登录与 Reddit 配置

沿用 `BROWSER_SIDECAR_URL`、`BROWSER_SIDECAR_TOKEN`，令牌至少 24 字符且两端一致。用户从应用手动打开独立浏览器，登录后再点击状态检查。检查把服务连通、可见账号控件、API 资格、目标访问分开记录；目录存在绝不等于登录有效。知乎／小红书采集仅使用准确目标页的可见 DOM、读取／展开／滚动；不调用签名私有接口、不破解验证码、不发帖、不点赞、不联系用户。需要真实登录、失效、恢复的验收仍待用户参与。

Reddit 官方 API 读取需要：

```dotenv
REDDIT_API_ACCESS_APPROVED=true
REDDIT_ACCESS_TOKEN=<approved-application-oauth-access-token>
REDDIT_USER_AGENT=<descriptive-client-identifier>
```

第一项只可在实际获得平台资格后声明；运行时仍执行 OAuth 只读探针。access token 失效需要用户刷新配置，不尝试以 Cookie 替代授权。未配置时允许通用搜索发现公开链接，但不将摘要冒充正文或评论。

## 持久化与真实性约定

- `collectDeepPage` 每次返回一页／批次及 `coverage`；opaque continuation 绑定项目所有者、来源、原任务和语言地域，只存服务器检查点，不交给模型。
- 正文、描述、评论、开发者回复分别记录；点赞保持 votes、星级仅来自商店评价。
- 同 ID 新正文通过内容版本识别变化；明确删除事件放在 `changes`。控制器负责同事务更新证据／版本／检查点，并保留历史快照。
- v3 对多种实体共用数字 ID 的平台使用限定身份（如 `issue:123`、`comment:123`、`superuser:answer:123`、`topic:123`），父 ID 同步限定，原始平台值单独保存在 `metadata.rawExternalId`。这避免不同实体或 Stack Exchange 不同站点的相同数字被误判为一次编辑；旧引擎不改写。
- 浏览器会话读取的内容未独立证明匿名公开可见，因此记忆共享默认按私有处理，需用户明确授权。
- 单页失败不能推导“没有需求”“没有评论”；游标耗尽仅表示声明的可访问范围，不表示整个平台历史完整。

官方参考：[GitHub 分页](https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api)、[Stack Exchange 回答接口](https://api.stackexchange.com/docs/answers-on-questions)、[HN API](https://github.com/HackerNews/API)、[Reddit API](https://www.reddit.com/dev/api/)。

## 2026-10-05 补充：知乎官方搜索正文真实验证

[独立实测与回执索引](zhihu-official-20261005.md)：03:09:54–03:09:55 UTC，固定 `Notion` 查询通过正式 `collectDeepPage(kind: discover)` 发起一次官方 GET，HTTP 200、业务 Code 0；取得 10 条 Article 部分正文（9,337 字符），10/10 的原始 URL、文本与 ID 工程匹配。正文 `partial`，回复 `unknown`，没有采集评论；分页、完整目标页及任意 URL 抽取仍未验证。未调用模型、浏览器或业务数据库，不算需求／语义效果通过。

同一新批次首步因本机沙箱不允许 Vitest 子进程而 `spawn EPERM`，没有执行 worker 或网络请求；该基础设施失败及随后获准本机子进程的实测回执均保留。此次使用独立官方 Key 配置与新 manifest，没有回填或覆盖 2026-09-28 的 `latest.json`，也没有改写旧研究或 R2 三方对照访问配置。旧记录中的限流仍是当日真实状态，不代表此时官方 API 不可用。
