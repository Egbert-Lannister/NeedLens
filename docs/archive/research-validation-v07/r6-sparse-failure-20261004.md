# R6 稀缺案例：真实失败与受控续跑准备

初次记录时间：2026-10-04 16:17:47 UTC；现已追加 16:20 UTC 正式暂停结果。分类：工程核对及保存结果的离线测试，不是人工内容验收。

## 实际结果

`current-production-20261004-r6` 仅包含 sparse 案例。冻结源码为 `3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b`；execution 为 `2026-10-04T15-27-36-725Z-7da77901`。这是 R5 真实失败后的检查点续跑，不是重新采集的 fresh research。

- 2026-10-04 15:29:51.449 UTC 自然退出 1；没有信号终止或 spawn failure。登记的父/子进程 PID 28152/14748 均已不存在，执行锁已释放。
- 本次只有 1 个真实 HTTP 200 返回；目的为 `research_v3_evaluation`。网关报告模型 `gpt-6-luna`，不代表独立验证了网关后端身份。
- 报告用量为 54,232 输入、2,034 输出、56,266 总 token；其中报告 reasoning token 601。整次 execution 132,840 ms，单次调用 129,754 ms。费用未知，不写成零。
- 最终状态 `failed / evaluating`，revision 1；78 条已有证据，0 个 `ResearchEvaluation`、0 个 `ResearchSnapshot`。两条历史失败步骤保留，最后一步 sequence 262 与本次 run error 一致。
- 本次失败是局部引用修复覆盖不足，不是余额不足、采集无结果或“没有需求”。

模型在 `markets[1]`（`marketRef=m1`）选择了不属于当前 findings 已选引用集合的 `q7` 和 `q33`，分别位于 `refs[1]` 和 `refs[6]`。生产校验产生两个 `MARKET_SELECTED` 错误。该版本没有登记 `markets[i].refs` 这一数组叶子供局部修复，因此拒绝继续，未发起第二次调用，也没有自动删除或改写模型引用。

该错误的允许引用集合为：`q3, q4, q6, q8, q10, q16, q18, q20, q21, q26, q35, q39, q52, q54`。此列表仅说明当时既有 finding 选择的合法范围，不是建议模型任意替换引用，更不构成语义正确性通过。父 R5 的 payment/gap 编号错误没有在本次终态中再次出现；仍不能据此宣称所有相关模型输出已解决。

## 不可改写的原始记录

根目录：`prisma/backups/verification/bench-v07/current-production-20261004-r6/`。

| 记录 | SHA-256 |
| --- | --- |
| `manifest.json` | `1a7e8e39dc32dc1c222cf183360e6eec88c6625e6f5053b4b43ce1eb32025781` |
| 失败后、正式暂停前 `sparse-engine3/research.db` | `87472366b5843819c13ea8a8909151fc88165ab74435e85ae090cc1e05a24797` |
| execution `metrics.json` | `af1bd4a628d3f2e10850edf19b0d4f8fd637b7a13571585a5909d5627a40f940` |
| execution `run.json` | `e3686ac9fae6684d7f3596103e8d79de76e4c153d385eaaaa8d2430824f654c3` |
| execution `process-result.json` | `89c42f96fcd15ec887246aa5a4c56a3f2e6c12fc0e301a6a357e9928153f8d8e` |
| `calls/000001.finished.json` | `7d938182b935606a1450469aff62876fe9146e2c6957ef0c0b374448a11bcfab` |
| `calls/000001.request.json` | `35a4ab5261b7a7a9a828baddb7d5f920a862af4cb91acf36aec310dac0343dc9` |
| `calls/000001.response.raw.json`（完整 HTTP JSON） | `f28c0f6e9332393c84ccf2785063d7b6c439ce5519a99bbc7dd432585f9f772c` |

不要将完整 HTTP JSON 的 hash 与提取出的模型 content 文本 hash 混用。正式暂停只能新增操作记录并修改 run 控制状态；以上 execution 文件、失败错误及失败步骤不得改成成功。

## 已执行正式暂停；复制仍待探针验收

只读检查：

```text
node scripts/inspect-failed-r6-sparse-v07.mjs
```

