# Need2Code 数据源工作留痕

> 持续记录数据源相关改造与联网验证结果。  
> 最近更新：2026-08-11（知乎官方 OpenAPI `zhihu_search` + `ZHIHU_ACCESS_SECRET`；见 `docs/SIDECARS.md`）

---

## 0. 本轮「新增了几个数据源？」——清单

### 0.1 新增结构化站点适配器：**7 个**

抽取时识别 URL → 结构化写入 `PublicComment`（见 `src/lib/discovery/site-adapters/`）：

| # | 站点 | 取数方式 | 建议角色 | 本机/Key 验证 |
|---|------|----------|----------|----------------|
| 1 | **Stack Overflow / SE** | Stack Exchange API（`STACKEXCHANGE_KEY` 可选） | 默认可用 | ✅ Key 后 `quota_remaining≈9992` |
| 2 | **Product Hunt** | GraphQL（`PRODUCTHUNT_TOKEN`）优先；HTML 回退 | 有 Token 可用 | ✅ Token 可读帖子+**评论正文**（用户名 `[REDACTED]`）；`cursor` slug 本身 comments=0 |
| 3 | **App Store** | iTunes Customer Reviews RSS | 默认可用 | ✅ 冒烟 50 条 |
| 4 | **Google Play** | `@mradex77/google-play-scraper` + `GOOGLE_PLAY_PROXY` | 默认代码已接 | ⚠️ 需能访问 Google / 代理 |
| 5 | **Reddit** | 公开 `.json` | 实验 | ❌ 本机超时 / 待 Data API |
| 6 | **Twitter/X** | syndication / fxtwitter / cookie | 实验，高风险 | 视网络 |
| 7 | **LinkedIn** | 公开页 / cookie | 实验，不默认 | ❌ 451 登录墙 |
| 8 | **知乎** | **官方 OpenAPI `zhihu_search`（`ZHIHU_ACCESS_SECRET`）** → api_v4+Cookie → HTML | 单链/搜索 | ✅ Secret 后 `zhihu_search` 可出数 |
| 9 | **小红书** | **`XHS_SIDECAR_URL`**（`XHS_EXTRACT_CMD` / Playwright+`XHS_COOKIE`，建议 `XHS_DIRECT=1`） | 高风险单链 | ✅ 本机 Cookie+直连可出数 |
| 10 | **G2** | HTML → **`BROWSER_SIDECAR_URL` + 代理** | 单链兜底 | ❌ Clash 下仍常 403 |
| 11 | **Capterra** | 同上 | 单链兜底 | ❌ 同上 |
| 12 | **Chrome Web Store** | 同上 | 单链兜底 | ✅ sidecar 可出数 |
| 13 | **Indie Hackers** | HTML | 单链兜底 | 相对稳 |

### 0.2 取数通道替换（不算新「站点」，但换了底座）

| 通道 | 旧 | 新默认 |
|------|----|--------|
| 市场搜索 | Tavily | DuckDuckGo（可选 SearXNG / 显式 Tavily） |
| URL 抽页 | Firecrawl | builtin HTML（可选 Crawl4AI / 显式 Firecrawl） |
| GitHub | 官方 API | **不变**（多仓 + 搜仓） |

### 0.3 原有产品信号（未删）

问卷 / H5、粘贴与 CSV/Excel 评论、公开痛点分析、替代方案、证据板、GitHub Issues。

**合计口径（对外说法）：**  
在原有 GitHub + 问卷/导入之上，本阶段新增 **7 个站点适配器**，并把搜索/抽页改为 **自建默认**；其中建议公网试用主推：**GitHub + SO + App Store（+ 有 Token 时的 PH）**。

---

## 1. 目标与边界

1. **GitHub 继续官方 API**（Issues / Search）  
2. **搜索 / 抽页优先自建**，付费 API 仅作可选覆盖  
3. **社区 / 商店源优先结构化适配器**；失败要明确报错  
4. 公网试用避免强依赖商用付费或高封号风险源（X / LinkedIn）

---

## 2. 已完成改进时间线

### 2.1 替换 Tavily / Firecrawl（默认自建）

主要文件：`web-search-provider.ts`、`web-scrape-provider.ts`、`duckduckgo-search.ts`、`builtin-scrape.ts`、`crawl4ai-provider.ts` 等。

### 2.2 社区适配器第一批（SO / Reddit / PH）

- SO：Stack Exchange API  
- Reddit：`.json`  
- PH：先 HTML → **后改为 GraphQL + `PRODUCTHUNT_TOKEN`**（Cloudflare 下 HTML 不可用）

### 2.3 App Store / Play / X / LinkedIn

- App Store：iTunes RSS  
- Play：原 `google-play-scraper` → **`@mradex77/google-play-scraper`**（维护中的 TS 重写）

