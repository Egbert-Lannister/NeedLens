# 问需 Code（Need2Code）

[English](README.md)

**先验证需求，再开始 Vibe Coding。**

问需 Code 是面向独立开发者、Vibe Coding 玩家和产品副业人群的 **多信号需求验证工作台**。把产品想法转化为：验证假设、调研问卷、市场/GitHub 信号、证据板、MVP 优先级、PRD，以及可粘贴进 Cursor / Claude Code 的 `patch_existing` 开发 Prompt。

## 当前版本

**Need2Code v0.4-agent-alpha**

在稳定的 v0.3-beta 多信号工作流之上，增加了有预算、可恢复的 **Validation Agent**：自动发现来源、抽取正文、**多仓 GitHub（含按需求搜仓）**、综合证据板，并在人工审批后生成 PRD / Coding Prompt。

适合 **本地使用**、**公网免费试用部署** 和小范围演示。尚未做到「无人值守把产品写完并上线」（编码仍停在 Prompt）。

### 已支持能力

| 类别 | 能力 |
|------|------|
| **问卷验证** | AI 假设、问卷生成、编辑发布 |
| **H5 问卷** | 公开链接 `/s/{publicId}`、移动端填写、自动入库 |
| **公开/竞品评论** | 粘贴导入、CSV/Excel 映射预览 |
| **公开痛点分析** | 聚类痛点；URL 抽取 / GitHub 导入后可自动分析 |
| **市场信号发现** | AI 关键词 + **内置搜索**（DuckDuckGo / 可选 SearXNG）+ 候选来源 |
| **搜索需求分析** | 从已选来源生成搜索意图 / 需求强度 |
| **URL 正文抽取** | **内置 HTML 抽取**（可选 Crawl4AI）；命中站点时走 **结构化适配器** |
| **站点适配器** | SO / PH / App Store / Play / HN / Reddit / X / LinkedIn + 低频兜底（知乎、小红书、G2、Capterra、Chrome Web Store、Indie Hackers）；难站可选 **浏览器 / 小红书 sidecar** |
| **GitHub Issues** | **一次导入 1–3 个仓**；Agent 也可按需求关键词 **自动搜仓** |
| **替代方案信号** | 从页面 / GitHub / 评论中抽取 workaround |
| **证据板** | 多信号卡片、综合判断、单仓/多仓偏差提示 |
| **多信号 PRD / Prompt** | 基于证据生成 PRD 与 `patch_existing` Prompt |
| **Validation Agent（alpha）** | 状态机编排、步骤持久化、重试/续跑、自动选源、GitHub 搜仓、证据审批闸门 |
| **自带 Key（BYOK）** | `/settings` 填 **LLM**（必需）与可选 GitHub Token；搜索/抽页默认内置 |

### 数据源一览（取数）

| 数据源 | 方式 | 状态 |
|--------|------|------|
| 问卷 / H5 / CSV·粘贴评论 | 产品内建 | ✅ |
| 市场搜索 | DuckDuckGo（可选 SearXNG） | ✅ 默认 |
| 通用网页抽页 | builtin HTML（可选 Crawl4AI） | ✅ 默认 |
| GitHub Issues / 搜仓 | 官方 REST + Search API | ✅ |
| Stack Overflow | Stack Exchange API（`STACKEXCHANGE_KEY` 可选） | ✅ |
| Product Hunt | GraphQL（`PRODUCTHUNT_TOKEN`） | ✅ 需 Token |
| App Store 评论 | iTunes RSS | ✅ |
| Hacker News | 官方 Firebase API（无需 Key） | ✅ |
| Google Play 评论 | `@mradex77/google-play-scraper` + 可选 `GOOGLE_PLAY_PROXY` | ⚠️ 需能访问 Google |
| Indie Hackers | HTML | ⚠️ 低–中风险兜底 |
| 知乎 | 官方 OpenAPI `zhihu_search`（`ZHIHU_ACCESS_SECRET`）→ answers API / `ZHIHU_COOKIE` | ✅ 有 Access Secret |
| Chrome Web Store | HTML → 可选 `BROWSER_SIDECAR_URL` + 代理 | ⚠️ 中等；浏览器 sidecar 可帮忙 |
| 小红书 | `XHS_SIDECAR_URL`（Playwright + `XHS_COOKIE` / `XHS_EXTRACT_CMD`） | ⚠️ 需 Cookie + sidecar；建议 `XHS_DIRECT=1` |
| X / Twitter | syndication / fxtwitter / cookie | ⚠️ 高风险兜底 |
| Reddit | 公开 `.json` / 待 Data API | ❌ 本机常不可达 |
| G2 / Capterra | HTML → 浏览器 sidecar + 代理 | ❌ Clash 仍常被 Cloudflare 拦 |
| LinkedIn | 公开页 / cookie | ❌ 实验，不推荐默认 |

