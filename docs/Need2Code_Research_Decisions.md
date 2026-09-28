# Need2Code 研究 Agent：需求决策与实施记录

版本：`0.6.0-alpha.0` · 日期：2026-09-28 · 状态：本地 alpha 实施与验收记录。

本记录区分用户已确认的需求、代码实现方式与仍需外部配置/实测的能力。以 [Validation Agent Spec](Need2Code_Validation_Agent_Spec.md) 为当前规格；历史案例仍保留原版本背景。

## 已确认决策

| 决策 | 本轮约定 |
|---|---|
| 产品任务 | 产品想法、具体需求问题都支持；不是所有输入都要生成产品 PRD |
| 市场 | 默认分别调查中英文；用户指定优先级/范围时遵循；语言与地域分开记录 |
| 总体成本/时限 | 不设置整次研究固定费用、耗时、轮次或交付期限；记录实际消耗，保留单调用安全边界 |
| 审批 | 初始计划与最终结论各一次确认；范围内补采自动进行，核心目标/市场变更重新确认 |
| 弱证据 | 可以正常交付未知项与验证行动；用户明确选择后生成带未验证假设的试验材料 |
| 数据来源 | 尽量扩展并实测；接受配置 API Key 和用户手动本地浏览器登录，不伪造访问成功 |
| 运行方式 | 本地自用、前台推进；不引入后台 Worker、定时任务或系统服务 |
| 框架补充 `LANGGRAPH-20260928` | 引入 LangGraph.js 作为实际执行编排；LangChain 组件按需，LangSmith 暂缓 |
| 兼容 | 保留 Next.js / TypeScript / Prisma / SQLite、原有模型配置、旧记录与手动功能 |
| 发布边界 | 本轮不部署、不提交、不 push |

## 架构决策

1. 单 Run 内分离 Planner、Executor、Evaluator、Controller；不增加多 Agent 协商。
2. LangGraph `StateGraph` 每次请求执行一个逻辑节点后退出。澄清、审批与控制操作也经过图节点；不会因采用框架就启动常驻后台循环。
3. SQLite 中的 Run 阶段、任务记录、计划和已批准快照是唯一持久 checkpoint。没有第二套 LangGraph checkpointer。执行审计沿用 AgentStep / AgentDecision。
4. 外部请求可能重放，不能承诺 exactly-once 收费。租约归属、事务围栏、任务键和证据键负责阻止重复业务提交。
5. 不强制迁移模型 SDK。复用当前 OpenAI-compatible 客户端及用户凭证上下文；新研究没有 mock 生产回退。
6. 来源正文按事实保守分型。仅有 HTML、搜索摘要或产品介绍时不能升级成用户评论；原文引用与模型推断分别保存。
7. 把“证据充分度”与“产品机会”分开。Worth Score 继续服务手动/旧流程，不能替代新引擎的缺口判断。

## 实施文件索引

| 部分 | 主要位置 |
|---|---|
| 图编排 / 持久化控制 | `src/lib/research/graph.ts`、`controller.ts` |
| 计划 / 评估 / 材料 | `planner.ts`、`evaluator.ts`、`artifacts.ts` |
| 模型调用 / 消耗 | `model.ts`、`src/lib/credential-context.ts` |
| 统一证据 | `evidence.ts`、`evidence-context.ts`、`types.ts` |
| 来源登记 / 原生接口 / 网络安全 | `connectors/catalog.ts`、`index.ts`、`native.ts`、`transport.ts` |
| 用户界面 | `src/components/agent/ResearchAgentPanel.tsx`；旧界面保留为 `LegacyValidationAgentPanel.tsx` |
| API | `src/app/api/projects/[projectId]/agent/runs/`、`src/app/api/research/sources/` |
| 数据库 | `prisma/schema.prisma`、`prisma/migrations/`、`scripts/migrate-research.mjs` |
| 本地会话 | `sidecars/browser-scrape/`、`sidecars/xhs/` |
| 真实来源记录 | `docs/source-probes/*.json`；光有适配器或 mock 测试不算接入通过 |

## 数据库升级记录与回退

本地历史库曾通过 schema 同步拥有 `serverAdvance`、`leaseUntil`、`lastServerTickAt` 和对应索引，但缺少 `20260811000100_agent_server_queue` 迁移记录。升级脚本核对字段类型、可空性、默认值与完整索引后才执行 `migrate resolve --applied`，不是重新添加已有列。

