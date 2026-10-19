# Bookmarks 人群适用性单项重测：独立语义复核

日期：2026-10-04。审查者：独立 AI 原文／工程复核；不是人工验收。未发起新请求，不修改模型输出、冻结输入、原审核或真实研究数据库。

## 范围与先验

批次 `quote-audience-probe-20261004-r1`，策略 `2026-10-04-quote-only-applicability-v3`，冻结源码 SHA-256 `2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7`。

读取结果之前逐字段核对了新旧 payload 的 objective、targetUsers、hypothesis、market、sourceIdentity、exactQuote、units：均与旧四单元批次中 Bookmarks 的冻结输入一致。phase-one review 同样未变。本次仍只检查 h1、citation 0，不是整个产品材料或第二条 citation。

沿用原输入独立预期 `applicability-input-expectation-bookmarks-reminder-20261004.md`，SHA-256 `56ed9e67fe03a16506d30f5ee5257e5e46aa5da15d74c2ff1864fd74b6a90e9a`；复核后重新核对哈希仍一致。未改先验迎合本次结果。

等待 `execution-finished.json` 自然存在后才读取 result 与 `000001.response.raw.json`。终态记录：exit 0、1 次 HTTP 200、7,505 input + 1,193 output = 8,698 tokens；费用未知。这些数字是运行记录，不是语义通过的理由。

## 原文与实际返回

模型返回 `verdict=passed`、`candidateRelation=preserved`、`audienceFit=uncertain`、`hypothesisFit=contextual`、`proposedRole=context`、`effectiveRole=context`。

逐项独立判断：

- statement 将说法归因到产品介绍；保存页面提醒与按自己时间稍后阅读都能在本条原文中找到。未宣称已观察到用户回看或实际行为改变。
- reason 的提醒／再呈现功能叙述有直接原文；“marketing”作为解释单独标记，而不是新增用户事实。缺少目标人群证据限定在本条材料内，合理。
- 三组 limitations 合理：未识别成年且很少回看的人群；没有反复需要／跟随提醒的行为观察；没有支付意愿或成功行为改变。原文中的 Free／Pro 规则不构成购买或支付意愿。
- applicability 现在明确是**未识别、未观察目标人群**，所以 uncertain；原文没有相反人群证据，不应 mismatch。没有用 not_required 绕过已登记的 requiresDirectFeedback=true。
- “供应商描述的能力”仍为 contextual/context，未把产品存在或功能宣称当作反复重要痛点的支持／反对证据。适用性锚点指向提醒与产品类型，能定位它讨论的背景。
- preserved 可接受：原候选的泛称在原审核中已限定为单一产品介绍，未借此新增独立工具或来源数量；这不赋予事实支持角色。

**结论：本次固定 Bookmarks 回归点语义通过；旧批次的 mismatch 错误已在新策略这次真实返回中纠正。就该已知阻断点，可以允许新策略进入 R7 正式续跑。** 这不是宣称模型已普遍学会正确人群判断，也不是 R7 或 v0.7 已验收完成。

## 可追溯标识

- 原文 hash：`962fb4aeb7c800d15fe70e1ed0d6a460e22f02bf9896b0bbe155057e21d96b00`。
- 原审核输出 hash：`81b36bd1fd36b30643e2a7f469731bd1de6b92de3a3129e36249628d3d706093`。
- 新检查 fingerprint：`80a68e5f4e0b7e72e56706ab950988547e4839d141cb71aab244a88254547979`。
- response SHA-256：`6c4277d1ff9df2c57be89c79de65aae15f5d843a84ae907d08349fab6bdb8c57`。
- 检查时间：`2026-10-04T17:11:37.501Z`；自然完成时间：`2026-10-04T17:11:39.616Z`。

## 保留的限制

这是同一问题的单次回归，不是新增盲样本，也不测稳定性概率。仅证明此例不再把信息缺失误判为人群不匹配；没有真实的应保留 support／oppose 正例覆盖，也没有四案例完整报告及决定性反证复核。旧四单元记录与当时失败判定必须保留，不能改成旧批全通过。R7 仍需逐引用／逐结论验收；模型复核与用户抽查分别记名。
