# v0.7 中断恢复 r3：准备失败与本轮停止记录

记录日期：2026-10-16。最后只读核对：2026-10-16T04:53:51.970Z。

## 结论

本轮仅执行了一次四案例**离线恢复准备**，进程自然结束，退出码为 1。consumer 投影通过；developer 被“新首批必须覆盖全部旧在途工作”门禁拦截；specific、sparse 已封存父检查、备份和输入，但尚未执行投影。

**本批没有启动真实研究续跑，没有模型或数据源外发，没有 `continuation-ready.json`，不得按已准备完成或已验收通过表述。** 原四个未知请求及原数据库保留。本轮遵循“这次修改好重跑结束了就停下来”的收口，不放宽门禁、不追加修复、不启动另一批。

## 批次与版本

- 父批次：`acceptance-runtime-20261015-r5`。
- 父 manifest SHA-256：`f63c257e22d9ae9f37d902bdd597d0071190c926c6499463029e7ced4af394a4`。
- 父源码：`c340e03c52cd597be0b75558aac77b3b0f70e656a2504152f8402e8b42d1d107`。
- 本批次：`acceptance-runtime-20261016-interruption-r3`。
- 本批 manifest SHA-256：`1e31780fe55e52cc1911e595cfabc65087803c3fd284c017a28b4144bf0f8236`。
- 冻结 successor 源码：`039bc4070f8f8c374ecc9975cb958db74236dfbe663a68dc9ef6f9272db39310`。
- [正式输入](../../../prisma/backups/verification/interruption-prepare-20261016-r3.json)。本报告未修改源码、helper、依赖、输入或批次内证明。

## 四例完成与未执行阶段

四例均完成父源码/依赖核验、原 owner/child/worker 中断证明、过期租约与公共材料授权链检查、一致性备份，以及 `parent-proof.json`、`parent-backup.db`、`projection-input.json` 封存。备份只从固定副本恢复，不对原库执行恢复或迁移。

| 案例 | 旧未知请求 | 本轮投影 | 后续状态 |
| --- | --- | --- | --- |
| consumer：收藏转复习/行动 | #373，quote fidelity | 退出码 0；完整旧请求重建通过；旧 1 单元被新 2 单元覆盖；在隔离克隆中登记原未知请求额度，剩余物理尝试为 2 | 未真实启动，未完成新研究或报告 |
| developer：GitHub issue 去重/分诊 | #343，claims analysis | 退出码 1；完整旧请求重建通过；旧 2 个 work key 均未出现在新首批 4 个 key 中 | 门禁停止，未登记此任务的继承额度，未真实启动 |
| specific：Postman/Bruno/Insomnia 选择迁移 | #271，semantic review | 未执行；没有投影进程/结果文件 | 只有父证明、备份和输入；不能算通过或失败的模型案例 |
| sparse：周末市集摊主备货 | #285，semantic review | 未执行；没有投影进程/结果文件 | 只有父证明、备份和输入；不能算通过或失败的模型案例 |

consumer 子进程自然关闭于 `2026-10-16T04:50:26.967Z`；developer 子进程自然关闭于 `2026-10-16T04:50:41.935Z`。这些只是**本轮离线投影进程**的关闭记录，不是原 R5 进程的自然关闭证明。原 R5 中断原因仍未知，不能称为机器重启或伪造旧自然终态。

## 已修：旧请求重建混淆了两个 hash 层次

r2 把正式模型内部的紧凑 `JSON.stringify(request)` hash 与 SDK 实际 HTTP body 的格式化字节 hash 直接比较，产生了假不一致。两者不能混为同一个身份。

consumer #373 的具体实例：

| 对象 | 字节数 | SHA-256 |
| --- | ---: | --- |
| 原封存 HTTP body | 12,166 | `f15d4074eec0416723e4a630f1b4e46e157514a16318190e0d0a37c4a21745a5` |
| 解析后紧凑序列化；亦为 c340 正式 builder 重建结果 | 12,085 | `651fcc1ad0ee86c56230af7f9e59fd9032a6831f57a8a5564917c2b248a920c9` |

r3 先核验原 wire 字节，再对**完整请求对象**执行 deep-strict equality，包括 model、role、全部字段、内容和数组顺序；正式恢复 ledger 仍使用与 `model.ts` 一致的紧凑逻辑请求 hash。仅格式差异允许，内容或任务差异不允许。

本轮 consumer 和 developer 均已实际通过完整旧请求重建。此问题已修，不能将 developer 随后的调度门禁失败继续解释为请求重建失败。

证据：[r2 原问题复核](../../../prisma/backups/verification/interruption-wire-logical-replay-20261016-r1.json)、[consumer 成功投影](../../../prisma/backups/verification/bench-v07/acceptance-runtime-20261016-interruption-r3/continuations/consumer/projection.json)、[developer 旧请求候选](../../../prisma/backups/verification/bench-v07/acceptance-runtime-20261016-interruption-r3/continuations/developer/projection-old-candidate.json)。r2 的失败原件未覆盖。

## 未解决：developer 新首批不覆盖旧在途工作

实际门禁：`INTERRUPTION_NEW_BATCH_MUST_COVER_OLD_WORK`。前后目的都为 `research_claims`、阶段都为 `analysis`，但目的相同不证明任务相同。

