# v3 冻结基线续跑诊断（2026-09-29）

- 批次：`resume-v3-20260929-r1`。
- 不可变源快照：`v3-final-freeze-20260928-r3`，源码 SHA-256：`6d3b2d69e2690d0a1c8453b8740e058c897e6729b4ea3c31f0454f0513d41644`。
- 模型：原配置 `deepseek/deepseek-chat`；搜索：本次进程设为 `tavily`。未更换模型、修改 `.env`、产品代码或冻结快照。
- 每例使用独立 SQLite 数据库。此前结果保留，本次结果不覆盖上轮失败记录。研究计划/结论的夹具审批仅为完成测量，不是用户产品决策或人工语义验收。
- `ResearchUsage.status=success` 只说明 API 返回了非空响应，不说明结构解析、引用校验或研究验收通过。
- 费用未配置有效单价，因此记为未知（`estimatedCostUsd=null`）；不能把 `knownCostUsd=0` 理解为免费。

## 消费产品：收藏内容转复习／行动

### 已观测事实

- 最终状态：`failed_not_accepted`，耗时 395,372 ms。
- 失败阶段：`analyzing`；最近模型用途：`research_claims`。
- 持久化错误：`Model returned an invalid structured result after one repair attempt.`；Run 和 AgentStep 未保存更细的最终校验原因。
- 采集任务：102 个完成、39 个失败、0 个待执行、0 个执行中（共 141 个）。单个来源失败不等于需求不存在。
- 原始材料 225 条，其中 92 条非搜索摘要；语言计数中文 79、英文 146。条数不是有效信息量或市场问题回答程度。
- 按冻结 `evidenceChunks` 规则（排除摘要及 excluded/deleted/superseded 材料，4,000 字符块、3,800 字符步长）共 211 个正文块；已持久化处理 32 个，已形成 16 个论断。未完成假设评估，没有最终结论或报告，最终评估引用数为 0。
- 8 次记录的模型调用、143 次工具调用；总 tokens 为 111,243（输入 89,087、输出 22,156）。
- 失败前的两次 `research_claims` API 响应分别记录：输入 11,674 / 输出 8,192 tokens（27,024 ms）；输入 21,196 / 输出 8,192 tokens（22,220 ms）。两次 API 状态均为 success，但结构解析及一次修复之后仍失败。
- 盲化材料包：`prisma/backups/verification/bench-v07/resume-v3-20260929-r1/consumer-engine3/blind-9f654790e9e4.json`。该包包含部分材料，没有可供最终结论语义复核的报告。

### 推断及尚未确定事项

- 连续两次输出恰为 8,192 tokens 是输出截断的线索，并非已证实原因。
- 冻结引擎未保存响应 `finish_reason`、原始无效 JSON 或最终 Zod 错误，无法区分输出截断、非法 JSON 或字段约束违反。
- 本例真实模型已成功调用，故此失败不是先前的余额阻断。没有放宽结构/引用校验来伪造通过，也未把 API 成功记为验收成功。
- 无模型语义复核、无用户引用抽查；本记录仅为工程诊断。

## 开发者工具：GitHub issue 去重与分诊

### 已观测事实

- 最终状态：`failed_not_accepted`，耗时 559,243 ms。
- 失败阶段：`analyzing`；模型用途：`research_claims`。
- 最终错误：`Unknown or mismatched quoteRef: cmumizw9g01nthvvkk2h05yek:3094:passage:0`。应用拒绝了模型输出的未登记或错配引用，没有保存该批新论断或生成结论。
- 采集任务共 114 个：105 个完成、9 个失败、没有待执行或运行中任务。
- 材料 207 条，96 条非搜索摘要；中文 82、英文 125。共 391 个正文块，处理 248 个，形成 41 个论断；最终假设评估引用为 0，无最终报告。
- 39 次模型调用、120 次工具调用，总 tokens 617,093（输入 590,186、输出 26,907）。
- 最后两次 `research_claims` API 响应的输入/输出分别为 20,981 / 1,768 tokens（5,375 ms）和 18,194 / 2,465 tokens（10,386 ms）。API 均记 success，之后仍未通过引用校验。
- 盲化包：`prisma/backups/verification/bench-v07/resume-v3-20260929-r1/developer-engine3/blind-05555fed0a00.json`，只有部分材料，不是完成报告。

### 解释与边界

- 与消费产品的泛化结构错误不同，此例有明确引用校验错误。被冻结的块起点按 3,800 字符步进，错误引用中的 `:3094:passage:0` 不是有效块起点；不能通过猜测、替换或模糊匹配把它当作真实原文引用。
- 最后两次输出均未达到 8,192 tokens，不能套用消费产品的输出截断线索。本例也不是余额不足。
- 拒绝错误引用是正确性防线发挥作用，但流程因此未完成，仍然是本次真实效果验收失败，而非“引用通过”。未对失败作自动成功标记或改动快照。

## 具体需求问题：Postman、Bruno、Insomnia 选择与迁移

### 已观测事实

