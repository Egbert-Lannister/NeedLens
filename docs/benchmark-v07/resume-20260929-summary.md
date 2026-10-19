# 余额恢复后的真实对照续跑

更新：2026-09-29T10:47:43.732Z。只汇总实际记录，不把运行成功当作语义验收。

Eleven unfinished arms resumed; the prior completed consumer fixed-workflow arm is retained, not overwritten.

模型及访问配置一致：是。旧消费案例来自前一日，存在时间与随机性差异。

| 案例 | 引擎 | 执行状态 | 材料条数 | 中/英 | 引文数/非原文数 | 耗时秒 |
|---|---|---|---:|---|---|---:|
| 消费产品 | 固定工作流 | completed_pending_semantic_review | 155 | 77/78 | 不支持逐条引用 | 260 |
| 消费产品 | 0.6 Agent | failed_not_accepted | 461 | 91/370 | 0/0 | 432 |
| 消费产品 | 0.7 Agent | failed_not_accepted | 225 | 79/146 | 0/0 | 395 |
| 开发者工具 | 固定工作流 | completed_pending_semantic_review | 82 | 2/80 | 不支持逐条引用 | 219 |
| 开发者工具 | 0.6 Agent | failed_not_accepted | 205 | 139/66 | 0/0 | 217 |
| 开发者工具 | 0.7 Agent | failed_not_accepted | 207 | 82/125 | 0/0 | 559 |
| 迁移问题 | 固定工作流 | completed_pending_semantic_review | 12 | 2/10 | 不支持逐条引用 | 513 |
| 迁移问题 | 0.6 Agent | failed_not_accepted | 278 | 139/139 | 0/0 | 276 |
| 迁移问题 | 0.7 Agent | failed_not_accepted | 187 | 41/146 | 0/0 | 378 |
| 稀缺证据 | 固定工作流 | failed_not_accepted | 0 | 0/0 | 不支持逐条引用 | 103 |
| 稀缺证据 | 0.6 Agent | failed_not_accepted | 697 | 234/463 | 0/0 | 334 |
| 稀缺证据 | 0.7 Agent | failed_not_accepted | 180 | 50/130 | 0/0 | 349 |

执行矩阵是否全部结束：是（包括明确失败，不代表全部出报告或质量通过）。

## 消耗与复核

引擎实际记录的模型调用合计 101 次，tokens 1,743,340；这是已结束 arm 可观测部分，不含旧固定流程未记录的消耗。费用未知，不能把 knownCostUsd 的 0 当作免费。

- 消费产品 / engine 1：[盲化模型复核](reviews-20260929/blind-7fcc38bf6b3e.md)；不是人工验收。
- 开发者工具 / engine 1：[盲化模型复核](reviews-20260929/blind-8c3b31df52d4.md)；不是人工验收。
- 迁移问题 / engine 1：[盲化模型复核](reviews-20260929/blind-58016b2f7dab.md)；不是人工验收。

冻结源码与执行 manifest 匹配：是；当前产品 src 与冻结版一致：否，须单独说明后续源码变更。源码 SHA-256：`6d3b2d69e2690d0a1c8453b8740e058c897e6729b4ea3c31f0454f0513d41644`。


## 验收边界

- 条数、语言标记和 URL 数都不等于相关性、独立来源或市场覆盖。
- 零引文不能因零引用错误判为通过；空结果、来源不可访问不证明需求不存在。
- 模型盲化复核与工程检查分别记录，不是用户人工验收。
- 费用或 token 未被该引擎记录时保持未知，不补零。
- 旧失败、跳过、冻结 manifest 和隔离数据库保留；未部署、提交或 push。

- 消费产品 / engine 2：RESEARCH_STAGE_FAILED: Research evaluation failed semantic validation after one repair: Citation does not occur in original evidence: cmumiku7h001fhv8cmzag7fi4
- 消费产品 / engine 3：RESEARCH_STAGE_FAILED: Model returned an invalid structured result after one repair attempt.
- 开发者工具 / engine 2：RESEARCH_STAGE_FAILED: Research evaluation failed semantic validation after one repair: Market evidence cmumip162002rhv7glq1wj5du needs an original-text citation in the hypothesis evaluation
- 开发者工具 / engine 3：RESEARCH_STAGE_FAILED: Unknown or mismatched quoteRef: cmumizw9g01nthvvkk2h05yek:3094:passage:0
- 迁移问题 / engine 2：RESEARCH_STAGE_FAILED: Research evaluation failed semantic validation after one repair: Evidence cmumj4rx7004lhva8nzr4cgcr is not linked to hypothesis h2
- 迁移问题 / engine 3：RESEARCH_STAGE_FAILED: Claim language must match verified original material: cmumj5orl00x9hvcgs7vth66g
- 稀缺证据 / engine 1：LEGACY_STAGE_FAILED: fetch failed
- 稀缺证据 / engine 2：RESEARCH_STAGE_FAILED: Research evaluation failed semantic validation after one repair: Citation must refer to evidence used by this hypothesis
- 稀缺证据 / engine 3：RESEARCH_STAGE_FAILED: Model returned an invalid structured result after one repair attempt.
