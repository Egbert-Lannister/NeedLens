# 问需 Code（Need2Code）

[English](README.md)

**先验证需求，再开始 Vibe Coding。**

问需 Code 是面向产品想法和具体需求问题的本地研究工作台。将公开来源、用户提供的材料与问卷结果整理为可追溯结论、验证行动，以及按需生成的 PRD / 开发 Prompt。

## 当前版本

**`0.7.0-alpha.0` — 可信研究、纠错、验证实验与受控研究记忆。**

本版以 `1008d3a` 的 v0.6 为固定对照基线实施六模块升级。代码实现、fixture 回归、真实来源探针和人工语义验收分层记录，**不等同于所有来源或真实效果已经通过验收**。详见 [v0.7 实施与验收记录](docs/Need2Code_v0.7_Implementation_Record.md)。

```text
想法或问题 → 对话澄清 → 编辑计划 → 用户确认
→ 多源调查 → 评估证据缺口 → 有针对性地补采 ↺
→ 研究报告与证据快照 → 用户确认 → 选择产物
```

新引擎使用 **LangGraph.js** 实际执行编排，**Prisma / SQLite 保存唯一持久执行状态**，复用现有模型设置和采集服务。不另建 LangGraph checkpoint 存储，不引入 LangSmith 服务、Worker、Redis 或后台研究调度。

新建 v3 研究采用 `bound-statements-v1`：先把每条事实与原文绑定、独立核验，再从同一组通过核验的判断生成报告和开发交接。未标记新协议的历史研究保留原路径。[系统整改验收账本](docs/research-validation-v07/system-remediation-20261015.md)分别记录原始失败、工程检查和进行中的真实案例，不把代码完成说成整个版本验收通过。

默认分别调查中英文内容；用户明确指定市场/优先级时遵循。语言和地域分别记录，不把中文等同于中国市场、英文等同于美国市场。整次研究不设固定费用、时长和轮次上限，但单次调用仍有超时、有限返回量和重试。问题已回答、可执行任务耗尽、连续两轮无有效新增证据，或仅能靠一手材料补足时停止补采。

关闭或隐藏页面后不再发起下一步；已经发出的请求可能完成并保存。重新打开后可继续。旧 cron 不接管新 Run。Agent 不执行生成的代码、不自动联系用户、不发布问卷，也不替你决定投入开发。

## 已有能力

| 部分 | 工作方式 |
|---|---|
| 研究 Agent | 对话澄清、可编辑/版本化计划、按缺口补采、证据评估、两次人工确认 |
| 运行控制 | 暂停、继续、取消、失败任务重试、持久进度和研究版本历史 |
| 研究产物 | 默认报告与验证行动；证据充分时可选正常 MVP 材料；用户主动选择可生成**未验证试验版** PRD / Prompt |
| 证据底座 | 原始 URL/ID、原文片段、类型、采集时间/方法、语言/市场、去重、支持与反对证据 |
| 问卷手动流程保留 | AI 假设、问卷生成、编辑发布、移动端 `/s/{publicId}` 与结果保存 |
| 手动材料导入 | 粘贴评论、CSV / Excel 列映射；导入材料与问卷可供研究使用 |
| 手动 Discovery | AI 关键词、内置网页搜索、URL 抽取、站点适配器、搜索需求与替代方案分析 |
| GitHub 手动导入 | 公开仓库 Issues/评论，保留批量输入与去重 |
| Evidence Board / 文档 | 保留多信号证据板、偏差提示、手动 PRD 和 Coding Prompt 生成 |
| 自带 Key | 设置页的用户 LLM / 可选 GitHub Key；按需配置来源密钥和本地登录 |
| v3 调查深度 | 缺口关联与反证任务、分页检查点、不可变内容版本、论断级有效信息增量 |
| 纠错与实验 | 可追溯结论卡片、纠错草稿产生新版本、可编辑实验卡片、自述／观察结果回填 |
| 受控研究记忆 | 主动加入项目组、私有材料逐份授权、先授权再中英文全文检索、偏好查看／修改／撤销、删除影响预览 |

证据充分度与产品机会分开呈现。来源访问失败、空结果不等于“不值得做”；产品介绍和搜索摘要不是用户评论，公开表达不能直接证明真实付费意愿。现有 Worth Score 不再单独控制新引擎的停止或文档生成。

## 数据来源：能力登记不等于接入成功

目录登记 27 个连接器（含通用网页）。Agent 按问题选择相关来源，不让所有研究都经过 GitHub，也不要求每次遍历全部平台。

