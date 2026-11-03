# v3 修复快照真实重测诊断（2026-09-29）

- 真实批次：`repair-v3-20260929-r1`，最多 2 个独立 arm 并发；每例独立 SQLite、子进程与结果目录。
- 不可变源快照：`v3-repair-freeze-20260929-r1`；源码 SHA-256 `34a5924d6ffc6a0c0764907dda92974d54c026bbf138529353229f77c22ec433`。
- 原模型 `deepseek/deepseek-chat`、Tavily、原来源资格不变；未修改 `.env`、旧 r3 快照或既有测量结果。
- 本批运行期间当前工作区另有 dirty/frozen 局部重评、计划数量提示和论断绑定修复；本批始终使用上述冻结快照，不包含后续修改。四例均为初始研究。
- 单次调用保护仍由引擎控制，无新增总研究时间、轮次或费用上限。任何失败如实保留，不自行更改证据或放宽验证，不重跑挑选成功结果。
- 结构校验现在包含 `finish_reason` 及有界、无原文/私密值的诊断。`ResearchUsage.status=success` 说明结构解析通过，不代表后续语义引用校验或研究整体通过。

## consumer：收藏内容转复习／行动

- 终态 `failed_not_accepted`，430,449 ms。阶段 `analyzing`，用途 `research_claims`。
- 错误：`Evidence cmumkpzug01w7hv38m445tkdr only permits hypotheses h1,h3,h4, not h5`。真实引用没有获得用于 h5 的授权关联，验证器拒绝了这批模型论断。
- 115 个采集任务完成、32 个来源任务失败，无待执行任务；材料 244 条（非摘要 106，存储语言 zh=124 / en=120）。
- 合格正文块完成 34/149；总原始正文块 219，其中 70 块未满足论断资格，未被强行提升为有效论断。此前已持久化 47 个论断。
- 25 次模型调用、152 次工具调用；记录 tokens 88,500（输入 77,449，输出 11,051）。最后两次 research_claims 输入/输出为 4,310 / 609 和 4,343 / 615 tokens，均结构解析成功，但随后假设关联检查未通过。
- 无最终评估、无报告，最终评估引用数 0；不是“引用全部通过”。
- 盲化包：`prisma/backups/verification/bench-v07/repair-v3-20260929-r1/consumer-engine3/blind-ed239afef0f4.json`。
- 这是一个与旧 consumer 泛化结构错误不同的新终止原因，不是余额不足、输出截断或 quoteRef 拼造；本记录不能据此宣称真实效果提升。

## specific：Postman、Bruno、Insomnia 迁移

- 终态 `failed_not_accepted`，22,311 ms。阶段 `planning`，用途 `research_planning`；尚未创建采集任务或获得材料。
- 两次响应的安全诊断均为：`finishReason=stop`、`failureKind=schema`、issue `too_big`，路径 `plan.tasks`。
- 第一次输出 1,445 tokens / 6,638 字符；修复输出 1,381 tokens / 6,126 字符。两次均在正常结束后违反计划任务数组上限；没有截断线索，也不是余额不足。
- 2 次模型调用均正确记为 `failed`；0 次工具调用；记录 tokens 13,083（输入 10,257，输出 2,826）。
- 无材料、论断、报告或结论。空证据不是需求不存在。
- 盲化包：`prisma/backups/verification/bench-v07/repair-v3-20260929-r1/specific-engine3/blind-319b6af1217b.json`。该包为空研究结果，不可作为有效结论盲审。

## developer：GitHub issue 去重与分诊

- 终态 `failed_not_accepted`，667,785 ms；阶段 `analyzing`、用途 `research_claims`。
- 安全诊断两次均为 `finishReason=stop`、`failureKind=schema`、issue `too_big`、路径 `claims[0].passageRefs`；每次输出 745 tokens / 2,946 字符。模型返回的单个论断 passageRefs 超过冻结 schema 的 4 个上限；没有截断或余额线索。
- 87 个采集任务完成、4 个失败；材料 162 条，合格正文块完成 260/374（全部正文 394），已持久化 253 个论断。
- 材料中 79 条非摘要，存储语言 zh=52 / en=110；142 次模型调用、94 次工具调用，记录 tokens 1,827,069（输入 1,785,700，输出 41,369）。末尾两次失败输入/输出为 22,780 / 745 和 23,776 / 745 tokens。
- 尚无最终评估、报告或结论，完整结论引用数仍为 0。不能把更多中间论断当作整体质量提高。
- 盲化包：`prisma/backups/verification/bench-v07/repair-v3-20260929-r1/developer-engine3/blind-77c7d84b3e12.json`，不含完整结论。
- 引用数量上限尚未在冻结提取 system prompt 中显式写明；诊断只记录安全 issue code/path，修复模型未获得最大值。该观察用于后续修复，不在本批放宽限制或篡改输出。

## sparse

- 终态 `failed_not_accepted`，494,439 ms；阶段 `evaluating`、用途 `research_v3_evaluation`。
- 错误：`Unknown or mismatched original citation reference`。两次模型输出均结构解析成功，之后未通过服务器原文引用与假设绑定检查。
- 104 个采集任务完成、32 个失败；220 条材料（非摘要 94，存储语言 zh=100 / en=120）；182/182 合格正文块已处理（总正文 197），129 个论断。
- 最后两次评估输入/输出为 65,066 / 5,458 和 65,077 / 4,546 tokens，耗时 19,826 / 17,184 ms。不是输出达到 8,192 上限，也没有余额错误。
- 96 次模型调用、142 次工具调用；记录 tokens 735,232（输入 711,764、输出 23,468）。
- 冻结 `evaluation.ts` 的结构 schema 只限定引用属于全局登记的 qN；随后 `resolve(ref,hypothesisId)` 会检查该原文是否同时登记用于对应假设。安全错误未保存具体 ref/调用字段，因此不能断言错误发生在 findings 还是 gapUpdates。合法引用用于错误假设/缺口是现有代码与诊断支持的定位方向，不应通过取消绑定校验解决。
- 未提交 `ResearchEvaluation`，无最终报告或可确认结论；不是“正常证据不足完成”。
- 盲化包：`prisma/backups/verification/bench-v07/repair-v3-20260929-r1/sparse-engine3/blind-afd3de0094be.json`。

## r1 最终状态

| 案例 | 终态 | 材料 / 非摘要 | 已处理 / 合格正文块 | 终止原因 |
| --- | --- | --- | --- | --- |
| consumer | failed_not_accepted | 244 / 106 | 34 / 149 | 论断引用与假设不匹配 |
| developer | failed_not_accepted | 162 / 79 | 260 / 374 | 单论断 passageRefs 超过 schema 上限 |
| specific | failed_not_accepted | 0 / 0 | 0 / 0 | 初始计划 tasks 超过 schema 上限 |
| sparse | failed_not_accepted | 220 / 94 | 182 / 182 | 评估引用与假设绑定检查未通过 |

- 四例均已真实执行到终态，0 个完整结论。没有余额阻断，也没有仍运行或等待执行的 arm。
- 记录共 265 次模型调用、388 次工具调用、2,663,884 tokens。单 arm 耗时合计 1,614.984 秒；并发批次的实际墙钟耗时不可与该合计混为一谈。实际费用仍未知。
- 聚合结果：`docs/benchmark-v07/repair-v3-20260929-r1.json`。每个原始结果保留退出码，runner 最终退出 0 仅表示矩阵记录完毕，不代表案例通过。
- 未修改冻结代码、重跑失败案例、切换模型、覆盖旧数据、删改证据或放宽引用校验。没有最终报告可做完成结论盲审；用户语义抽查未执行。
