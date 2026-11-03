# 本地来源配置、浏览器会话与实测

> Node 版本历史说明；当前 Python 应用的安装和运行请见[项目说明](../../README.md)。

适用版本：`0.7.0-alpha.0`。Sidecar 是用户按需启动的本地辅助进程，只响应页面抓取/会话请求，不是研究 Worker，不做定时采集。无需安装系统服务。

Python/FastAPI 文档提取服务已接入：设置 `WEB_SCRAPE_PROVIDER=python`，运行 `npm run sidecar:extract`。安装、令牌、限额和回退详见 文档提取服务（历史源码路径 `sidecars/document-extract/README.md`；ZIP 归档已于 2026-11-03 移除）。它处理主应用传入的 HTML，不承担浏览器登录或页面抓取。

## 1. 先完成主应用迁移与模型配置

已有数据库请先停止开发服务器与 Prisma Studio，然后运行：

```bash
node scripts/migrate-research.mjs
npx prisma generate
```

脚本先备份 SQLite，再严格核对历史基线并执行增量迁移；也支持空库。不要在现有库上用 `db push` 或重置绕过迁移问题。用户在设置页配置真实模型，新研究引擎不使用 mock 作为正式结果。

一般公开来源并不需要浏览器。优先原生 API，其次允许访问的公开页面；受登录、配额或平台权限限制时记录状态，并允许用户导入材料。配置凭证和登录成功都不等于数据访问已经实测通过。

## 2. 独立浏览器 Sidecar（推荐的手动登录路径）

| 项目 | 配置 |
|---|---|
| 目录 | `sidecars/browser-scrape` |
| 监听 | 仅 `127.0.0.1`，默认端口 `8765` |
| 主应用地址 | `BROWSER_SIDECAR_URL=http://127.0.0.1:8765` |
| 认证 | `BROWSER_SIDECAR_TOKEN`，至少 24 字符随机值，主应用与 Sidecar 相同 |
| 会话目录 | Sidecar 内 `.profiles/`，按用户/来源隔离，已加入 Git 忽略 |
| 可选代理 | `BROWSER_PROXY`；未配置不默认依赖某个本机代理端口 |

先在仓库根 `.env` 配置随机令牌（不要提交），再安装并在单独终端按需启动：

```bash
npm run sidecar:install
npm run sidecar:browser
```

服务读取仓库根 `.env`；进程环境变量优先。当前 Sidecar 不自动加载 `.env.local`，只把令牌放进该文件会导致主应用有配置而 Sidecar 缺配置；若使用进程环境变量，需为两个进程设置相同值。默认安装包含 Chromium。主应用另一个终端运行 `npm run dev`。关闭 Sidecar 终端即可结束进程，不影响已保存研究结果；未退出的持久 profile 留在本机供之后复用。

在 Agent 的来源配置区域，用户主动选择“登录”，在弹出的**独立**浏览器窗口完成手动登录。不会附着或复制日常浏览器 profile，不自动输入账号密码或处理验证码。

状态分别描述服务可达、可见 DOM 的登录检查、API 资格与目标访问。存在 profile 不代表已登录；控件无法识别、风控或检查失败时保留未验证状态。具体页面仍需独立访问验证。退出操作只关闭并删除当前用户/来源的隔离 profile，不修改用户日常浏览器。

### 显式复用小红书旧 Cookie

已有根 `.env` 的 `XHS_COOKIE`（兼容 `XIAOHONGSHU_COOKIE`）不必重新粘贴到网页或聊天。先配置主应用与侧车匹配的本地令牌，并在侧车本地环境设置 `BROWSER_COOKIE_OWNER_ID=<允许复用的 Need2Code 账号 ID>` 后按需启动/重启。这是 Need2Code 的账号 ID，不是小红书 ID；当前账号可从自己的 `/api/auth/session` 查看，不要公开粘贴响应或凭证。全局 Cookie 未绑定或绑定其他账号时拒绝复用，但仍可手动登录；网页不能自行认领或修改归属。

检查会话后，在来源连接中点击“复用已配置的小红书 Cookie”，明确确认该凭证属于自己且仅导入**当前登录账号、当前小红书来源**的独立 profile。此操作可能替换该 profile 中同名 Cookie；不会复制日常浏览器、影响其他账号/来源，也不写入研究结论。隔离目录本身不等于使用全局凭证的授权；授权链是 Next 当前登录身份、服务端持有的侧车令牌、本地固定 owner 绑定以及 owner/source profile，不允许前端自行指定身份。

