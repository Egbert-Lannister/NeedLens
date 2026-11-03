# 公网免费试用部署指南

> Node 版本历史说明；当前 Python 应用的安装和运行请见[项目说明](../../README.md)。

> 目标：把 Need2Code 部署成 **可注册、可试用** 的公网实例。  
> 策略：先用 **Docker + 持久化 SQLite 卷**（不迁 PostgreSQL），尽快上线；流量上来再考虑 Postgres。

---

## 推荐平台

**Railway**（优先）或 **Render**。不要用纯 Vercel Serverless + 本地 SQLite（无持久盘会丢库）。

你需要自备：

| 项 | 说明 |
|----|------|
| 平台账号 | Railway / Render |
| AI Key | 试用者在 `/settings` 自填 LLM Key（主机可留空） |
| **必填（公网）** | `CREDENTIALS_ENCRYPTION_KEY`（`openssl rand -hex 32`）加密用户 BYOK；`SIGNUP_INVITE_CODE` 邀请注册 |
| 可选 | `SEARXNG_URL`、`CRAWL4AI_URL`；`GITHUB_TOKEN`；`ZHIHU_ACCESS_SECRET` |

详见改造计划门禁：[`IMPROVEMENT_PLAN_v1.md`](IMPROVEMENT_PLAN_v1.md)。

---

## 一键思路（Railway + Dockerfile）

1. 把本仓库推到 GitHub（若尚未推送）。
2. [Railway](https://railway.app) → New Project → Deploy from GitHub → 选 Need2Code。
3. 设置 **Root** 用仓库根目录；Railway 会检测到 `Dockerfile`。
4. 添加 **Volume**，挂载路径：`/data`（SQLite 落在 `/data/prod.db`）。
5. 配置环境变量（见下表）。
6. 生成公网 Domain；把 `NEXTAUTH_URL` / `NEXT_PUBLIC_APP_URL` 改成该 HTTPS 地址。
7. Deploy → 用 `/signup` 注册第一个账号自测。

本地验证镜像（可选）：

```bash
docker build -t need2code .
docker run --rm -p 3000:3000 -v need2code-data:/data ^
  -e NEXTAUTH_URL=http://localhost:3000 ^
  -e NEXT_PUBLIC_APP_URL=http://localhost:3000 ^
  -e NEXTAUTH_SECRET=change-me-to-a-random-secret-at-least-32-chars ^
  need2code
```

（公网试用主机不要注入 LLM Key；用户在 `/settings` 自填。搜索/抽页默认内置。）

---

## 必填环境变量

| 变量 | 示例 | 说明 |
|------|------|------|
| `NEXTAUTH_URL` | `https://your-app.up.railway.app` | 必须与公网 URL 一致 |
| `NEXT_PUBLIC_APP_URL` | 同上 | 问卷/分享链接 |
| `NEXTAUTH_SECRET` | 随机 ≥32 字符 | `openssl rand -base64 32` |
| `DATABASE_URL` | `file:/data/prod.db` | 入口脚本默认也会设这个 |

### 不要在公网试用主机上填这些（让用户自己在 /settings 填）

| 变量 | 说明 |
|------|------|
| `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` | 用户自备 LLM Key |
| `GITHUB_TOKEN` | 可选，用户也可在设置里填 |

市场搜索默认 **DuckDuckGo**；URL 抽取默认 **builtin HTML**。可选自建与站点 Key：

| 变量 | 说明 |
|------|------|
| `SEARXNG_URL` | 自建 SearXNG（需开启 `format=json`） |
| `CRAWL4AI_URL` | 自建 Crawl4AI Docker API |
| `WEB_SEARCH_PROVIDER` / `WEB_SCRAPE_PROVIDER` | `auto` / `duckduckgo` / `searxng` / `builtin` / `crawl4ai`；仅在显式设为 `tavily` / `firecrawl` 时才用付费 Key |
| `STACKEXCHANGE_KEY` | 可选；提高 Stack Overflow 配额 |
| `PRODUCTHUNT_TOKEN` | 可选；启用 Product Hunt GraphQL（评论正文可读，用户名常 redacted） |

#### 可选：自建 SearXNG（试用主机推荐）

DuckDuckGo 默认可用，但偶发限流。试用主机若有一台旁路机器，可挂 SearXNG 提升搜索稳定性：

```bash
# 示例：官方 searxng docker；务必在 settings.yml 打开 JSON 输出
# search.formats 含 json
docker run -d --name searxng -p 8080:8080 searxng/searxng:latest
```

然后设置：

```bash
SEARXNG_URL=http://127.0.0.1:8080
# 可选显式：WEB_SEARCH_PROVIDER=searxng
# 默认 WEB_SEARCH_PROVIDER=auto 时，只要 SEARXNG_URL 可用就会优先用它
```

本阶段另有站点适配器：App Store（RSS）、**Hacker News（Firebase API，无需 Key）**、Google Play、Reddit、X、LinkedIn（后三者多为实验，见 [WORKLOG_DATA_SOURCES.md](WORKLOG_DATA_SOURCES.md)）。

本地自用仍可把 LLM Key 放进 `.env` 作为回退；**有登录会话时优先用用户 Settings 里的 Key**。

---

## 免费试用运营注意（重要）

1. **LLM 费用由试用者自己出** — 注册后打开 `/settings` 填写 LLM（及可选 GitHub Token）。搜索/抽页默认内置，无需 Tavily/Firecrawl。  
2. **先开注册门槛** — 当前需邀请码（`SIGNUP_INVITE_CODE`）；小范围发链接即可。  
3. **Key 加密落库** — 公网必须配置 `CREDENTIALS_ENCRYPTION_KEY`。  
4. **Agent 关页可续（可选）** — 设置 `CRON_SECRET`，并让平台每 30–60s 调用一次：

```bash
curl -H "Authorization: Bearer $CRON_SECRET" \
  "https://your-app.example/api/cron/agent-advance"
```

未配置 cron 时，浏览器内仍会逐步 `advance`；配置后即使关标签也会由服务端推进到证据审批。

---

## 上线后最小验收

- [ ] `/signup` 能注册（正确邀请码）
- [ ] `/settings` 能保存自己的 LLM Key（库中为密文）
- [ ] 不填 Tavily/Firecrawl 也能搜索候选来源并抽取 URL
- [ ]（可选）配置 `STACKEXCHANGE_KEY` / `PRODUCTHUNT_TOKEN` 后可抽取 SO / PH 链接
- [ ]（可选）配置 `CRON_SECRET` 后 `/api/cron/agent-advance` 返回 200
- [ ] 能创建项目
- [ ] 能导入一个公开 GitHub repo
- [ ] Evidence Board 能出摘要
- [ ]（可选）Validation Agent 能跑到审批点

---

## 发给试用者的短文案

> Need2Code 公网免费试用：用公开 GitHub Issues 整理痛点 / 证据板，并可生成 PRD 与 Cursor Prompt。  
> 打开：[你的 URL] → 注册 → **设置里填入你自己的 LLM Key** → 新建项目 → 粘贴公开 repo。  
> 仅用公开数据；输出可能不准，欢迎直接跟我说哪里离谱。

---

## 何时再迁 PostgreSQL

出现这些情况再迁（Neon / Supabase / Railway Postgres）：

- 多实例水平扩展
- 需要备份/迁移更稳
- SQLite 卷成为瓶颈

当前免费试用阶段 **不必先迁库**。