**可选 sidecar**（本机旁路；公网试用默认不依赖）：

- 浏览器抓取 `sidecars/browser-scrape` → `BROWSER_SIDECAR_URL`（**8765**）：G2 / Capterra / Chrome Web Store  
- 小红书 `sidecars/xhs` → `XHS_SIDECAR_URL`（**8766**）+ `XHS_COOKIE`；笔记链接尽量带 `xsec_token`  
- 说明：[docs/SIDECARS.md](docs/SIDECARS.md) · `npm run sidecar:install` / `sidecar:browser` / `sidecar:xhs`

工作留痕与冒烟结果：[docs/WORKLOG_DATA_SOURCES.md](docs/WORKLOG_DATA_SOURCES.md)

问需 Code **不是**通用问卷工具，终点是 **是否值得做** 和 **第一版该做什么**。

## 当前产品方向

优先 **公网免费试用**（不做付费内测优先）：

1. 按 [DEPLOY_PUBLIC_TRIAL.md](docs/DEPLOY_PUBLIC_TRIAL.md) 部署  
2. 用户注册 → **设置里填自己的 LLM Key** → 跑 Discovery / Agent  
3. GitHub 建议 **2 个可比仓**（手填多行，或 Agent 自动搜索补齐）

公网试用主机 **不要** 在环境变量里填 LLM Key（由试用者自备）。市场搜索 / URL 抽取默认走服务器内置能力；可选自建 `SEARXNG_URL` / `CRAWL4AI_URL`。

## 验证现状

产品基线为 **v0.3-beta stable**（Case 01 + Case 05 已完成）。Validation Agent 仍是其上的 **alpha 编排层**。

| Case | 状态 | 结论 |
|------|------|------|
| **Case 01 元验证** | 完成 | H4 部分成立 — Need2Code **4.0** vs Direct AI **1.7** |
| **Case 05 Maintainer 工具** | 完成 | 部分通过 — lazygit + Bruno **147** 条 GitHub 记录；多仓聚合已修 |

**最强楔子：** GitHub Issues → AI triage → 证据板 → Roadmap/PRD → `patch_existing` Cursor Prompt  

完整总结：[Need2Code_v0.3_beta_Validation_Summary.md](docs/Need2Code_v0.3_beta_Validation_Summary.md)

## 核心链路

```text
想法 → 假设 → 问卷 → 回收
  ↓
市场发现（内置搜索 / 抽页或站点适配器 / 多仓 GitHub API / 替代方案）
  ↓
证据板 →（可选 Validation Agent）→ 审批 → PRD → Coding Prompt
```

**Validation Agent（alpha）** 由前端逐步调用 `advance`（每次推进一步）：

```text
关键词 → 内置搜索 → 选源 → 抽页或 SO/PH/商店等适配器 → GitHub API 搜仓+导入
→ 搜索需求/替代方案 → 证据板 → 人工审批 → PRD → Prompt
```

关闭页面会停在已完成步骤，重新进入可继续。尚无后台 Worker。

## 技术栈

- **框架：** Next.js 15（App Router）
- **UI：** Tailwind CSS 4
- **数据库：** SQLite + Prisma（规模上来再迁 PostgreSQL）
- **认证：** NextAuth.js（邮箱密码）
- **AI：** DeepSeek / OpenAI — **优先用户 Settings**；`.env` 仅作本地回退
- **发现：** DuckDuckGo / SearXNG；builtin / Crawl4AI；站点适配器；可选 `sidecars/browser-scrape` + `sidecars/xhs`；GitHub REST + Search API
- **导入：** PapaParse（CSV）、SheetJS（Excel）
- **部署：** Docker + 持久化 SQLite 卷 — 见 [DEPLOY_PUBLIC_TRIAL.md](docs/DEPLOY_PUBLIC_TRIAL.md)

## 快速开始

### 环境要求

- Node.js 18+
- npm

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

```bash
cp .env.example .env
```

