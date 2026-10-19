# v3 / v4 语义保真定点复测：独立终态核验

批次：`semantic-fidelity-v4-retest-20261003-r1`；状态：`both_policies_completed_pending_independent_semantic_review`。工程闭合不代表语义通过或人工验收。

同一已知回归集：23 单元 / 17 原文 / 每臂 20 组；共同运行时仅语义策略不同（2026-10-03-source-fidelity-v3 / 2026-10-03-source-fidelity-v4）。不以历史 r1 v3 与本次新运行时 v4 作纯策略比较，历史失败及修订意见不改写。

| 臂 | 状态 | 保存审核单元 | 调用记录 | 已记录 tokens | 金额 |
| --- | --- | --- | --- | --- | --- |
| control | complete_pending_independent_semantic_review | 23/23 | 20 | 186498 | 未知 |
| treatment | complete_pending_independent_semantic_review | 23/23 | 20 | 145497 | 未知 |

已核验父输入、共用冻结代码/依赖、两臂闭合文件及数据库、完整原文引用、逐请求 raw SDK 字节与 parsed JSON 哈希、显式 usage ID 与分组账目。修复请求亦保留并核对原始授权输入，不继承旧缓存或调用。失败和传输重试均保留；零 tokens 不等于免费。

本集不是 holdout；schema、指纹、进程成功不证明判断正确。仍需新的独立语义复核。
