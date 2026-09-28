# Need2Code Validation Agent Spec

> 版本：`0.6.0-alpha.0` · 引擎：`engineVersion = 2` · 更新：2026-09-28
>
> 本地自用的单编排器 Plan-and-Execute 研究 Agent。LangGraph.js 负责执行编排，Prisma / SQLite 保存唯一持久执行状态。
>
> 本轮不增加 Worker、定时调度、Redis、多 Agent 或 LangSmith 服务；不部署、提交或 push。旧引擎与手动功能保留。

## 1. 目标与边界

接受产品想法或具体待验证问题，调查需求、目标人群、替代方案及产品方向。问题研究不必被转化成一个产品。默认分别调查中文、英文内容；用户明确指定时优先遵循。`language` 与 `region` 分开记录，中文内容不自动等于中国用户，英文内容不自动等于美国市场。

```text
想法 / 问题 → 少量关键澄清 → 可编辑计划 → 用户确认计划
→ 按任务采集 → 评估假设与缺口 → 计划范围内自动补采 ↺
→ 可追溯报告 / 明确未知项 → 用户确认结论快照
→ 研究报告与验证行动 / MVP 材料 / 明确标注假设的试验版材料
```

不设置整次研究的固定费用、耗时或轮次上限；仍限制单次外部调用的超时、返回量和重试。记录实际模型/来源调用量、Token、耗时与可获得的费用。未知价格显示未知，不等于免费。

Agent 不执行代码、不自动发布问卷、不联系用户或维护者、不修改外部仓库，也不替用户决定投入开发。付费 API 仅按用户配置调用；不以“无限预算”为由进行无目标重复采集。

## 2. 架构与唯一执行状态

| 职责 | 实现 | 责任 |
|---|---|---|
| Planner | `src/lib/research/planner.ts` | 将目标、历史对话和答案整理成计划；缺少关键信息时每次最多提出 3 个问题 |
| Executor | `connectors/` + controller 任务执行 | 调用已注册来源，存储原始记录、来源状态、失败原因及任务结果 |
| Evaluator | `evaluator.ts` | 逐项判断支持、反驳、冲突或不足，校验原文引用，提出缺口 |
| Controller | `controller.ts` + `graph.ts` | 校验范围、安排任务、租约与幂等、防止越权推进、停止与人工确认 |

这些是同一个 Run 内的职责，不是四个独立 Agent。沿用现有模型提供方与采集服务，不为引入框架重写所有工具。

### LangGraph.js 的实际执行方式

使用 `@langchain/langgraph` 的 `StateGraph`，节点包括：`planning`、`clarification`、`plan_edit`、`plan_confirmation`、`executing`、`evaluating`、`replanning`、`reporting`、`conclusion_confirmation`、`artifacts`、`pause`、`resume`、`cancel`。

每次 HTTP 操作加载已提交的 Run，进入一个被授权的图节点，然后返回 `END`；`advance` 不在服务器内无休止循环。图状态只传 Run ID 和控制信息，凭证及大体积证据不放入图状态。

**唯一 durable checkpoint 是 Prisma 中已提交的 Run 阶段、任务结果、计划版本和审批快照。** 不另外配置独立 LangGraph 持久化 checkpointer，避免它与 SQLite 事务分别推进。`AgentStep` / `AgentDecision` 是审计记录，不是第二个调度器。人工确认由持久审批状态和显式 API 恢复，不依赖驻留内存的图中断。

LangGraph 不提供外部 I/O 的天然 exactly-once。崩溃后可能重放节点、再次调用外部服务；业务写入依靠带归属标识的租约、事务围栏、任务幂等键和证据去重保证不重复提交。来源/模型调用的计费也不能因为业务写入回滚而视为未发生。

### 前台推进

新 Run 默认 `engineVersion=2`、`serverAdvance=false`。只有页面前台运行循环发起下一次 `advance`；关闭或隐藏页面后不继续安排新请求。已经发出的服务端调用可能完成并保存结果。重新打开后可以手动继续。

