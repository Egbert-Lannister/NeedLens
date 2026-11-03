# R5 四案例长跑进展的只读诊断

结论：本次观察窗口内，四例均在处理新的、受登记约束的工作，没有发现重复分析同一已完成 work key 或无界重发同一模型输入的死循环。三个案例已完成正文／论断提取，正进行第一层引用语义审核；开发者案例仍在提取。统一的 `analyzing` 标签隐藏了这些不同子阶段，不能据该标签判断“没有进展”。

这不是质量验收、剩余时长预测或固定预算。所有案例在此窗口仍为 `running`、revision 1、round 1；尚未产生本轮最终研究报告，也未开始 bound 总体结论评估。不能把 HTTP 200、调用结束、处理空结果或审核覆盖数量解释为结论正确。

## 范围与读取方式

- 批次：`prisma/backups/verification/bench-v07/acceptance-runtime-20261015-r5`。
- manifest 的冻结生产源码 SHA：`c340e03c52cd597be0b75558aac77b3b0f70e656a2504152f8402e8b42d1d107`。
- 四个隔离库分别为上述批次的 `{consumer,developer,specific,sparse}-engine3/research.db`。仅以 Node `DatabaseSync(path,{readOnly:true})` 打开，启用 `PRAGMA query_only=ON`，在短 `BEGIN`／`ROLLBACK` 事务中读取一致快照，然后关闭连接。没有复制、修改数据库，也没有改变活动执行。
- 读取表：`ValidationRun`、`Project`（只取 userId）、`ResearchPlan`、`ResearchEvidence`、`ResearchClaimV3`、`ResearchProcessedEvidenceV3`、`ResearchTask`、`AgentStep`、`ResearchUsage`。调用统计来自现有 `calls/*.started.json` / `*.finished.json` 和对应 `*.request.json`；不读凭证、环境文件或请求头。
- 对快照调用**冻结源码中的正式纯函数**：`readEvidence`、`selectAnalysisBatch`、`semanticReviewUnits`、`currentSemanticReviewFailure`、`currentQuoteFidelity`、`currentQuoteFidelityFailure`。仅做内存队列投影；模型模块在诊断进程内禁止调用，网络与 dotenv 由既有离线 preload 禁止。未新增模型请求、研究 executor、测试证据或模型结论。
- 第一遍按正式 scheduler 每批取出并仅在内存标记 done，得到全部剩余工作。第二遍按假设／单条原文分解同一纯选择器，避免反复扫描整份快照；按同假设、语言、地域的二条上限重新分组。两者使用同一个 key 构造与权限过滤，不修改 selector。
- DB 快照和调用目录并非跨存储原子快照。第二遍每例 DB snapshot 到调用目录读取相差约 1 秒；在途或刚完成尚未提交的调用不能据此判为结果丢失。下表保留各自观察时间。

执行定位：

| 案例 | 执行目录 | runId |
|---|---|---|
| consumer | `2026-10-15T15-24-22-780Z-b54ba50b` | `cmv9p2s5f0003hv944b8o55fi` |
| developer | `2026-10-15T15-24-31-205Z-6aced621` | `cmv9p2v670003hvqsrgxz6c95` |
| specific | `2026-10-15T15-24-34-657Z-2a887e46` | `cmv9p2xfy0003hvw0qchamwtj` |
| sparse | `2026-10-15T15-24-34-365Z-5783f0d6` | `cmv9p2x4m0003hvgojhud63cw` |

## 16:30 UTC 快照中的实际工作量

所有日期均为 2026-10-15，时间为 UTC。这里的“正文块”不是网页条数；正式实现按 4,000 字符块、3,800 字符步长分段，并排除发现索引、搜索摘要等不能作为原文的材料。随后仍需语言、市场、来源授权等过滤。

| 案例 / DB 快照 | 材料（中文/英文） | 初步正文块 | 批准假设 | 合格块 × 假设＝本轮分析单元 | 已完成唯一单元 | 剩余单元 / 当前逻辑批 |
|---|---:|---:|---:|---:|---:|---:|
| consumer 16:30:11.988 | 128（35/93） | 75 | 7 | 73 × 7＝511 | 511 | 0 / 0 |
| developer 16:30:13.181 | 228（79/149） | 155 | 6 | 142 × 6＝852 | 566 | 286 / 146 |
| specific 16:30:14.393 | 90（28/62） | 66 | 4 | 57 × 4＝228 | 228 | 0 / 0 |
| sparse 16:30:15.289 | 106（40/66） | 39 | 5 | 39 × 5＝195 | 195 | 0 / 0 |

