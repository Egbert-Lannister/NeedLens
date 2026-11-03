# 2026-10-16 新 chat：审核漏项与在途承接整改

本轮两类整改及获准的一轮真实重测均已执行完毕，五项真实流程均未通过验收、均未生成最终研究报告，已按停止条件结束，不追加修复或重跑。工程门禁通过不能替代真实研究完成或独立语义验收。

本轮由用户新授权接手，限定处理 R6 审核漏项／政策不一致和 interruption-r3 旧在途工作兼容。使用现有工作区，保留前期未提交修改；无部署、提交、push 或依赖升级。旧批次的停止和失败保持原状，离线替身与真实请求证据分别记录。

## 固定基线与保护

- R6 封存生产源码经本轮重新计算，确为 `039bc4070f8f8c374ecc9975cb958db74236dfbe663a68dc9ef6f9272db39310`。
- 原 R5 四案例父批、interruption-r3 和 R6 三个目录共 **9,963 个文件**建立只读字节清单，初始清单摘要 `3671fe1aff824080ef72b16f03042ab1625bbdc00eb281e673735ec871860469`。脚本只写新回执，不打开数据库写连接，不读凭证或外发。
- 回执：[archive-before.json](../../../prisma/backups/verification/root-cause-20261016-r1/archive-before.json)。核验器：root-cause-archive-guard-v07.mjs（历史源码路径 `scripts/root-cause-archive-guard-v07.mjs`；ZIP 归档已于 2026-11-03 移除）。本清单证明所列历史目录的保留，不代替全工作区版本控制。
- 原 R6 为 32 次 HTTP 200、395,057 reported tokens、57 分 35.299 秒，未出最终报告。原四案例为 1,272 已启动、1,268 已闭合、4 未知。未知费用和未知响应不补记为零或成功。

## 根因与整改责任

整改范围为两类：审核合同与有效策略（下列 1、2），以及旧在途工作的精确承接（下列 3、4）。

1. **审核响应结构不完整。** 原 call 31/32 都能解析 JSON，但缺 `s1–s5`，并把必需数组写成字符串或放错层。原始输入与响应必须完整固定。已核对的提示合同存在旧主示例与新增必需字段分离的问题；不能从这些证据推断模型内部或网关为何生成该内容。新合同统一形状与覆盖清单，按审核负担分批；仍以完整严格校验决定接收。
2. **实际有效策略与代码默认值不同。** 新 Run 已有失败隔离，R6 旧输入 profile 没有；正式执行升级此前也只迁移部分效率字段。新增显式版本组合和实际生效断言，旧 profile 不改名或补 marker。缺失审核保持技术未知，并限制受影响报告。
3. **首批选择顺序变更。** `stableRecoveryRows` 按 `createdAt/id` 排序，旧选择使用原 SQL 顺序。工作键未变，但 developer 旧两项和新首批四项不相交。全队列集合相同不能证明断点对应。
4. **超集承接不足以绑定未知额度。** r3 consumer 的旧一项包含在新两项中仍不能证明新单元应使用旧请求额度。新承接要求先持久登记、仅处理原有精确有序单元，原未知尝试与后继请求单独映射，成功提交后才恢复新合批。

