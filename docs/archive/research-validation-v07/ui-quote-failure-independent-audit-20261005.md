# 技术复核失败 → 新版本重试：实际 UI 与只读独审

结论：本次 **合成夹具的正式 UI 版本转换链通过**。不是模型语义验收、来源采集验收或整个 v0.7 完成判定。未调用真实模型，未把合成失败元数据冒充真实网关失败；没有执行新版继续采集或重评。

## 范围、角色与时间

- 操作人员：Codex 根代理 `/root`，真实浏览器页面操作，不称人工抽查或人类验收。
- 独立复核：Codex 子代理 `/root/scope_memory_review`，只读数据库、封存 JSON、构建身份及前后截图；独审时间 **2026-10-05T01:31:36.776Z**。没有重新操作浏览器、点击重试、运行写入式 `verify` 或修改数据库。
- 独立库：`prisma/backups/verification-v07-ui-quote-failure-20261004-r1/ui.db`；项目 `ui-quote-failure-project`，Run `ui-quote-failure-run`，本机端口 3069。
- 夹具准备：2026-10-04T18:31:12.567Z。根代理记录迁移部署及 prepare worker 成功；worker 使用正式 `recordQuoteFidelityBatchFailure` 和 `getResearchInsights`。两条响应 hash 由固定合成标签计算，不存在对应真实模型请求，且没有伪造 `ResearchUsage`。
- 初始只读校验：2026-10-04T18:31:24.085Z。
- 正式 UI 操作创建 revision 2：2026-10-04T18:32:41.663Z。
- 操作后只读校验：2026-10-04T18:33:46.843Z。

## 实际结果

| 项目 | 操作前 | 点击一次正式重试按钮后 |
|---|---|---|
| 研究版本 | r1 | r2 |
| 运行状态 | completed / complete | running / analyzing，等待用户继续 |
| 片段复核技术失败 | 1 | 0 |
| 片段待复核 | 0 | 1 |
| 已通过片段 | 0 | 0 |
| 已批准计划 | 原计划 | 原计划正文及 approvedAt 完全复用 |
| 旧失败审计 | 绑定 r1 / 原 claim | 仍绑定 r1 / 原 claim，未重新签成 r2 失败 |
| 旧报告 | 可读 | 在 Previous research revisions 下仍可读 |
| 新版产物 | 不适用 | 无；未伪造已完成的新结论 |

截图独读确认：按钮文案为“创建新版本重试技术失败项”；说明明确区分技术失败与语义判决，并说明不能据此判断需求不存在。r2 页面显示技术失败 0、待复核 1，仍有 Continue 按钮。版本记录为 `quote_check_retry`、`parentRevision: 1`、`sameApprovedScope: true`，仅影响 `h1`。

- [操作前截图](ui-quote-failure-before-20261004.jpg)
- [操作后截图](ui-quote-failure-after-20261004.jpg)

根代理未点击 Continue，后续模型重试未在本次 UI 验收范围内发生。正式 API 的返还结果由 UI 实际显示；独审没有仅凭数据库存在 r2 推断浏览器显示正确。

## 数据保护与独立核验

独审重新以 `DatabaseSync(..., {readOnly:true})` 读取该库，运行纯校验函数，而非再次执行会写审计文件的 CLI `verify`。忽略读取时刻后，当前数据库视图与封存 `verified-retried.json` 完全一致；SQLite 行的 null prototype 在 JSON 比较时归一化，没有改动数据。

revision 1 的六张保护表、五条既有记录及空集合均保持原 hash：`ResearchPlan`、`ResearchEvidence`、`ResearchClaimV3`、`ResearchEvaluation`、`ResearchSnapshot`、`ResearchProcessedEvidenceV3`。新版本生成不同 claim/evidence ID，引用正确转向新 evidence ID，正文及内容 hash 保留。旧失败数组未篡改，仍指向 `ui-quote-failure-run` / revision 1 / `ui-quote-failure-claim`。

该 Run 的 `ResearchUsage`、`AgentStep`、`ResearchTask` 均为 0；仅有原 revision 1 snapshot。没有服务端自动推进、额外采集、模型调用或第二份结论。数据库在独审前后字节 hash 相同。主代理随后仅停止核验过归属的本地 Next 服务并关闭 UI 标签页；本独审未停止任何进程。

## 封存身份

| 文件（夹具目录内） | SHA-256 |
|---|---|
| fixture.json | `abf751da79ae4bc2120248c5f3c0fa33ee0c52e3f295cea3ef8254fb5de622b5` |
| prepare-proof.json | `396965b58caea3a17ec864a337d21254a0b258a25dddd53f88e95cb92a5eb4e3` |
| initial.json | `4e810281450f6596f0f2f52691a00e75b6ac26263a3b767e5364723395e86549` |
| verified-initial.json | `2f149410ffd84b9632a2201d4e6008b56269ed487803df920733211443438a29` |
| verified-retried.json | `cc023f03ee09e2e3ce7d86a70a6bd4d9562e1434ff23019d37ec88e74b2e858d` |
| ui.db | `8b120ff56b0fbdcfe5f9033aa6a31d8291d506301b5751ab7090014e8133849c` |

截图 SHA-256：before `e252a2fff905f736b2a21d6e19a5e3a3ae460644ecb70c454ff754529a104fe5`；after `501d01575ef7fff44dfad8afb1962cba1b69ca328c5f890834c1f4f3596ace5e`。

构建身份于本次独审重新核对一致：BUILD_ID `P0iV8UK3amWiBo8WXhbNg`；BUILD_ID SHA `0f79509aea354cebe25edf6acbea2fab3fc30736981dfd530cd0b4961062f94b`；本 UI helper 的 src 文件序列摘要 `0ce27a21c48b006be0b15fee1dd652512cf8c740462240559a29178b831cbde6`；build-manifest SHA `ee7344beb523b2edfe08b622329d37526526fa97bbb99ec994af02cc44d93e04`；app-paths-manifest SHA `bc55436da692a7bc57fd92b66ba2d0a157722b334d8ca8f3028962bc07c70534`。UI helper 的文件序列摘要算法与研究 runner 的 src treeDigest 不同，不将两种摘要混称为同一个值。

## 限制与非零警告

- 根代理报告初次打开时遇到此前 localhost cookie 的 JWT 解密警告，随后用 synthetic 账户正常重新登录并完成操作。不能记为“全程无警告”；本独审没有重放登录或声称独立确认日志原因。
- 截图耗时包含夹具原 Run 的固定历史起点以及等待时间，不是新一次模型调用耗时；0 调用/0 tokens 是本夹具未调用模型的真实工程状态，不用于估计真实研究费用。
- 未测试此新 revision 的真实模型修复质量或最终结论确认；真实案例续跑及独立语义复核另记。没有将模型自述、合成片段匹配或进程成功替代效果验收。

