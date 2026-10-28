# 两处验收阻断的原因诊断 — 2026-10-20

本次按用户要求检查 2026-10-16 封存的四例续跑事务超时、R7 同材料草稿 ID 失败。已定位事务内重复全量重建和草稿引用选择、修复机制的缺陷；**四例超时的历史耗时来源尚未全部闭环**。

检查包括冻结源码、原始 HTTP 请求与响应、终态账本、只读 SQLite 查询，以及冻结输入的有界纯计算计时。没有修改业务源码、写入数据库、调用真实模型或重跑验收。只新增诊断文档和回执；原失败结论保持。

## 1. 事务为什么耗时长

### 已确认的执行链

developer、specific、sparse 的失败位于模型响应返回后的 `finishPersistentModelAttempt`。HTTP 请求本身在事务外。

同一持久化事务的正常路径为：

```text
开启 15 秒事务
→ 写租约栅栏、读取 attempt
→ authorize：读取全量评估输入，完整 prepareBoundEvaluation
→ 写入 usage
→ authorize：再次读取全量输入，再次完整 prepareBoundEvaluation
→ CAS 更新 attempt，保存 response
→ 最后租约检查、提交
```

两次授权在 [model-recovery.ts:126](WORKSPACE/Need2Code/src/lib/research/model-recovery.ts:126) 和 131，失败 CAS 在 133，15 秒限制在 135。bound 任务在 [controller.ts:706](WORKSPACE/Need2Code/src/lib/research/v3/controller.ts:706) 注册上下文检查；[currentApprovedReviewContext](WORKSPACE/Need2Code/src/lib/research/v3/controller.ts:561) 读取 evidence、claims、gaps、processed、previous 后，在 583 行完整重建工作，最终仅比较输入指纹和前序上下文摘要。

因此，这个数据库事务包含两次完整评估准备，而非只有少量落账 SQL。授权回调使用全局 Prisma，没有使用持久化事务的 `tx`；这是可确认的快照一致性风险，但原记录没有连接池或锁等待追踪，不能据此认定死锁。

### 计算热点与实测

四例各测一次冻结终态输入的纯 `prepareBoundEvaluation`，developer 额外做一次 CPU 采样。计时不含加载、编译、文件和数据库读取，也没有开启业务事务。

| 案例 | evidence / claims / 引用单元 | 范围数 | 单次纯计算 | 历史失败事务耗时 |
| --- | --- | ---: | ---: | ---: |
| consumer | 128 / 69 / 104 | 14 | 3.884 秒 | 15.089 秒 |
| developer | 228 / 398 / 573 | 12 | 11.491 秒 | 22.355 秒 |
| specific | 90 / 238 / 306 | 8 | 1.911 秒 | 15.259 秒 |
| sparse | 106 / 220 / 333 | 10 | 1.271 秒 | 16.214 秒 |

developer 的 CPU 采样中，`analysisCensus` 占 `prepareBoundEvaluation` 采样时间约 **10.94 / 12.02 秒，即 91%**。主要链路是：

```text
applyConfirmedScopeReuse
→ 每个范围重新计算依赖
→ analysisCensus 从空 discovered 集合重新枚举分析任务
→ selectAnalysisBatch 每批取两个工作项，反复从头扫描
→ 重复原文分类、注册表验证、摘要计算
```

[bound-evaluation-reuse.ts:28](WORKSPACE/Need2Code/src/lib/research/v3/bound-evaluation-reuse.ts:28) 对每个 hypothesis × market 范围重新枚举；market 过滤在选取工作之后，导致同一 hypothesis 的枚举随 market 重复。[第 96 行](WORKSPACE/Need2Code/src/lib/research/v3/bound-evaluation-reuse.ts:96) 在检查有无 reuseParent 之前，就生成所有范围的依赖收据。引用忠实度检查 `currentQuoteFidelity` 本次采样仅约 0.49 秒，不是 developer 的主要热点。

developer 按单次测量乘二约 **22.98 秒**，仅计算量就足以超过 15 秒，与原失败的 22.355 秒处于相同量级。**22.98 秒是算术估算，不是原事务重放结果**；当前隔离进程、VM 转译和原 Vite 并行运行环境不同，不能声称还原了历史每一毫秒。

原始时间线也确认三个案例主要停在响应后的事务：

| 案例 | 最后 HTTP 返回（UTC） | 失败 AgentStep 完成（UTC） | 间隔 |
| --- | --- | --- | ---: |
| specific | 10:51:11.199 | 10:51:26.521 | 15.322 秒 |
| sparse | 10:54:28.066 | 10:54:44.404 | 16.338 秒 |
| developer | 13:00:45.741 | 13:01:08.130 | 22.389 秒 |

usage 与 response 在同一事务，超时回滚使三笔新请求仍为 `started`。这解释了“HTTP 已收到，但响应和用量未持久保存”的直接机制；事后封存耗时不计入事务耗时。

### 尚未确定的部分

- consumer、specific、sparse 当前测得的纯计算耗时不足以单独解释历史超时。原现场没有逐段 SQL、锁等待或主机调度记录，无法从现有证据划分其余时间。不能把并行负载或锁竞争写成已经确认的原因。
- 四例分别使用独立数据库，不是四个案例竞争同一个 SQLite 文件。四库均为 `journal_mode=delete`，现场 evidence 的 memory version 引用均为零，逐版本授权查询循环不适用于这些输入。
- consumer 的 76 个新响应全部已落账。它失败在后续评估事务，下一项为无需模型的 `h0m0-gap-review`。预检事务 [controller.ts:704](WORKSPACE/Need2Code/src/lib/research/v3/controller.ts:704) 和 checkpoint 提交事务 [controller.ts:712](WORKSPACE/Need2Code/src/lib/research/v3/controller.ts:712) 各重建一次，不能把不同事务的计算相加解释一个超时。
- consumer 失败步耗时 30.835 秒，保存的工作仍为 sequence 1，没有新的 checkpoint。原错误只有 `validationRun.findFirst`，缺少调用栈，不能唯一锁定预检还是 checkpoint 事务内的检查位置。

