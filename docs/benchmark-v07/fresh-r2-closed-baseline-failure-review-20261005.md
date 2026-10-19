# Fresh R2：已自然停止的旧引擎失败原因复核

仅为 Codex 工程只读复核，不是人工语义验收。范围为 `fresh-comparison-20261004-r2` 已有自然终态的 7 个 engine 1/2 arm；不含仍在执行或只有中断记录的 arm，不重新执行任何研究。未读取凭证、联网、修改数据库、修改冻结版本或补造重试。

以下均保留原生 `failed_not_accepted / exit 1`。底层 `readTerminal` / `summarizeTerminal` 已逐项核验 manifest/plan/execution 绑定、自然关闭、释放的执行锁、登记进程已退出、原始响应哈希与用量回执；未把 HTTP 200 或进程关闭当作采集/语义通过。

## 简短因果表

| 案例 / 引擎 | 停止阶段与真实因果链 | 分类 | 可比较的边界 |
|---|---|---|---|
| 开发者工具、工具迁移、稀缺证据 / legacy 1 | 关键词模型请求成功；搜索过程中 Tavily 分别在物理请求 #80、#15、#20 发生 `PUBLIC_TRANSPORT_FAILED`，均 `receivedResponse:false`；原生 `search_market` 失败 | 来源传输失败；底层原因未保留，不能臆断为平台拒绝、超时或模型错误 | 可记录原生恢复行为、已发生调用与搜索中断；没有完整研究报告可算语义准确率 |
| 消费产品 / 0.6 | #1 计划、#49 评估均返回 HTTP 200；#50 是报告生成请求，不是 schema repair，120,375 ms 后超时，无 HTTP/usage 回执；停止于 `reporting` | 报告阶段模型传输超时 | 可审已保存的评估候选，但不能用不存在的完成报告计算引用准确率或声称结论已交付 |
| 开发者工具 / 0.6 | #90 评估因 market evidence 缺少假设评估中的原文引用而拒绝；#91 原生修复返回 HTTP 200 后，仍因证据未关联 h4 被原生语义校验拒绝 | 原生引用关联拒绝；不是最终模型请求超时 | 可核对被拒绝候选的具体错误；不能将其当作已确认报告，不能仅凭 HTTP 200 算评估通过 |
| 工具迁移 / 0.6 | #1 计划中的 `plan.tasks[0..3].region:null` 不符合旧 schema 的 string 要求；#2 原生 schema repair 在 120,447 ms 后超时 | 合同兼容拒绝 + 修复请求传输超时 | 不能概括为首次规划请求超时；不能修旧 schema 或补造批准以改善冻结对照 |
| 稀缺证据 / 0.6 | #68 评估引用未知 evidence ID，被原生校验拒绝；#69 修复 HTTP 200 后又因引文不出现在原始证据中被拒绝 | 原生 ID/原文引用拒绝 | 可核对被拒绝候选，不代表整个引擎引用准确率为 0%，也不代表业务需求不存在 |

开发者工具 0.6 在此前采集还发生过 4 次来源传输失败；稀缺证据 0.6 有 1 次。原生流程继续到评估，因此这些不是对应最终停止的直接原因。没有把它们混成模型最终请求失败。

`consumer-engine1` 恢复后的自然失败终态由[独立恢复记录](../research-validation-v07/fresh-comparison-r2-recovery-20261005.md)覆盖，本次七组审计未重复计入；这不表示它仍在执行或只有中断记录。本表不把恢复前后的请求账目混入这七个原始 `execution`。

## 两项原生语义修复的具体依据

- 开发者工具 #91 修复输入保存的原错误：`Market evidence cmuulfe5p0089hvx4c427zt82 needs an original-text citation in the hypothesis evaluation`。最终 run.error：`Evidence cmuulg09m008jhvx4yyvxam60 is not linked to hypothesis h4`。请求文件 `developer-engine2/execution/calls/000091.started.json` SHA-256 `bb6438810e2d0c6d5a7662ef3c91b176f47a95c0fd5bfe8833ad89f613cdab5d`。
- 稀缺证据 #69 修复输入保存的原错误：`Unknown evidence reference: cmuulgl7uo004xhvccieu8bvit`。最终 run.error：`Citation does not occur in original evidence: cmuulfx4d003vhvccut2j80zo`。请求文件 `sparse-engine2/execution/calls/000069.started.json` SHA-256 `2688b125f74e7f24751e0a657a0eadaf997c69b0070243bbcca75f578ab69a41`。