该命令校验固定源码/manifest/终态/原始请求响应及数据库 hash、原进程已退出、无活动锁、无 WAL/journal、非硬链接/路径别名、隔离库所有者与失败步骤。2026-10-04 16:17:47 UTC 实测通过，检查前后数据库和终态文件 hash 不变；0 写操作、0 网络调用。它专门绑定**暂停前**的 failed 状态与数据库 hash；正式暂停后不应再次执行此 pre-pause 检查或暂停命令，预期会拒绝已变化的控制状态。

经 root 审阅后，下列命令已于 2026-10-04 16:20 UTC 实际执行成功，保留在此作为操作记录，不是要求再次执行：

```text
node scripts/pause-current-agent-r6-sparse.mjs --pause --execute-authorized --batch=current-production-20261004-r6 --cases=sparse
```

它只使用原冻结源码的生产 `researchMutation/controlResearch`，携带 owner、revision、expectedUpdatedAt 与幂等键。子进程只接收操作系统环境白名单，不传凭证、数据库 URL、代理或 Node 注入参数；fetch 被禁止。实际记录：

- control ID：`pause-2026-10-04T16-20-06-374Z-9591eb87`；子进程 exit 0、无终止信号。
- 观察 failed 状态：`2026-10-04T16:20:08.562Z`；暂停结果时间：`2026-10-04T16:20:10.692Z`；控制进程完成：`2026-10-04T16:20:11.224Z`。均晚于原失败进程退出。
- 状态从 `failed/evaluating` 变为 `paused/evaluating`，revision 保持 1；错误正文和 2 条 failed steps 保留，前后均无租约，0 网络调用。
- run ID `cmutnfvxv0003hv6w9vm1e9k4`，project ID `cmutnfug60001hv6wym87n2pr`，owner `benchmark-v07-isolated-owner`。

| 暂停绑定记录 | SHA-256 |
| --- | --- |
| control `sparse/result.json` | `6ec84015bf4b0a855c3eb04831985eba8a12831b40d599b6f0d40c64a5f2d362` |
| control `process-results.json` | `9b6b11ed50a0390bc3db2cd07b555dfaef7f3b361f02afe7a4d633a947392fb4` |
| 暂停前数据库 | `87472366b5843819c13ea8a8909151fc88165ab74435e85ae090cc1e05a24797` |
| 暂停后数据库 | `84fbb0583057b56575fc44bf875c82d6f27232c639145ce8075a4c9aa8f42ab9` |
| 本次控制使用的原 R6 source | `3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b` |

后续只读调用 `inspectCheckpoint` 和 `assertPauseAudit` 已验证真实暂停结果、原错误、revision、时间先后、所有者、schema/migrations、数据库 hash；检查前后 hash 不变。SQLite schema 契约在内存中重建，真实数据库仅以 read-only 打开。78 条公开来源证据、0 条 GitHub inventory，无需为这一 sparse arm 附加跨 arm 的 GitHub 审计。没有克隆或新模型调用。

下一步离线准备工具是 `scripts/prepare-failed-r6-sparse-continuation-v07.mjs`。必须显式提供 `--prepare-failed-continuation --prepare-authorized`，固定 parent/case/execution/source/失败代码、已审阅的 manifest hash、真实 pause audit 路径及 hash、暂停前数据库 hash、新批次名称和当前源码 hash。此工具不推测新的源码 hash 或暂停结果。

复制要求：正式 `failed → paused` 已完成且失败错误保留，原 execution 自然退出在暂停之前、进程仍死、schema/migrations/依赖与固定父批次一致，源代码及配置在复制前后均未变。只复制 sparse 数据库原字节，保留 lineage，拒绝覆盖目标；不读写其他 arm，不修改父数据库，不生成报告，不自动 resume，不访问凭证或网络。新的语义门禁必须由后续正式引擎执行，不默认继承旧论断的通过状态。

