# 封存稀缺证据案例：独立复核单元膨胀诊断

2026-10-15；只读工程诊断，未调用模型。不是语义或人工验收通过。

输入登记：`prisma/backups/verification/same-material-r4-result-source-20261015.json`。
执行目录：`prisma/backups/verification/bench-v07/same-material-bound-20261015-r4-sparse/executions/2026-10-15T15-19-39-476Z-a498ceb4/`。
`report.md` 为 4,145,139 bytes / 3,667,667 UTF-16 code units，SHA-256 `8dd7a77b18fd3756134b9438a40031f7aaccbc4875cd5c56dbc150f98594e859`。

## 可重现数值

通过 `session.json` 的 `input.plan/evidence`、`evaluation.json`、`report.md` 和固定案例人群构造 packet，调用 `buildResultReviewUnits` 的旧 `sealed-result-role-aware-review-v1` 合同。原 packet 和报告均不修改。

| 类型 | 模型单元数 |
|---|---:|
| 材料普查 | 29 |
| 正文及来源说明 | 1,260 |
| 本轮候选审计 | 157 |
| 历史解释审计 | 1,290 |
| 合计 | 2,736 |

全体请求体共 29,391,881 bytes；中位数 10,445 bytes，最大 47,379 bytes。603 个仅含 `\n\n` 的报告片段被各自作为模型单元，总请求体 3,785,486 bytes。Nest Egg 的同一来源说明另重复 62 次。

原报告按登记角色分解：旧解释审计 3,064,174 bytes，本轮候选审计 266,840 bytes，正文及来源间隙 814,125 bytes。完整旧审计章节（含来源说明）占 3,683,059 bytes。603 条历史审核各拆成头/尾，间隙又建独立单元，是此次请求数膨胀的直接原因。

155 条候选和 603 条历史审核的完整文本与绑定均没有整条重复。精确请求字节重复数为 0；仅忽略 `ref/start/end/originalCharacters/regionStart/regionEnd` 定位字段、其余请求范围与内容不变，有 31 组重复、1,177 个多余位置实例，剩 1,559 种输入。这是请求结构等价，不代表可删除完整报告中的语境或免除引用复核。

## 可定位的原文与判断

在上述 `evaluation.json` 内以完整 statement ID 定位；原文位于 `session.json/input/evidence`，正文是否采用可查 `report.md` 的审计标题之前。

1. 原 trim 失败材料 `cmutnh6ws00lyhv6wvl6qz3fq`，原引用 SHA `67dbc67b38086986edab64a43f302708cda84b67a25a3a21ccc44d53414b6306`。本轮开头 U+0020 保留，真实进入 `bs-32b90989fbc3e9ec7a85ec56bb40724a`（h2）与 `bs-b2bedd3150c8b6aeaaa6021a4156a7a5`（h4）。不再出现 trim 导致的技术中断；两条仍分别 needs_revision / uncertain，未被自动当作事实。
2. Zip Inventory，`bs-d46676c9bc9a7bde5e60071a29eb958c`，材料 `cmutnh8zi00o4hv6w32ga2jwy`：供应商关于 tracking、food-cost control、actual-versus-ideal usage 的介绍得到 pass，作为背景进入 h1 正文，不证明摊主行为或支付。
3. Partender，`bs-2680017cba334adbcf5b880b9e5e16ad`，材料 `cmutnh4qq00jshv6wnrywa1bp`：两个断言均 supported，但 counterevidence=omitted，理由未定位实际遗漏的反证，只写本单元未登记反证。此记录需要定向重评，不能静默改成 pass，也不能将“没有反证”混同“遗漏反证”。
4. 摘要判断 `bs-014b87aa5bedc2f00b5a943d86569209`、`bs-f1814866248d58d8c386b436bd3deece` 保留证据边界：一般库存产品介绍不能证明周末摊主问题普遍、严重或存在付款。总体 insufficient / uncertain；四个假设均 insufficient。