- 最终状态：`failed_not_accepted`，耗时 377,624 ms。
- 失败阶段：`analyzing`；模型用途：`research_claims`。
- 错误：`Claim language must match verified original material: cmumj5orl00x9hvcgs7vth66g`。
- 对应证据记录存在，来源 `github`、类型 `discussion`、存储语言 `en`、`metadata.languageVerified=false`、正文 4,159 字符。仅 `languageVerified=false` 已足以触发冻结验证器拒绝，不可把记录的 `en` 当作已核实的英文市场覆盖。
- 采集任务 100 个完成、4 个失败，没有待执行/运行中任务；材料 187 条，其中 84 条非摘要，存储语言标签中文 41、英文 146。
- 共 100 个正文块、完成 16 个，形成 6 个论断；没有完成假设评估或最终报告，最终引用数为 0。
- 6 次模型调用、114 次工具调用，总 tokens 49,902（输入 43,488、输出 6,414）。
- 最后两次 `research_claims` API 响应为输入 8,025 / 输出 1,128 tokens（4,842 ms），输入 8,056 / 输出 1,388 tokens（5,639 ms）。API 均记 success，但最后仍被语义约束验证拒绝。
- 盲化包：`prisma/backups/verification/bench-v07/resume-v3-20260929-r1/specific-engine3/blind-a81a68ec13e8.json`。

### 解释与边界

- 这是未满足来源语言核实约束的论断输出，不是余额不足，也没有消费产品的 8,192-token 截断线索。
- 冻结抽取 prompt 已要求跳过未核实语言，但仍将此类材料传给模型；验证器阻止其进入正式论断。由于未持久化原始模型输出，无法进一步确认模型是否同时改写了 claim 的语言字段。
- 保留失败，不改语言标记、不删除失败材料、不放宽验证使之“通过”。本记录不是人工语义验收。

## 稀缺证据

### 已观测事实

- 最终状态：`failed_not_accepted`，耗时 348,867 ms。
- 失败阶段：`evaluating`；最近模型用途：`research_v3_evaluation`。
- 错误：`Model returned an invalid structured result after one repair attempt.`。未提交任何 `ResearchEvaluation` 记录，也没有最终报告。
- 采集任务 83 个完成、32 个失败，没有待执行/运行中任务；材料 180 条，75 条非摘要，存储语言中文 50、英文 130。
- 全部 158/158 正文块完成处理，形成 32 个论断；因此本例并非在材料抽取阶段中止，而是在假设评估结构输出上失败。
- 26 次模型调用、120 次工具调用，总 tokens 461,631（输入 433,671、输出 27,960）。
- 两次 `research_v3_evaluation` API 响应分别为输入 58,914 / 输出 8,192 tokens（29,020 ms）和输入 67,868 / 输出 8,192 tokens（23,549 ms）。API 均记录 success，结构解析及一次修复失败。
- 盲化包：`prisma/backups/verification/bench-v07/resume-v3-20260929-r1/sparse-engine3/blind-a3c04a4dd2f7.json`。

### 推断及边界

- 与消费产品一样，连续 8,192 输出 tokens 是截断线索，但未保留 `finish_reason`、原始 JSON 或最终 Zod 错误，不能确认具体原因。
- 本例没有访谈、问卷或支付记录输入，也没有因材料不足生成确定性机会结论。没有最终结论不等于“需求不存在”。
- 该状态不是正常的“证据不足但研究完成”，而是评估失败；不得用空引用、空报告或进程退出成功把它算作效果通过。

## 本批最终结果

| 案例 | 终态 | 材料 / 非摘要 | 正文块完成 | 失败环节 | 耗时 |
| --- | --- | --- | --- | --- | --- |
| consumer | failed_not_accepted | 225 / 92 | 32 / 211 | 论断 JSON 结构输出 | 395.372 s |
| developer | failed_not_accepted | 207 / 96 | 248 / 391 | 论断 quoteRef 校验 | 559.243 s |
| specific | failed_not_accepted | 187 / 84 | 16 / 100 | 论断语言核实校验 | 377.624 s |
| sparse | failed_not_accepted | 180 / 75 | 158 / 158 | 假设评估 JSON 结构输出 | 348.867 s |

- 4 个案例均已实际执行并退出，0 个完成最终研究结论。当前不存在余额阻断或本批待执行案例。
- 累计记录 79 次模型调用、497 次工具调用、1,239,869 tokens；每例耗时合计 1,681.106 s（不含进程启动等额外开销）。实际费用仍未知。
- 聚合指标：`docs/benchmark-v07/resume-v3-20260929-r1.json`。原始证据、独立数据库、进度及失败记录留在忽略的 verification 存储。
- 运行器按设计继续执行失败后的下一例，最终进程可以退出 0；这只表示矩阵结果已完整落盘，不是四例通过。唯一可信终态是各例 `metrics.status`。
- 没有修改冻结代码、降低校验强度、伪造补全正文、覆盖原失败记录或将此批标记为通过。没有可供“完成结论盲审”的最终报告，也未进行用户语义抽查。
