# r3：已有材料的 AI 语义核验与评价重放

这不是新的全链路研究、来源采集、用户审批或人工验收。重放使用原 sparse 案例的 220 条材料、129 个论断、70 个缺口；未复制凭证行，模型仍为 `deepseek/deepseek-chat`。

## 最终状态

- 批次：`replay-semantic-20260929-r3`。
- 22 个 AI 语义核验批次全部执行成功，163/163 个合格 claim-citation units 已保存，0 待核验。
- 随后的评价调用及一次结构修复失败，最终为 `failed_not_accepted`，阶段 `evaluating`；子进程退出码 1。
- 没有最终评价、报告或 neutral blind packet。失败后没有重新运行成功核验批次，也没有修改源码或放宽校验。

## 失败诊断

两次评价响应均 `finishReason=stop`，不是余额不足或输出截断：

1. 初次响应输出 4,297 tokens / 17,850 字符，结构错误为 `custom`，位于 `markets[0/1].refs`。
2. 一次修复响应输出 3,203 tokens / 13,127 字符，结构错误为 `invalid_type`，位于 `nextActions[0..9]`。

安全诊断不包含模型原始响应或私人文本。不能依据以上 issue path 推断未保存的全部输出内容。

## 调用量和引用核对

- 总计 24 次真实模型调用：22 次语义核验、2 次评价。
- 记录 tokens：319,085，其中输入 292,483、输出 26,602。
- 执行耗时：134,402 ms。24 次调用均未配置可用单价，实际费用未知，不将 null 当作零费用。

| 引用组 | 条数 | 原始 ID 缺失 | 原文不精确 | 检查结论 |
| --- | ---: | ---: | ---: | --- |
| verdict | 0 | 0 | 0 | 无引用，不算通过 |
| context | 0 | 0 | 0 | 无最终评价引用，不算通过 |
| semantic-review audits | 163 | 0 | 0 | 仅原文结构一致，非语义正确性验收 |

AI 核验的角色分配为 context 97、irrelevant 66、support/oppose 均为 0；人群匹配判断为 match 13、mismatch 106、uncertain 44。这些是可审计的模型解释，不是新的事实、独立来源或人类确认。

## 原始记录与恢复边界

- 原数据库 SHA-256：`eb1fe9407c104322e1ab300b2f45e87d8b256d9bc477c5ccc7101e2d3cf5035e`。
- 输入 SHA-256：`0ceac4860e7a2dd7308551bb445a6b0a0bd7ebc54d7c83d9b0ff0b1e37cee9e5`。
- 执行源码快照 SHA-256：`6f904e9a20be01cae9e669a723336fb0825a49094ddef6b3eb0632bf61d14d1a`。
- 收尾检查 `originalDatabaseUnchanged=true`、`frozenSourceUnchanged=true`，无继续运行的子进程。
- 隔离目录：`prisma/backups/verification/bench-v07/replay-semantic-20260929-r3/`。
- 保存了 `semantic-batches/` 全部 22 批、`reviewed-claims.json`、`semantic-review.json`、`partial-reviewed-claims.json`、`usage.json`、`failure.json`、`metrics.json` 和独立 `replay.db`。
- 当前工具没有自动 resume；独占 execution marker 阻止隐式重跑。后续若明确授权恢复，应验证输入及核验协议/指纹不变，复用已保存核验结果，仅执行尚未完成的评价，不能重复成功模型批次来挑选结果。