只有侧车读取本地配置；网页不接收 Cookie 正文。服务启动、检查会话、正常采集均不会自动导入。导入与随后实际可见 DOM 登录检查使用同一会话锁。界面将“配置存在”“导入成功”“登录有效”分开：导入后仍可能需登录、受阻或无法核实。验证码/权限/风控仍停止；V3 只沿原笔记身份读取可见 DOM，不回退私有签名客户端。会话材料仍遵循现有私有性标记，不隐式进入冻结的公共对照批次。

Cookie 请求头不含可信到期时间；不人为延长有效期，也不保证浏览器重启后仍存活。清除独立会话不会删除 `.env` 配置，但不会自动重新导入；需要再次由用户明确选择复用或手动登录。本轮仅完成离线合成测试，**真实 Cookie 登录、失效、重新登录和重启恢复尚未实测通过**。

### 调用接口

浏览器前端通过主应用认证代理：

```text
GET  /api/research/sources/{sourceId}/session
POST /api/research/sources/{sourceId}/session  {"action":"login"}
POST /api/research/sources/{sourceId}/session  {"action":"logout"}
POST /api/research/sources/xiaohongshu/session  {"action":"reuse_cookie","confirmed":true}
```

主应用从登录会话补上用户 ID，不相信前端传入的用户身份，也不把令牌、Cookie 或 profile 路径返回客户端。复用 Cookie 额外要求同源 JSON、明确确认，拒绝前端携带身份覆盖、Cookie 或其他额外字段。小红书状态额外返回“是否配置、是否已绑定、当前账号是否获准复用”的布尔值，不暴露绑定账号 ID，也不能视为登录有效。仅对登记支持浏览器登录的来源开放此入口。

Sidecar 内部接口全部要求 `Authorization: Bearer <BROWSER_SIDECAR_TOKEN>`：

```text
GET  /health
GET  /session/status?sourceId=...&userId=...
POST /session/login   {sourceId,userId}
POST /session/logout  {sourceId,userId}
POST /session/reuse_cookie {sourceId:"xiaohongshu",userId,confirmed:true}
POST /fetch           {url,sourceId,userId,waitMs?}
```

浏览器来源直接调用被拒绝。访问检查来源域名、URL 和私网目的地，不接受调用者任意代理/Cookie，不开放 shell 端点，不允许下载和 service worker。旧调用缺用户 ID 时使用不含持久会话的新浏览器。

本地认证/边界回归（不打开登录窗口）：

```bash
node --test sidecars/browser-scrape/security.test.mjs sidecars/browser-scrape/dom-policy.test.mjs sidecars/browser-scrape/configured-cookie.test.mjs
```

## 3. 小红书旧专业 Sidecar（保留的手动兼容路径）

`sidecars/xhs` 仍供既有手动导入使用，默认 `127.0.0.1:8766`。研究 v2 优先使用通用独立浏览器会话，不要求复制 Cookie。

```env
XHS_SIDECAR_URL=http://127.0.0.1:8766
XHS_SIDECAR_TOKEN=<至少24字符随机令牌>
XHS_COOKIE=<可选，本地敏感信息>
XHS_DIRECT=1
```

`XHS_SIDECAR_TOKEN` 未配置时可复用 `BROWSER_SIDECAR_TOKEN`。请求同样需要 Bearer 认证。`XHS_DIRECT=1` 是直连选项，不保证目标站点可用；仅在需要时设置 `XHS_PROXY`。

```bash
npm run sidecar:xhs
```

可选 `XHS_EXTRACT_CMD` 可调用仓库 `extract_one.py` 或用户自行配置的外部采集工具；这不是自动安装 MediaCrawler，也不是允许任意输入执行命令。其配置属于本地受信任环境，不提供给网页请求控制。

必须传指定笔记的完整 HTTPS URL，必要时由用户提供有效 `xsec_token`。缺参数、失效登录、权限/风控失败均记录失败，**不能换抓推荐信息流中的另一篇笔记**。外部命令输出必须带匹配请求的 `note_id`。笔记正文不自动等于评论，点赞不当作评分。

详情见 browser-scrape README（历史源码路径 `sidecars/browser-scrape/README.md`；ZIP 归档已于 2026-11-03 移除） 和 XHS README（历史源码路径 `sidecars/xhs/README.md`；ZIP 归档已于 2026-11-03 移除）。Cookie、token、profile 不应出现在 issue、报告或 Git 提交中。

## 4. 来源 Key 与真实能力

