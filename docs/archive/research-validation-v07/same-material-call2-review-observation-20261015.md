# 同材料 R2：反证枚举与说明不一致的只读核查

本记录是工程核对，不是独立模型验收或人工最终验收。不修改封存请求、响应、checkpoint、原文或正式结论，不把任何被扣留语句改成 pass。

## 范围与确定事实

- 批次：`same-material-bound-20261015-r2-sparse`。
- 执行：`2026-10-15T12-49-28-942Z-bdcdce6d`。
- 核查 `calls/000002`、`calls/000003` 及 `steps/000004.finished.json`。
- 两次请求均为 `bound-statement-locators-v2`，h1 / 英文市场，目标人群为周末市集个体摊主。
- 两次请求的 `counterevidence` 均为空数组。对应 h1/en scope 的 `withheldOpposition=0`、`pendingReviews=0`、`technicalFailures=12`。技术检查失败不是支持或反对证据，不能被解释为已发现反证。
- call 2 的六个检查均返回 `counterevidence: "omitted"`，又均在限制中说 “No counterevidence was supplied in this unit.”。六句各有至少一个 `uncertain` 片段，最终均存为 `needs_revision`。
- call 3 的两个检查返回 `counterevidence: "not_applicable"`，片段均 supported，最终 pass。但它们是另两句，并非 call 2 原样重试：其中一条总括句复用了 b1/b2/b6/b10，不能把这称为相同输入对照。

## 具体例子及影响

call 2 / s4 先描述 Inventory Now 的供应商功能宣称，再明确限定：

> this is a supplier description, not an observation of weekend market stall vendor behavior or payment.

输入中的来源类型为 `product_description`，绑定角色为 `context`。审核模型对功能句返回 supported，却把上述来源属性和证据边界判断读成“不能独立证明不存在任何摊主行为或支付观察”，将该片段标 uncertain，同时标记 omitted。

这是一个明确值得纠错复核的**解释范围不一致**：判断“本材料是产品介绍，不是一手行为观察”，不等于判断“现实世界中不存在摊主行为或支付观察”。在 supplied counterevidence 为空且 withheldOpposition 为 0 时，也没有本请求内可指向的决定性反证来支撑 omitted。不能因此反推真正存在或不存在用户需求。

影响：六条背景语句被扣留，减少可用的来源说明；不会导致未经验证的需求/付费结论被放行。这不表示六条语句都应通过。即使把不一致的 omitted 改正，现有 uncertain 片段仍需独立处理；有些关于完整原文“未提及”的句子超出了选中引文范围，保守保留不确定性可能合理。

冻结实现 `bound-evaluation-review.ts` 的 `statusFor` 先将 omitted 判为 needs_revision，再处理 uncertain；只允许 pass 语句进入后续编译。记录中的状态与此规则一致，问题在审核语义/枚举是否正确，不是落盘状态被执行器暗改。

## 后续建议（未执行）

1. 在正式纠错或新审阅协议中区分“对当前来源/引文的证据边界判断”与“对全世界不存在某事实的判断”。
2. 反证遗漏应能关联实际提供的反证；空数组与 omitted 的矛盾应作为审核输出一致性错误处理，不能静默改成 pass。
3. 保留技术失败与 withheld opposition 各自含义，避免把未完成检查当作反证。
4. 新协议需合成正/反例及同材料新批次验证；当前运行和冻结历史不热改。

## 核查内容 pin

相对上述 execution 目录：

| 文件 | SHA-256 |
| --- | --- |
| `calls/000002.request.json` | `c636bc55312c83cb2c1d7c1936858e854f11e966d23a0852bb8af2eb19d7cd1a` |
| `calls/000002.response.raw.json` | `98168b52d79fa2b836135964fa2c51fd4862c5debad3d0937a8ee8a494929870` |
| `calls/000003.request.json` | `53722bdaf104d1bcc20e8876879714b7d01dbc6fa5a5e17f9004784a79a2e694` |
| `calls/000003.response.raw.json` | `87c7cd836237ae5f4ec7aa4ba9134fd52d97a3dae5ad04e1d186d5ffe3376fd3` |
| `steps/000004.finished.json` | `a0200f92ba9880068471c122c311bb9860c02fed606bf75b3aa6c0cb11e22a78` |