以下为已校验参数的 **R7 待执行 prepare 命令**，不是已经执行的结果。当前源码 hash 只读核对为 `c57439079532abae62db9b060234549c4bbab66fbb0f752b7481396c8291c46d`，root 已报告构建通过；必须等六个精确引文的真实 probe 达到本轮门槛、root 再审阅后才可运行。源码若变化必须重新 review/pin，不能直接把命令中的 hash 换成新值假称同一验证。

```text
node scripts/prepare-failed-r6-sparse-continuation-v07.mjs --prepare-failed-continuation --prepare-authorized --parent=current-production-20261004-r6 --batch=current-production-20261004-r7 --case=sparse --execution=2026-10-04T15-27-36-725Z-7da77901 --expected-parent-source-sha256=3229614c9023a7f4aa47c5281027db1ea1aede303783cd24939893bdf1d7a49b --expected-parent-manifest-sha256=1a7e8e39dc32dc1c222cf183360e6eec88c6625e6f5053b4b43ce1eb32025781 --expected-source-sha256=c57439079532abae62db9b060234549c4bbab66fbb0f752b7481396c8291c46d --expected-failure-code=RESEARCH_STAGE_FAILED --pause-audit=operator-controls/pause-2026-10-04T16-20-06-374Z-9591eb87/sparse/result.json --expected-pause-audit-sha256=6ec84015bf4b0a855c3eb04831985eba8a12831b40d599b6f0d40c64a5f2d362 --expected-before-pause-db-sha256=87472366b5843819c13ea8a8909151fc88165ab74435e85ae090cc1e05a24797
```

这里没有 resume 参数；即使准备成功，也必须另行通过正式引擎恢复。三个 R5 案例已由 root 在 16:15 UTC 的新 execution 续跑，本次 R6 只读核对及文档更新不读取、暂停、复制或修改它们。

## 离线测试

```text
node --test --experimental-test-isolation=none scripts/pause-current-agent-r6-sparse.test.mjs scripts/prepare-failed-r6-sparse-continuation-v07.test.mjs
```

2026-10-04 实际结果：13 passed、0 failed、0 skipped。涵盖单案例授权、固定 lineage、环境白名单、真实失败文件在内存中的重放、活进程/锁/伪造退出/未知用量拒绝、暂停时序与错误/数据库绑定、expectedUpdatedAt 和非空幂等键、保留失败步骤与无租约、复制期间配置变更拒绝、隔离合成库字节复制及混合中断历史保留、无关活跃 arm 不被检查、目标拒绝覆盖。

合成库测试执行真实迁移建库，但不触及正式或真实研究数据库；测试里的暂停 transcript 是合成样本，不冒称真实控制已通过。实际 R6 暂停的通过依据是上节独立真实控制记录；修复后续跑与语义效果仍须另记实际结果。

## 尚未通过

R6 没有产出可验收研究报告。市场引用叶子局部修复和精确引文语义门禁由后续代码修复处理；真实模型重测、终态独立复核与纠错 revision 尚需完成。HTTP 200、离线测试通过和一次失败得到解释，都不等于整个 v0.7 验收通过。

## 17:17 UTC 后续实际记录：R7 已执行并失败

上文 `c574390…` 是保留的准备模板，**不是实际执行源码**。在后续工程回归、Books 适用性真实请求及独立核对完成后，root 重新审阅并以 `2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7` 准备 R7。原 R6 暂停数据库按字节复制，原失败记录未改。

R7 execution 为 `2026-10-04T17-14-35-267Z-e01a9f8a`。正式恢复正确地重新开启新政策核验，在分析阶段两次 HTTP 200 后自然 exit 1：首次输出与一次结构修复均违反逐字片段要求。报告用量合计 15714 输入 / 3888 输出 / 19602 tokens，费用未知；78 条证据保留，0 evaluation、0 snapshot。不是余额或权限阻断，也不代表不存在需求。

原始输出把 `u0.limitation1` 的片段改写；校验只返回粗粒度 `checks[0]`，首次输出超过既有修复上下文上限，第二次没有得到足够精确的错误定位。正在新增受限字段诊断，保留逐字校验、一次结构修复和上下文上限，不自动改写模型或将失败记为通过。新的暂停/续跑操作须另行绑定 R7 终态证据，本节不表示 R7 已暂停或 R8 已开始。
