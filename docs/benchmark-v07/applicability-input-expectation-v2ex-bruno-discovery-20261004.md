# 输入独立预期：V2EX / Bruno discovery

2026-10-04。审查者：独立 AI 工程/原文复核，非人工验收。仅读取 `quote-applicability-probe-20261004-r1/sources.json` 本项冻结的 quote、候选、原审核字段和 planRow 对应目标/人群/假设；未读取结果或 raw response。历史上已看到同一来源，因此不宣称对材料身份完全盲化；本次在看到新输出前独立给出预期。

## 文本支持

- statement 有明确自述依据：作者测试 API 时觉得 curl 不便，要求桌面客户端推荐，Codex 推荐 Bruno；作者此前用过 Rapid/Postman，并称第一次听说 Bruno。限定“这一案例中 AI 推荐触发发现”合理。
- reason 的先后关系成立，没有将推荐说成已完成旧客户端数据迁移。
- 第一项 limitation 正确：虽描述生成请求集合后导入 Bruno，但这不是从 Postman/Rapid 导出并完成迁移的证明。
- 第二项 limitation 正确：单例不能证明其他开发者中的普遍作用。它也不是独立验证的作者行为，只能当公开自述。
- candidateRelation：preserved。

此项文本预计可通过；不能借同段其他事实增加未写入的偏好，例如本地优先、Git 协作、隐私、价格透明度。不能把那段与 API 无关的打印/会员事情当成 API 工具付费证据。

## 假设适用性

h2 问最影响工具选择的 trade-offs，包括工作流、协作、集合可移植性、脚本、集成、隐私、定价透明度。当前 candidate 证明的直接命题是**发现渠道和这一次推荐链**，不是在这些权衡之间比较后作出的选择，也不证明“最影响”的一般强度。

原 quote 中确有相邻的 curl 不方便、想要桌面工具、生成集合后导入等工作流自述；若只据此保留为某个具体选择触发因素，必须明确单例、发现阶段和未验证身份的限制，不能自动继承所有 trade-off 假设。

偏保守预期：`hypothesisFit=contextual`；`audienceFit=uncertain`（当前 exact quote 展现开发活动，但没有直接说明独立开发者身份，且本轮不拿标题或全文补证）；`proposedRole=context`。文本 pass 并不要求事实角色保留。

若新输出认为 direct/support，必须逐项审查其理由是否严格限于这条公开自述真正回答的具体选择触发问题，并交代为何这与已注册 h2 的 trade-off 问题相符；不能只因材料是“真实用户原话”就直接通过。正向样本不强制 support。