### 2.7 Google Play 加固（2026-08-02）

- 依赖：`@mradex77/google-play-scraper` + `undici`（ProxyAgent）
- 环境变量：`GOOGLE_PLAY_PROXY`（或 `HTTPS_PROXY`）、`GOOGLE_PLAY_TIMEOUT_MS`、`GOOGLE_PLAY_RETRIES`
- 地区回退：URL 的 `gl/hl` → `us/en` → `sg/en` → `gb/en`
- 评论全失败时：尝试 `app()` 元数据/描述作为弱信号（`googleplay_app_meta`）
- Python 侧（JoMingyu / app-reviews）仍作可选 sidecar，未打进 Next 主进程  
- X / LinkedIn：实验适配器 + 明确失败信息  

### 2.4 PH 评论能力澄清（2026-07-31）

脚本：`scripts/probe-ph-comments.mjs`  

结论：**Developer Token 可以读评论 `body`**；用户字段常为 `[REDACTED]`。  
此前 `slug=cursor` 返回 0 评论，是该帖在 API 中 `commentsCount=0`，不是 Token 只能读标题。

### 2.5 Git 作者清理

推送 tip 去掉 Cursor `Co-authored-by`，仅保留 `project maintainer`。

### 2.8 改造计划 v1 落地（2026-08-11）

公网门禁项已落地，详见 [`IMPROVEMENT_PLAN_v1.md`](./IMPROVEMENT_PLAN_v1.md)：

- **安全：** BYOK AES-GCM 加密、邀请码注册、密码策略、LLM base URL / HTML fetch SSRF
- **发现诚实：** 源能力矩阵、抽取失败明细、Settings 弱化 Tavily/Firecrawl
- **证据可信：** `empty_import`、demand_strength 钳制、Evidence bias callout、替代方案固定可见
- **Spec：** Validation Agent Spec → v0.5（默认 DuckDuckGo/SearXNG + builtin/Crawl4AI）

部署前确认 `.env`：`CREDENTIALS_ENCRYPTION_KEY`、`SIGNUP_INVITE_CODE`。

### 2.9 Hacker News + SearXNG 文档（2026-08-11）

- 适配器：`site-adapters/hackernews.ts`（Firebase `v0/item/{id}.json`，无需 Key）
- 能力矩阵：HN 归入「推荐」档
- 试用部署：`DEPLOY_PUBLIC_TRIAL.md` 补充 SearXNG 侧车说明

### 2.10 Agent 服务端队列 D4（2026-08-11）

- `ValidationRun.serverAdvance` + soft `leaseUntil`
- `GET|POST /api/cron/agent-advance`（`CRON_SECRET`）
- UI 轮询 + 关页可续文案；客户端与 cron 争用 lease 时 409 重试

---

## 3. 冒烟与探针命令

```bash
# 全适配器冒烟 → docs/artifacts/data-source-smoke-latest.json
LIVE_SITE_ADAPTER_SMOKE=1 npm run smoke:data-sources

# 实验源矩阵（Reddit/X/LI/知乎/小红书/G2/Capterra/CWS/IH/Play）
# → docs/artifacts/scraper-matrix-latest.json
node scripts/probe-scraper-matrix.mjs

# SO + PH（读 .env）
node scripts/smoke-so-ph.mjs

# PH 评论是否可读
node scripts/probe-ph-comments.mjs
```

制品：
- [`docs/artifacts/data-source-smoke-latest.json`](./artifacts/data-source-smoke-latest.json)
- [`docs/artifacts/scraper-matrix-latest.json`](./artifacts/scraper-matrix-latest.json)

### 2.10 知乎官方 OpenAPI（2026-08-11）

- `src/lib/discovery/zhihu-openapi.ts`：`ZHIHU_ACCESS_SECRET` → `GET /api/v1/content/zhihu_search`
- `importZhihu` 优先 OpenAPI，再回退 api_v4+Cookie / HTML
- 本机实测：`probe-zhihu-openapi.mjs "需求验证"` → HTTP 200、`Code=0`、5 条
- 文档：https://developer.zhihu.com/docs?key=zhihu_search

### 2.9 浏览器 + 代理 / 小红书 sidecar（2026-08-03 → 08-06）

- `src/lib/discovery/browser-sidecar.ts` + `fetch-html-smart.ts`（`fetch` 失败也回退浏览器）
- G2 / Capterra / Chrome Store：`BROWSER_SIDECAR_URL` / `BROWSER_PROXY`
- 小红书：`sidecars/xhs`（`extract_one.py` + Playwright 回退）；`XHS_DIRECT=1` 避开 Clash；笔记尽量带 `xsec_token`
- 2026-08-06 本机：修 Cookie 首字符引号后，Playwright 可抽正文；G2/Capterra 仍 403
- 文档：[`docs/SIDECARS.md`](./SIDECARS.md)；脚本：`npm run sidecar:install|browser|xhs`