| 配置 | 使用范围 | 不能推导的结论 |
|---|---|---|
| 用户 Settings / `GITHUB_TOKEN` | GitHub REST/Search | 有 Token 不等于所有私有仓库授权；本轮不自动访问私有仓库 |
| `STACKEXCHANGE_KEY` | Stack Exchange 可选配额 | 票数不是星级评分 |
| `PRODUCTHUNT_TOKEN` | 既有 GraphQL 适配器 | 产品介绍不是用户评论 |
| `ZHIHU_ACCESS_SECRET` | 官方搜索发现 | 某次搜索成功不证明指定 URL 正文或评论可读 |
| `YOUTUBE_API_KEY` | Data API 搜索、视频元信息、评论 | 不提供视频转录；评论可能关闭/权限不足 |
| `V2EX_TOKEN` | 可选 v2 主题/回复接口 | 不是官方关键词搜索权限；发现使用站点搜索 |
| `DISCOURSE_BASE_URL` | 公开论坛实例搜索 | 不自动获得私有社区权限 |
| 用户提供 RSS/Atom URL | 读取 feed 条目 | Feed 摘要不是用户反馈/评论 |
| `TAVILY_API_KEY` / `SEARXNG_URL` | 通用/站点限定搜索 | 搜索摘要不算正文，站点发现不等于原生平台搜索 |

知乎当前代码使用官方 OpenAPI 搜索发现候选，指定链接抽取单独处理；不再把不相干搜索命中当作目标 URL 的正文。Reddit Data API 有独立访问资格/审批约束，本地网页登录成功并不等于 API 可用。本轮没有通过假设环境变量来声称已完成 Reddit OAuth 授权。

G2、Capterra、Chrome Web Store 等站点即使浏览器能返回 HTML，也可能只有产品信息，仍按保守类型存储；B站、微博、豆瓣、贴吧的公开页面路径不承诺真实评论/弹幕采集。访问受阻时允许粘贴/文件导入，不自动绕过。

## 5. 逐源真实探针

默认 `npm test` 不主动访问全平台。以下是用户主动触发的真实网络探针，会使用已配置的搜索/API 配额，按来源执行一次小规模发现和至多一个候选正文抽取：

```powershell
$env:RESEARCH_SOURCE_PROBE = "1"
$env:RESEARCH_PROBE_TAG = "local-20260928"
npx vitest run src/lib/research/connectors/live-probe.test.ts
```

结果保存到 `docs/source-probes/<tag>.json`。使用不同 tag 保留历史观测，不把后来成功覆盖掉早先失败的背景。可选只测部分来源：

```powershell
$env:RESEARCH_PROBE_SOURCES = "github,stackoverflow,youtube,v2ex,discourse,rss"
$env:RESEARCH_PROBE_RSS_URL = "https://hnrss.org/newest"
npx vitest run src/lib/research/connectors/live-probe.test.ts
```

`RESEARCH_PROBE_USER_ID` 可指定本地用户以解析其来源凭证，未指定默认探针身份仅使用可用本地环境配置。`WEB_SEARCH_PROVIDER` 决定站点限定搜索后端；选择 Tavily 前配置对应 Key。不要把真实凭证放进 tag 或 URL 参数。

结果分别记录查询与语言、实测时间、声明/实际发现方式、候选 URL、正文方法、discovery/detail/replies、凭证/readiness、返回量、失败原因和耗时。敏感分享链接参数会从记录 URL 中移除；探针不输出 API Key 或原始 Cookie。

解释规则：

- 测试命令退出成功只代表探针完成并保存观察，不代表所有来源通过。
- `not_attempted`、`unverified`、缺 Key/权限、登录失效不能计入接入成功。
- `partial` 需要查看实际证据类型和 warnings，不能一概当作评论成功。
- 有讨论正文不自动证明回复已采集；评论独立计数/验证。
- 单次 URL 成功不证明平台完整性；一次空查询也不能证明该平台没有相关需求。

已有记录位于 [source-probes](source-probes/)。旧探针 `npm run smoke:scraper-matrix` 与 `scripts/probe-sidecars-live.mjs` 保留用于历史手动适配器诊断，不取代新矩阵的能力声明。

## 6. 不在本轮范围

不安装常驻 Worker/系统服务，不配置定时采集，不绕过验证码/访问控制，不自动联系平台用户，不用别人的会话，不自动复制日常浏览器的登录态。来源不可用时保留缺口，要求用户修正配置、手动登录或导入有权提供的材料。