修复方向应是让事务只做必要的轻量一致性核验与提交，并避免按范围重复全量枚举；需要保留租约、撤销、输入变化和唯一提交约束。本次未实施修复，也未用增加超时时间代替诊断。

## 2. R7 为什么两次都产生不存在的引用 ID

### 注册和传递正确，错误已在模型响应中

call 12 输入有 12 个 selections、48 个 qualification refs。按冻结代码重算，**48/48 ID、recordHash 和绑定关系正确**；ID 唯一，无碰撞。call 13 的 `originalInput` 与 call 12 用户输入完全相同，`invalidOutput` 完整保留初稿。

| 位置 | 原始值 |
| --- | --- |
| 登记表 `[4]`，b51/context | `l-35cd1d8f9de375abfc30` |
| 相邻登记表 `[3]`，b50/payment | `l-3720761c1a2b0a98c9f2` |
| call 12，`statements[1].qualificationRefs[0]` | `l-35cd1d8f50??` |
| call 13，`statements[2]` 和 `[3]` 的 `qualificationRefs[0]` | `l-35cd1d8f1a2b0a98c9f2` |

修复响应的坏值精确等于 **b51 的 `l-35cd1d8f` 前缀 + 相邻 b50 的 `1a2b0a98c9f2` 后缀**；该后缀在登记表中仅属于这条 b50 记录。错误不在输入中，已经出现在 HTTP 原始响应里。可以确认跨登记值的字节拼接结果，不能据此解释模型内部为何这样生成。

### 生成和修复机制的缺口

1. **候选约束只在响应后生效。** [bound-evaluation.ts:63](WORKSPACE/Need2Code/src/lib/research/v3/bound-evaluation.ts:63) 用 Zod enum 和 binding 检查拒收非法值，但实际两个请求都只有 `response_format: {"type":"json_object"}`，未向模型 API 传递 JSON Schema enum。模型在普通 JSON 文本里复制不透明 ID。
2. **修复诊断没有指明该位置允许哪些值。** call 13 的错误只有 `{"code":"invalid_enum_value","path":["statements",1,"qualificationRefs",0]}`。[model.ts:257](WORKSPACE/Need2Code/src/lib/research/model.ts:257) 去掉了 `received`、`options` 等，`safeIssueConstraints` 也没有 enum 分支。完整清单仍在 originalInput，但模型要自己重新定位正确 binding 的候选。
3. **实际修复是整份再生成。** 草稿调用没有传字段修复配置，最终走 [model.ts:514](WORKSPACE/Need2Code/src/lib/research/model.ts:514) 的通用修复请求。原 2 条初稿变成 12 条新草稿，错误 ID 从一个位置变成两个位置。

因此可以确认的工程问题是：模型自由复制长 ID、仅事后校验、缺少局部合法候选、整份重生成。修复方向应是让模型在对应 binding 的候选中选择，并限定修复范围，再由程序解析为稳定 ID；不能直接把非法 ID 猜测替换成通过。

两次响应均 HTTP 200、`finish_reason: "stop"`，JSON 完整可解析，没有输出截断证据。基础 prompt 示例遗漏 qualificationRefs，而追加策略要求该字段，确有示例不一致；但两次输出都有该字段，不能把此不一致断言为本次错误值的原因。

## 3. 证据与复核范围

- [纯计算诊断汇总](WORKSPACE/Need2Code/prisma/backups/verification/root-cause-diagnosis-20261020-r1/prepare-cpu-summary.json)：四例单次计时、输入规模、CPU 热点、限制。
- [developer 详细回执](WORKSPACE/Need2Code/prisma/backups/verification/root-cause-diagnosis-20261020-r1/developer-prepare-cpu.json) 与 [CPU profile](WORKSPACE/Need2Code/prisma/backups/verification/root-cause-diagnosis-20261020-r1/developer-prepare.cpuprofile)。
- [源码与时间线核对](WORKSPACE/Need2Code/prisma/backups/verification/root-cause-diagnosis-20261020-r1/source-timeline-observation.json)。
- [R7 初稿请求](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/same-material-bound-20261016-r7-sparse/executions/2026-10-16T08-57-37-262Z-23b45338/calls/000012.request.json)、[原始响应](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/same-material-bound-20261016-r7-sparse/executions/2026-10-16T08-57-37-262Z-23b45338/calls/000012.response.raw.json)。
- [R7 修复请求](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/same-material-bound-20261016-r7-sparse/executions/2026-10-16T08-57-37-262Z-23b45338/calls/000013.request.json)、[原始响应](WORKSPACE/Need2Code/prisma/backups/verification/bench-v07/same-material-bound-20261016-r7-sparse/executions/2026-10-16T08-57-37-262Z-23b45338/calls/000013.response.raw.json)。
- [原轮封存报告](WORKSPACE/Need2Code/docs/research-validation-v07/root-cause-remediation-20261016.md) 保留实际失败、未落账用量和停止边界。

本次检查涉及的当前源码与对应冻结副本一致。CPU 探针读取的原件、数据库前后 SHA 不变；consumer 与 sparse 的重建输入指纹匹配已保存工作。developer 与 specific 尚无已保存 bound work，因此没有同类历史指纹可供比对，使用封存终态输入重建。诊断不构成真实验收通过。