旧 `/api/cron/agent-advance` 只处理 `engineVersion=1`，不会接管新 Run。可选浏览器 Sidecar 仅提供按请求访问和本地会话，不承担研究调度。

## 3. 交互与运行状态

五个连续视图：澄清、计划确认、执行进度、结论确认、产物。界面展示采集目的、任务对应假设、补采原因、来源能力/实测状态及消耗，不要求用户理解内部节点名。

| 状态 / 阶段 | 行为与推进条件 |
|---|---|
| `running / planning` | 读取想法或问题、用户答案、市场范围，生成澄清问题或计划 |
| `clarifying` | 等待答案；用户可说“不知道/先继续”，以显式假设开展研究 |
| `awaiting_plan` | 用户编辑目标、人群、语言/地域、来源、假设及任务；按 `plan_version` 确认 |
| `running / executing` | 每次推进一个可恢复采集任务；单源失败不终止整个研究 |
| `running / evaluating` | 对照已批准假设评估所有当前版本证据 |
| `running / replanning` | 仅在已批准目标、市场和来源范围内生成新任务；去除已执行任务 |
| `running / reporting` | 生成报告并冻结计划、证据、评估快照 |
| `awaiting_approval` | 用户查看结论、冲突、未知项及引用，按 `snapshot_id` 确认 |
| `running / artifacts` | 从已批准快照生成用户选择的产物，不读取事后修改的证据冒充原审批内容 |
| `paused / failed` | 不安排新任务；暂停或失败后可继续，配置修正后可重试失败任务 |
| `cancelled` | 不再提交新研究结论；保留已完成数据 |
| `completed` | 正常终止，包括“证据不足但已交付未知项”；补充材料时开启新研究版本 |

计划确认前可以编辑范围；批准后的自动补采不能改变核心目标或扩展市场。需要改变时开启新版本并重新确认计划。所有结论审批绑定具体快照，过期计划/快照返回冲突错误，不静默批准更新内容。

## 4. 证据规则、评估与停止

### 证据类型与真实性

保留 `user_statement`、`review`、`discussion`、`product_description`、`article`、`search_snippet`、`manual`、`survey` 类型。原文、可选翻译、模型判断分开保存。候选搜索摘要不是抽取成功，产品介绍不是用户评论，点赞数不是评分。

证据记录包含来源、URL/规范 URL、原始 ID、作者、发布时间、采集时间、原文、语言、市场、采集方式、完整程度、父讨论、内容哈希、独立来源键及关联假设。语言识别或地域归属不确定时保留未验证标记。

同文转载、同一原文及同一上游讨论不能被当作多个独立来源。去重同时考虑来源 ID、规范 URL、内容哈希和上游讨论分组；相同证据可关联多个假设。有效新增统计不把仅有搜索摘要算作正文进展。

关键结论的证据 ID 必须存在，并且引用片段必须出现在对应原文中；不允许引用未关联假设的记录。支持和反对证据同时存在时保留冲突。缺少用户一手反馈/行为或支付验证时，不以公开表达直接证明实际付费意愿。

补充材料默认仍是未核验的 `manual` 上下文。用户可显式勾选“直接获得的用户原话或访谈记录”，服务器保存 `user_attested_firsthand` 来源声明、声明人和时间，供直接反馈条件评估；不把这一声明当作独立真实性或支付核验。空材料不能单独提交声明，普通网页转述和模型推断不得默认升级。

### 两个独立维度

- 证据充分度：`sufficient / partial / insufficient`。
- 产品机会：`promising / uncertain / unpromising`。

Worth Score 仍属于旧手动证据板的辅助展示，不再单独控制 v2 补采或产物生成。空证据、来源受阻或超时不能被判成确定的“不值得做”；空证据必须保留机会未知。

### 停止补采

任一条件满足即可转入报告，而不是把未验证研究强行变成成功产品结论：

1. 核心问题已得到充分回答。
2. 已无可执行且未重复的范围内采集任务。
3. 连续两轮没有有效新增正文证据。
4. 剩余缺口需要用户提供一手材料，且没有可执行公开采集任务。

