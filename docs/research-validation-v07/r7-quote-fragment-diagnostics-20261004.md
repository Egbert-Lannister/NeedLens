# R7 稀缺证据案例：逐字片段诊断修复

## 原始失败（保留，不计为通过）

- 批次：`current-production-20261004-r7/sparse-engine3`。
- 执行：`2026-10-04T17-14-35-267Z-e01a9f8a`，冻结源码 `2b89f8c1c9df6a1eaae09ed7f5b09a4fc85ab3bd2ed5933cd22b1942e91cc6d7`。
- 自然结束：`failed / analyzing`。两次 HTTP 200 均正常结束响应，但结构校验失败；不是余额、网络或超时故障。没有生成新的评估或确认快照。
- 本次执行两次请求报告用量：输入 15,714、输出 3,888、合计 19,602 tokens；费用未知。不得把 run 的历史累计用量写成本次执行消耗。
- 两次响应同一错误：`u0 / limitation1 / assertion0.fragment` 把注册原字段开头的 `It provides` 改成了 `The quote provides`。含义接近不等于逐字原文，现有拒绝行为正确。
- 首响应 6,264 字符，超过原有 6,000 字符修复输出回传上限。此前错误仅暴露 `checks/0`，第二次请求虽保留完整原输入，却不知道具体哪个字段违反逐字规则，重复了该错误。

## 最小变更

`fidelityFieldIssues` 与原布尔校验共用一套规则，增加定位，不放宽接受条件。诊断给出 `checks/0/fields/3/assertions/0/fragment` 和固定规则 `nonliteral_fragment`，附注册别名 `u0 / limitation1`，不回显片段正文、私有标识或任意 Zod message/params。

通过独立 WeakMap 注册通道把白名单规则与注册别名传给现有 `researchJson` 修复。固定说明要求回到 `originalInput.units[].fields[]` 逐字复制，不展开代词、不改写旧审核；定位修复不等于语义成立。保留原有 6,000 字符上限、一次结构修复和既有传输重试规则，不增加网络调用权限或次数。

这次仅诊断可观察性变化；引文校验、语义政策、有效角色和旧审核接受规则不变，因此不改语义政策版本，不把旧失败改为通过。

## 离线工程核对

- `model.test.ts`、`model-fidelity-diagnostics.test.ts`、`v3/quote-fidelity.test.ts`：117/117。
- `scripts/quote-fidelity-r7-repair-v07.test.ts`：3/3。直接读取原冻结请求、两原始响应与归档证据/审核，经当前生产 executor 和结构校验回放，provider/database 被 mock、`fetch` 被禁止，没有真实外发或数据库写入。
- 回放确认两单元 payload 与原请求完全一致，不补签 phase-one；两份原响应仍失败；结构修复收到精确字段诊断且长输出仍不回传；两次失败的原 token 统计保留；请求/响应 SHA 在测试前后不变。
- 另一个明确标为合成的内存 control 仅替换错误片段为注册原字段，验证定位门禁；未写回档案，结果仍为 context。这不是新的模型结果，不算真实语义验收。
- `tsc --noEmit`：通过。
- Scope agent 独立比较新旧逐字校验与值白名单诊断，未发现放宽或泄露阻断；root 已独立阅读生产改动。后续新源码批次真实续跑由 root 单独封存和执行，本记录不宣称真实续跑已通过。

复现命令：

```text
node node_modules/vitest/vitest.mjs run --config scripts/quote-fidelity-r7-repair-v07.config.ts
```

本轮没有修改 R7 run、原 phase-one、原 phase-two、响应文件或失败记录；没有发起模型请求、恢复原 run、提交或 push。