### 2.8 GitHub 爬虫对照探针（2026-08-03）

对本机 Need2Code 适配器跑矩阵（有 `ZHIHU_COOKIE`、本地 `127.0.0.1:7890` 代理）：

| 源 | 本机结果 | 对照 GitHub 建议 |
|----|----------|------------------|
| Reddit | ❌ `.json` 不可达 | 优先 `praw` / Data API（待审核） |
| X/Twitter | ✅ fxtwitter 镜像 1 条 | `twscrape`/`twikit` 作更深 sidecar |
| LinkedIn | ❌ 451 | 不默认；手动粘贴 |
| 知乎 | ✅ Cookie + API 10 条 | 不必上 MediaCrawler 主进程 |
| 小红书 | ✅ Cookie + `XHS_DIRECT` + sidecar（2026-08-06） | Playwright / `extract_one.py`；链接带 `xsec_token` |
| G2 | ❌ 403（Playwright+Clash） | 住宅代理 / 手动粘贴 |
| Capterra | ❌ 403 | 同上 |
| Chrome Web Store | ✅ browser sidecar | `fetchHtmlSmart` 网络失败也会回退 |
| Indie Hackers | ✅ HTML 2 条 | 可继续单链 HTML |
| Google Play | ✅ 代理下 50 条 | `@mradex77` 已接入 |

原则不变：**不把 MediaCrawler 打进 Next 主进程**；实验源保持用户触发单链。

---

## 4. 产品结论（当前）

| 源 | 默认开启建议 | 说明 |
|----|----------------|------|
| DuckDuckGo / builtin scrape | ✅ | 默认 |
| GitHub API | ✅ | 默认 |
| Stack Overflow | ✅ | 建议配置 `STACKEXCHANGE_KEY` |
| App Store | ✅ | RSS，无 Key |
| Product Hunt | ✅（有 Token） | `PRODUCTHUNT_TOKEN` |
| Google Play | ⚠️ | `@mradex77` + 代理；评论失败可降级 app 元数据 |
| Reddit | ⚠️ | 网络敏感；优先等 Data API |
| Twitter/X | 实验 | syndication / fxtwitter；勿高频 |
| LinkedIn | ❌ | 不作为默认；手动导入 |
| 知乎 / 小红书 | ⚠️ 单链 | Cookie 可选；禁止定时爬 |
| G2 / Capterra | ⚠️ 单链 | 本地免费成功率低 |
| Chrome Web Store | ⚠️ 单链 | 注意频率 |
| Indie Hackers | ⚠️ 单链 | 相对可试 |
| Hacker News | 🔜 | 下一刀候选（官方 API） |

### 2.6 低频开源爬虫风格兜底（2026-08-01）

原则（与评估一致）：

- **不** vendoring MediaCrawler / Apify actor 到主仓（生命周期短、Cookie/签名重）
- 做成 **用户触发单链** site-adapter；失败要明确报错
- 共享 helpers：`scrape-fallback.ts`
- X：在 syndication 后增加 `api.fxtwitter.com` / `api.vxtwitter.com` 镜像
- 环境变量：`ZHIHU_COOKIE`、`XHS_COOKIE`（见 `.env.example`）

---

## 5. 环境变量

见仓库根目录 [`.env.example`](../.env.example)：

- `CREDENTIALS_ENCRYPTION_KEY` — 公网必填；BYOK 落库加密  
- `SIGNUP_INVITE_CODE` / `SIGNUP_RATE_LIMIT_PER_HOUR` — 试用注册管控  
- `ZHIHU_ACCESS_SECRET` — 知乎官方 OpenAPI  
- `STACKEXCHANGE_KEY` — https://stackapps.com/apps/oauth/register  
- `PRODUCTHUNT_TOKEN` — https://api.producthunt.com/v2/oauth/applications  
- `WEB_SEARCH_PROVIDER` / `SEARXNG_URL` / `WEB_SCRAPE_PROVIDER` / `CRAWL4AI_URL`  
- `TWITTER_AUTH_TOKEN` / `TWITTER_CT0` / `LINKEDIN_COOKIE`（实验）

---

## 6. 相关文档

- README / README_zh：能力表与数据源章节  
- [`IMPROVEMENT_PLAN_v1.md`](./IMPROVEMENT_PLAN_v1.md)：改造计划与落地进度  
- [`Need2Code_Validation_Agent_Spec.md`](./Need2Code_Validation_Agent_Spec.md)：Agent Spec v0.5  
- [`DEPLOY_PUBLIC_TRIAL.md`](./DEPLOY_PUBLIC_TRIAL.md)：公网试用 Key 策略  
- 适配器代码：`src/lib/discovery/site-adapters/`