研究报告始终包括结论、引用、中英文市场覆盖/差异、冲突、未知项、下一步验证行动。未能覆盖某个市场必须明示，不将另一市场的结论直接迁移过去。

### 产物分支

| 用户选择 | 条件 | 产物 |
|---|---|---|
| `report`（默认） | 任意充分度 | 研究报告 + 验证行动 |
| `mvp` | 证据充分且机会积极 | 报告 + 行动 + 正常 MVP PRD / 开发 Prompt |
| `experiment` | 用户主动选择并确认 | 报告 + 行动 + 明确标注未验证假设的试验 PRD / Prompt |
| 继续研究 / 补充材料 | 新版本重新确认计划 | 保留旧审批快照与产物，追加新的证据与判断 |

## 5. 统一连接器与接入范围

连接器登记 `discover`（原生、站点限定搜索、URL-only）、正文类型、凭证要求及限制；运行状态分别记录 discovery、detail、replies 与 readiness。当前 `extractSource(..., includeReplies)` 将支持的正文和评论一起读取；不支持评论的来源明确报告 `unsupported`，不是虚构一个成功评论接口。

状态包括：`available`、`needs_configuration`、`needs_login`、`access_denied`、`rate_limited`、`blocked`、`partial`、`empty`、`unsupported`、`failed`。有适配器/配置不等于 `verified`，发现成功也不等于正文或评论成功。

| 来源 | 发现与正文路径 | 评论 / 限制 |
|---|---|---|
| GitHub | 官方 Issues Search + REST；可读指定仓库/Issue | Issue 评论为有界返回；仓库简介仅产品信息；不是所有研究必经阶段 |
| Stack Exchange | 官方 advanced search（默认 Stack Overflow）+ 现有问题适配器 | 问题/回答；票数不是星级 |
| Hacker News | Algolia 发现 + Firebase 正文 | 有界顶层评论；不承诺全部嵌套回复 |
| Product Hunt | 站点限定搜索 + GraphQL/既有适配器 | Token/权限决定评论可用性；介绍与评论分型 |
| App Store | iTunes 软件搜索 + 地区 RSS 评论 | 指定 storefront；内容语言与商店地区分开 |
| Google Play | 站点搜索 + 现有评论适配器 | 非官方适配器；网络与地区限制，描述不能代替评论 |
| Chrome Web Store、G2、Capterra | 站点搜索 + 公开 HTML / 可选浏览器 | v2 保守标作产品文本，不承诺已获取结构化评论 |
| 知乎 | 已配置时官方 OpenAPI 搜索，否则站点搜索；指定回答/文章抽取 | 不用其他搜索结果替代指定 URL；访问受限单独记录 |
| 小红书 | 站点搜索 + 指定笔记公开页面 / 本地会话 | 缺少目标 token/链接时不得改抓信息流其他笔记；不承诺评论 |
| Reddit | 站点搜索 + 公共结构化页面尝试 | Data API 需独立资格/权限验证，登录不等于 API 授权 |
| X、LinkedIn、Indie Hackers | 站点搜索 + 允许访问的公开页面 | HTML 是有限正文，不能承诺完整讨论；私有内容不自动访问 |
| YouTube | 官方 Data API 搜索、视频元数据及评论 | 需要 `YOUTUBE_API_KEY`；评论可能关闭；不提供字幕转录 |
| V2EX | 站点搜索 + 公开 API / 可选 v2 Token | 有界主题回复，不声称官方关键词搜索 |
| 公共 Discourse | 指定实例的 search/topic JSON | 首批帖子/回复；不访问私有社区 |
| RSS / Atom | 用户提供 feed URL，解析条目 | 条目/摘要是文章，不是评论；不做全网 feed 搜索 |
| B站、微博、豆瓣、贴吧 | 站点搜索 + 公开页面 / 可选本地会话 | 不承诺视频转录、弹幕或结构化评论 |
| 掘金、CSDN、公开微信公众号文章 | 站点搜索 + 公开文章 | 二手资料；不越过付费墙或登录限制 |
| 通用网页 | 通用搜索 + 用户提供官网/定价/帮助/社区页面 | 保留正文类型、完整性和真实 URL，不继承前一个平台的来源 |
| 文件、粘贴与问卷 | 保留手动 CSV / Excel / 粘贴导入及问卷结果 | 进入标准证据时保留手动/问卷身份与原材料出处 |