| 来源组 | 路径与限制 |
|---|---|
| GitHub、Stack Exchange、Hacker News | 原生/API 发现与有界讨论采集；HN 发现使用 Algolia |
| App Store、Google Play、Product Hunt | 商店/API 或既有结构化适配器；受地区、凭证与网络影响；介绍与评论分型 |
| YouTube | Data API 搜索、视频描述及有界评论；需 `YOUTUBE_API_KEY`；不承诺字幕转录 |
| V2EX、公共 Discourse、RSS/Atom | 主题接口、指定公开论坛/feed URL；RSS 条目是文章，不是评论 |
| 知乎 | 已配置时官方搜索，否则站点限定搜索；指定 URL 的正文单独验证 |
| 小红书、B站、微博、豆瓣、贴吧 | 站点发现 + 可访问的公开文本 / 可选独立本地会话；不承诺结构化回复 |
| 掘金、CSDN、公开微信公众号文章 | 站点发现与公开文章；不越过付费墙 |
| Reddit、X、LinkedIn、Indie Hackers | 受限的公开访问路径；登录不等于 API 权限，Reddit Data API 另需资格 |
| G2、Capterra、Chrome Web Store | 公开 HTML / 可选浏览器；v2 不把页面介绍当作已验证评论 |
| 通用网页 / 用户给定链接 | 竞品官网、定价页、帮助中心、社区；保留真实出处和完整程度 |

发现、正文、评论、凭证/会话 readiness 分别报告。保留需配置、需登录、权限不足、限流、受阻、部分成功、空结果与失败。存在适配器或搜索成功，不能证明已采集正文/评论。

实测记录见 [source-probes](docs/source-probes/)。它们是带日期、可复现的调用观察，不是“所有平台已打通”。部分来源仍需密钥、手动登录、访问资格或网络修复；新引擎不会用 mock 模型输出代替正式研究。

可选本地 Sidecar 仅监听 loopback，并校验令牌；按用户/来源隔离浏览器 profile，支持手动登录。详见 [SIDECARS.md](docs/SIDECARS.md)。它只按请求提供浏览器访问，不调度后台研究。

## 本地快速开始

需要 Node.js **20.18.1+**（推荐 Node 22）和 npm。

```bash
npm install
```

将 `.env.example` 复制为 `.env`（PowerShell：`Copy-Item .env.example .env`），设置强 `NEXTAUTH_SECRET`。不要提交密钥、Cookie、浏览器 profile 或本地数据库。

```bash
node scripts/migrate-research.mjs
npx prisma generate
npm run dev
```

