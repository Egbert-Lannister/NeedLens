# Fresh 三引擎：原生产物语义复核出口

2026-10-15 增量：通过 terminal reader 的严格 failure lineage，支持 R2 四例 v3 的 `resume-failure-*` 原生产物入口。原自然失败、失败续跑 review、claim、原及派生 harness 均需 hash 绑定；consumer 递归保留初次中断的真实回执与未知请求。公开来源证明合并祖先和当前 execution 的回执，以 `(execution, request number)` 为身份，重复事件、孤立结果或一请求多个终态均拒绝，不能用相同调用号串接不同执行。原失败的材料和来源访问不伪称本轮新采集。

全文产物、AI 附录、引用定位、public-only、completed/exit 0 门禁未放宽；自然失败虽可做终态计量，仍不能进入语义复核。此次只做离线合成测试：终态/语义/两种恢复合同共 54/54 通过，无模型调用、无实际 prepare。旧文末的 2026-10-05 helper 闭包是历史固定点，不适用于新增 lineage 依赖；后续真实 prepare 必须生成新闭包和 manifest。

只读 `inspect` 与独立 append-only `fresh-matrix-semantic-runner-v07.mjs` 分开。后者实现离线 prepare/check，以及必须显式授权并固定 manifest SHA 的 run/resume。仅 run/resume 读取本机指定网关凭证；没有数据库访问，不修改任何冻结研究 runner、source、依赖、原文或研究产物。离线合成测试不计为真实案例、真实来源或语义验收通过。本次开发未启动真实研究包外发。

## 先决条件与命令

必须先用既有 `fresh-matrix-terminal-summary-v07.mjs --inspect-terminal` 审阅自然关闭终态，取得明确 arm manifest 与 terminal inventory SHA。运行中、有活跃 PID、未释放锁、失败／待计划审核、终态捕获不完整、文件变化均拒绝。不会自动选“最新成功”版本。

```text
node scripts/fresh-matrix-semantic-review-v07.mjs --inspect-review --batch=fresh-comparison-YYYYMMDD-rN --case=specific --engine=1 --execution=execution --expected-arm-sha=<reviewed-arm-sha> --expected-terminal-sha=<reviewed-terminal-inventory-sha>
```

仅四个固定原题／人群，engine 1/2/3；允许明确的 `resume-plan-...`，及受严格协议限制的 `resume-interruption-*` / `resume-failure-*` 自然终态。重复读取 source pins 防止检查期间变化。现有 terminal reader 复核配对的请求事件、原始响应 SHA 和真实 usage；新检查另核冻结 harness 文件 SHA、public-only transport 标识、公开 URL 和私有材料拒绝规则。GitHub 材料必须有本 execution 或已固定祖先 execution 保存的匿名 metadata 对应公开仓库身份／响应 SHA；不重新联网探测。其他原文的访问来源依据空库原生采集、冻结只读 transport 和真实来源回执；**没有按时间或相似文本伪造逐条 HTTP → 原文关联**，也不把这当作平台内容真实性证明。缺证明时保守拒绝，需要审查，不补造原文。

## 原生产物与盲化

- Engine 1：原文取终态 `legacyMaterials.comments/pages`；产物取所有 `outputs[].content`（保留原生 type）及最终 `run.result`。每步 output/decision 只保留本地路径和 hash 索引，不整批重复发作用户产物。仅在缺少任何正常产物时，允许从已登记最终生成阶段的完成 step 中明确定位原生输出；保留精确字段路径。没有计划／结构化引用则明确 `unsupported`，不是“零错误”或补齐的假计划。
- Engine 2/3：原文为原生 `research.evidence`，产物完整保留 `plan/evaluation/artifacts`，包括 AI 附录。没有使用旧 current-only contract 的附录裁剪，也不修改旧版结构来模拟新版。
- 完全相同产物按字节 SHA+内容去重，保留全部原始路径映射，不算独立结果。相同文本的不同原文不擅自合并其身份。
- 模型请求只含不透明 sample ID，不含 engine/batch/source hash 映射；映射留本地。原文或产物可能自述版本，不能通过改文隐瞒，所以称“标签盲化”，不保证彻底盲化。
- 对结构化引擎，工程检查覆盖已捕获 support/opposition ID、citation/contextCitation ID+原句、市场 evidence ID、报告 evidence marker、AI 审核附录的 evidenceId+quote，以及 applicability/assertion 的全部 quoteSpans（UTF-16 整数范围与切片一致）。不把精确定位冒称语义全量人审，也不声称这重新验证了旧引擎内部 cache binding。

## 分片原则

`material_census` 覆盖全部原文，配对有界组的**原生最终结论字段**，用于核对决定性反证／遗漏；不对原文与所有内部日志做笛卡尔积。`artifact_review` 完整覆盖去重后的原生产物与附录，附上当前文本片段明确引用到的原文分组；未在本单元出现的 companion 不被判为不存在。

artifact 原文关联来自精确序列化的原生 JSON 记录中的 `evidenceId` / `evidenceIds` / support / opposition 字段，以及 Markdown `[evidence:ID]` 所属标题节或 `<details>` 块。引用随原生记录范围跨片保留，AI 附录不会只剩解释而丢失原文。长原文仍需分为 companion 批次；每请求明确缺少其他批次上下文的限制，不能因本片缺上下文判原引用不存在。