| 变量 | 说明 |
|------|------|
| `DATABASE_URL` | 默认 `file:./dev.db` |
| `NEXTAUTH_URL` | 如 `http://localhost:3000` |
| `NEXTAUTH_SECRET` | 随机密钥（建议 ≥32 位） |
| `NEXT_PUBLIC_APP_URL` | H5 问卷链接前缀 |
| `AI_PROVIDER` | `auto` / `deepseek` / `openai` / `mock`（可选服务器回退） |
| `DEEPSEEK_*` / `OPENAI_*` | 可选服务器回退 |
| `WEB_SEARCH_PROVIDER` | `auto`（默认 DuckDuckGo；设了 `SEARXNG_URL` 则优先） |
| `SEARXNG_URL` / `CRAWL4AI_URL` | 可选自建搜索 / 抽取 |
| `STACKEXCHANGE_KEY` | 可选；提高 SO 配额 — [注册 Key](https://stackapps.com/apps/oauth/register) |
| `PRODUCTHUNT_TOKEN` | PH GraphQL Developer Token — [应用面板](https://api.producthunt.com/v2/oauth/applications) |
| `GITHUB_TOKEN` | 可选；也可在 `/settings` 填写 |

注册后打开 **设置**，至少填写 LLM Key；GitHub Token 可选。主机侧可按需配置 SO / PH Key。

**切勿把 Key 提交到 Git。**

### 3. 初始化数据库

```bash
npx prisma db push
```

### 4. 启动

```bash
npm run dev
```

访问 [http://localhost:3000](http://localhost:3000)。

### 界面语言

右上角 **EN / 中文**（`localStorage`：`n2c_locale`）。

### 5. 推荐流程

1. `/signup` 注册 → `/settings` 填写 LLM Key  
2. 创建项目（想法、用户、问题）  
3. 二选一：
   - **手动：** Discovery 搜源 / 粘贴 **2 个** GitHub 仓或 SO·PH·App Store 链接 → 抽取 → 证据板 → PRD → Prompt  
   - **Agent：** Validation Agent（GitHub 可留空自动搜仓，或手填 2 个 URL）→ 审批证据 → PRD / Prompt  
4. 把 `patch_existing` Prompt 复制到 Cursor / Claude Code  

## 目录结构

```text
src/
├── app/
│   ├── api/              # REST API
│   ├── settings/         # BYOK 设置页
│   └── projects/         # 项目工作台
├── components/
│   ├── agent/            # Validation Agent
│   ├── discovery/        # 市场信号发现
│   └── signals/          # 公开痛点 / 证据板
├── lib/
│   ├── agent/            # Agent 编排与策略
│   ├── ai/
│   ├── discovery/        # 搜索/抽页 + site-adapters/ + GitHub
│   └── user-credentials.ts
prisma/schema.prisma
docker/                   # 公网试用容器入口
docs/                     # 规格、案例、部署、数据源留痕 WORKLOG_DATA_SOURCES.md
scripts/                  # smoke-so-ph.mjs / probe-ph-comments.mjs 等
```

## 公网试用 / 生产注意

- 免费试用可用 Docker + 卷挂载 SQLite；扩容再迁 PostgreSQL。  
- 配置强 `NEXTAUTH_SECRET` 与 HTTPS `NEXTAUTH_URL`。  
- AI / 发现结果仅供决策参考。  
- **未做**付费与额度；用户自备 Key。  
- Agent **尚未**自动执行 Prompt 或开 PR。  

部署步骤：[docs/DEPLOY_PUBLIC_TRIAL.md](docs/DEPLOY_PUBLIC_TRIAL.md)

## 常用命令

| 命令 | 说明 |
|------|------|
| `npm run dev` | 开发模式 |
| `npm run build` | 生产构建 |
| `npm test` | 回归测试 |
| `npm start` | 生产运行 |
| `npm run db:push` | 同步数据库结构 |
| `npm run db:studio` | Prisma Studio |

## 相关文档

| 文档 | 用途 |
|------|------|
| [DEPLOY_PUBLIC_TRIAL.md](docs/DEPLOY_PUBLIC_TRIAL.md) | 公网免费试用部署 |
| [Need2Code_Validation_Agent_Spec.md](docs/Need2Code_Validation_Agent_Spec.md) | Validation Agent 规格 |
| [Need2Code_v0.3_beta_User_Guide.md](docs/Need2Code_v0.3_beta_User_Guide.md) | v0.3-beta 用户指南 |
| [Need2Code_v0.3_beta_Validation_Summary.md](docs/Need2Code_v0.3_beta_Validation_Summary.md) | Case 01 + 05 总结 |
| [Need2Code_Product_Development_Doc.md](docs/Need2Code_Product_Development_Doc.md) | 产品开发文档 |
| [Need2Code_Product_Guide.md](docs/Need2Code_Product_Guide.md) | 产品说明 |

## 许可证

见 [LICENSE](LICENSE)。