来源选择必须适配研究问题，不要求每个 Run 调用全部登记来源。站点限定发现使用配置的通用搜索服务，页面提取是否可用需单独实测。最新可复现结果见 [source-probes](source-probes/)；失败、未配置、未尝试不算通过。

### 本地浏览器会话

使用 `sidecars/browser-scrape` 独立持久 Chromium profile，按用户和来源隔离。仅监听 loopback，所有端点验证至少 24 字符本地令牌。登录窗口由用户明确触发并手动完成，提供状态检查与退出；profile 存在不等于登录仍有效。会话 Cookie/令牌不返回前端、不进入证据与日志。

Sidecar 不是后台研究服务。不存在验证码绕过、自动登录第三方账户、自动读取日常浏览器配置或绕过平台权限的能力。配置和运行命令见 [SIDECARS.md](SIDECARS.md)。

## 6. 持久化、并发与失败恢复

保留 `ValidationRun`、`AgentStep`、`AgentDecision`，增量加入：

| 记录 | 作用 |
|---|---|
| Run `engineVersion / researchState / leaseToken` | 引擎分流、当前研究版本与控制状态、租约所有权 |
| `ResearchPlan` | `(runId, revision, version)` 唯一；保存计划和确认时间 |
| `ResearchTask` | `(runId, revision, taskKey)` 唯一；任务、轮次、尝试次数、延迟重试、结果 |
| `ResearchEvidence` | 当前研究版本的去重原始材料、来源分组及假设关联 |
| `ResearchEvaluation` | 每轮评估、有效新增量和停止判断 |
| `ResearchSnapshot` | 每个研究版本冻结的计划/证据/评估/报告、审批及对应产物 |
| `ResearchUsage` | 成功/失败调用、模型/来源、Token、耗时、已知费用 |

同一 Run 在一个时刻只有一个有效租约。租约带随机归属 token，续租/释放/写入需匹配 token；暂停、取消或租约失效后，迟到的调用不能提交研究结果。多个标签页同时推进时仅一个获取租约，其余返回 `LEASE_BUSY`。

失败工具保留原因、已有证据与结果。瞬时失败/限流进行退避，初次调用后最多两次自动重试；无效模型结构允许受控修复，仍非法时明确失败。缺真实模型配置时提示设置，不生成正式 mock 研究。修正配置后可重试失败任务，不清空成功证据。

## 7. API

所有项目/Run 操作验证当前用户所有权。工具调用显式携带项目所有者上下文；模型及 GitHub 凭证不依赖 cron/浏览器偶然存在的会话。

```text
GET|POST /api/projects/{projectId}/agent/runs
GET      /api/projects/{projectId}/agent/runs/{runId}
POST     /api/projects/{projectId}/agent/runs/{runId}/advance
POST     /api/projects/{projectId}/agent/runs/{runId}/clarify
PUT      /api/projects/{projectId}/agent/runs/{runId}/plan
POST     /api/projects/{projectId}/agent/runs/{runId}/approve-plan
POST     /api/projects/{projectId}/agent/runs/{runId}/approve
POST     /api/projects/{projectId}/agent/runs/{runId}/pause
POST     /api/projects/{projectId}/agent/runs/{runId}/resume
POST     /api/projects/{projectId}/agent/runs/{runId}/cancel
GET      /api/research/sources
GET|POST /api/research/sources/{sourceId}/session
```

创建参数：`objective`、`input_kind`（idea/question）、可选 `markets`、`source_ids`。澄清：`answers`、可选 `message`。计划编辑：`{plan}`；确认：`{plan_version}`。最终确认：`{approved, snapshot_id, mode}`。继续：可选 `supplement`、`direct_feedback_confirmed`、`research_again`、`retry_failed`。会话 POST：`{action: "login" | "logout"}`；用户 ID 来自服务器会话，不信任客户端参数。