每片是 UTF-16 精确区间，避免切断 surrogate pair，256 字符重叠不算独立材料。单请求上限 96KB，超限拒绝，不静默截断。检查输出逐单元 bytes/hash，正式 prepare 前可据此审阅真实规模。不能用分批模型自述 coverage 冒称跨单元综合、全量语义证明或人工通过。当前 validator 不要求 legacy 提供 hypothesis IDs，只允许实际注册 passageRef；遗漏反证必须同时引用原文和原生结论／产物片段。

只读 inspect CLI 继续拒绝任何 run/prepare/execute/key/output 参数。独立 runner 复用既有 `executeUnit`、`independentGatewayRequest` 和 usage 摘要：每单元最多三次物理请求；只对既定网络/超时/HTTP 错误重试，结构或引用错误不自动重写答案。尊重真实 Retry-After、拒绝重试头和长期退避；超时/中断的费用保持未知。已开始但没有结果的调用保留槽位并要求核对，不猜测成功、不擦除后重发。成功单元恢复时只核验并复用，不再外发。

```text
node scripts/fresh-matrix-semantic-runner-v07.mjs --prepare-review --review-batch=fresh-semantic-YYYYMMDD-case-engineN-r1 --batch=fresh-comparison-YYYYMMDD-rN --case=specific --engine=1 --execution=execution --expected-arm-sha=<reviewed-arm-sha> --expected-terminal-sha=<reviewed-terminal-sha>
node scripts/fresh-matrix-semantic-runner-v07.mjs --check-review --review-batch=fresh-semantic-YYYYMMDD-case-engineN-r1 --expected-review-sha=<prepared-manifest-sha>
node scripts/fresh-matrix-semantic-runner-v07.mjs --run-review --review-batch=fresh-semantic-YYYYMMDD-case-engineN-r1 --expected-review-sha=<prepared-manifest-sha> --execute-authorized
```

显式续跑将 `--run-review` 换为 `--resume-review`。prepare 可用 `--units=review-0001,review-0002` 固定诊断子集，未选范围写入 manifest/总结，不能算全量覆盖。每次 run 写新总结，原响应/请求/失败不覆盖；只允许固定 sytokens.cn / gpt-6-luna，不提供可切换网关/Key 参数。协议、源终态、helper 相对 import 闭包、全部请求 bytes/hash 与选择范围每次发送前后重新校验。复核结果只保存本地，不改原研究结论或自动创建纠错。

```text
node --test --experimental-test-isolation=none scripts/fresh-matrix-semantic-review-v07.test.mjs
node --check scripts/fresh-matrix-semantic-contract-v07.mjs
node --check scripts/fresh-matrix-semantic-review-v07.mjs
node --check scripts/fresh-matrix-semantic-runner-v07.mjs
```

2026-10-05 离线验证：20/20 合成测试通过，包含附录错误原句/跨度、跨片上下文、manifest/请求/helper 防篡改、已完成单元免重发、三槽限定重试、鉴权终止、重复 JSON key、未知中断不猜测、活跃锁拒绝及中断恢复 lineage 的公开访问证明。源 `src` 指纹仍为 `cd84a3daf4b4d6fe5b1529745c10cca7a8bbc3c2ddca2def3f6c4a989ec3bd18`。这是工具合同测试，不是实测模型或来源通过。

对已登记的 `resume-interruption-*`，额外逐文件复核 review 中的 recovery harness hashes：原 helper 不可更改，派生 worker/config/恢复 guard 都必须存在并一致。公开访问证明使用 `(execution, request number)` 配对原执行和新执行的真实 HTTP 回执；旧执行只 started 未完成的请求保留未知，不作为成功/公开仓库证明。原/新调用号相同不会串接，新执行没有重复 GitHub metadata 时仍可使用已 pin 的原执行实际 public response。没有额外联网补造记录。

工具候选固定点（2026-10-05，随后真实 prepare 再校验）：11 个相对 import 依赖文件，闭包 SHA-256 `113de8d6f785ff5e9a81fc4d2df4384a980e1ee61ee39c9303d78688f8c327ec`；runner `6206b2e02f7d38fadaa40bd146d874909701eaf45486ca93da58467228f5c53f`；contract `e50e69c58edd05ea048c96d79a1f67ced4dd387c70347e620433b6844d0cc3ed`；inspect `3645f0dfcd23cd6050f86f9c408a003335950196c4e640c61c3ab93f87d996e5`。任何后续依赖修改都需要新 manifest，不能冒用旧 pin。此时尚无真实语义复核批次，不能把工具候选固定点说成已完成外发或验收。

## 与既有 current-only 复核工具的边界

既有 `current-agent-semantic-review-contract-v07.mjs` / runner 的冻结协议明确排除了报告 AI 审核附录，其报告分片也只按当片出现的 marker 关联原文。该工具用于 R5/R9/R10/R11 等旧 current-production 完成包时，只能称报告主文的部分模型复核，不能因此宣称附录或全部引用通过。此轮不修改这些已冻结工具。

本 fresh-native 出口保留原生产物及全部 AI 附录，并增加结构化引用与跨片原文关联；但入口仍限于已经审阅和固定终态的 fresh-comparison 三引擎 arm，不能把旧 current-production 包改名后混入公平新对照。将来如需全量复核 current-production，必须另建明确身份/权限/原始执行证据适配，不继承本工具的 fresh 来源断言。