本轮先生成本地 SQLite 备份，登记验证通过的队列基线并应用 `20260928000100_research_engine`。后续核对发现 7 个 User BYOK 字段同样存在历史登记缺口，新增 `20260928000200_user_credentials_baseline` 并按类型、可空性、默认值严格检查；另新增 `20260928000300_restore_discovery_indexes`，恢复原始迁移存在而 schema 遗漏的 7 个索引。第二次升级前再次备份，最新备份为 `prisma/backups/before-research-2026-09-28T06-12-40-333Z.db`。

升级统一使用 `node scripts/migrate-research.mjs`，兼容空数据库与既有数据库；随后 `npx prisma generate`。备份目录被 Git 忽略。不要在已有库上用 `prisma db push` 取代迁移历史；部分字段或异常结构必须中止而非自动接受。

`node scripts/verify-research-db.mjs` 已在隔离新 SQLite 上验证 8 项：完整迁移、legacy 默认值/读取、v2 前台运行、双客户端排他租约、过期归属释放失败、任务唯一键、研究版本快照、legacy 队列隔离。该验证不修改用户业务库。

运行级回退：设置 `RESEARCH_AGENT_ENGINE=legacy`，重启应用，仅影响之后新建的 Run。旧 Run 仍可读，新版证据与审批快照保留，不执行删表回退。

## 来源真实性修复

- 知乎：官方搜索用于发现候选链接；抽取某个 URL 时不得用不相干的搜索结果补位。
- 小红书：需要指定笔记身份。缺 `xsec_token` 或受登录限制不能改抓推荐信息流笔记；专业爬虫输出也必须校验目标 ID。
- 混合抽取：每条记录按实际平台/URL 建立来源，不继承前一个适配器的 source。
- 类型与指标：产品介绍、用户讨论、搜索摘要分别记录；投票/点赞与星级评分分开。
- 浏览器：独立用户/来源 profile，loopback 监听，令牌校验，会话状态不返回 Cookie；登录存在不等于目标访问资格。

## 测试与实测的解释

自动化回归覆盖范围由 `src/lib/research/**/*.test.ts`、既有 agent/discovery 测试及 sidecar 安全测试维护。真实探针为主动触发的网络测试，结果保存日期、调用方式与失败原因。测试框架退出成功表示探针已完成并记录，不表示所有来源成功。

2026-09-28 来源矩阵已经记录：Tavily 路径中 25/27 源发现候选，15 源取得某种正文/评论材料，GitHub、Stack Exchange、Hacker News、V2EX、Discourse 返回真实结构化回复；YouTube 缺 Key、知乎本次限流，其他限制逐项保留。默认 DuckDuckGo 在本机出现大量网络失败，不能解释为没有需求。这些结果不能被合并描述为“所有平台已打通”。以每份 JSON 的 `checkedAt`、discovery/detail/replies 和 warnings 为准；见 [逐源说明](source-probes/README.md)。

历史 Case 01 / Case 05 的分数与 147 条 GitHub 记录来自 v0.3-beta，不证明新版在消费产品、开发者产品、具体问题、稀缺证据四类真实任务上的效果提升。案例对照需要单独记录有效证据、引用准确性、市场覆盖、人工操作、耗时和费用，并区分 mock 回归与真实模型/来源实验。

## 本轮验收检查表

- [x] 想法、问题和信息不足输入的自动化测试通过；真实模型四类协议测试通过，未指定时中英分别调查。
- [x] mock 模型/来源的四类纵向链路覆盖确认计划 → 采集 → 缺口 → 补采 → 确认结论 → 对应产物；另有一个真实模型/来源 report-only 案例通过（停止于范围内任务耗尽，未发生实际第二次采集）。
- [x] 来源/市场范围与原文引用自动校验通过；真实案例 9 个评估引文逐字一致、24 个报告引用存在。语义准确性仍需人工抽查，不能与自动引用检查混为一谈。
- [x] 空证据、反证、冲突、转载和无新增信息策略回归通过。
- [x] 重复请求/双客户端租约、过期归属、暂停取消、失败重试、确认后恢复与节点重放测试通过；没有把它表述成真实浏览器双标签页全场景测试。
- [x] 新 SQLite 完整迁移及上述 8 项数据库契约验证；既有本地库升级有备份。
- [ ] 旧记录、手动流程 UI 和运行级引擎回退验证。
- [x] 每个登记来源有真实探针或明确缺凭证/权限状态；不将未验证算通过。
- [ ] 真实场景对照与手动原文抽查单独留痕，未完成项不宣称通过。

详细命令、消耗、浏览器截图和未通过项见 [本轮验收记录](research-validation/README.md)。不因代码已经写入就自动勾选真实登录或真实效果对照；外部凭证和访问限制仍需要用户后续操作。