正式要求已追加 [Spec §16.12](../Need2Code_Validation_Agent_Spec.md#1612-2026-10-16审核合同和旧在途工作的显式迁移)。

## 离线阶段新发现

策略迁移回归发现：把完整新 Run 的全部政策直接套到 R6 的旧同材料输入，会使原有 190 个选择绑定变成 0，原因是上游审核身份发生变化。该红测发生在外发前，不作为成功准备。修正方向是区分正式运行组合与同材料评价组合：后者明确继承上游审核的原政策及身份，仅升级登记的评价层合同；检查完整选择绑定集合一致，禁止重贴旧审核为通过或以空材料结果过关。

四个真实旧库的只读备份均已带 `proposition-audience-v2`、`bounded-narrative-v1`、`isolated-check-failures-v1`、`statement-quote-role-v1`、`resolved-original-coverage-v2`、`confirmed-scope-reuse-v1` 和 `locator-v2`。这与 R6 同材料输入不同，不能混为一种历史配置。实际精确在途对应由下文的四库集成门禁与真实首请求审计分别核验。

### 实际政策迁移边界

新正式运行登记完整组合 `research-execution-v3`。同材料 profile `efficiency-review-v3` 只显式升级 `reviewProtocol`、`counterevidencePolicy`、`statementSemanticPolicy`、`reviewFailurePolicy`、`reviewContractPolicy`、`reportPresentationPolicy` 六项。`audiencePolicy`、`scopeReusePolicy`、`sufficiencyPolicy`、`textPolicy`、`citationRolePolicy` 五项继承原值；原输入缺失时记录为 `null`，不能写成已启用。原 190 项选择绑定与原 claims 必须逐项不变；政策断言覆盖准备、每步执行和报告生成。

在同一研究 revision 中，已有未解决的持久未知尝试或精确在途登记时，不能通过再升级政策生成新任务身份或重置额度；生产升级入口在修改前拒绝。已是当前完整组合的普通恢复仍可按原登记继续。

### 离线证明的含义

固定 R6 回归保存完整原 request 31/32 和 response 31/32，原不完整响应仍被严格拒绝。新分批和合同的合成响应只验证程序隔离及后续推进；不证明模型已能正确输出，也不作为实际研究结论。原六条在新预算下划分为 3、2、1 项，未截断原文或减少应审义务。

四库开发态投影与控制器探针已通过；探针只写第二份隔离副本，合成响应不进入可启动数据库。覆盖重复登记、重复恢复、原未知额度、暂停、租约接管、提交中途回滚、已知响应复用和继续新工作。最终准备器已在冻结版本下重新执行这些探针并产生 ready 回执，开发态记录不代替该门禁。

开发者排序因果对照固定旧政策后分别改变排序与合批：仅稳定排序即使旧两项和新首批不相交，合批再扩大首批。因此根因是选择顺序与在途身份脱节，不能只归因于批大小。

首次全量集成检查暴露旧测试夹具与新策略／登记合同不一致，以及本地 SDK 传输测试失败；旧结果保留，不当作通过。最终入口检查还发现底层准备器仍接受旧 v1 标记，需与新 v2 恢复协议统一后才能开始真实运行。这些均发生在本轮实际模型外发之前。

本地连接失败进一步用原生 Node HTTP 控制确认为沙箱 `connect EACCES 127.0.0.1`，接收请求数为零，不是模型 SDK 或内容合同缺陷。原测试未改传输语义；同一安全 wrapper 经审批在沙箱外运行，5/5 通过且源码稳定（`efficiency-recovery-test-HyRQMt`）。最终全量复验仍使用屏蔽真实凭证、阻断外网的同一 wrapper。

四库 × 两种剩余额度的开发探针全部通过，记录于 `inflight-probe-budget-5GCLZo`。剩一槽工程变体通过正式账本记录一次明确合成的已知 HTTP 503，占用第二槽后验证第三槽、回滚及缓存重放；它不冒充第二份历史 HTTP 原件。正式准备器明确拒绝这种合成设置进入可启动副本。真实 prior=2 的导入与总三次预算另外有 SQLite 回归覆盖。

## 冻结身份

冻结时间为 `2026-10-16T08:45:20.342Z`，生产源码（含随源测试）摘要 `e3707a195721e52bfd44f3d53f2224cfb45c9f7f8373c73b745ffae6cc887d76`，全部 scripts 摘要 `a4c420c8be55d282219a70a4f21088e73864046641e55c84b5653238d2947b6e`。package 与 lock 摘要同本轮开始，未升级依赖。完整登记见 [frozen.json](../../../prisma/backups/verification/root-cause-20261016-r1/frozen.json)。

新准备批次为 `acceptance-runtime-20261016-interruption-r4` 和 `same-material-bound-20261016-r7-sparse`。后者输入摘要仍是 `a90b8f4e8916be36b0750cfe6404f7ff2a2dd4992e7891cd481756aab631d411`；准备不读取凭证、不外发。最终所有门禁通过后才授权已有登记的真实执行。

## 冻结版工程门禁

| 冻结版门禁 | 结果 | 回执目录（`prisma/backups/verification/`） |
| --- | --- | --- |
| 全量测试 | 1,930 通过、0 失败、55 跳过，总计 1,985；版本前后稳定 | `efficiency-recovery-test-BpWPuU` |
| TypeScript | exit 0；版本前后稳定 | `efficiency-recovery-typecheck-uaPM7l` |
| ESLint | exit 0，8 条警告；版本前后稳定 | `efficiency-recovery-lint-8XiA8S` |
| 生产构建诊断复验 | exit 0，23/23 静态页及 traces 完成；源码、scripts、package/lock/config 均稳定 | `efficiency-recovery-build-diagnostic-WL1X8M` |
| R6 原件合同显式门禁 | 5/5 通过、0 跳过；必需原件实际载入 | `efficiency-recovery-test-config-vkjaP2` |
| 完整政策与 R6 保持性门禁 | 55/55 通过、0 跳过 | `efficiency-recovery-test-config-vKWKub` |
| 恢复结果读取协议回归 | 10/10 通过、0 跳过；版本前后稳定 | `policy-result-node-OJmdEt` |

构建首试 `efficiency-recovery-build-qjYj3b` 保留了 Next 构建期 `Cannot read properties of null (reading 'length')` 异常，源码及依赖稳定。一次使用既有诊断 preload 的复验通过，未复现该异常，未修改业务代码／依赖／配置；不能据此宣称已确定深层原因。

四库最终准备已完成：manifest `def2f684b8076e5d7001c3e45a902964ca19363387a024589395185fea1158d9`，ready `931e33435f9f877724b8f7ea8fd066f8bcf13154c50ace3c091a9fbecbb2f257`。四个旧库的精确登记分别为 1、2、1、1 个单元，新普通首批分别为 2、4、2、1 个单元；实际登记没有借用超集。每例保留 1 次历史占用、最多剩余 2 次物理尝试。四份正式投影及第二副本探针都完成，网络／真实模型调用／可启动库探针写入均为零。完整启动门禁见 [prelaunch-gates.json](../../../prisma/backups/verification/root-cause-20261016-r1/prelaunch-gates.json)。

## 本轮真实执行

五个冻结流程在同一宿主并行运行；实际外层耗时照实记录，并行负载不同，不能把墙钟直接作为与旧 R6 的严格速度对照。各旧批次仍保持原终态。

下列执行耗时按 `execution.startedAt` 至 `process-result.closedAt` 计算，不含随后终态完整性核验的等待；四例续跑的 exit 1 指研究子进程。启动／归档脚本可在成功保存失败终态后 exit 0，这只表示归档命令正常返回，不能改写业务失败。

R7 实际 session 独立只读核对证明：R6/R7 原 input 完整相同；190 项完整有序 selections、全部 claims 和 evidence 深比较一致。六项新增评价策略、五项继承缺省策略在登记、input 和 initialWork 中一致。源 input SHA 仍为 `a90b8f4e…`；实际 effective input SHA 为 `ac41e811d0ff79ebe9fdfd9a752184a67ae4b712a8698a73ff905eb84e64b6a8`，差异来自已登记策略及初始 gaps，不能混淆两个身份。见 [r7-actual-session-audit.json](../../../prisma/backups/verification/root-cause-20261016-r1/r7-actual-session-audit.json)。

首个真实 bound review 为 call 2，`09:00:22→09:00:37 UTC`，HTTP 200、`finish_reason=stop`。on-wire 合同登记 3 个 statement、3 个 fragment、6 个 qualification（12 项义务）；实际响应一次完整返回 3 个对象，必需嵌套数组与各层覆盖均齐全，没有字符串项或修复重试。生产 step 4 记录该审核任务完成。该新 draft 恰好只有 3 句，因此不能用这一次请求证明超限拆分；三句也均不同于 R6 原六句，不能当作原失败六句已被真实模型逐句纠正。保存的三个 `pass` 是自动审核结果，不是独立语义质量验收。见 [首个真实审核观察](../../../prisma/backups/verification/root-cause-20261016-r1/r7-first-real-bound-review-observation.json)。

四库真实首请求审计于 `09:04:16Z` 全部通过：`calls/000001.request.json` 完整解析对象摘要均等于各自冻结投影的目标摘要，旧工作有序数量精确为 1／2／1／1；首次新调用均使用物理尝试第 2 槽。第 1 槽原 `inherited_unknown` 整行逐字段保持不变，原父请求仍没有 finished 回执，来源映射一致。观察时四库都已收到第 2 槽响应、成功提交旧工作，各有唯一对应提交审计，登记各清除一次。此后处理新普通批次，未将旧额度给超集使用。见 [四库首请求审计](../../../prisma/backups/verification/root-cause-20261016-r1/first-request-audit.json)。

### R7 同材料执行已结束

执行 `2026-10-16T08-57-37-262Z-23b45338` 于 `08:57:37.268→09:08:49.312 UTC` 自然结束，终态 **`content_blocked`**，没有最终 evaluation 或报告。13 次实际调用全部 HTTP 200、用量全部已知；网关报告 prompt **213,415**、completion **8,736**、total **222,151** tokens。外层耗时 **11 分 12.044 秒**；worker 内部为 662,747 毫秒。价格未知，费用不记为零。

阻断发生于 step 18 的 `h1m1-draft-0`，尚未进入该草稿的审核：call 12 初稿与 call 13 唯一修复都生成未登记的 `qualificationRef`，生产枚举校验严格拒收，draft 路径按现有合同阻断。两次均 HTTP 200、`finish_reason=stop`；没有用补造 ID、删除限定项或放宽校验的方式接收。

此前六次真实 review 一次返回 3／3／3／2／1／2 共 **14 个完整检查**，登记对象、片段、限定项及必需数组均覆盖完整；存储 13 `pass`、1 `needs_revision`，没有 technicalFailure。真实运行未触发审核失败隔离，隔离行为的证明仍来自固定坏响应的离线回归。最终 42 项工作保留 17 completed、1 blocked（`h1m1-draft-0`）、24 pending（13 draft、5 assess、5 gap、1 aggregate），未完成范围不补成充分或无需求。该新 draft 失败是本轮新的阻断，按一次修复重测边界保留并停止 R7，不继续修复重跑。

最终只读审计另确认：第 4 个成功 draft 在真实运行中按负担拆为 2＋1（分别 9、4 项义务），两次审核都完整，这才是本轮实际分批证据。失败 draft 的 2 句初稿和 12 句 repair 整批拒收，step 17→18 的既有 statements、reviews、draftAudits 和 reviewAudits 保持不变，没有捞取局部通过，也没有生成失败草稿的 review 任务。这里 `content_blocked` 是应用校验阻断，13 次原始响应均 `stop`，不是 provider `content_filter`。见 [终态根因审计](../../../prisma/backups/verification/root-cause-20261016-r1/r7-terminal-root-cause-audit.json)。

R6 为 32 次／395,057 tokens／57 分 35.299 秒；R7 更早在不同阶段阻断，二者都未完成，**不计算节省率**。另有实际计量可比性限制：两轮首请求完整 63,935 字节完全相同，SHA 均为 `eecf162eace848ea741e073f5aef2f4b3392ae8ef3485c46049e5282973d15b4`，但原始 HTTP 响应报告 prompt tokens 分别为 18,062 和 23,334。原因未知，不推断后端模型、分词、缓存或计费行为；全部 token 只称网关报告值。见 [R7 定量与可比性审计](../../../prisma/backups/verification/root-cause-20261016-r1/r7-closed-quantitative-audit.json)。

### consumer 续跑已结束

执行 `2026-10-16T09-00-06-185Z-d90cd388` 于 `09:00:06.218→09:32:20.386 UTC` 自然闭合，外层耗时 **32 分 14.168 秒**，业务状态 **failed / evaluating**、进程 exit 1。外层回执的 `successor_natural_closed` 只表示进程自然闭合；分类器保留 `unknown`，不代表业务成功或可重试。76 次新请求全部 HTTP 200、用量完整，网关报告 prompt **652,240**、completion **88,829**、total **741,069** tokens；没有最终 evaluation、snapshot 或报告。

新失败是评估阶段 Prisma 交互事务超过 15,000 ms 限制：`validationRun.findFirst` 在 15,089 ms 时遇到已过期事务，业务记录 `RESEARCH_STAGE_FAILED`。不把它归为模型响应结构失败，也不推断并行负载是否造成超时。本轮保留失败，不继续修复重跑。

终态账本审计通过：76 个新请求与持久 response 一一对应，最大每逻辑 scope 两次物理尝试；旧精确工作唯一提交、在途登记已清除。父批原 1 次 `inherited_unknown` 整行及映射不变，原 call 373 仍无 finished 回执。合计谱系为 449 started、448 finished、1 unknown。此处“审计通过”仅指恢复与账本不变量，不能替代业务完成。见 [consumer 终态账本审计](../../../prisma/backups/verification/root-cause-20261016-r1/closure-consumer.json)。

独立终态内容审计确认：128 条 evidence 与父备份整行相同；69 条 claims 的身份、正文等不变，只有引用忠实度检查与失败记录变化，其中 9 条新 failed 检查显式保留。bound 工作停在 sequence 1，1 completed、36 pending、0 statements、0 reviews；不能解释为已完成评价或材料充分。最终文件 pins、数据库摘要及只读前后不变均已核对。见 [consumer 终态内容审计](../../../prisma/backups/verification/root-cause-20261016-r1/consumer-interruption-r4-terminal-audit.json)。

### specific 续跑已结束

执行 `2026-10-16T09-00-37-622Z-8364f7b7` 于 `09:00:37.650→10:54:28.739 UTC` 自然闭合，外层耗时 **1 小时 53 分 51.089 秒**，进程 exit 1，业务 **failed / evaluating**。终态回执仍是闭合标记 `successor_natural_closed`、分类 `unknown`，没有恢复授权。211 次新请求均为 HTTP 200，网关报告 prompt **1,986,750**、completion **286,845**、total **2,273,595** tokens，用量完整。请求用途为 66 次语义审核、144 次引用忠实度检查、1 次 bound 草稿。

失败记录指向 `finishPersistentModelAttempt` 中 `researchMemoryOperation.updateMany` 的响应落账 CAS：15,000 ms 事务在 15,259 ms 时已过期。最后 call 211 的 HTTP 响应已知，但持久账本仍有 **1 条本轮 `started`**；加上原来保留的 **1 条 `inherited_unknown`**，数据库有 2 条未闭合记录。不能把 HTTP 回执齐全写成持久账本全部完成，也不把已知 HTTP 用量改成未知或零。该新一致性失败原样保留，不补写 response、不重试、不修复重跑。

账本审计结论为 **issue**，原失败断言另行保存。210 条新 response 与新增 210 条 usage 一一对应，无孤立 usage；call 211 已知 HTTP 用量为 **25,027 tokens**，对应的持久 `started` 行为物理第 1 槽、无 finishedAt／response／usageId，事实与落账事务回滚一致。旧继承 unknown 整行不变、来源映射未重置、旧精确工作唯一提交且已清除登记、每 scope 最大 2 次均通过。这些局部不变量不能抵消新请求未落账的问题。见 [specific 终态账本问题审计](../../../prisma/backups/verification/root-cause-20261016-r1/closure-specific.json)。

无已保存的 bound work、最终 evaluation、snapshot 或报告。4 个 hypotheses × 2 个 markets 的 8 个计划范围均缺最终评估；这不等于上游分析完全未处理，也不能补成充分或无需求。源任务记录为 45 completed、10 failed。终态文件 pins 与复读摘要通过，质量／人工验收均为 false。见 [specific 终态内容审计](../../../prisma/backups/verification/root-cause-20261016-r1/specific-final-result-audit.json)。

### sparse 续跑已结束

执行 `2026-10-16T09-01-24-366Z-dc41680b` 于 `09:01:24.419→10:55:50.017 UTC` 自然闭合，外层耗时 **1 小时 54 分 25.598 秒**，进程 exit 1，业务 **failed / evaluating**。终态闭合标记为 `successor_natural_closed`，分类仍为 `unknown`、不可据此恢复。188 次新请求全部 HTTP 200、用量完整；网关报告 prompt **1,790,825**、completion **276,281**、total **2,067,106** tokens。请求用途为 49 次语义审核、130 次引用忠实度检查、3 次 bound 草稿、6 次 bound 审核。

新失败同样发生于响应落账 CAS：`researchMemoryOperation.updateMany` 在 **16,214 ms** 时遇到已超过 **15,000 ms** 限制的事务。call 188 的审核 HTTP 响应已知 **11,637 tokens**，但对应物理第 1 槽持久行仍为 `started`，无 response／finishedAt／usageId。账本有 187 条新 response、1 条新 started、1 条原 inherited_unknown；只新增 187 条 usage，均对应已闭合 response，无孤立 usage。终态账本审计为 **issue**，失败断言与事实回执均保留；没有补写或重跑。

旧 unknown 整行、来源映射和物理额度仍保持，旧精确工作只提交一次，登记已清除，每 scope 最大 2 次。这些承接不变量通过，并不意味着后续普通请求的持久闭合通过。见 [sparse 终态账本问题审计](../../../prisma/backups/verification/root-cause-20261016-r1/closure-sparse.json)。

bound 工作保留 **9 completed、41 pending**（6 review、16 draft、9 assess_scope、9 review_gaps、1 aggregate），已有 21 statements、9 reviews。10 个范围中只有 `h0m0` 已有 `insufficient` 评估，其余 9 个范围缺 scope assessment。没有最终 evaluation、snapshot 或报告，不能把局部 insufficient 推广为整份研究结论。终态文件 pins 与复读摘要通过，质量／人工验收均为 false。见 [sparse 终态内容审计](../../../prisma/backups/verification/root-cause-20261016-r1/sparse-final-result-audit.json)。

### developer 续跑已结束

执行 `2026-10-16T09-00-28-494Z-859b8ef4` 于 `09:00:28.519→13:01:43.114 UTC` 自然闭合，外层耗时 **4 小时 1 分 14.595 秒**，研究子进程 exit 1，业务 **failed / evaluating**。终态闭合标记为 `successor_natural_closed`、分类 `unknown`。626 次新请求全部 HTTP 200、用量完整；网关报告 prompt **6,226,088**、completion **627,342**、total **6,853,430** tokens。用途为 73 次 claims 分析、251 次语义审核、301 次引用忠实度检查、1 次 bound 草稿。

新失败记录为 `researchMemoryOperation.updateMany` 的响应落账事务过期：限制 **15,000 ms**，实际 **22,355 ms**。最后 call 626 草稿的 HTTP 响应已知 **18,333 tokens**，但该物理第 1 槽仍为 `started`，无 response／finishedAt／usageId；625 个新 response 对应 625 条新增 usage，无孤立 usage。终态账本审计为 **issue**，没有补写或重新调用。见 [developer 终态账本问题审计](../../../prisma/backups/verification/root-cause-20261016-r1/closure-developer.json)。

原中断的两个 analysis 单元已有唯一成功提交审计，登记已清除；最后失败的草稿是后续独立新任务。原 `inherited_unknown` 整行与来源映射均未改写，最大每逻辑 scope 2 次，额度未重置。HTTP 结果已知不等于持久账本已闭合：该库仍有原 1 条 unknown 加本轮 1 条 started。没有最终 evaluation、snapshot 或报告，不能写成已完成研究，也不推断事务为何超时。

独立内容审计确认：6 个 hypotheses × 2 个 markets 的 **12 个计划范围均无完成的 bound evaluation**。未保存 evaluationWork，0 statements、0 reviews；0／0 的进度表示工作账本尚未提交，不能解释为已无待办。本轮没有 bound review 调用，因此不能用开发者场景证明 bound 审核合同或审核失败隔离已在真实请求中通过。原 228 条 evidence 原文内容未改，更新限于分析元数据及 hypothesisIds；335 条原 claim 行未删除、正文核心保留，新增 63 条；118 个 collection tasks 与 674 条既有 processed rows 保留，新增 178 条 processed。上游保存的 398 份 semantic review、537 项 fidelity check 及 **36 份 check_failed 收据（14 批）**均为自动结果，失败未改写为通过。

数据库新增持久 usage 为 6,835,097 tokens，与原始 HTTP 6,853,430 的差值恰为最后已知响应的 18,333；不补写该差额。3,695 项终态 artifact pins 全部匹配，终态数据库及父备份只读前后摘要未变。见 [developer 终态内容审计](../../../prisma/backups/verification/root-cause-20261016-r1/developer-interruption-r4-terminal-audit.json)。

### 整轮实际结果

| 执行 | 实际请求／HTTP 回执 | 网关报告 total tokens | 执行耗时 | 业务结果 | 最终研究报告 |
| --- | ---: | ---: | --- | --- | --- |
| R7 同材料 | 13／13 | 222,151 | 11 分 12.044 秒 | content_blocked；草稿限定 ID 无效 | 无 |
| consumer 续跑 | 76／76 | 741,069 | 32 分 14.168 秒 | failed；评估事务过期 | 无 |
| developer 续跑 | 626／626 | 6,853,430 | 4 小时 1 分 14.595 秒 | failed；响应落账事务过期 | 无 |
| specific 续跑 | 211／211 | 2,273,595 | 1 小时 53 分 51.089 秒 | failed；响应落账事务过期 | 无 |
| sparse 续跑 | 188／188 | 2,067,106 | 1 小时 54 分 25.598 秒 | failed；响应落账事务过期 | 无 |

本轮共 **1,114 次新实际请求，1,114 份 HTTP 200 回执**，每份均报告完整用量；prompt **10,869,318**、completion **1,288,033**、total **12,157,351** tokens。这里只累加本轮原始 HTTP 用量，不重复叠加数据库累计 usage，也不把历史四次未知调用纳入已知总量。网关报告值未独立计量；价格未知，费用保持 `null`。以上耗时为各执行自身墙钟，因五项并行，不能相加当成本轮耗时，也不能对未完成、阻断阶段不同的旧批次计算节省率。汇总保留原 R6 单独对照行，**本轮合计排除该历史行**。见 [actual-summary.json](../../../prisma/backups/verification/root-cause-20261016-r1/actual-summary.json)。

### 最终封存与停止

四例续跑的账本审计已完成，结论是 **`auditComplete=true`、`allChecksPassed=false`**。四例合计 1,101 次新 HTTP 均有回执；持久账本为 **1,098 个新 response、3 个新 started、4 个原 inherited_unknown**。3 个未落账响应合计已知 **54,997 tokens**，已包含在上述原始 HTTP 合计中，不能漏计，也不能再次相加。原父批仍是 1,272 started／1,268 finished／4 unknown，四例父子谱系合计 2,373／2,369／4；此谱系不含 R7。四库原工作精确承接、唯一提交、登记清除、原未知保留及尝试预算均通过，但后续响应落账的三项失败仍使整轮闭合检查不通过。见 [四库审计汇总](../../../prisma/backups/verification/root-cause-20261016-r1/closure-audit.json) 与 [审计封存清单](../../../prisma/backups/verification/root-cause-20261016-r1/closure-audit-seal.json)。

所有实际进程自然结束后，`13:06:05Z` 的 [冻结身份复核](../../../prisma/backups/verification/root-cause-20261016-r1/final-freeze-verified.json) 确认源码、全部 scripts、package 与 lock 均匹配启动冻结值。`13:06:45Z` 的 [历史档案复核](../../../prisma/backups/verification/root-cause-20261016-r1/archive-verified-1792156005370.json) 确认原 R5 父批、interruption-r3、R6 三目录 **9,963 个文件逐字节未变**，清单摘要仍为 `3671fe1aff824080ef72b16f03042ab1625bbdc00eb281e673735ec871860469`。

审核合同与精确承接的整改已有工程门禁和上述有限真实证据；R7 新草稿 ID 阻断、四例事务过期、三笔持久响应缺失均保留为本轮实际失败。**没有最终研究报告，没有独立语义验收通过，不宣称 v0.7 完成或效率改善。** 本轮仅执行获准的一次重测；未补写失败账本、未启动新批次、未继续修复—重跑，按用户边界停止。
