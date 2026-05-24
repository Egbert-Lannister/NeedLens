# 问需 Code（Need2Code）

[English](README.md)

**先验证需求，再开始 Vibe Coding。**

问需 Code 是面向 Vibe Coding 玩家、独立开发者和产品副业人群的 AI 需求验证工作台。把一个产品想法快速转化为：验证假设、调研问卷、用户反馈分析、MVP 功能优先级、PRD，以及可直接用于 Cursor / Claude Code 的开发提示词。

本仓库实现产品文档 **MVP v0.1**（参见 `Need2Code_Product_Development_Doc.md` 与 `Need2Code_Product_Guide.md`）。

## 核心价值链路

```text
想法 → 验证假设 → 问卷 → 回收数据 → 分析报告 → MVP 范围 → PRD → 开发 Prompt
```

| 阶段 | 能力 |
|------|------|
| Web MVP | 注册登录、项目管理、AI 生成假设与问卷、编辑保存、CSV/Excel 导入、分析报告、PRD、Coding Prompt |
| H5 问卷 | 发布公开链接 `/s/{publicId}`、手机端填写、自动入库、基础防重复提交 |

问需 Code **不是**通用问卷工具，终点是 **是否值得做** 和 **第一版该做什么**，而不是统计图表或 Excel 导出。

## 技术栈

- **框架：** Next.js 15（App Router）
- **UI：** Tailwind CSS 4
- **数据库：** SQLite + Prisma（生产可换 PostgreSQL / Supabase）
- **认证：** NextAuth.js（邮箱密码）
- **AI：** OpenAI API（未配置时使用结构化 Mock 数据，便于本地体验全流程）
- **导入：** PapaParse（CSV）、SheetJS（Excel）

## 快速开始

### 环境要求

- Node.js 18+
- npm

### 1. 安装依赖

```bash
npm install
```

### AI 提供商（DeepSeek）

在 `.env` 中设置 `AI_PROVIDER=deepseek` 与 `DEEPSEEK_API_KEY`。`AI_PROVIDER=auto` 时优先使用 DeepSeek，其次 OpenAI，否则使用 Mock 数据。

**切勿将 API Key 提交到 Git**，仅保存在 `.env`（已加入 gitignore）。

### 2. 配置环境变量

```bash
cp .env.example .env
```

| 变量 | 说明 |
|------|------|
| `DATABASE_URL` | 数据库连接，默认 `file:./dev.db` |
| `NEXTAUTH_URL` | 应用地址，如 `http://localhost:3000` |
| `NEXTAUTH_SECRET` | 随机密钥（建议 32 位以上） |
| `AI_PROVIDER` | `auto`（默认）、`deepseek`、`openai` 或 `mock` |
| `DEEPSEEK_API_KEY` | DeepSeek API Key（兼容 OpenAI 接口） |
| `DEEPSEEK_MODEL` | 默认 `deepseek-chat` |
| `OPENAI_API_KEY` | 可选，OpenAI 备用 |
| `OPENAI_MODEL` | 默认 `gpt-4o-mini` |
| `NEXT_PUBLIC_APP_URL` | H5 问卷公开链接前缀 |

### 3. 初始化数据库

```bash
npx prisma db push
```

### 4. 启动开发服务

```bash
npm run dev
```

浏览器访问 [http://localhost:3000](http://localhost:3000)。

### 界面语言

右上角 **EN / 中文** 可一键切换界面语言，偏好会保存在浏览器 `localStorage`（键名 `n2c_locale`）。首次访问时，中文系统浏览器默认显示中文。

### 5. 推荐使用流程

1. 在 `/signup` **注册账号**
2. 在 `/projects/new` **创建验证项目**（填写产品想法、目标用户等）
3. 进入项目工作台，按 Tab 顺序操作：
   - **Hypotheses（验证假设）**：生成并编辑 5–8 条假设
   - **Survey（问卷）**：生成 10–15 题问卷 → **发布 H5** 或复制/导出
   - **Responses（回收数据）**：上传问卷星/腾讯问卷等导出的 CSV/XLSX，或使用 H5 自动回收
   - **Analysis（分析报告）**：生成调研结论与 MVP 功能优先级
   - **PRD**：生成 Markdown 格式产品需求文档
   - **Prompt**：生成 Cursor / Claude Code 开发提示词并复制

## 目录结构

```text
src/
├── app/
│   ├── api/          # 后端 API
│   ├── dashboard/    # 项目列表
│   ├── projects/     # 新建项目 + 项目工作台
│   ├── s/[publicId]/ # H5 公开问卷 + 感谢页
│   ├── login|signup/
│   └── page.tsx      # 落地页
├── components/
└── lib/
    ├── ai/           # Prompt 与 OpenAI 封装
    └── ...
prisma/schema.prisma
```

## API 一览

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/signup` | 注册 |
| GET/POST | `/api/projects` | 项目列表 / 创建 |
| POST | `/api/ai/generate-hypotheses` | 生成验证假设 |
| POST | `/api/ai/generate-survey` | 生成问卷 |
| POST | `/api/ai/analyze-responses` | 分析报告 + MVP 优先级 |
| POST | `/api/ai/generate-prd` | 生成 PRD |
| POST | `/api/ai/generate-coding-prompt` | 生成开发 Prompt |
| POST | `/api/surveys/:id/publish` | 发布 H5 问卷 |
| GET | `/api/public/surveys/:publicId` | 公开问卷（无需登录） |
| POST | `/api/imports/responses` | 上传 CSV/Excel |

完整设计见 `Need2Code_Product_Development_Doc.md` 第 9 章。

## H5 问卷

在 **Survey** 标签页点击「Publish H5 link」后，分享链接：

```text
{NEXT_PUBLIC_APP_URL}/s/{publicId}
```

- 适配手机与微信内置浏览器
- 支持单选、多选、文本、评分、数字题
- 同一浏览器 `localStorage` 防重复 + IP/UA 短时限流
- 关闭问卷后受访者看到结束提示

## 生产部署建议

- 将 SQLite 换为 **PostgreSQL**（如 Supabase），修改 `prisma/schema.prisma` 的 `provider` 与 `DATABASE_URL`。
- 配置 HTTPS 与安全的 `NEXTAUTH_SECRET`。
- AI 结论仅供参考，样本量过小时勿过度解读。
- 文档中的付费套餐与额度系统 **尚未** 在本 MVP 中实现。

## 常用命令

| 命令 | 说明 |
|------|------|
| `npm run dev` | 开发模式 |
| `npm run build` | 生产构建 |
| `npm start` | 生产运行 |
| `npm run db:push` | 同步数据库结构 |
| `npm run db:studio` | 打开 Prisma Studio |

## 相关文档

- `Need2Code_Product_Development_Doc.md` — 产品开发文档（PRD、库表、API、Prompt、里程碑）
- `Need2Code_Product_Guide.md` — 产品说明 / 用户指南

## 许可证

见 [LICENSE](LICENSE)。