开发者案例剩余正文分析对应 103 条原始材料；按范围分别是 h4/en 1、h4/zh 1、h5/en 111、h5/zh 31、h6/en 111、h6/zh 31。这里不是 286 条新网页，也不是重新抓取：它们是不同已批准问题对现有正文块的分析工作。每次 advance 最多处理同假设／市场的两块。

| 案例 | 当前论断数 / 引用单元 | 第一层已审 / 待审 | 待审当前批数（上限 8，实际受原句隔离） | 第二层已审 | 第二层目前可执行单元 / 批数 |
|---|---:|---:|---:|---:|---:|
| consumer | 69 / 104 | 97 / 7 | 7 | 0 | 97 / 92 |
| developer | 292 / 418 | 0 / 418 | 370 | 0 | 0 / 0 |
| specific | 238 / 306 | 164 / 142 | 134 | 0 | 164 / 120 |
| sparse | 220 / 333 | 238 / 95 | 95 | 0 | 238 / 148 |

第二层数量是“已有第一层合格结构记录、现在可以核对的引用单元”，不是整个研究的最终第二层总量。新提取论断、尚未完成的第一层审核会使后续数量变化。两层均按同假设／市场／原文记录／**完全相同引用原句**分批，因此“最多 8 条／4 条”不等于可以把任意 8 条／4 条混在一次调用里。此窗口所有当前有效第一层／第二层技术失败终态计数均为 0；这也不是语义通过计数。

## 物理调用及重复检查

调用目录观察时间分别为 16:30:13.174、16:30:14.383、16:30:15.280、16:30:16.169。只统计已落盘 started，不把发现／抽取来源的 HTTP 请求算作模型请求。

| 案例 | 已启动 / 已闭合 | 规划 | 正文论断 | 第一层语义审核 | 第二层核对 | 精确请求 SHA 重复组 |
|---|---:|---:|---:|---:|---:|---:|
| consumer | 353 / 352 | 1 | 259 | 93 | 0 | 0 |
| developer | 288 / 287 | 1 | 287 | 0 | 0 | 0 |
| specific | 238 / 237 | 1 | 117 | 120 | 0 | 0 |
| sparse | 250 / 249 | 1 | 100 | 149 | 0 | 0 |

该窗口每例均有 1 个正常在途请求，全部已闭合请求为 HTTP 200。HTTP 200 只表示网关响应，不说明返回 JSON 或语义通过。

随后以**上述固定调用序号上限**复核全部原始请求：不仅比较 wire request SHA，还将正式修复 envelope 中的 `originalInput` 还原为逻辑输入标识。consumer、developer、sparse 没有重复逻辑原输入；specific 仅有调用 50 → 51 一对原始输出／单次修复。调用 51 的原始诊断是 `claims[3].passageRefs` 少于 1 项（`too_small`、最小 1），而不是同一任务无界重试。第 51 次使用现有一次 schema 修复规则；这是 specific 的 116 个已完成正文逻辑批对应 117 个物理调用的原因。

consumer 的 511 个工作单元对应 259 次正文调用；sparse 的 195 个单元对应 100 次正文调用。不能用“材料条数”直接推算模型调用数，因为既有多假设分析，也有中英文分批、原句隔离及允许的一次格式修复。

## 前后两次观察证明仍有进展

第一遍输出窗口为 16:27:57–16:28:42；开发者的内存队列枚举耗时约 41 秒，因此它的 DB 快照早于其调用目录统计，不能把两者强行当成同一时刻。与上述第二遍快照比较：

| 案例 | 第一遍 | 第二遍 | 可验证变化 |
|---|---|---|---|
| consumer | 第一层已审 67，待审 37 | 已审 97，待审 7 | 新完成 30 个引用审核单元 |
| developer | 分析 done 516，pending 336 | done 566，pending 286 | 新完成 50 个唯一分析单元；论断 268→292 |
| specific | 第一层已审 144，待审 162 | 已审 164，待审 142 | 新完成 20 个引用审核单元 |
| sparse | 第一层已审 214，待审 119 | 已审 238，待审 95 | 新完成 24 个引用审核单元 |

