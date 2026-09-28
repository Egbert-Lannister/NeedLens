# 数据源接入实测（2026-09-28）

本目录保存真实访问结果，不把适配器存在、Key 已配置、登录目录存在或测试进程成功退出当作“数据源已采集成功”。未尝试和未验证的操作不计入通过；访问失败也不表示需求不存在。

## 实测文件与复现

- `tavily.json`：最新逐源结果，完成于 **2026-09-28 06:21:02 UTC**。通用搜索显式选择 Tavily，原生接口仍使用各平台接口。
- `duckduckgo.json`：默认免费搜索路径对照，完成时间见文件。该机器上站点搜索普遍出现 `ECONNRESET`；这属于搜索服务/网络访问结果，不是各平台上没有内容。
- 已移除旧 `latest.json`，因为旧版探针把讨论正文误算为已采集回复。v2 探针只有发现真实子回复、结构化答案或真实评论记录时才把回复标为已验证。

PowerShell（仓库根目录；会实际调用外部服务，Tavily 可能计费）：

```powershell
$env:RESEARCH_SOURCE_PROBE = '1'
$env:WEB_SEARCH_PROVIDER = 'tavily'
$env:RESEARCH_PROBE_TAG = 'tavily'
npx.cmd vitest run src/lib/research/connectors/live-probe.test.ts
```

免费路径改为 `WEB_SEARCH_PROVIDER=duckduckgo` 和 `RESEARCH_PROBE_TAG=duckduckgo`。用 `RESEARCH_PROBE_SOURCES=github,v2ex` 可仅复测指定来源。`RESEARCH_PROBE_USER_ID` 可指定本地所有者；默认探针用户读取环境配置，不借用其他用户的设置。论坛/feed 可用 `DISCOURSE_BASE_URL`、`RESEARCH_PROBE_RSS_URL` 指定。

每源执行一次发现、最多一个候选详情抽取；每源 40 秒信号预算，底层请求另有超时。探针结果包含查询、语言、公开目标 URL、实际方法、采集数量、凭证存在性（仅布尔值）、限制和失败原因。URL 中的 Token/签名会被删除；不会写出 Key、Cookie 或抓取正文。这个探针限额不等于整个研究 Run 的固定预算。

## 最新观测

27 个连接器中，25 个本轮找到候选，YouTube 缺少 Key，知乎发现遇到限流。15 个连接器本轮返回了至少一条可保存的正文/评论材料；它们不都是真实用户反馈。下表的“正文”包括有明确类型标记的文章和产品介绍。

| 来源 | 发现 | 正文/详情 | 真实回复/评论 |
| --- | --- | --- | --- |
| GitHub | 成功 | 成功 | 2 条；只覆盖返回页 |
| Stack Exchange | 成功 | 部分 | 15 条答案 |
| Hacker News | 成功 | 部分 | 12 条顶层回复；网络/单次预算可能截断 |
| V2EX | 成功（站点搜索） | 部分 | 30 条；不保证完整线程 |
| Discourse | 成功 | 成功 | 5 条；仅所测公共论坛 |
| App Store | 成功 | 空结果 | 未验证；两个 RSS URL 形式均 200 但未返回 entry |
| Google Play | 成功 | 请求失败 | 未验证 |
| YouTube | 缺少 `YOUTUBE_API_KEY` | 未尝试 | 未尝试，不算通过 |
| Reddit | 成功（站点搜索） | 网络失败 | 未验证；Data API 资格流程未实现，登录不等于 API 授权 |
| Product Hunt | 成功 | 受阻 | 未验证；Key 存在不等于本次目标可读 |
| 知乎 | 限流 | 未尝试 | 未尝试；较早轮次精确目标抽取也受权限/限流限制 |
| 小红书 | 成功 | 受阻 | 不支持结构化评论；搜索命中的深链中转页不冒充笔记 |
| X / Twitter | 成功 | 公开 HTML 部分 | 未实现结构化回复 |
| LinkedIn | 成功 | 公开 HTML 部分 | 未实现结构化回复 |
| G2 | 成功 | 登录/验证页受阻 | 未实现结构化评论 |
| Capterra | 成功 | HTTP 403 | 未实现结构化评论 |
| Chrome Web Store | 成功 | 产品页面部分 | 未实现结构化评论 |
| Indie Hackers | 成功 | 公开 HTML 部分 | 未实现结构化回复 |
| RSS / Atom | 成功（feed） | 首个外链受阻 | 不支持；feed 文章不是用户评论 |
| B站 | 成功 | 公开 HTML 部分 | 未实现评论/弹幕/字幕提取 |
| 微博 | 成功 | 页面无足够文本 | 未实现结构化评论 |
| 豆瓣 | 成功 | 公开 HTML 部分 | 未实现结构化评论 |
| 贴吧 | 成功 | HTTP 403 | 未实现结构化回复 |
| 掘金 | 成功 | 文章部分 | 未实现结构化评论 |
| CSDN | 成功 | 文章部分 | 未实现结构化评论 |
| 微信公众号 | 成功 | 公开文章部分 | 不支持私域内容和账号级搜索 |
| 通用网页 | 成功 | 公开 HTML 部分 | 不推断评论结构 |

### 配置和解释限制

本机已配置的 Tavily、GitHub、Stack Exchange、Product Hunt、知乎凭证均只在服务端解析；YouTube Key 和浏览器 Sidecar 配置缺失。没有进行任何人工登录，也没有声称登录后受限来源已经通过。本轮探针没有计算可靠的外部账单金额；报告只记录请求耗时及结果，费用未知不能写成零。

免费默认搜索在本机 27 源中得到 6 次可用发现、20 次失败、1 次需配置。Tavily 对照改善了链接发现，但不会解决目标页面权限、风控或评论能力缺失。使用者若希望当前环境获得相同的通用搜索效果，需要显式配置 `WEB_SEARCH_PROVIDER=tavily`；本次没有修改本地 `.env`。

`27 tests passed` 只意味着 27 个来源均完成了状态记录和基本数据结构断言，不意味着 27 个来源采集成功。正式使用仍需按研究问题抽查原文、市场匹配和引用一致性。搜索摘要、营销文章、产品说明不能替代一手付费验证。

## 安全与回归

连接器相关 24 个回归测试通过，覆盖来源边界、精确目标 ID、正文/评论区别、点赞不冒充评分、语言识别、缺 Key、空结果和线程归属。两套 Sidecar 的 11 个安全测试通过：环回监听、Token、Origin、独立 profile 边界、本地网络阻断、无登录时失败和指定笔记约束。Sidecar 的真实登录/会话恢复仍未实测，不能计入通过。

```powershell
npx.cmd vitest run src/lib/research/connectors/connectors.test.ts src/lib/research/connectors/native.test.ts src/lib/research/connectors/language.test.ts src/lib/research/connectors/probe-summary.test.ts src/lib/discovery/site-adapters/zhihu-identity.test.ts
node --test sidecars/browser-scrape/security.test.mjs sidecars/xhs/security.test.mjs
```