采集任务支持 `query`（发现）、`url`（抽取）及仅供 RSS/Discourse 发现使用的 `urls`。RSS 可提供 1–3 个已知 feed URL 且省略关键词；Discourse 每任务指定 1 个公共论坛 URL，或使用已配置的默认实例。URL 必须来自用户、已批准计划或已采集材料，拒绝私网地址和 URL 内嵌凭证；任务幂等键包含 feed/论坛范围。具体 URL 只补足缺配置状态，不绕过登录或权限拒绝。

错误返回 `{error, code}`。租约忙、计划过期、快照过期、状态冲突必须区分，客户端不把所有 HTTP 409 当作自动重试许可。

## 8. 迁移、运行与回退

新数据库和已有数据库都使用检查后的迁移路径。已有数据库升级前停止开发进程与 Prisma Studio，并运行：

```bash
node scripts/migrate-research.mjs
npx prisma generate
npm run dev
```

升级脚本先备份至 `prisma/backups/`，检查已存在但未登记的历史结构；只有完整字段定义/索引符合预期时才登记基线，再执行增量迁移。部分结构或异常漂移应中止并保留备份，不使用 `db push`、重复 `ALTER TABLE` 或重置数据库掩盖历史缺口。实际迁移记录见 [Research Decisions](Need2Code_Research_Decisions.md)。

设置 `RESEARCH_AGENT_ENGINE=legacy` 并重启应用可让之后创建的 Run 使用旧引擎；已存在 Run 仍按 `engineVersion` 路由，回退不会删除新证据、快照或产物。不要为回退执行反向删表迁移。

## 9. 验收与诚实的能力声明

自动化测试覆盖计划输入/市场边界、支持与反证/冲突/空证据、引文真实性/转载去重、缺口任务、无进展停止、审批版本、前台恢复、并发/过期租约、暂停取消、重试、来源错配、试验材料与旧引擎兼容。真实来源探针与单元测试分开；mock 只用于测试，不能作为正式研究验收证据。

探针按来源分别保存实测时间、发现方式、正文、评论、状态、数量和失败原因；一次成功只代表该 URL/调用，不代表整个平台所有权限均可用。缺 Key、登录或访问资格时标为未验证。已有 Case 01/05 是 v0.3-beta 历史效果证据，不等于 v2 已完成真实四类案例对照。

最终完成标准：用户确认计划后，可自主采集、按缺口补采、交付可追溯结论或明确待验证结果；所有登记来源都有真实能力说明和可复现的接入结果。仍受阻的来源必须列出修复配置/手动登录/导入材料的后续行动。

当前实测、复现命令与未通过项目见 [本轮验收记录](research-validation/README.md)。不得因代码已经实现而自动把真实登录、所有平台评论采集或四类新旧效果对照标为通过。

## 10. Legacy v1 历史与兼容

此前 v0.4 / `v0.6-agent-alpha` 使用固定工作流：关键词 → 市场搜索 → 选源 → 抽取 → GitHub 搜仓/导入 → 搜索需求/替代方案 → Evidence Board → 审批 → 行动/PRD/Prompt。默认来源数、仓库数、工具调用数和重试预算由 `src/lib/agent/` 中的策略管理。

旧版按 Worth grade 分支：`NO_GO/WAIT` 只交付行动，`WEAK_GO` 可生成 PRD，`STRONG_GO` 可继续 Prompt；这些规则仅保留在 v1，不控制 v2。旧 Run 继续可读，原问卷、公开评论、CSV/Excel、手动 Discovery、GitHub 导入、Evidence Board 和文档生成路径保留。

旧 cron 的 `CRON_SECRET` 与 `serverAdvance` 仅供历史引擎使用。本轮不再扩展后台推进。未来再评估完整后台任务、持续监测、更多原生平台授权、生产多租户与计费；不将这些能力列作本轮已完成。