四例已处理工作键均唯一；每个 `ResearchProcessedEvidenceV3.evidenceId` 均能找到对应原文 `researchAnalysisV1.registrations[].key`，不存在“已标 done 却无原登记”的记录。第二遍分别为 511、566、228、195 个键，唯一键数、登记条数与唯一登记键数完全相等；缺登记数均为 0。最近 AgentStep 均连续完成并有一个新 running step。

还需区别“工作有进展”和“发现了有用证据”：上述已完成分析的 `no_candidate_claims` / `candidate_claims` 登记分别为 consumer 452/59、developer 380/186、specific 84/144、sparse 38/157。空候选被正常持久化、不再次排队，但不能被解释成需求不存在；有候选也不等于支持结论。尤其 consumer 的成本主要用于不同假设的完整覆盖，不能宣称 511 次工作产生了 511 个新事实。

在后续只读调用目录观察 16:31:02.848，consumer 已自然出现 `research_v3_quote_fidelity` 第 1–2 次请求，进一步证明它跨过了第一层队列。这不代表第二层或最终判断已经完成。

## 正式机制与限制

- claims.ts（历史源码路径 `src/lib/research/v3/claims.ts`；ZIP 归档已于 2026-11-03 移除） 第 46 行 `evidenceChunks`、第 55 行 `analysisSourceAuthorized`：正文分块和来源授权。
- analysis-scope.ts（历史源码路径 `src/lib/research/v3/analysis-scope.ts`；ZIP 归档已于 2026-11-03 移除） 第 31 行 `workFor`：key 绑定 owner、run、revision、计划、原文、块、假设、市场、纠错；第 49 行 `selectAnalysisBatch`：遍历合格假设／原文，跳过持久化 done key，单批至多二块；第 129 行 `registerAnalysis`：空结果也登记。
- controller.ts（历史源码路径 `src/lib/research/v3/controller.ts`；ZIP 归档已于 2026-11-03 移除） 第 437 行 `analyzeOne`：先完成正文队列，再第一层审核，再第二层核对；每次完成均在租约与当前语义上下文复验后的事务中提交。第 514 行 `evaluateRound` 若发现上述待办会回到 analyzing；本次观察没有进入此分支循环。
- semantic-review.ts（历史源码路径 `src/lib/research/v3/semantic-review.ts`；ZIP 归档已于 2026-11-03 移除） 第 81 行 `semanticReviewUnits`：按当前指纹／原文／scope 读取可用审核；第 107 行选同一原句最多八项，已审核或有当前合法失败收据的不重新排队。
- quote-fidelity.ts（历史源码路径 `src/lib/research/v3/quote-fidelity.ts`；ZIP 归档已于 2026-11-03 移除） 第 10 行：同一原句最多四项；已有通过、拒绝、不确定或技术失败终态不自动重复核对。
- model.ts（历史源码路径 `src/lib/research/model.ts`；ZIP 归档已于 2026-11-03 移除） 第 437 行：现有 JSON/schema 至多一次修复；第 391 行起为有界传输重试。此次诊断没有改变这些边界，也没有新增重试层。
- controller.ts（历史源码路径 `src/lib/research/v3/controller.ts`；ZIP 归档已于 2026-11-03 移除） 第 507 行的无新增信息停止条件基于**完成评估后的研究轮次**，不是“连续几个分析批没有候选”。本窗口全为 round 1、noProgressRounds 0，不能据此误报停止机制失效，也不能提前宣称证据充分。

本次 root 与冻结闭包的 controller、analysis-scope 文件哈希一致，分别为 `84cfa9b5474422f0b887a74550adaf18c2abaf85f9cef8f93cf355bbee47e5a7`、`0cf27872cf5cbfcc486a63298c77c132d9741f717b99ddaf4312c070eba4236b`。队列计算实际加载冻结闭包，而非假定活动执行采用后续根目录变更。

剩余工作包括正文／两层审核剩余队列、bound 论断与范围评估／汇总、必要补采、报告、独立内容复核及用户结论确认。这里不给固定完成比例、时限或费用上限。此诊断只证明观察窗口内的执行行为；后续需要依照同样的已完成键、审核终态和原始调用账本判断，不能凭本次结果永久保证不会发生新错误。