访问 [http://localhost:3000](http://localhost:3000)，注册本地账户，在**设置**中配置真实模型。保留原有兼容模型设置，新引擎禁止 mock 正式研究输出。

已有数据库升级前先停止开发服务器 / Prisma Studio。脚本备份 SQLite 至 `prisma/backups/`，只对严格验证的历史结构补登记，再应用增量迁移；也支持全新数据库。不要用 `prisma db push` 或重置数据库替代此次升级。Windows 若出现 `query_engine-windows.dll.node` 的 EPERM，先停止占用 Prisma 引擎的进程后重试生成。

### 主要配置

| 变量 | 用途 |
|---|---|
| `DATABASE_URL` | SQLite URL，默认 `file:./dev.db` |
| `NEXTAUTH_URL` / `NEXTAUTH_SECRET` | 本地地址与认证密钥 |
| `CREDENTIALS_ENCRYPTION_KEY` | 加密保存的用户 BYOK；保持稳定并安全备份 |
| `AI_PROVIDER`、`DEEPSEEK_*`、`OPENAI_*` | 可选本地回退；优先使用用户设置 |
| `WEB_SEARCH_PROVIDER` | `auto`、`duckduckgo`、`searxng` 或 `tavily` |
| `SEARXNG_URL` / `TAVILY_API_KEY` | 可选搜索服务；同时选择对应 provider |
| `WEB_SCRAPE_PROVIDER`、`CRAWL4AI_URL`、`FIRECRAWL_API_KEY` | 既有手动 Discovery 抽取设置 |
| `GITHUB_TOKEN`、`STACKEXCHANGE_KEY`、`PRODUCTHUNT_TOKEN` | 可选来源凭证 |
| `ZHIHU_ACCESS_SECRET`、`YOUTUBE_API_KEY`、`V2EX_TOKEN` | 可选平台授权；YouTube 原生工具必须有 Key |
| `DISCOURSE_BASE_URL` | 可选公开论坛地址 |
| `BROWSER_SIDECAR_URL` / `BROWSER_SIDECAR_TOKEN` | 本地浏览器服务与相同随机令牌（至少 24 字符） |
| `RESEARCH_MODEL_PRICES_JSON` | 可选每百万输入/输出 Token 单价；未知价格保持未知 |
| `RESEARCH_MODEL_TIMEOUT_MS` | 单次模型调用（包括正文读取）超时，整数 1,000–600,000 毫秒，默认 120,000；无效配置会拒绝执行，不是整次研究时长上限 |
| `RESEARCH_AGENT_ENGINE` | 默认 `v3`；`v2` 或 `legacy` 只影响之后新建的 Run |

更多既有适配器配置见 `.env.example`。不要把来源密钥粘贴进研究输入或公开报告。

### 推荐流程

1. 创建项目，输入产品想法**或**具体问题；已知细节补充，未知内容明确保留。
2. 回答必要澄清，检查/编辑目标、人群、市场范围、假设、来源与初始任务。
3. 确认计划，保持研究页面打开；查看任务目的、补采原因与来源失败。
4. 审阅带引用的报告和冻结证据快照，选择报告/行动、正常 MVP 材料或明确标注假设的试验材料。
5. 以后补充材料时开启新研究版本，保留此前批准的证据快照和产物。

仍可走手动链路：假设/问卷 → 回收或评论/文件/GitHub 导入 → Discovery/分析 → Evidence Board → PRD → Prompt。你决定开发后再将 Prompt 复制到编码工具；Need2Code 不替你执行。

右上角 **EN / 中文** 只切换界面语言，与研究市场范围独立。

## 架构与兼容

```text
src/lib/research/        # LangGraph 节点、控制器、规划、评估、产物、连接器
src/lib/agent/           # v1 固定流程、租约与只服务 legacy 的 cron 队列
src/lib/discovery/       # 既有搜索、抽取、适配器和 GitHub 服务
src/components/agent/   # v3 结论/实验/记忆、v2 与保留的 legacy 面板
prisma/                 # 业务数据、持久 Run 状态、增量迁移
sidecars/               # 可选按请求调用的浏览器服务，无调度器
```

技术栈：Next.js 15 / React 19、TypeScript、Tailwind CSS 4、NextAuth、Prisma / SQLite、原 OpenAI-compatible 模型客户端、LangGraph.js。LangChain 组件按需使用，本轮不启用 LangSmith 服务。

设置 `RESEARCH_AGENT_ENGINE=v2` 或 `legacy` 并重启，选择之后新建 Run 的引擎。已有记录仍按原 `engineVersion` 路由；回退不删除新证据。原可选 cron 只推进 v1。

v3 重点深采九源：知乎、小红书、Reddit、App Store、Google Play、GitHub、V2EX、Stack Exchange、Hacker News。支持分页或可见页面读取不代表平台完整可用；[v0.7 带日期探针](docs/source-probes-v07/latest.json)分别记录配置、资格、会话、正文与回复情况。

研究记忆默认限于当前项目，只有用户主动加入项目组才开始共享公开材料。访谈、问卷和私有导入逐份授权；撤销阻止后续复用，彻底删除会使相关应用内引用与产物失效。项目列表删除前展示影响，默认保留已共享公开资料。应用外导出文件、独立备份及第三方副本不会随本地操作自动删除。

## 验证与历史结果

回归与数据库契约验证：

```bash
npm test
node scripts/verify-research-db.mjs
node scripts/verify-v07-db.mjs
node --test sidecars/browser-scrape/security.test.mjs
npm run build
```

真实来源探针需要主动开启，可能消耗已配置服务配额，命令与结果解释见 [SIDECARS.md](docs/SIDECARS.md)。探针执行完成不代表每个来源通过。

Case 01 / Case 05 保留为 **v0.3-beta 历史验证**：Case 01 的对照分数为 4.0 vs 1.7，Case 05 包含 lazygit 与 Bruno 共 147 条 GitHub 记录。这不是 v2 的效果声明，也不代表新引擎四类真实场景对照已完成。详见 [历史验证总结](docs/Need2Code_v0.3_beta_Validation_Summary.md)。

## 文档与命令

| 文档 / 命令 | 用途 |
|---|---|
| [Validation Agent Spec](docs/Need2Code_Validation_Agent_Spec.md) | 当前架构、API、证据规则与 legacy 历史 |
| [Research Decisions](docs/Need2Code_Research_Decisions.md) | 确认需求、迁移记录和验收状态 |
| [v0.7 实施记录](docs/Need2Code_v0.7_Implementation_Record.md) | 六模块、兼容边界、已验证检查及待完成真实验收 |
| [v0.6 历史验收](docs/research-validation/README.md) | 保留的自动化及真实模型/来源结果，不作为 v0.7 通过证明 |
| [v0.7 真实效果对照](docs/benchmark-v07/README.md) | 保留历史失败；新接口续跑与语义质量复测进行中，尚未完成验收 |
| [SIDECARS.md](docs/SIDECARS.md) | 本地登录、凭证、探针与访问限制 |
| [v0.3-beta 用户指南](docs/Need2Code_v0.3_beta_User_Guide.md) | 保留的手动工作流 |
| [产品开发文档](docs/Need2Code_Product_Development_Doc.md) | 历史产品/数据/API 设计 |
| [公网试用部署指南](docs/DEPLOY_PUBLIC_TRIAL.md) | 既有可选托管文档，不属于本轮本地优先范围 |
| `npm run dev` / `npm run build` / `npm start` | 开发、构建和本地生产运行 |
| `npm test` / `npm run test:watch` / `npm run lint` | 测试与 lint |
| `npm run db:migrate:research` | 带备份的增量数据库升级 |
| `npm run db:studio` | 查看本地数据 |

本轮不部署，不新增计费或生产配额，也不声称完成公网多租户验收。原托管文档保留供独立后续工作。研究输出只是决策支持，不是市场需求已成立的证明。

## 许可证

见 [LICENSE](LICENSE)。