上述描述准确归因于冻结旧版的原生校验与原始修复提示，没有在本复核中替候选输出做新的模型语义判断。相关模型 HTTP 200 响应均 `finish_reason:stop`，不是截断失败。

## 终态和已知用量

各行数字仅为收到有效 usage 的 token 小计；缺失回执不计零，全部费用均未知。7 个 arm 的请求均有 finished 或 failed 记录，故“无任何终态回执的 start”均为 0；原生 `unknownOutcomeRequests` 只计算缺少 finished，会包括明确的 failed，保留原值，不原地修写。

| Arm | 自然退出 UTC | 物理 / 模型开始数 | 模型 usage 回执数 | 已知 token 小计（输入 / 输出 / 总计） |
|---|---|---:|---:|---:|
| consumer-engine2 | 2026-10-04T18:31:36.787Z | 50 / 3 | 2 | 29,050 / 3,626 / 32,676 |
| developer-engine1 | 2026-10-05T01:55:10.655Z | 80 / 1 | 1 | 1,834 / 1,109 / 2,943 |
| developer-engine2 | 2026-10-05T01:59:04.770Z | 91 / 3 | 3 | 78,675 / 7,473 / 86,148 |
| specific-engine1 | 2026-10-05T01:53:01.026Z | 15 / 1 | 1 | 4,759 / 1,544 / 6,303 |
| specific-engine2 | 2026-10-05T01:54:08.902Z | 2 / 2 | 1 | 9,117 / 1,480 / 10,597 |
| sparse-engine1 | 2026-10-05T01:53:01.024Z | 20 / 1 | 1 | 1,823 / 1,584 / 3,407 |
| sparse-engine2 | 2026-10-05T01:57:37.298Z | 69 / 3 | 3 | 99,036 / 9,793 / 108,829 |

## 可复核指纹

所有 arm 根目录为 `prisma/backups/verification/bench-v07/fresh-comparison-20261004-r2/`。终态 inventory SHA 绑定各 manifest、plan、execution、run、metrics、process-result、released lock 和调用记录，不包含本 Markdown。

| Arm | Manifest SHA-256 | Terminal inventory SHA-256 |
|---|---|---|
| consumer-engine2 | `20d371332c76e5f672634fd9dcb0e7fbdc211f9ebe19111105b6cbc27f2d4452` | `750f941114a8a39767970bf5a77296e68e95fb3978bc2010123fc699527e93e1` |
| developer-engine1 | `ef5ce4d82609fc7b27142ede8a31c16c72df92197ee39cd98987a08f7ac2c752` | `3662829f9e12313abe75a8694a91962b8258d39fd55e0a8b16648a828707087a` |
| developer-engine2 | `977a7e8fe5147969c35fa01ab3edc0560a6e59dcf2985fafa0eb06c2f7016f53` | `996e037915b5f0754227061d32be152c1b4ee56081c7d3839695cd3d8fffb96c` |
| specific-engine1 | `08f140f5a4c519e248a8fc4ecbc2cff922bb331957718019264ecdc21904e17c` | `aba4aa59f1fcfdd5e19979f69a99920bf0f213d6af29b22e0a7bb1da4f727a7e` |
| specific-engine2 | `21cd5e9e8e984d2ca3ad3c21e87545713c64260cc99d7baf659921127d2c54dd` | `e2d948921aefeba0eeae3d429bdbe2f91e2536997f5d81443952416b8e723ba0` |
| sparse-engine1 | `f7bf41687531dbb1c7781a92f350435432618d676e674c84a260a14f656c789a` | `89c375418b596f5d8dacc30a9111d32d32bb2b46de9d75c4babcaa19a7ec30b9` |
| sparse-engine2 | `10c57c12cdc7e2511124ada2efcc4a836929f068122d041b04692195c5e1d9b8` | `3affa52c35f6ca5930bcc2dda62d98d08883ab5a1fe3db150bf790e898a57b66` |

完成报告缺失时，语义引用准确率应记为 **N/A / 无完成报告**，不能记为 0%。候选评估错误、执行成功率、来源限制、耗时/用量与最终报告语义质量是不同维度。第三引擎即使后续自然完成，也仍需独立语义复核，不能直接据这些失败宣称总体研究质量提升。
