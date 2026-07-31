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
| **市场信号发现** | AI 关键词 + Tavily 搜索 + 候选来源 |
| **搜索需求分析** | 从已选来源生成搜索意图 / 需求强度 |
| **URL 正文抽取** | Firecrawl → 公开评论 → 痛点分析 |
| **GitHub Issues** | **一次导入 1–3 个仓**；Agent 也可按需求关键词 **自动搜仓** |
| **替代方案信号** | 从页面 / GitHub / 评论中抽取 workaround |
| **证据板** | 多信号卡片、综合判断、单仓/多仓偏差提示 |
| **多信号 PRD / Prompt** | 基于证据生成 PRD 与 `patch_existing` Prompt |
| **Validation Agent（alpha）** | 状态机编排、步骤持久化、重试/续跑、自动选源、GitHub 搜仓、证据审批闸门 |
| **自带 Key（BYOK）** | 登录后在 **设置** `/settings` 填写 LLM / Tavily / Firecrawl / GitHub |

问需 Code **不是**通用问卷工具，终点是 **是否值得做** 和 **第一版该做什么**。

## 当前产品方向

优先 **公网免费试用**（不做付费内测优先）：

1. 按 [DEPLOY_PUBLIC_TRIAL.md](docs/DEPLOY_PUBLIC_TRIAL.md) 部署  
2. 用户注册 → **设置里填自己的 API Key** → 跑 Discovery / Agent  
3. GitHub 建议 **2 个可比仓**（手填多行，或 Agent 自动搜索补齐）

公网试用主机 **不要** 在环境变量里填 LLM / Tavily / Firecrawl，费用由试用者自备 Key。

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
市场发现（搜索 / URL / 多仓 GitHub / 替代方案）
  ↓
证据板 →（可选 Validation Agent）→ 审批 → PRD → Coding Prompt
```

**Validation Agent（alpha）** 由前端逐步调用 `advance`（每次推进一步）：

```text
关键词 → Tavily 搜索 → 选源/抽页 → GitHub 搜仓+导入
→ 搜索需求/替代方案 → 证据板 → 人工审批 → PRD → Prompt
```

关闭页面会停在已完成步骤，重新进入可继续。尚无后台 Worker。

## 技术栈

- **框架：** Next.js 15（App Router）
- **UI：** Tailwind CSS 4
- **数据库：** SQLite + Prisma（规模上来再迁 PostgreSQL）
- **认证：** NextAuth.js（邮箱密码）
- **AI：** DeepSeek / OpenAI — **优先用户 Settings**；`.env` 仅作本地回退
- **发现：** Tavily、Firecrawl、GitHub REST + Search API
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
| `TAVILY_API_KEY` / `FIRECRAWL_API_KEY` / `GITHUB_TOKEN` | 可选服务器回退；**日常请用 `/settings`** |

注册后打开 **设置**，填写自己的 LLM / Tavily / Firecrawl / GitHub Key。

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

1. `/signup` 注册 → `/settings` 填写 API Key  
2. 创建项目（想法、用户、问题）  
3. 二选一：
   - **手动：** Discovery 一次粘贴 **2 个** GitHub 仓 → 证据板 → PRD → Prompt  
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
│   ├── discovery/        # Tavily / Firecrawl / GitHub
│   └── user-credentials.ts
prisma/schema.prisma
docker/                   # 公网试用容器入口
docs/                     # 规格、案例、部署说明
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
