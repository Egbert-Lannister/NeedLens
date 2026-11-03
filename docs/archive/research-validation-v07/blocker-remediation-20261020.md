# 事务耗时与草稿限定引用整改 — 2026-10-20

用户在原因诊断后授权修改代码。本次实现事务轻量核验、范围依赖枚举优化、限定引用选择与局部修复，并执行离线工程验证。没有启动真实模型验收，没有修改封存数据库、补写失败响应或将原失败标记为通过。

## 实现

**事务提交。** `currentApprovedReviewContext` 在当前事务中重读输入，直接计算 `boundInputFingerprint`，不再调用完整 `prepareBoundEvaluation`。完整准备与输入合法性检查仍在事务外执行；原指纹未包含的 previous/baseEvaluation 继续用独立 `priorContextHash` 核验。owner、租约、revision、批准计划、策略、work、材料权限和 reuse parent 检查均保留。

`beginPersistentModelAttempt`、`finishPersistentModelAttempt`、replay 及嵌套 model guard 传递同一个事务客户端，避免事务内授权再使用全局 Prisma 读取另一快照。两次授权、usage/response 原子提交、attempt CAS 和最后租约检查均保留，业务事务仍限时 15,000ms。

新增默认关闭的 `RESEARCH_TRANSACTION_TIMING=1` 诊断开关。日志只包含固定阶段名、耗时、成功/失败状态；覆盖读取、授权、指纹、usage、CAS 和 fence，不包含正文、标识符、错误消息或凭据。该开关为后续定位其他三例历史超时提供观测，不能还原已经缺失的历史时序。

**范围依赖。** 新增纯 `enumerateAnalysisWork`，沿用原有 `workFor` 权限、登记和身份规则；`selectAnalysisBatch` 调度顺序不变。一次评估准备只枚举一次，再按 hypothesis/market 分组，复用本次输入中的来源摘要。没有跨输入、跨请求或全局缓存。

**草稿限定引用。** 新合同为 `qualificationDraftPolicy=bound-qualification-choice-v1`。模型输出 `optionalQualifications:[{selectionRef,code}]`，程序按已选 binding 与允许的限定类型精确映射为原有真实 ID。两个 mandatory 限制仍由程序自动附加；真实 ID 算法、限定文本和独立审核规则不变。

修复只开放服务器登记的失败限定项，附带对应合法候选；正文、kind/role、selectionRefs、合法限定项、顺序与数量均保留。合并后重新完整校验。隐藏的正文或绑定错误、重复合法项、不安全结构、截断响应、越界补丁和整份重写均不能借此通过。只允许既有的一次修复；拒绝或再次失败后关闭该任务。新 draft audit 保留原始 choice 响应、精确 ID 映射、修复收据及校验轨迹。

**版本兼容。** 新执行 bundle 为 `research-execution-v4`；已有完整 v3 仍按原合同校验，普通恢复不自动升级。新 marker 纳入任务身份、输入指纹、work、依赖摘要、复用边界和最终 seal。现有显式升级机制仍拒绝未闭合调用或在途工作的策略切换。

同材料工具新增显式 `efficiency-qualification-v4` profile，旧 profile 保留原定义并拒绝混入新 marker。未标记的历史草稿继续走原协议，旧请求、失败响应与档案不重写。

## 冻结材料一致性与性能

四例各执行一次旧版、一次新版纯准备计算，没有模型或业务事务。完整 work 序列化、输入指纹、checkpoint、scope receipts 与 **44 个 dependencyHash 全部一致**；读取的 65 个原件摘要（含四个数据库）前后不变。

| 案例 | 本轮旧版单次 | 本轮新版单次 |
| --- | ---: | ---: |
| consumer | 15.031 秒 | 0.363 秒 |
| developer | 43.960 秒 | 1.209 秒 |
| specific | 1.863 秒 | 0.681 秒 |
| sparse | 1.326 秒 | 0.690 秒 |

旧版前两例耗时与前一次诊断有明显差异，因此不计算稳定提速倍数，也不把这些值当作原事故重放或生产事务耗时保证。新引用合同另有独立测试；本表比较保持原策略标记的冻结输入。

详细记录：[纯计算对照汇总](WORKSPACE/Need2Code/prisma/backups/verification/census-optimization-20261020-r1/comparison-summary.json)。

## 工程验证

定向验证覆盖真实隔离 SQLite 中的原子提交、回滚、权限撤销、事务客户端传递和重复提交；引用测试使用固定 R7 请求/响应原件及模拟模型，验证合法映射、局部修复、失败关闭和旧协议兼容。测试数据库均为独立临时数据库。

初次控制器回归发现一处测试替身误要求所有只读事务显式指定 timeout，已修正；另几项完整流程测试超过 Vitest 默认 5 秒，测试进程未及时结束造成后续计数污染。保留原断言，将统一测试的单项执行上限设为 60 秒后复验；**产品事务上限仍为 15 秒**。

最终覆盖结果为 **1,969 项通过、55 项跳过**，由一次全套运行及失败文件的定向复验共同确认：

- [全套离线回执](WORKSPACE/Need2Code/prisma/backups/verification/blocker-remediation-20261020-r1/checks-idg17E/receipt.json)：1,962 通过、7 失败、55 跳过，运行期间源码不变。失败只涉及下面两个文件。
- [恢复读取边界复验](WORKSPACE/Need2Code/prisma/backups/verification/blocker-remediation-20261020-r1/read-boundary-focused-MHq88h/receipt.json)：9/9 通过。两项初始失败来自模拟 provider 仍返回旧字段 `qualificationRefs`；按新 marker 返回 `optionalQualifications` 后通过，旧协议分支及恢复、复用、计费断言保留。全套运行后唯一源码变化是这处测试工厂，不涉及生产代码。
- [HTTP 截止时间复验](WORKSPACE/Need2Code/prisma/backups/verification/efficiency-recovery-test-mouMsv/process-result.json)：原测试 5/5 通过，没有修改源码或断言。原生 fetch 与 SDK 的隔离诊断均为 `connect EACCES 127.0.0.1`，本机服务器收到 0 请求；经限定权限复验成功，网络记录全部为 loopback。详见 [连接诊断](WORKSPACE/Need2Code/prisma/backups/verification/blocker-remediation-20261020-r1/model-deadline-diagnosis-20261020.json)。
- [最终 TypeScript 检查](WORKSPACE/Need2Code/prisma/backups/verification/blocker-remediation-20261020-r1/checks-s63PkT/receipt.json)：退出码 0，完整源码哈希稳定。
- ESLint：全 `src` 检查为 0 错误、8 条已有警告；运行后变化的两个测试文件分别补验通过。[全量记录](WORKSPACE/Need2Code/prisma/backups/verification/blocker-remediation-20261020-r1/checks-6KvqmU/lint.log)、[控制器补验](WORKSPACE/Need2Code/prisma/backups/verification/blocker-remediation-20261020-r1/checks-2DCx0p/receipt.json)、[读取边界补验](WORKSPACE/Need2Code/prisma/backups/verification/blocker-remediation-20261020-r1/read-boundary-lint-McioAd/receipt.json)。
- [同材料脚本合同测试](WORKSPACE/Need2Code/prisma/backups/verification/blocker-remediation-20261020-r1/checks-tgl3DU/receipt.json)：37 通过、1 跳过，退出码 0，脚本源码哈希稳定。

原真实验收结论仍见 [2026-10-16 封存报告](WORKSPACE/Need2Code/docs/research-validation-v07/root-cause-remediation-20261016.md)。离线工程通过不等于真实模型或最终研究质量验收通过。
