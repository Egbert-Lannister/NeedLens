# 语义保真定点对照：独立终态核验

批次：`semantic-fidelity-probe-20261003-r1`。状态：`both_policies_completed_pending_independent_semantic_review`。

已独立核验闭合进程、父原文与批准计划、冻结代码/依赖、两臂文件闭合索引及数据库哈希、原始指纹、调用记录与跨臂 ID 隔离。**这不是语义通过或用户人工验收。**

固定已知回归集：23 单元、17 原文，每臂 20 个逻辑批次；不是 holdout，也不是历史完整提示逐字重放。

| 臂 | 状态 | 逻辑批次 | 保存审核单元 | 实际调用记录 | 已记录 tokens | 金额 |
| --- | --- | --- | --- | --- | --- | --- |
| old | complete_pending_independent_semantic_review | 20/20 | 23/23 | 20 | 149,649 | 未知 |
| new | complete_pending_independent_semantic_review | 20/20 | 23/23 | 20 | 188,280 | 未知 |

合计 40 条调用记录 / 337,929 已记录 tokens，未继承历史调用。失败、传输重试、结构修复均保留；金额未知，零 tokens 不等于免费。

每条 usage ID 的逻辑批次归属已经核对，但原工具没有保存 request→usage ID 显式映射；只能独立核验单请求顺序、数量与授权范围。原始模型失败文本未归档，结构修复请求体只能核对已保存的授权输入哈希与固定运行时代码，不能从哈希还原内容。

两臂输出仍需独立盲化语义复核；不据进程成功、schema 通过或采集量判断质量提升。