旧 #343 的两个 work key：

```text
analysis-v1:329372920b985c83ebe12a9b390675a3bb8078d3377cd3ac67e59ec02e08452e
analysis-v1:708bf07b8dce3a89e2264c7f03d17a3d44d9c55f2b89e46c21513628e185d60e
```

新首批的四个 work key：

```text
analysis-v1:446c287df0fd9407e95bc771223312cb764345c7413fd99a3a30b8fd9884b835
analysis-v1:9abb7d93fa034ec9d599ae8322ddf0643ef30c0e73a117302e675f1fd9ffc66a
analysis-v1:043fedcb65bd04bd88df813f3dac24ef27e91736e5023867b96476e41396be3f
analysis-v1:a9086606936d55be4b10df388b48b37e7dd19f299b080b2b1eb31e3643e17325
```

集合交集为 0；`missingSourceTaskKeys` 正是上述两个旧 key。旧 wire hash 为 `7ee117c9d0e4cf3cc335c9fc02721d8b0257c0241e51b0b0b4ac8387ab0ce60e`，旧逻辑请求 hash 为 `cc4209e5f2bd6ebcaf6bd9d38db211cfcd611e6bb9df37ddf1ea9bc299135475`，新首批逻辑请求 hash 为 `1f4f7844ea642ff1094434140fc7bc231e0587ccdf12551dcca3f866e61568f8`。

只读核对 developer 原备份与升级克隆：`ResearchEvidence`、`ResearchPlan`、`ResearchClaimV3`、`ResearchProcessedEvidenceV3` 四表逐行 hash 均一致；源码比对中 `workFor` 身份计算未改变。因此，现有证据支持“新选择顺序/合批选择了不同首批任务”，不支持“原材料被更改”或“已完成任务记录丢失”。未进一步将其细分归因于具体排序分支，也未证明旧任务在未来队列中永远缺失。

当前协议要求旧在途单元全部由对应新首批承接，才能将未知请求的剩余额度映射到它。不能仅因工具名相同或材料总体仍在，就把该额度授予另一组任务。故保持拒绝；本轮未新增一次性旧任务定向批次或其他兼容机制。

直接证据：[完整 key 差集与请求 hash](../../../prisma/backups/verification/bench-v07/acceptance-runtime-20261016-interruption-r3/continuations/developer/projection-new-candidate.json)、[原始失败回执](../../../prisma/backups/verification/bench-v07/acceptance-runtime-20261016-interruption-r3/continuations/developer/projection-tests.json)。

## 无外发、无 ready、原库未改的证据

consumer 的 `projection.json` 与 developer 的 `projection-new-candidate.json` 均记录 `networkCalls: 0`、`modelResponsesGenerated: 0`、`oldDatabaseWrites: 0`。两个 `projection-process.json` 均记录 `networkPolicy: denied`、`credentialsRead: false`。执行使用离线环境和禁止网络的投影，模型调用只捕获正式构造的输入，不生成模型响应。其余两例未启动投影，更未启动研究进程。

本批根目录实际不存在 `continuation-ready.json`，没有执行真实 `run` 命令，也没有本批真实研究执行终态。不能把 consumer 单项投影通过当作四例研究验收通过。

最后只读复核中，四个原数据库的当前 SHA-256 与各自 `parent-proof.json` 捕获值完全一致：

| 原 R5 数据库 | 捕获值 = 当前值 |
| --- | --- |
| consumer | `d6226820fd087f9bdde514cb3ce9865ec842aef69badc79f70bf208ce6df7fe3` |
| developer | `b9fc2a277a05dfcfc0de19a4fcd66ed5b7ebd0c783450a70d0e9372ea4aa24a8` |
| specific | `ef4ffd187c4c22c6c6ee408ea2a6ce4e0a8796a9b7fb7a388f5924a2a1d0cb42` |
| sparse | `bd3d2e18b3130d58ee062a42fa830f713410b82aaffc044021b4f23cbfd7a5e7` |

四份备份也均匹配 `consistentDatabaseSha256`：consumer `0096f2f78521541578cdcef95edda0b292c7420a89f62ab0e114aa9a345e789e`；developer `2faebaca18d8f6c4d8811e74fbc2e6c3fa437804cb7e6e29edc90d46ff93e8ff`；specific `bcf84f72820ffc79dbaa83bf097d1441de9c6d251612f2cecea8bfca435f2046`；sparse `b95d6ea5c239a14a4c69d5a35f22dfc0c26163cad95d0dc18188f0527cc11fa1`。SQLite 一致性备份的文件字节可以不同于原文件，所以上述两组 hash 分别核对，不能互相代替。

各例完整证明位于本批 `continuations/<caseId>/parent-proof.json`。原四条未闭合请求不补写 `finished` 或响应，不转成成功，未知用量/费用不改记为零。

## 收口

本记录是工程执行与停止说明，不是模型效果通过、独立内容复核通过或人工验收。最终 helper 定向回归为 41 项：39 通过、0 失败、2 个显式 canary 跳过，见[回执](../../../prisma/backups/verification/interruption-runtime-final-focused-20261016-r1.tap)；这不代替本批失败的恢复覆盖门禁。

报告写毕后停止该子任务。不再修改源码/helper，不重新准备，不调用模型，不为其余案例擅自建立新流程。