本轮 155 候选有 173 个引用绑定，全部能在绑定原文精确匹配；这是定位校验，不是语义准确率。候选审核为 53 pass / 47 needs_revision / 55 uncertain；原有 76 个技术失败仍保留。78 条原材料为 49 条搜索摘要、29 条产品介绍，不是 78 条用户反馈。

## 整改边界

新版本采用纯格式确定性覆盖与有范围的短片段合批，保留原位置、角色及原文绑定。纯格式不产生“模型通过”；旧 manifest 和旧模型输出不迁移为新结果。历史审计从读者正文分离，但继续保存在评价与快照中并可导出；不得从研究 packet 或复核范围悄悄丢失。

## 整改后的确定性对照（无模型外发）

- 新分片合同 `sealed-result-role-aware-batched-review-v2` 在完全相同 R4 报告上得到 **129** 个模型单元（旧 2,736），请求体 **8,541,714 bytes**（旧 29,391,881）。603 个空白范围明确为 `deterministic_format_only / modelReviewed:false`，不是 603 个模型通过。引用、角色、范围、原位置和全量审计均保留。
- 新 `separate-audit-v1` 的离线展示投影将读者报告 **4,145,139 → 171,064 bytes**；四项判断及总体结论不改，603 历史审核、155 本轮候选及完整审计仍在评价核验包中。原 R4 文件没有重写；此投影不是新研究版本或新的语义通过。
- Partender 的原始网关响应可定位至执行目录 `calls/000006.response.raw.json`，SHA-256 `f44cbd58ef0a17a68ac51b47b7a1635f92bb66f1d1220c4cb31f2cd7871fcc29`，`checks` 中 `statementRef=s1` 与保存的 locatorCheck 完全一致。新政策拒绝缺少可见反证定位的 omitted；它要求显式新复核，不把旧记录改成 pass。
- 复现实例测试：`scripts/research-result-partition-v07.test.mjs`；正式反证边界：`src/lib/research/v3/bound-counterevidence-policy.test.ts`；正式渲染与审计分离：`src/lib/research/v3/report-audit-bundle.test.ts`。这些均为无网络工程回归，不代替真实模型效果。

## 同材料重测的显式政策登记

仅新批次 prepare 可选择固定 profile：

```powershell
node scripts/research-same-material-run-v07.mjs --prepare --batch=same-material-bound-<新的批次名> --input-registration=<原输入登记相对路径.json> --evaluation-policy=efficiency-recovery-v1
```

此参数不接受任意政策对象，也不能在 run/resume 时改变。manifest 与 session 登记两项原值和新值：`counterevidencePolicy=visible-omission-witness-v1`、`reportPresentationPolicy=separate-audit-v1`。原输入文件、材料、claims、旧审核不改写，旧记录不自动变成 pass。原 `reviewProtocol` 必须是 locator-v2 或缺省，并且正式 prepare 的结果必须实际为 locator-v2；显式 legacy-v1 拒绝。未传 profile 保持旧行为。

只读结果 reader 允许当前 helper 已升级，但仍逐项校验冻结源码、冻结 helper、依赖、原输入、全过程回执和完整政策声明。执行路径默认继续要求当前 helper 与冻结版本相同；没有新增执行绕过开关。

本次未 prepare 真实新批次、未调用网关。最终本地回归记录：

- `prisma/backups/verification/review-remediation-20261015-r1.node.tap`：90 项，89 通过，1 个原有显式本机进程 smoke 跳过，0 失败；包含原 55 项结果复核回归及新政策、历史只读、防篡改边界。
- `prisma/backups/verification/review-remediation-20261015-r1.vitest.json`：11 文件、210/210 通过，包含原 Partender 原始回执和正式报告渲染。
- TypeScript `--noEmit --incremental false` 通过。历史 R4 经升级后的只读 reader 校验 349 个源 pin，原报告仍为 4,145,139 bytes。
- 普通 Windows 沙箱的锁目录原子重命名曾返回 EPERM；在允许本机临时测试目录操作的环境重跑上述离线测试后通过。此环境问题未被当成业务通过，也未因此放宽生产租约协议。
