# Need2Code 数据源工作留痕

> 持续记录数据源相关改造与联网验证结果。  
> 最近更新：2026-07-31（PH GraphQL 鉴权通过；文档与 README 同步）

---

## 0. 本轮「新增了几个数据源？」——清单

### 0.1 新增结构化站点适配器：**7 个**

抽取时识别 URL → 结构化写入 `PublicComment`（见 `src/lib/discovery/site-adapters/`）：

| # | 站点 | 取数方式 | 建议角色 | 本机/Key 验证 |
|---|------|----------|----------|----------------|
| 1 | **Stack Overflow / SE** | Stack Exchange API（`STACKEXCHANGE_KEY` 可选） | 默认可用 | ✅ Key 后 `quota_remaining≈9992` |
| 2 | **Product Hunt** | GraphQL（`PRODUCTHUNT_TOKEN`）优先；HTML 回退 | 有 Token 可用 | ✅ Token 可读帖子+**评论正文**（用户名 `[REDACTED]`）；`cursor` slug 本身 comments=0 |
| 3 | **App Store** | iTunes Customer Reviews RSS | 默认可用 | ✅ 冒烟 50 条 |
| 4 | **Google Play** | `google-play-scraper` | 默认代码已接 | ⚠️ 本机连 Google 超时；换网络再验 |
| 5 | **Reddit** | 公开 `.json` | 实验 | ❌ 本机超时 |
| 6 | **Twitter/X** | syndication / cookie | 实验 | ❌ 需 cookie 或旁路 |
| 7 | **LinkedIn** | 公开页 / cookie | 实验，不默认 | ❌ 451 登录墙 |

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
- Play：`google-play-scraper` 依赖  
- X / LinkedIn：实验适配器 + 明确失败信息  

### 2.4 PH 评论能力澄清（2026-07-31）

脚本：`scripts/probe-ph-comments.mjs`  

结论：**Developer Token 可以读评论 `body`**；用户字段常为 `[REDACTED]`。  
此前 `slug=cursor` 返回 0 评论，是该帖在 API 中 `commentsCount=0`，不是 Token 只能读标题。

### 2.5 Git 作者清理

推送 tip 去掉 Cursor `Co-authored-by`，仅保留 `project maintainer`。

---

## 3. 冒烟与探针命令

```bash
# 全适配器冒烟 → docs/artifacts/data-source-smoke-latest.json
LIVE_SITE_ADAPTER_SMOKE=1 npm run smoke:data-sources

# SO + PH（读 .env）
node scripts/smoke-so-ph.mjs

# PH 评论是否可读
node scripts/probe-ph-comments.mjs
```

制品：[`docs/artifacts/data-source-smoke-latest.json`](./artifacts/data-source-smoke-latest.json)

---

## 4. 产品结论（当前）

| 源 | 默认开启建议 | 说明 |
|----|----------------|------|
| DuckDuckGo / builtin scrape | ✅ | 默认 |
| GitHub API | ✅ | 默认 |
| Stack Overflow | ✅ | 建议配置 `STACKEXCHANGE_KEY` |
| App Store | ✅ | RSS，无 Key |
| Product Hunt | ✅（有 Token） | `PRODUCTHUNT_TOKEN` |
| Google Play | ⚠️ | 代码已接；视网络 |
| Reddit | ⚠️ | 网络敏感 |
| Twitter/X | 实验 | cookie / twscrape |
| LinkedIn | ❌ | 不作为默认；手动导入 |
| Hacker News | 🔜 | 下一刀候选 |

---

## 5. 环境变量

见仓库根目录 [`.env.example`](../.env.example)：

- `STACKEXCHANGE_KEY` — https://stackapps.com/apps/oauth/register  
- `PRODUCTHUNT_TOKEN` — https://api.producthunt.com/v2/oauth/applications  
- `WEB_SEARCH_PROVIDER` / `SEARXNG_URL` / `WEB_SCRAPE_PROVIDER` / `CRAWL4AI_URL`  
- `TWITTER_AUTH_TOKEN` / `TWITTER_CT0` / `LINKEDIN_COOKIE`（实验）

---

## 6. 相关文档

- README / README_zh：能力表与数据源小节  
- [`DEPLOY_PUBLIC_TRIAL.md`](./DEPLOY_PUBLIC_TRIAL.md)：公网试用 Key 策略  
- 适配器代码：`src/lib/discovery/site-adapters/`
